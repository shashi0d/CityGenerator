import * as THREE from 'three';
import { circleVsShape } from './Colliders.js';

/**
 * DrivingController — the player's car.
 *
 * Arcade handling on a bicycle model:
 *  - Throttle eases off toward top speed; brakes are strong; reverse is slow.
 *  - Steering lock shrinks with speed, and the car only turns while rolling
 *    (the old controller spun on the spot and steered the wrong way in reverse).
 *  - Sideways velocity is bled off by tyre grip; the handbrake (Space) drops
 *    grip so the rear can slide.
 *  - Collides with buildings, poles, trees, shelters and other cars: pushed
 *    out, velocity into the obstacle removed, a little bounce and a camera kick.
 *
 * Controls: W/S or ↑/↓ throttle/brake-reverse, A/D or ←/→ steer, Space
 * handbrake, C camera, Esc get out.
 */
const KEYMAP = {
    KeyW: 'up', ArrowUp: 'up',
    KeyS: 'down', ArrowDown: 'down',
    KeyA: 'left', ArrowLeft: 'left',
    KeyD: 'right', ArrowRight: 'right',
    Space: 'brake',
};

export class DrivingController {
    /**
     * @param {THREE.PerspectiveCamera} camera
     * @param {import('./Colliders.js').Colliders} colliders
     */
    constructor(camera, colliders, opts = {}) {
        this.camera = camera;
        this.colliders = colliders;
        const u = 1 / (opts.metersPerUnit ?? 0.65);   // units per metre

        this.maxSpeed = (opts.maxSpeedKmh ?? 120) / 3.6 * u;
        this.maxReverse = 20 / 3.6 * u;
        this.accel = 5.5 * u;          // m/s² at low speed
        this.brakeDecel = 14 * u;
        this.reverseAccel = 3 * u;
        this.roll = 0.6 * u;
        this.drag = 0.08;
        this.grip = 9;
        this.slideGrip = 1.3;
        this.mpu = 1 / u;

        this.active = false;
        this.vehicle = null;
        this.onExit = null;
        this.keys = { up: false, down: false, left: false, right: false, brake: false };
        this.camMode = 0;              // 0 = chase, 1 = close

        this.x = 0; this.z = 0; this.h = 0;
        this.vx = 0; this.vz = 0;
        this.steer = 0;
        this.shake = 0;

        this._camPos = new THREE.Vector3();
        this._camLook = new THREE.Vector3();
        this._camHeading = 0;
        this._camInit = false;
        this._tmp = new THREE.Vector3();
        this._tmp2 = new THREE.Vector3();
        this._baseFov = camera.fov;

        this._onKeyDown = e => this._key(e, true);
        this._onKeyUp = e => this._key(e, false);
        this._onBlur = () => { for (const k in this.keys) this.keys[k] = false; };
    }

    _key(e, down) {
        if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
        const k = KEYMAP[e.code];
        if (k) {
            this.keys[k] = down;
            e.preventDefault();
        } else if (down && e.code === 'KeyC') {
            this.camMode = (this.camMode + 1) % 2;
        } else if (down && e.code === 'Escape') {
            this.exit();
        }
    }

    /** Take over a traffic vehicle ({x,z,h,length,width}). */
    enter(vehicle) {
        if (this.active) return;
        this.active = true;
        this.vehicle = vehicle;
        this.x = vehicle.x; this.z = vehicle.z; this.h = vehicle.h;
        const v = vehicle.speed || 0;
        this.vx = Math.sin(this.h) * v;
        this.vz = Math.cos(this.h) * v;
        this.steer = 0;
        this._camInit = false;
        window.addEventListener('keydown', this._onKeyDown);
        window.addEventListener('keyup', this._onKeyUp);
        window.addEventListener('blur', this._onBlur);
    }

    exit() {
        if (!this.active) return;
        this.active = false;
        window.removeEventListener('keydown', this._onKeyDown);
        window.removeEventListener('keyup', this._onKeyUp);
        window.removeEventListener('blur', this._onBlur);
        this._onBlur();
        this.camera.fov = this._baseFov;
        this.camera.updateProjectionMatrix();
        const v = this.vehicle;
        this.vehicle = null;
        this.onExit?.(v);
    }

    get forwardSpeed() {
        return this.vx * Math.sin(this.h) + this.vz * Math.cos(this.h);
    }

    get speedKmh() {
        return Math.abs(this.forwardSpeed) * this.mpu * 3.6;
    }

    /** Oriented footprint, for pedestrians to dodge. */
    get box() {
        const v = this.vehicle;
        return v ? { x: this.x, z: this.z, h: this.h, hl: v.length / 2, hw: v.width / 2 } : null;
    }

    /**
     * @param {number} dt
     * @param {import('./TrafficSystem.js').TrafficSystem} traffic
     */
    update(dt, traffic) {
        if (!this.active) return;
        dt = Math.min(dt, 1 / 20);
        const k = this.keys;

        const fx = Math.sin(this.h), fz = Math.cos(this.h);
        const rx = -fz, rz = fx;
        let vf = this.vx * fx + this.vz * fz;
        let vl = this.vx * rx + this.vz * rz;

        // ── Longitudinal ──
        if (k.up && vf >= -0.5) {
            vf += this.accel * Math.max(0.15, 1 - vf / this.maxSpeed) * dt;
        } else if (k.up) {
            vf = Math.min(0, vf + this.brakeDecel * dt);
        } else if (k.down && vf > 0.5) {
            vf = Math.max(0, vf - this.brakeDecel * dt);
        } else if (k.down) {
            vf = Math.max(-this.maxReverse, vf - this.reverseAccel * dt);
        }
        if (!k.up && !k.down) {
            const slow = (this.roll + this.drag * Math.abs(vf)) * dt;
            vf = Math.sign(vf) * Math.max(0, Math.abs(vf) - slow);
        }
        if (k.brake) {
            vf = Math.sign(vf) * Math.max(0, Math.abs(vf) - 0.45 * this.brakeDecel * dt);
        }
        vf = Math.min(this.maxSpeed, vf);

        // ── Lateral grip ──
        vl *= Math.exp(-(k.brake ? this.slideGrip : this.grip) * dt);

        // ── Steering (bicycle model) ──
        const speedFrac = Math.min(1, Math.abs(vf) / this.maxSpeed);
        const lock = 0.55 + (0.12 - 0.55) * Math.sqrt(speedFrac);
        const input = (k.left ? 1 : 0) - (k.right ? 1 : 0);
        const target = input * lock;
        const rate = input === 0 ? 4 : 2.5;
        this.steer += Math.max(-rate * dt, Math.min(rate * dt, target - this.steer));
        const wheelbase = (this.vehicle.length || 7) * 0.62;
        let yaw = (vf / wheelbase) * Math.tan(this.steer);
        if (k.brake) yaw *= 1.45;
        this.h += yaw * dt;

        // Velocity keeps the old basis; next frame the heading change shows up
        // as sideways slip, which grip then removes.
        this.vx = fx * vf + rx * vl;
        this.vz = fz * vf + rz * vl;
        this.x += this.vx * dt;
        this.z += this.vz * dt;

        this._collide(traffic);

        traffic.setPose(this.vehicle, this.x, this.z, this.h);
        this.vehicle.speed = Math.max(0, this.forwardSpeed);
        this._updateCamera(dt);
    }

    _collide(traffic) {
        const v = this.vehicle;
        const r = v.width / 2;
        const half = v.length / 2 - r;
        const fx = Math.sin(this.h), fz = Math.cos(this.h);
        let impact = 0;

        for (let iter = 0; iter < 2; iter++) {
            let hit = false;
            for (const t of [-half, 0, half]) {
                const cx = this.x + fx * t, cz = this.z + fz * t;
                const resolve = c => {
                    if (!c) return;
                    this.x += c.nx * c.depth;
                    this.z += c.nz * c.depth;
                    const into = this.vx * c.nx + this.vz * c.nz;
                    if (into < 0) {
                        this.vx -= 1.25 * into * c.nx;
                        this.vz -= 1.25 * into * c.nz;
                        this.vx *= 0.92; this.vz *= 0.92;
                        impact = Math.max(impact, -into);
                    }
                    hit = true;
                };
                for (const s of this.colliders.query(cx, cz, r + 1)) resolve(circleVsShape(cx, cz, r, s));
                traffic.forEachBody((bx, bz, br) => {
                    resolve(circleVsShape(cx, cz, r, { type: 'circle', x: bx, z: bz, r: br }));
                });
            }
            if (!hit) break;
        }
        if (impact > 2) this.shake = Math.min(1, this.shake + impact / 25);
    }

    _updateCamera(dt) {
        const speedFrac = Math.min(1, Math.abs(this.forwardSpeed) / this.maxSpeed);
        const close = this.camMode === 1;
        const dist = (close ? 9 : 15) + speedFrac * (close ? 2 : 7);
        const height = (close ? 3.6 : 6) + speedFrac * 1.5;

        // Camera heading lags the car a little; when reversing it stays behind
        let dh = this.h - this._camHeading;
        dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        this._camHeading += dh * Math.min(1, dt * 5);
        if (!this._camInit) this._camHeading = this.h;

        const ch = this._camHeading;
        const ideal = this._tmp.set(this.x - Math.sin(ch) * dist, height, this.z - Math.cos(ch) * dist);
        const look = this._tmp2.set(this.x + Math.sin(this.h) * 10, 2.2, this.z + Math.cos(this.h) * 10);

        if (!this._camInit) {
            this._camPos.copy(ideal);
            this._camLook.copy(look);
            this._camInit = true;
        } else {
            const f = 1 - Math.exp(-8 * dt);
            this._camPos.lerp(ideal, f);
            this._camLook.lerp(look, 1 - Math.exp(-12 * dt));
        }

        this.camera.position.copy(this._camPos);
        if (this.shake > 0.01) {
            const s = this.shake * 0.6;
            this.camera.position.x += (Math.random() - 0.5) * s;
            this.camera.position.y += (Math.random() - 0.5) * s;
            this.shake *= Math.exp(-6 * dt);
        }
        this.camera.lookAt(this._camLook);

        const fov = this._baseFov + speedFrac * 16;
        if (Math.abs(this.camera.fov - fov) > 0.05) {
            this.camera.fov = fov;
            this.camera.updateProjectionMatrix();
        }
    }

    dispose() {
        if (this.active) {
            this.onExit = null;
            this.exit();
        }
    }
}
