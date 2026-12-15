import { hash2 } from './random.js';

/**
 * WorldLayout — the infinite, deterministic street grid.
 *
 * Road lines run along X (horizontal roads, constant z) and Z (vertical roads,
 * constant x). Spacing between consecutive lines varies per index, derived from
 * the seed, so the grid is irregular but identical every time it's rebuilt.
 *
 * Block (bx, bz) is the area between x-lines bx..bx+1 and z-lines bz..bz+1.
 * It "owns" the intersection at node (bx, bz), the horizontal road east of it
 * and the vertical road south of it, so blocks tile the plane with no overlap.
 *
 * Directions: 0 = E (+x), 1 = S (+z), 2 = W (-x), 3 = N (-z).
 */
export const DIRS = [
    { x: 1, z: 0 },
    { x: 0, z: 1 },
    { x: -1, z: 0 },
    { x: 0, z: -1 },
];

/** Right-hand vector of a direction (y-up, right-handed coordinates). */
export function rightOf(d) {
    const f = DIRS[d];
    return { x: -f.z, z: f.x };
}

/**
 * Road lines along one axis. Lines are grouped into districts of
 * `districtLines` consecutive lines; each district has a type (downtown,
 * midtown, residential...) that sets its block length range and how often an
 * arterial road comes along. District boundaries are always arterials, so
 * neighbourhoods are framed by main roads.
 */
class AxisLines {
    constructor(seed, salt, o) {
        this.seed = seed;
        this.salt = salt;
        this.base = o.base;          // junction size (units)
        this.segW = o.segW;          // straight tile length (units)
        this.mpu = o.mpu;
        this.scale = o.scale ?? 1;   // block-length multiplier for this axis
        this.D = Math.max(2, o.districtLines ?? 8);
        this.types = o.types;
        this.totalW = this.types.reduce((s, t) => s + (t.weight ?? 1), 0);
        this.pos = new Map([[0, 0]]);
        this.minI = 0;
        this.maxI = 0;
        this.districts = new Map();
        const avgM = this.types.reduce((s, t) => s + (t.weight ?? 1) * (t.blockMinM + t.blockMaxM) / 2, 0) / this.totalW;
        this.avgPitch = avgM * this.scale / this.mpu;
    }

    /** District containing line i: { k, start, type }. */
    district(i) {
        const k = Math.floor(i / this.D);
        let d = this.districts.get(k);
        if (!d) {
            let r = hash2(k, this.salt + 7, this.seed) * this.totalW;
            let type = this.types[this.types.length - 1];
            for (const t of this.types) {
                r -= t.weight ?? 1;
                if (r < 0) { type = t; break; }
            }
            d = { k, start: k * this.D, type };
            this.districts.set(k, d);
        }
        return d;
    }

    /** Is line i an arterial (main road)? */
    isArterial(i) {
        const d = this.district(i);
        return (i - d.start) % (d.type.arterialEvery ?? 4) === 0;
    }

    /** Number of straight road tiles between line i and i+1. */
    segments(i) {
        const t = this.district(i).type;
        const r = hash2(i, this.salt, this.seed);
        const meters = (t.blockMinM + r * (t.blockMaxM - t.blockMinM)) * this.scale;
        return Math.max(3, Math.round((meters / this.mpu - this.base) / this.segW));
    }

    pitch(i) {
        return this.base + this.segments(i) * this.segW;
    }

    /** World coordinate of road line i. */
    line(i) {
        while (i > this.maxI) {
            this.pos.set(this.maxI + 1, this.pos.get(this.maxI) + this.pitch(this.maxI));
            this.maxI++;
        }
        while (i < this.minI) {
            this.pos.set(this.minI - 1, this.pos.get(this.minI) - this.pitch(this.minI - 1));
            this.minI--;
        }
        return this.pos.get(i);
    }

    /** Largest i with line(i) <= v. */
    indexAt(v) {
        let i = Math.floor(v / this.avgPitch);
        while (this.line(i) > v) i--;
        while (this.line(i + 1) <= v) i++;
        return i;
    }
}

/** Used when info.json has no world.streets.districts. Lengths include the road. */
const DEFAULT_DISTRICTS = [
    { name: 'downtown', weight: 2, blockMinM: 65, blockMaxM: 90, arterialEvery: 3 },
    { name: 'midtown', weight: 3, blockMinM: 85, blockMaxM: 120, arterialEvery: 4 },
    { name: 'residential', weight: 3, blockMinM: 100, blockMaxM: 140, arterialEvery: 5 },
];

/**
 * Street dimensions used only if the road kit could not be measured (see
 * measureRoadKit). Units are world units.
 */
export const FALLBACK_KIT = {
    segW: 10, curb: 14.7, carriageHalf: 10.55, sidewalk: 12.6, lane: 5.3,
    half: 21, crosswalk: 15.7, crosswalkHalf: 2.7, roadY: 0.22, sidewalkY: 0.42,
};

export class WorldLayout {
    /**
     * @param {object} gen  info.json `generation` block
     * @param {object} [kit]  measured road-kit dimensions (measureRoadKit)
     */
    constructor(gen, kit = {}) {
        const w = gen.world || {};
        const k = { ...FALLBACK_KIT, ...kit };
        this.kit = k;
        this.seed = w.seed ?? 1337;
        this.mpu = w.metersPerUnit ?? 0.65;

        this.half = k.half;
        this.intersection = 2 * k.half;
        this.segW = k.segW;
        this.lane = k.lane;
        this.sidewalk = k.sidewalk;
        this.crosswalk = k.crosswalk;
        this.crosswalkHalf = k.crosswalkHalf;
        // Stop line (distance from the junction centre): just behind the
        // outer edge of the zebra band, so waiting cars leave it clear
        this.stopLine = k.crosswalk + k.crosswalkHalf + 1;
        this.curb = k.curb;
        this.carriageHalf = k.carriageHalf;
        this.roadY = k.roadY;
        this.sidewalkY = k.sidewalkY;
        // Building line: a setback (metres) behind the back of the sidewalk
        this.facade = this.curb + (w.facadeSetbackMeters ?? 1.8) / this.mpu;

        const sig = w.signals || {};
        this.green = sig.greenSeconds ?? 18;
        this.yellow = sig.yellowSeconds ?? 3;
        this.allRed = sig.allRedSeconds ?? 2;   // junction clears between phases
        this.phase = this.green + this.yellow + this.allRed;
        this.cycle = 2 * this.phase;

        // Street pattern: districts of different density, rectangular blocks
        // (one axis longer), arterial/local road hierarchy
        const st = w.streets || {};
        const types = st.districts?.length ? st.districts : DEFAULT_DISTRICTS;
        const axis = (scale) => ({
            base: this.intersection, segW: this.segW, mpu: this.mpu,
            scale, districtLines: st.districtLines ?? 8, types,
        });
        this.xs = new AxisLines(this.seed, 101, axis(st.longAxisScale ?? 1.6));  // spacing of N-S roads
        this.zs = new AxisLines(this.seed, 202, axis(1));                          // spacing of E-W roads
        this.signalChance = st.signalChanceArterialLocal ?? 0.35;
        const kmh = st.speedKmh || {};
        this.speeds = {
            arterial: (kmh.arterial ?? 50) / 3.6 / this.mpu,
            local: (kmh.local ?? 30) / 3.6 / this.mpu,
        };
        this.controls = new Map();
        this.closeChance = st.closedLocalSegmentChance ?? 0.07;
        this.closed = new Map();
    }

    // ─── Closed streets (pedestrian plazas) ─────────────────────────────
    // A segment is the road between two neighbouring nodes: axis 'x' runs
    // from (i,j) to (i+1,j), axis 'z' from (i,j) to (i,j+1). Some local
    // segments are closed to traffic; a node never loses more than one arm,
    // so the street network stays connected and junctions become T's.
    _closeScore(i, j, axis) {
        const local = axis === 'x' ? !this.zs.isArterial(j) : !this.xs.isArterial(i);
        if (!local) return Infinity;
        const h = hash2(2 * i + (axis === 'x' ? 0 : 1), j, this.seed ^ 0xc105e);
        return h < this.closeChance ? h : Infinity;
    }

    segmentClosed(i, j, axis) {
        const key = axis + i + ',' + j;
        let c = this.closed.get(key);
        if (c === undefined) {
            const me = this._closeScore(i, j, axis);
            c = me !== Infinity;
            if (c) {
                // Lowest score wins among candidates sharing an endpoint
                const ends = axis === 'x' ? [[i, j], [i + 1, j]] : [[i, j], [i, j + 1]];
                outer: for (const [a, b] of ends) {
                    for (const [ax, si, sj] of [['x', a, b], ['x', a - 1, b], ['z', a, b], ['z', a, b - 1]]) {
                        if (ax === axis && si === i && sj === j) continue;
                        if (this._closeScore(si, sj, ax) < me) { c = false; break outer; }
                    }
                }
            }
            if (this.closed.size > 40000) this.closed.clear();
            this.closed.set(key, c);
        }
        return c;
    }

    /** Is the arm of node (i,j) in direction d closed to traffic? */
    armClosed(i, j, d) {
        if (d === 0) return this.segmentClosed(i, j, 'x');
        if (d === 2) return this.segmentClosed(i - 1, j, 'x');
        if (d === 1) return this.segmentClosed(i, j, 'z');
        return this.segmentClosed(i, j - 1, 'z');
    }

    /** Is (x,z) on the carriageway of a closed segment? */
    onClosedRoad(x, z) {
        const i = this.xs.indexAt(x), j = this.zs.indexAt(z);
        const ni = this.nearestLine(this.xs, x), nj = this.nearestLine(this.zs, z);
        const dx = Math.abs(x - this.lineX(ni)), dz = Math.abs(z - this.lineZ(nj));
        if (dz < this.curb && dx > this.half) return this.segmentClosed(i, nj, 'x');
        if (dx < this.curb && dz > this.half) return this.segmentClosed(ni, j, 'z');
        return false;
    }

    // ─── Road hierarchy & junction control ──────────────────────────────
    /** Class of the road a car on direction d through node (i,j) is on. */
    roadClass(d, i, j) {
        const art = d % 2 === 0 ? this.zs.isArterial(j) : this.xs.isArterial(i);
        return art ? 'arterial' : 'local';
    }

    /** Class of the E-W road on line j / the N-S road on line i. */
    rowClass(j) { return this.zs.isArterial(j) ? 'arterial' : 'local'; }
    colClass(i) { return this.xs.isArterial(i) ? 'arterial' : 'local'; }

    /** Speed limit (units/s) for direction d through node (i,j). */
    speedLimit(d, i, j) {
        return this.speeds[this.roadClass(d, i, j)];
    }

    /**
     * How junction (i,j) is controlled:
     *  'signal'   — traffic lights (arterial × arterial, some arterial × local)
     *  'priority' — the local road stops and yields, the arterial runs through
     *  'allway'   — all-way stop (local × local)
     */
    control(i, j) {
        const key = i + ',' + j;
        let c = this.controls.get(key);
        if (c === undefined) {
            const a = this.xs.isArterial(i), b = this.zs.isArterial(j);
            if (a && b) c = 'signal';
            else if (a || b) c = hash2(i, j, this.seed ^ 0x51a1) < this.signalChance ? 'signal' : 'priority';
            else c = 'allway';
            if (this.controls.size > 20000) this.controls.clear();
            this.controls.set(key, c);
        }
        return c;
    }

    /** Must a car arriving at (i,j) heading d come to a full stop? */
    stopsAt(i, j, d) {
        const c = this.control(i, j);
        if (c === 'allway') return true;
        if (c === 'priority') return this.roadClass(d, i, j) === 'local';
        return false;
    }

    lineX(i) { return this.xs.line(i); }
    lineZ(j) { return this.zs.line(j); }

    /** Block containing a world point. */
    blockAt(x, z) {
        return { bx: this.xs.indexAt(x + this.half), bz: this.zs.indexAt(z + this.half) };
    }

    /** Footprint of block (bx,bz) including the intersection/roads it owns. */
    blockRect(bx, bz) {
        return {
            x0: this.lineX(bx) - this.half,
            x1: this.lineX(bx + 1) - this.half,
            z0: this.lineZ(bz) - this.half,
            z1: this.lineZ(bz + 1) - this.half,
        };
    }

    /**
     * Height of the walkable/drivable surface at a point: carriageway (incl.
     * junctions and crosswalks), or sidewalk/lot grade everywhere else.
     */
    surfaceY(x, z) {
        const dx = Math.abs(x - this.lineX(this.nearestLine(this.xs, x)));
        const dz = Math.abs(z - this.lineZ(this.nearestLine(this.zs, z)));
        if (dx < this.carriageHalf || dz < this.carriageHalf) return this.roadY;
        // Sidewalks and block lots share one grade
        return this.sidewalkY;
    }

    nearestLine(axis, v) {
        const i = axis.indexAt(v);
        return v - axis.line(i) > axis.line(i + 1) - v ? i + 1 : i;
    }

    nodePos(i, j) {
        return { x: this.lineX(i), z: this.lineZ(j) };
    }

    /** Node (intersection) nearest to a world point. */
    nearestNode(x, z) {
        let i = this.xs.indexAt(x);
        if (x - this.lineX(i) > this.lineX(i + 1) - x) i++;
        let j = this.zs.indexAt(z);
        if (z - this.lineZ(j) > this.lineZ(j + 1) - z) j++;
        return { i, j };
    }

    // ─── Traffic signals ────────────────────────────────────────────────
    /**
     * Signal state at node (i,j) for an axis ('x' = traffic moving E/W,
     * 'z' = traffic moving N/S). Returns { state, left } where left is the
     * seconds remaining in the current state.
     */
    signal(i, j, axis, t) {
        if (this.control(i, j) !== 'signal') return { state: 'none', left: Infinity };
        const offset = hash2(i, j, this.seed ^ 0x5eed) * this.cycle;
        let p = (t + offset) % this.cycle;
        if (axis === 'z') p = (p + this.phase) % this.cycle;
        if (p < this.green) return { state: 'green', left: this.green - p };
        if (p < this.green + this.yellow) return { state: 'yellow', left: this.green + this.yellow - p };
        return { state: 'red', left: this.cycle - p };
    }

    // ─── Vehicle lanes ──────────────────────────────────────────────────
    /** Straight lane from node (i,j) leaving in direction d, to the next node. */
    laneSegment(i, j, d) {
        const f = DIRS[d];
        const r = rightOf(d);
        const a = this.nodePos(i, j);
        const b = this.nodePos(i + f.x, j + f.z);
        const L = this.lane;
        const E = this.half;
        return {
            start: { x: a.x + f.x * E + r.x * L, z: a.z + f.z * E + r.z * L },
            end: { x: b.x - f.x * E + r.x * L, z: b.z - f.z * E + r.z * L },
            to: { i: i + f.x, j: j + f.z },
        };
    }

    /** Polyline through node (i,j) turning from direction d to d2. */
    turnPath(i, j, d, d2) {
        const n = this.nodePos(i, j);
        const f = DIRS[d], r = rightOf(d);
        const f2 = DIRS[d2], r2 = rightOf(d2);
        const L = this.lane, E = this.half;
        const p0 = { x: n.x - f.x * E + r.x * L, z: n.z - f.z * E + r.z * L };
        const p2 = { x: n.x + f2.x * E + r2.x * L, z: n.z + f2.z * E + r2.z * L };
        let c;
        if (d === d2) c = { x: (p0.x + p2.x) / 2, z: (p0.z + p2.z) / 2 };
        else if (f.x !== 0) c = { x: p2.x, z: p0.z };
        else c = { x: p0.x, z: p2.z };
        const pts = [];
        const N = d === d2 ? 2 : 10;
        for (let k = 0; k <= N; k++) {
            const t = k / N, u = 1 - t;
            pts.push({
                x: u * u * p0.x + 2 * u * t * c.x + t * t * p2.x,
                z: u * u * p0.z + 2 * u * t * c.z + t * t * p2.z,
            });
        }
        return pts;
    }

    // ─── Pedestrian network ─────────────────────────────────────────────
    // Corners of node (i,j): 0 = NW(-,-), 1 = NE(+,-), 2 = SE(+,+), 3 = SW(-,+)
    cornerPos(i, j, c) {
        const n = this.nodePos(i, j);
        const S = this.sidewalk;
        const sx = c === 1 || c === 2 ? 1 : -1;
        const sz = c === 2 || c === 3 ? 1 : -1;
        return { x: n.x + sx * S, z: n.z + sz * S };
    }

    /**
     * Walkable edges from a corner. Each edge: { to:[i,j,c], via:[points],
     * cross: null | 'x' | 'z' } — `cross` is the signal axis that must be green
     * for the crossing (peds walking along x cross with E/W traffic).
     */
    cornerEdges(i, j, c) {
        const n = this.nodePos(i, j);
        const S = this.sidewalk, K = this.crosswalk;
        const e = [];
        // `arm`: which arm of the junction the crossing goes over
        const cross = (to, pts, axis, arm) => e.push({ to: [i, j, to], via: pts, cross: axis, arm });
        switch (c) {
            case 0: // NW
                e.push({ to: [i - 1, j, 1], via: [], cross: null });
                e.push({ to: [i, j - 1, 3], via: [], cross: null });
                cross(1, [{ x: n.x - S, z: n.z - K }, { x: n.x + S, z: n.z - K }], 'x', 3);
                cross(3, [{ x: n.x - K, z: n.z - S }, { x: n.x - K, z: n.z + S }], 'z', 2);
                break;
            case 1: // NE
                e.push({ to: [i + 1, j, 0], via: [], cross: null });
                e.push({ to: [i, j - 1, 2], via: [], cross: null });
                cross(0, [{ x: n.x + S, z: n.z - K }, { x: n.x - S, z: n.z - K }], 'x', 3);
                cross(2, [{ x: n.x + K, z: n.z - S }, { x: n.x + K, z: n.z + S }], 'z', 0);
                break;
            case 2: // SE
                e.push({ to: [i + 1, j, 3], via: [], cross: null });
                e.push({ to: [i, j + 1, 1], via: [], cross: null });
                cross(3, [{ x: n.x + S, z: n.z + K }, { x: n.x - S, z: n.z + K }], 'x', 1);
                cross(1, [{ x: n.x + K, z: n.z + S }, { x: n.x + K, z: n.z - S }], 'z', 0);
                break;
            default: // SW
                e.push({ to: [i - 1, j, 2], via: [], cross: null });
                e.push({ to: [i, j + 1, 0], via: [], cross: null });
                cross(2, [{ x: n.x - S, z: n.z + K }, { x: n.x + S, z: n.z + K }], 'x', 1);
                cross(0, [{ x: n.x - K, z: n.z + S }, { x: n.x - K, z: n.z - S }], 'z', 2);
                break;
        }
        return e;
    }
}
