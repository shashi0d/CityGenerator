import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * PedestrianSystem — people walking the sidewalk network of the streamed grid.
 *
 *  - Walk at a real pace (~1.4 m/s ± 15%), with the walk cycle's playback rate
 *    matched to movement so feet don't skate.
 *  - Stay on sidewalks; cross only on the crosswalks, only on a walk signal
 *    with enough time left to finish.
 *  - Step aside when the player's car comes at them.
 *  - Recycled near the focus when they wander out of range; far walkers skip
 *    animation updates.
 */
export class PedestrianSystem {
    /**
     * @param {THREE.Scene} scene
     * @param {import('./WorldLayout.js').WorldLayout} layout
     * @param {import('./ChunkStreamer.js').ChunkStreamer} streamer
     * @param {import('../core/AssetManager.js').AssetManager} am
     */
    constructor(scene, layout, streamer, am, opts) {
        this.scene = scene;
        this.layout = layout;
        this.streamer = streamer;
        this.am = am;
        this.count = opts.count ?? 40;
        this.speed = opts.speed;        // units/s
        this.radius = opts.radius;
        this.animRadius = opts.animRadius ?? 120;
        this.visibleRadius = opts.visibleRadius ?? 150;
        this.shadowRadius = opts.shadowRadius ?? 60;
        this.rand = Math.random;
        this.time = 0;
        this.peds = [];
        /** Positions for other systems (traffic yields to these). */
        this.positions = [];
    }

    init(fx, fz) {
        const ch = this.am.character;
        if (!ch) return;
        for (let k = 0; k < this.count; k++) {
            const mesh = SkeletonUtils.clone(ch.object);
            const mixer = new THREE.AnimationMixer(mesh);
            const speed = this.speed * (0.85 + this.rand() * 0.3);
            if (ch.clip) {
                const action = mixer.clipAction(ch.clip);
                action.timeScale = speed / ch.walkSpeed;
                action.time = this.rand() * ch.clip.duration;
                action.play();
            }
            this.scene.add(mesh);
            const ped = {
                mesh, mixer, speed,
                pts: [], k: 0,           // current polyline and target index
                corner: null,            // [i,j,c] we're heading to
                lastCorner: null,
                waiting: null,           // pending crossing edge
                pos: { x: 0, z: 0 },
                active: false,
                lod: -1,
            };
            this.peds.push(ped);
            this.positions.push(ped.pos);
            this._spawn(ped, fx, fz, 0);
        }
    }

    _spawn(ped, fx, fz, minDist) {
        const L = this.layout;
        for (let attempt = 0; attempt < 20; attempt++) {
            const ang = this.rand() * Math.PI * 2;
            const dist = minDist + this.rand() * (this.radius - minDist);
            const { i, j } = L.nearestNode(fx + Math.cos(ang) * dist, fz + Math.sin(ang) * dist);
            if (!this.streamer.isNodeLoaded(i, j)) continue;
            const c = Math.floor(this.rand() * 4);
            const edges = L.cornerEdges(i, j, c).filter(e => !e.cross && this._edgeLoaded(e));
            if (!edges.length) continue;
            const e = edges[Math.floor(this.rand() * edges.length)];
            const a = L.cornerPos(i, j, c), b = L.cornerPos(...e.to);
            const t = this.rand();
            const start = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
            if (Math.hypot(start.x - fx, start.z - fz) < minDist) continue;
            ped.pts = [start, b];
            ped.k = 1;
            ped.corner = e.to;
            ped.lastCorner = [i, j, c];
            ped.waiting = null;
            ped.mesh.position.set(start.x, L.surfaceY(start.x, start.z), start.z);
            ped.lod = -1;
            ped.active = true;
            this._face(ped, b, 1);
            return;
        }
        ped.active = false;
        ped.mesh.visible = false;
        ped.pos.x = ped.pos.z = 1e9;
    }

    _edgeLoaded(e) {
        return this.streamer.isNodeLoaded(e.to[0], e.to[1]);
    }

    /** At a corner: choose the next edge (no immediate backtrack). */
    _nextEdge(ped) {
        const L = this.layout;
        const [i, j, c] = ped.corner;
        let edges = L.cornerEdges(i, j, c).filter(e => this._edgeLoaded(e));
        const back = ped.lastCorner;
        const fwd = edges.filter(e => !(back && e.to[0] === back[0] && e.to[1] === back[1] && e.to[2] === back[2]));
        if (fwd.length) edges = fwd;
        if (!edges.length) return null;
        return edges[Math.floor(this.rand() * edges.length)];
    }

    _startEdge(ped, e) {
        const L = this.layout;
        ped.pts = [ped.mesh.position.clone(), ...e.via, L.cornerPos(...e.to)];
        ped.k = 1;
        ped.lastCorner = ped.corner;
        ped.corner = e.to;
        ped.waiting = null;
    }

    _face(ped, target, f) {
        const p = ped.mesh.position;
        const want = Math.atan2(target.x - p.x, target.z - p.z);
        let d = want - ped.mesh.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        ped.mesh.rotation.y += d * Math.min(1, f);
    }

    /**
     * @param {number} dt
     * @param {number} fx focus x
     * @param {number} fz focus z
     * @param {{x:number,z:number,r:number,vx:number,vz:number}|null} car  player car
     * @param {THREE.Vector3} camPos for animation LOD
     */
    update(dt, fx, fz, car, camPos) {
        dt = Math.min(dt, 0.1);
        this.time += dt;
        const L = this.layout;

        for (const ped of this.peds) {
            if (!ped.active) {
                if (this.rand() < 0.05) this._spawn(ped, fx, fz, 60);
                continue;
            }
            const pos = ped.mesh.position;
            if (Math.hypot(pos.x - fx, pos.z - fz) > this.radius + 30) {
                this._spawn(ped, fx, fz, 60);
                continue;
            }

            let moving = true;
            if (ped.waiting) {
                const e = ped.waiting;
                const crossLen = 2 * L.sidewalk + 2 * (L.crosswalk - L.sidewalk);
                const sig = L.armClosed(e.to[0], e.to[1], e.arm)
                    ? { state: 'free' }
                    : L.signal(e.to[0], e.to[1], e.cross, this.time);
                // Look before stepping off, lights or not: turning cars cross
                // the crosswalk on the pedestrians' green too
                const clear = !this.traffic || this.traffic.crossingClear(e.via[0], e.via[e.via.length - 1]);
                if (sig.state === 'free') this._startEdge(ped, e);  // plaza: no traffic
                else if (sig.state === 'none' && clear) this._startEdge(ped, e);
                else if (sig.state === 'green' && clear && sig.left > (crossLen / ped.speed) * 0.6) {
                    // Start only with most of the green left; cars wait for
                    // anyone still on the crossing when it changes.
                    this._startEdge(ped, e);
                } else moving = false;
            }

            // Never walk into a car (e.g. one stopped across the crosswalk
            // mid-turn): hold until it has moved on
            if (moving && this.traffic && ped.pts[ped.k]) {
                const tgt = ped.pts[ped.k];
                const d = Math.hypot(tgt.x - pos.x, tgt.z - pos.z) || 1;
                const ahead = Math.min(1.2, d);
                if (this.traffic.bodyAt(pos.x + ((tgt.x - pos.x) / d) * ahead, pos.z + ((tgt.z - pos.z) / d) * ahead, 0.5)) moving = false;
            }

            if (moving) {
                let step = ped.speed * dt;
                while (step > 0) {
                    const target = ped.pts[ped.k];
                    const dx = target.x - pos.x, dz = target.z - pos.z;
                    const dist = Math.hypot(dx, dz);
                    if (dist <= step) {
                        pos.x = target.x; pos.z = target.z;
                        step -= dist;
                        if (ped.k < ped.pts.length - 1) { ped.k++; continue; }
                        // Reached a corner
                        const e = this._nextEdge(ped);
                        if (!e) { this._spawn(ped, fx, fz, 60); break; }
                        if (e.cross) { ped.waiting = e; break; }
                        this._startEdge(ped, e);
                    } else {
                        pos.x += (dx / dist) * step;
                        pos.z += (dz / dist) * step;
                        step = 0;
                    }
                }
                if (ped.active) this._face(ped, ped.pts[ped.k], dt * 10);
            } else if (ped.waiting) {
                // Face across the road while waiting
                this._face(ped, ped.waiting.via[1] || ped.waiting.via[0], dt * 6);
            }

            // Get out of the way of the player's car
            if (car) {
                // Car as an oriented box (heading h, half length hl, half width hw);
                // pedestrians inside its padded footprint hop out sideways.
                const fx_ = Math.sin(car.h), fz_ = Math.cos(car.h);
                const dx = pos.x - car.x, dz = pos.z - car.z;
                const along = dx * fx_ + dz * fz_;
                const side = dx * fz_ - dz * fx_;
                const pad = 0.9;
                if (Math.abs(along) < car.hl + pad && Math.abs(side) < car.hw + pad) {
                    const push = (car.hw + pad) * (side >= 0 ? 1 : -1) - side;
                    pos.x += fz_ * push;
                    pos.z += -fx_ * push;
                }
            }

            pos.y = L.surfaceY(pos.x, pos.z);
            ped.pos.x = pos.x;
            ped.pos.z = pos.z;
            // On the carriageway (crosswalk) rather than the raised sidewalk
            ped.pos.onRoad = pos.y < (L.roadY + L.sidewalkY) / 2;

            // LOD: far walkers are hidden (fog covers them anyway), mid-range
            // ones skip shadows; only near ones animate.
            const d2 = camPos ? camPos.distanceToSquared(pos) : 0;
            const lod = d2 < this.shadowRadius ** 2 ? 0 : d2 < this.visibleRadius ** 2 ? 1 : 2;
            if (lod !== ped.lod) {
                ped.lod = lod;
                ped.mesh.visible = lod < 2;
                ped.mesh.traverse(c => { if (c.isMesh) c.castShadow = lod === 0; });
            }
            // Waiting walkers hold their pose (update(0) still applies it, so a
            // ped that was never animated doesn't show the bind/T-pose)
            if (lod < 2 && d2 < this.animRadius ** 2) ped.mixer.update(moving ? dt : 0);
            else if (lod < 2 && !ped.posed) ped.mixer.update(0);
            ped.posed = true;
        }
    }

    get activeCount() {
        return this.peds.filter(p => p.active).length;
    }

    dispose() {
        for (const ped of this.peds) {
            ped.mixer.stopAllAction();
            ped.mixer.uncacheRoot(ped.mesh);
            this.scene.remove(ped.mesh);
        }
        this.peds.length = 0;
        this.positions.length = 0;
    }
}
