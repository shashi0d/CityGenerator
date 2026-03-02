/**
 * CameraController — smooth interpolated camera for story playback.
 *
 * Supports all story camera modes:
 *   aerial · chase · cinematic · locked · interior · interiorFollow
 *   pull_back · zoom_to_target
 *
 * Call update(delta) every frame.  All transitions are simple lerp-based.
 */

import * as THREE from 'three';

export class CameraController {

    /** @param {THREE.PerspectiveCamera} camera */
    constructor(camera) {
        this.camera = camera;
        this.mode   = 'aerial';

        /* ── Target state (lerp destination) ─────────────────────────── */
        this._tPos    = new THREE.Vector3(0, 120, 150);
        this._tLookAt = new THREE.Vector3(0,   0,   0);
        this._tFov    = 60;

        /* ── Current state (what's actually set on the camera) ────────── */
        this._cPos    = new THREE.Vector3(0, 120, 150);
        this._cLookAt = new THREE.Vector3(0,   0,   0);

        /* ── Lerp alpha (fraction per 60-fps-equivalent frame) ─────────── */
        this._alpha = 0.04;

        /* ── Orbit ──────────────────────────────────────────────────────── */
        this._orbiting     = false;
        this._orbitAngle   = 0;
        this._orbitSpeed   = 0.004;
        this._orbitRadius  = 150;
        this._orbitHeight  = 90;
        this._orbitCenter  = new THREE.Vector3(0, 0, 0);

        /* ── Chase / interior-follow target ─────────────────────────────── */
        this._chaseTarget   = null;   // THREE.Object3D
        this._chaseDist     = 15;
        this._chaseHeight   = 7;

        /* ── Pull-back accumulator ──────────────────────────────────────── */
        this._pullVelocity  = new THREE.Vector3(0, 5, 3);

        /* ── Zoom-to-screen completion ──────────────────────────────────── */
        this._zoomTarget    = null;   // THREE.Vector3 — world pos of screen
        this._onZoomDone    = null;   // callback fired once camera is close enough
        this._zoomDoneFired = false;

        /* ── Interior look-around (first-person pointer drag) ──────────── */
        this._lookYaw   = 0;
        this._lookPitch = 0;

        /* ── Reusable temp vectors ──────────────────────────────────────── */
        this._v3 = new THREE.Vector3();
    }

    /* ─────────────────────────────────────────────────────────────────────
       Mode setters
    ───────────────────────────────────────────────────────────────────── */

    aerial(cfg = {}) {
        this.mode            = 'aerial';
        this._orbiting       = cfg.orbit === true; // default OFF
        this._orbitSpeed     = cfg.orbitSpeed  || 0.015;
        this._orbitRadius    = cfg.distance    || 160;
        this._orbitHeight    = cfg.height      || 120;
        if (cfg.orbitCenter) this._orbitCenter.copy(cfg.orbitCenter);
        if (cfg.fov !== undefined) this._tFov = cfg.fov;
        this._alpha = 0.025;

        /* If not orbiting, compute a fixed overhead-and-back position now */
        if (!this._orbiting) {
            const cx = this._orbitCenter.x;
            const cy = this._orbitCenter.y;
            const cz = this._orbitCenter.z;
            this._tPos.set(cx, cy + this._orbitHeight, cz + this._orbitRadius * 0.5);
            this._tLookAt.set(cx, cy, cz);
        }
    }

    chase(target, cfg = {}) {
        this.mode          = 'chase';
        this._orbiting     = false;
        this._chaseTarget  = target;
        this._chaseDist    = cfg.distance || 15;
        this._chaseHeight  = cfg.height   || 7;
        if (cfg.fov !== undefined) this._tFov = cfg.fov;
        this._alpha        = 0.06;
    }

    cinematic(pos, lookAt, cfg = {}) {
        this.mode      = 'cinematic';
        this._orbiting = false;
        this._tPos.set(pos.x, pos.y, pos.z);
        this._tLookAt.set(lookAt.x, lookAt.y, lookAt.z);
        if (cfg.fov !== undefined) this._tFov = cfg.fov;
        this._alpha    = 0.03;
    }

    /**
     * Inside the pod while parked — camera at head height looking toward front screen.
     * @param {THREE.Vector3} podPos
     */
    interior(podPos, cfg = {}) {
        this.mode      = 'interior';
        this._orbiting = false;
        this._lookYaw   = 0;
        this._lookPitch = 0;
        /* Sit inside the pod, looking toward the front screen (−Z from pod center) */
        this._tPos.set(podPos.x,    podPos.y + 1.7,  podPos.z + 0.6);
        this._tLookAt.set(podPos.x, podPos.y + 1.5,  podPos.z - 2.5);
        this._tFov  = cfg.fov || 80;
        this._alpha = 0.06;  // faster snap into interior
    }

    /**
     * Apply a pointer-drag delta to rotate the interior first-person view.
     * Only active when mode === 'interior'.
     * @param {number} dx  pixels moved horizontally
     * @param {number} dy  pixels moved vertically
     */
    applyLookDelta(dx, dy) {
        if (this.mode !== 'interior') return;
        /* Y-axis only — accumulate yaw with full 360° wrap, ignore pitch */
        this._lookYaw = (this._lookYaw + dx * 0.004 + Math.PI * 4) % (Math.PI * 2);
        /* dy intentionally ignored */
    }

    /**
     * Interior camera that follows the pod mesh as it drives.
     * @param {THREE.Object3D} podMesh
     */
    interiorFollow(podMesh, cfg = {}) {
        this.mode         = 'interior_follow';
        this._orbiting    = false;
        this._chaseTarget = podMesh;
        this._tFov        = cfg.fov || 80;
        this._alpha       = 0.05;
    }

    pullBack() {
        this.mode      = 'pull_back';
        this._orbiting = false;
        this._alpha    = 0.02;
    }

    /**
     * Zoom smoothly toward an AV screen world position.
     * Fires onDone() once the camera has settled close to the target.
     * @param {THREE.Vector3} worldPos   screen world position
     * @param {{ fov?: number, onDone?: Function }} cfg
     */
    zoomToTarget(worldPos, cfg = {}) {
        this.mode           = 'zoom_to_target';
        this._orbiting      = false;
        this._zoomTarget    = worldPos.clone();
        this._onZoomDone    = cfg.onDone ?? null;
        this._zoomDoneFired = false;
        /* Position camera just in front of the screen, looking straight at it */
        this._tPos.set(worldPos.x,     worldPos.y + 0.1, worldPos.z + 2.2);
        this._tLookAt.set(worldPos.x,  worldPos.y,       worldPos.z);
        this._tFov     = cfg.fov || 32;
        this._alpha    = 0.04;
    }

    locked(pos, lookAt, cfg = {}) {
        this.mode      = 'locked';
        this._orbiting = false;
        this._tPos.set(pos.x, pos.y, pos.z);
        this._tLookAt.set(lookAt.x, lookAt.y, lookAt.z);
        if (cfg.fov !== undefined) this._tFov = cfg.fov;
        this._alpha    = 0.06;
    }

    /** Instant snap — used for 'cut' transitions. */
    snap(pos, lookAt, fov = 60) {
        this._cPos.set(pos.x,    pos.y,    pos.z);
        this._tPos.copy(this._cPos);
        this._cLookAt.set(lookAt.x, lookAt.y, lookAt.z);
        this._tLookAt.copy(this._cLookAt);
        this._tFov = fov;
        this.camera.fov = fov;
        this.camera.position.copy(this._cPos);
        this.camera.lookAt(this._cLookAt);
        this.camera.updateProjectionMatrix();
    }

    /** Call once after construction to sync current with camera position. */
    syncFromCamera() {
        this._cPos.copy(this.camera.position);
        this._tPos.copy(this._cPos);
    }

    /* ─────────────────────────────────────────────────────────────────────
       update(delta) — call every frame
    ───────────────────────────────────────────────────────────────────── */

    update(delta) {
        /* ── Aerial orbit ─────────────────────────────────────────────── */
        if (this._orbiting && this.mode === 'aerial') {
            this._orbitAngle += this._orbitSpeed * delta * 60;
            this._tPos.set(
                this._orbitCenter.x + Math.cos(this._orbitAngle) * this._orbitRadius,
                this._orbitCenter.y + this._orbitHeight,
                this._orbitCenter.z + Math.sin(this._orbitAngle) * this._orbitRadius,
            );
            this._tLookAt.copy(this._orbitCenter);
        }

        /* ── Chase — follow any mesh with userData.direction ─────────── */
        if (this.mode === 'chase' && this._chaseTarget) {
            const t   = this._chaseTarget;
            const dir = t.userData?.direction ?? this._v3.set(0, 0, -1);
            this._tPos.set(
                t.position.x - dir.x * this._chaseDist,
                t.position.y + this._chaseHeight,
                t.position.z - dir.z * this._chaseDist,
            );
            this._tLookAt.set(t.position.x, t.position.y + 1.2, t.position.z);
        }

        /* ── Interior follow — inside pod as it drives ────────────────── */
        if (this.mode === 'interior_follow' && this._chaseTarget) {
            const pod   = this._chaseTarget;
            const angle = pod.rotation.y;
            const fwdX  = -Math.sin(angle);
            const fwdZ  = -Math.cos(angle);
            /* Camera sits just behind pod center at head height, looking forward */
            this._tPos.set(
                pod.position.x - fwdX * 0.4,
                pod.position.y + 1.7,
                pod.position.z - fwdZ * 0.4,
            );
            this._tLookAt.set(
                pod.position.x + fwdX * 3,
                pod.position.y + 1.4,
                pod.position.z + fwdZ * 3,
            );
        }

        /* ── Pull-back — drift upward + backward ──────────────────────── */
        if (this.mode === 'pull_back') {
            this._tPos.addScaledVector(this._pullVelocity, delta);
            this._tLookAt.lerp(new THREE.Vector3(0, 0, 0), delta * 0.5);
        }

        /* ── Interior look-around — Y-axis rotation only (no pitch/tilt) ─ */
        if (this.mode === 'interior') {
            /* Rotate the forward vector around Y only */
            const fwd = new THREE.Vector3(0, 0, -1)
                .applyEuler(new THREE.Euler(0, this._lookYaw, 0, 'YXZ'));
            /* Keep lookAt at a constant, slightly-below-eye height so the
               camera always looks at screen level, not tilted up or down   */
            this._tLookAt.set(
                this._cPos.x + fwd.x * 3,
                this._cPos.y - 0.15,   // fixed slight downward gaze → screens always at frame
                this._cPos.z + fwd.z * 3,
            );
        }

        /* ── Lerp position & lookAt ───────────────────────────────────── */
        const a = Math.min(1, this._alpha * delta * 60);
        this._cPos.lerp(this._tPos, a);
        this._cLookAt.lerp(this._tLookAt, a);

        this.camera.position.copy(this._cPos);
        this.camera.lookAt(this._cLookAt);

        /* ── Lerp FOV ─────────────────────────────────────────────────── */
        const fovDiff = this._tFov - this.camera.fov;
        if (Math.abs(fovDiff) > 0.01) {
            this.camera.fov += fovDiff * a;
            this.camera.updateProjectionMatrix();
        }

        /* ── Zoom-to-target completion check ─────────────────────────── */
        if (
            this.mode === 'zoom_to_target' &&
            this._onZoomDone &&
            !this._zoomDoneFired
        ) {
            const distToTarget = this._cPos.distanceTo(this._tPos);
            const fovClose     = Math.abs(this.camera.fov - this._tFov) < 2;
            if (distToTarget < 1.5 && fovClose) {
                this._zoomDoneFired = true;
                this._onZoomDone();
            }
        }
    }
}
