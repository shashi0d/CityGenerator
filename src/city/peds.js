/**
 * Pedestrians — people walking the sidewalk graph.
 *
 * Every road tile has a node on each of its four sidewalk corners. Corners
 * are linked
 *   - along a closed side (plain sidewalk),
 *   - across an open side of a junction (its zebra),
 *   - across the middle of a mid-block zebra tile,
 *   - to the matching corner of the next tile where the road continues.
 * People walk node to node, turning at random but not back the way they came
 * unless it's a dead end.
 *
 * Crossing: they step onto a zebra only when no car holds or is about to
 * drive over it (lights: when the arm's traffic has red and there is time
 * to get across). While they're on it, cars may not reserve a movement
 * over it (Traffic asks crosswalkBusy / crossingBusy). They never step into
 * a car's body.
 */
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { DIRS, opposite } from './plan.js';
import { mulberry32 } from './random.js';

// Corner c of a tile: 0 NE, 1 SE, 2 SW, 3 NW. Side d has corners d and d+1.
const CORNER = [[1, -1], [1, 1], [-1, 1], [-1, -1]];
const MIRROR_X = [3, 2, 1, 0];   // across an E/W side
const MIRROR_Z = [1, 0, 3, 2];   // across a N/S side

export class Pedestrians {
    /**
     * @param {import('./traffic.js').Traffic} traffic
     * @param {object} [character]  { object, clip, walkSpeed } from AssetManager, or null (headless)
     */
    constructor(scene, plan, traffic, streamer, kit, character, opts = {}) {
        this.scene = scene;
        this.plan = plan;
        this.traffic = traffic;
        this.streamer = streamer;
        this.kit = kit;
        this.character = character;
        this.T = kit.tile;
        this.walkLine = (kit.road.curb + kit.tile / 2) / 2;       // middle of the sidewalk
        this.roadY = kit.road.roadY;
        this.sidewalkY = kit.road.sidewalkY;
        this.count = opts.count ?? 40;
        this.radius = opts.radius ?? 150;
        this.rand = mulberry32(opts.seed ?? 777);
        this.people = [];
        this.crossing = new Map();     // 'tx,tz|arm' -> count (people on that zebra)
        this.animRadius = opts.animRadius ?? 90;
        traffic.peds = this;
        this.stats = { crossings: 0 };
    }

    // ------------------------------------------------------------ the graph

    _tile(tx, tz) {
        return this.traffic.tile(tx, tz);
    }

    /** Does tile have walkable corners? (roundabouts don't) */
    _walkable(t) {
        return t.road && t.kind !== 'roundabout';
    }

    pos(node) {
        const [tx, tz, c] = node;
        const o = this.walkLine;
        if (c >= 4) {
            // mid-zebra nodes: 4 = on side (dir) n, encoded as 4 + side
            const d = c - 4;
            return { x: tx * this.T + DIRS[d][0] * o, z: tz * this.T + DIRS[d][1] * o };
        }
        return { x: tx * this.T + CORNER[c][0] * o, z: tz * this.T + CORNER[c][1] * o };
    }

    /** Edges out of a node: [{ to, kind: 'walk' | 'zebra', tile, arm }] */
    edges(node) {
        const [tx, tz, c] = node;
        const t = this._tile(tx, tz);
        const out = [];
        if (!this._walkable(t) || t.tx !== tx || t.tz !== tz) return out;
        const mid = t.crossing;
        const sides = c >= 4 ? [] : [c, (c + 3) & 3];    // the two sides this corner touches
        for (const d of sides) {
            const other = d === c ? (c + 1) & 3 : (c + 3) & 3;   // the other corner on side d
            const open = (t.mask >> d) & 1;
            if (!open) {
                if (mid && (d === 1 || d === 3 ? t.mask === 5 : t.mask === 10)) {
                    // Closed side of a zebra tile: go via the mid node
                    out.push({ to: [tx, tz, 4 + d], kind: 'walk' });
                } else {
                    out.push({ to: [tx, tz, other], kind: 'walk' });
                }
            } else if (t.junction) {
                out.push({ to: [tx, tz, other], kind: 'zebra', tile: t, arm: d });
            } else {
                // Road continues: walk on to the next tile's matching corner
                const n = this.plan.tile(tx + DIRS[d][0], tz + DIRS[d][1]);
                if (this._walkable(n) && n.kind !== 'roundabout-part') {
                    const mc = d === 0 || d === 2 ? MIRROR_X[c] : MIRROR_Z[c];
                    out.push({ to: [n.tx, n.tz, mc], kind: 'walk' });
                }
            }
        }
        if (c >= 4) {
            // Mid node on side d of a zebra tile: back to either corner, or across
            const d = c - 4;
            out.push({ to: [tx, tz, d], kind: 'walk' }, { to: [tx, tz, (d + 1) & 3], kind: 'walk' });
            out.push({ to: [tx, tz, 4 + opposite(d)], kind: 'zebra', tile: t, arm: -1 });
        }
        return out;
    }

    // -------------------------------------------------- traffic interface

    _ckey(t, arm) { return t.tx + ',' + t.tz + '|' + arm; }

    crosswalkBusy(t, arm) {
        return (this.crossing.get(this._ckey(t, arm)) ?? 0) > 0;
    }

    crossingBusy(t) {
        return (this.crossing.get(this._ckey(t, -1)) ?? 0) > 0;
    }

    /** May someone step onto zebra edge e now? */
    _mayCross(e, speed) {
        const tr = this.traffic, t = e.tile;
        if (e.arm === -1) {
            // Mid-block zebra: nobody in or committed to the tile, nobody close
            if (tr.occupancy.get(tr.key(t))?.size) return false;
            if (tr.junctions.get(tr.key(t))?.size) return false;
            for (const d of [0, 1, 2, 3]) if ((t.mask >> d) & 1 && tr.approaching(t, d, 25)) return false;
            return !tr.waitingFor(t, -1);
        }
        if (tr.usesSide(t, e.arm)) return false;
        if (t.control === 'signal') {
            const sig = tr.signal(t, tr.axisOf(e.arm));
            const width = 2 * this.walkLine;
            return sig.state === 'red' && sig.left > width / speed + 1.5;
        }
        return !tr.approaching(t, e.arm, 22) && !tr.waitingFor(t, e.arm);
    }

    // ------------------------------------------------------------- people

    init(x, z) {
        for (let n = 0; n < this.count * 4 && this.people.length < this.count; n++) this._spawn(x, z);
    }

    _spawn(fx, fz) {
        const chunks = [...this.streamer.loaded.values()];
        if (!chunks.length) return null;
        const c = chunks[Math.floor(this.rand() * chunks.length)];
        const tiles = c.tiles.filter(t => this._walkable(t));
        if (!tiles.length) return null;
        const t = tiles[Math.floor(this.rand() * tiles.length)];
        const node = [t.tx, t.tz, Math.floor(this.rand() * 4)];
        const p = this.pos(node);
        if (Math.hypot(p.x - fx, p.z - fz) > this.radius) return null;
        if (!this.edges(node).length) return null;
        if (this.traffic.bodyAt(p.x, p.z, 1)) return null;
        const speed = 1.15 + this.rand() * 0.45;
        const ped = { node, prev: null, edge: null, from: p, x: p.x, z: p.z, y: this.sidewalkY, h: 0, speed, moving: false, onRoad: false, mesh: null, mixer: null };
        this._choose(ped);
        if (this.character && this.scene) this._makeMesh(ped);
        this.people.push(ped);
        return ped;
    }

    _makeMesh(ped) {
        const ch = this.character;
        const mesh = SkeletonUtils.clone(ch.object);
        mesh.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
        const mixer = new THREE.AnimationMixer(mesh);
        if (ch.clip) {
            const action = mixer.clipAction(ch.clip);
            action.timeScale = ped.speed / ch.walkSpeed;
            action.time = this.rand() * ch.clip.duration;
            action.play();
        }
        mixer.update(0);
        this.scene.add(mesh);
        ped.mesh = mesh;
        ped.mixer = mixer;
    }

    _choose(ped) {
        const opts = this.edges(ped.node);
        const back = opts.filter(e => ped.prev && sameNode(e.to, ped.prev));
        let pool = opts.filter(e => !back.includes(e));
        if (!pool.length) pool = opts;
        // Prefer staying on the sidewalk; cross now and then
        const walk = pool.filter(e => e.kind === 'walk');
        const zebra = pool.filter(e => e.kind === 'zebra');
        let e;
        if (zebra.length && (!walk.length || this.rand() < 0.35)) e = zebra[Math.floor(this.rand() * zebra.length)];
        else e = walk[Math.floor(this.rand() * walk.length)] || pool[0];
        ped.edge = e || null;
        ped.from = this.pos(ped.node);
        ped.target = e ? this.pos(e.to) : ped.from;
        ped.waiting = !!e && e.kind === 'zebra';
    }

    _release(ped) {
        if (ped.onZebra) {
            const k = ped.onZebra;
            const n = (this.crossing.get(k) ?? 1) - 1;
            if (n > 0) this.crossing.set(k, n); else this.crossing.delete(k);
            ped.onZebra = null;
        }
    }

    _despawn(ped) {
        this._release(ped);
        if (ped.mesh) {
            this.scene.remove(ped.mesh);
            ped.mixer.stopAllAction();
            ped.mixer.uncacheRoot(ped.mesh);
        }
        this.people.splice(this.people.indexOf(ped), 1);
    }

    update(dt, fx, fz, camera) {
        dt = Math.min(dt, 0.1);
        for (const ped of [...this.people]) {
            if (Math.hypot(ped.x - fx, ped.z - fz) > this.radius * 1.2) { this._despawn(ped); continue; }
            this._walk(ped, dt);
            if (ped.mesh) this._render(ped, dt, camera);
        }
        for (let n = 0; this.people.length < this.count && n < 3; n++) this._spawn(fx, fz);
    }

    _walk(ped, dt) {
        const e = ped.edge;
        ped.moving = false;
        if (!e) { this._choose(ped); return; }
        if (ped.waiting) {
            if (!this._mayCross(e, ped.speed)) return;
            ped.waiting = false;
            ped.onZebra = this._ckey(e.tile, e.arm);
            this.crossing.set(ped.onZebra, (this.crossing.get(ped.onZebra) ?? 0) + 1);
            this.stats.crossings++;
        }
        const dx = ped.target.x - ped.x, dz = ped.target.z - ped.z;
        const d = Math.hypot(dx, dz);
        const step = ped.speed * dt;
        if (d > 1e-6) {
            const nx = ped.x + dx / d * Math.min(step, d), nz = ped.z + dz / d * Math.min(step, d);
            // Never into a car
            const px = ped.x + dx / d * Math.min(0.9, d), pz = ped.z + dz / d * Math.min(0.9, d);
            if (this.traffic.bodyAt(px, pz, 0.35)) return;
            ped.x = nx; ped.z = nz;
            ped.h = Math.atan2(dx, dz);
            ped.moving = true;
        }
        ped.onRoad = !!ped.onZebra && d > 0.6 && Math.hypot(ped.x - ped.from.x, ped.z - ped.from.z) > 0.6;
        ped.y = ped.onRoad ? this.roadY : this.sidewalkY;
        if (d <= step) {
            this._release(ped);
            ped.prev = ped.node;
            ped.node = e.to;
            ped.onRoad = false;
            this._choose(ped);
        }
    }

    _render(ped, dt, camera) {
        const m = ped.mesh;
        m.position.set(ped.x, ped.y, ped.z);
        let d = ped.h - m.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        m.rotation.y += d * Math.min(1, dt * 10);
        const far = camera ? camera.position.distanceTo(m.position) : 0;
        m.visible = far < this.radius * 1.1;
        if (far < this.animRadius) ped.mixer.update(ped.moving ? dt : 0);
    }

    get activeCount() { return this.people.length; }

    /** Positions for others (traffic tests, debugging). */
    get positions() {
        return this.people.map(p => ({ x: p.x, z: p.z, onRoad: p.onRoad }));
    }

    dispose() {
        for (const p of [...this.people]) this._despawn(p);
    }
}

function sameNode(a, b) {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}
