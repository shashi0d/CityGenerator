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

class AxisLines {
    constructor(seed, salt, baseSize, segWidth, segMin, segMax) {
        this.seed = seed;
        this.salt = salt;
        this.base = baseSize;
        this.segW = segWidth;
        this.segMin = segMin;
        this.segMax = segMax;
        this.pos = new Map([[0, 0]]);
        this.minI = 0;
        this.maxI = 0;
        this.avgPitch = baseSize + ((segMin + segMax) / 2) * segWidth;
    }

    /** Number of straight road segments between line i and i+1. */
    segments(i) {
        const r = hash2(i, this.salt, this.seed);
        return this.segMin + Math.floor(r * (this.segMax - this.segMin + 1));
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

export class WorldLayout {
    /**
     * @param {object} gen  info.json `generation` block
     */
    constructor(gen) {
        const w = gen.world || {};
        this.seed = w.seed ?? 1337;
        this.mpu = w.metersPerUnit ?? 0.65;

        this.intersection = gen.road?.intersectionSize ?? 42;
        this.half = this.intersection / 2;
        this.segW = gen.road?.segmentWidth ?? 10;
        const segMin = gen.segments?.min ?? 6;
        const segMax = gen.segments?.max ?? 8;

        this.lane = w.laneOffset ?? 6.4;
        this.sidewalk = w.sidewalkOffset ?? 12.2;
        this.crosswalk = w.crosswalkOffset ?? 15.7;
        this.curb = w.curbOffset ?? 14.7;
        this.facade = w.facadeOffset ?? 17.5;

        // Surface heights of the road kit (measured from the road tile at load
        // via measureSurfaces(); these are the fallbacks)
        this.roadY = w.roadSurfaceY ?? 0.22;
        this.sidewalkY = w.sidewalkSurfaceY ?? 0.42;
        this.carriageHalf = w.carriageHalfWidth ?? 10;

        const sig = w.signals || {};
        this.green = sig.greenSeconds ?? 18;
        this.yellow = sig.yellowSeconds ?? 3;
        this.allRed = sig.allRedSeconds ?? 2;   // junction clears between phases
        this.phase = this.green + this.yellow + this.allRed;
        this.cycle = 2 * this.phase;

        this.xs = new AxisLines(this.seed, 101, this.intersection, this.segW, segMin, segMax);
        this.zs = new AxisLines(this.seed, 202, this.intersection, this.segW, segMin, segMax);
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
     * junctions and crosswalks), raised sidewalk, or bare ground beyond it.
     */
    surfaceY(x, z) {
        const dx = Math.abs(x - this.lineX(this.nearestLine(this.xs, x)));
        const dz = Math.abs(z - this.lineZ(this.nearestLine(this.zs, z)));
        if (dx < this.carriageHalf || dz < this.carriageHalf) return this.roadY;
        if (dx < this.curb || dz < this.curb) return this.sidewalkY;
        return 0;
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
        const cross = (to, pts, axis) => e.push({ to: [i, j, to], via: pts, cross: axis });
        switch (c) {
            case 0: // NW
                e.push({ to: [i - 1, j, 1], via: [], cross: null });
                e.push({ to: [i, j - 1, 3], via: [], cross: null });
                cross(1, [{ x: n.x - S, z: n.z - K }, { x: n.x + S, z: n.z - K }], 'x');
                cross(3, [{ x: n.x - K, z: n.z - S }, { x: n.x - K, z: n.z + S }], 'z');
                break;
            case 1: // NE
                e.push({ to: [i + 1, j, 0], via: [], cross: null });
                e.push({ to: [i, j - 1, 2], via: [], cross: null });
                cross(0, [{ x: n.x + S, z: n.z - K }, { x: n.x - S, z: n.z - K }], 'x');
                cross(2, [{ x: n.x + K, z: n.z - S }, { x: n.x + K, z: n.z + S }], 'z');
                break;
            case 2: // SE
                e.push({ to: [i + 1, j, 3], via: [], cross: null });
                e.push({ to: [i, j + 1, 1], via: [], cross: null });
                cross(3, [{ x: n.x + S, z: n.z + K }, { x: n.x - S, z: n.z + K }], 'x');
                cross(1, [{ x: n.x + K, z: n.z + S }, { x: n.x + K, z: n.z - S }], 'z');
                break;
            default: // SW
                e.push({ to: [i - 1, j, 2], via: [], cross: null });
                e.push({ to: [i, j + 1, 0], via: [], cross: null });
                cross(2, [{ x: n.x - S, z: n.z + K }, { x: n.x + S, z: n.z + K }], 'x');
                cross(0, [{ x: n.x - K, z: n.z + S }, { x: n.x - K, z: n.z - S }], 'z');
                break;
        }
        return e;
    }
}
