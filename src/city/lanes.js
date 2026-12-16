/**
 * Lane geometry on road tiles.
 *
 * A movement is (tile, entry side a, exit side b): the car comes in through
 * side a and leaves through side b, driving on the right. Its path is a
 * polyline in tile-local metres (centre at 0,0):
 *   straight   a line
 *   turn       a quarter arc (cubic Bézier), tight to the right, wide left
 *   dead end   a U-turn around the turning circle
 *   roundabout counter-clockwise around the ring (right-hand traffic)
 *
 * Two movements through the same junction conflict when their paths come
 * closer than a car's width anywhere, or when they leave by the same side
 * (they would merge). Movements from the same side never conflict: those
 * cars follow each other. All of this comes from the measured kit.
 */
import { DIRS, opposite } from './plan.js';

const right = h => DIRS[(h + 1) & 3];

export class Lanes {
    constructor(kit) {
        this.kit = kit;
        this.T = kit.tile;
        this.lc = kit.road.laneCenter;
        this.ring = kit.road.ringOuter - kit.road.laneWidth / 2;
        this.clearance = kit.road.laneWidth * 0.85;   // closer than this = conflict
        this._paths = new Map();
        this._conflicts = new Map();
    }

    /** Half-size of a tile in metres (roundabouts span 3 tiles). */
    half(tile) {
        return (tile.size || 1) * this.T / 2;
    }

    /** Path for movement a -> b through `tile` (cached per shape), tile-local. */
    path(tile, a, b) {
        const key = (tile.kind === 'roundabout' ? 'R' : 'S') + a + b;
        let p = this._paths.get(key);
        if (!p) {
            p = tile.kind === 'roundabout' ? this._ringPath(a, b) : this._tilePath(a, b);
            this._paths.set(key, p);
        }
        return p;
    }

    _endpoints(half, a, b) {
        const hin = opposite(a);
        const [ax, az] = DIRS[a], [rx, rz] = right(hin);
        const [bx, bz] = DIRS[b], [qx, qz] = right(b);
        return {
            p0: [ax * half + rx * this.lc, az * half + rz * this.lc],
            p3: [bx * half + qx * this.lc, bz * half + qz * this.lc],
            hin, hout: b,
        };
    }

    _tilePath(a, b) {
        const half = this.T / 2;
        const { p0, p3, hin, hout } = this._endpoints(half, a, b);
        const [fx, fz] = DIRS[hin], [gx, gz] = DIRS[hout];
        let pts;
        if (b === hin) {
            pts = [p0, p3];
        } else if (b === a) {
            // U-turn round the end: out along the lane, round a circle, back
            const [rx, rz] = right(hin);
            const r = this.lc;
            const cx = p0[0] + fx * half * 0.9 - rx * r, cz = p0[1] + fz * half * 0.9 - rz * r;
            pts = [p0];
            for (let k = 0; k <= 16; k++) {
                const t = Math.PI * k / 16;
                // start at right of centre (our lane), sweep left (anticlockwise seen from above when driving right)
                const ux = rx * Math.cos(t) + fx * Math.sin(t), uz = rz * Math.cos(t) + fz * Math.sin(t);
                pts.push([cx + ux * r, cz + uz * r]);
            }
            pts.push(p3);
        } else {
            const d = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) / Math.SQRT2;
            const L = d * 0.5523;
            pts = bezier(p0, [p0[0] + fx * L, p0[1] + fz * L], [p3[0] - gx * L, p3[1] - gz * L], p3, 12);
        }
        return finish(pts);
    }

    _ringPath(a, b) {
        const half = this.T * 1.5;
        const { p0, p3, hin, hout } = this._endpoints(half, a, b);
        const R = this.ring;
        // Angles on the ring (atan2 in x,z) where the entry / exit lanes meet it
        const angOf = d => Math.atan2(DIRS[d][1], DIRS[d][0]);
        // Counter-clockwise seen from above (y up, z towards the viewer) means
        // decreasing atan2(z, x)
        const a0 = angOf(a) - 0.35, a1 = angOf(b) + 0.35;
        let sweep = a1 - a0;
        while (sweep >= 0) sweep -= Math.PI * 2;
        if (sweep > -0.2) sweep -= Math.PI * 2;
        const ring = [];
        const n = Math.max(6, Math.ceil(Math.abs(sweep) * R / 1.5));
        for (let k = 0; k <= n; k++) {
            const t = a0 + sweep * k / n;
            ring.push([Math.cos(t) * R, Math.sin(t) * R]);
        }
        const [fx, fz] = DIRS[hin], [gx, gz] = DIRS[hout];
        const s = ring[0], e = ring[ring.length - 1];
        const tan = (p, dir) => [-p[1] * dir, p[0] * dir];   // ring tangent, dir=-1 for our sweep
        const ts = tan(s, -1), te = tan(e, -1);
        const nrm = v => { const l = Math.hypot(v[0], v[1]); return [v[0] / l, v[1] / l]; };
        const [tsx, tsz] = nrm(ts), [tex, tez] = nrm(te);
        const L1 = Math.hypot(s[0] - p0[0], s[1] - p0[1]) * 0.45;
        const L2 = Math.hypot(p3[0] - e[0], p3[1] - e[1]) * 0.45;
        const inPts = bezier(p0, [p0[0] + fx * L1, p0[1] + fz * L1], [s[0] - tsx * L1, s[1] - tsz * L1], s, 8);
        const outPts = bezier(e, [e[0] + tex * L2, e[1] + tez * L2], [p3[0] - gx * L2, p3[1] - gz * L2], p3, 8);
        return finish([...inPts, ...ring.slice(1), ...outPts.slice(1)]);
    }

    /** Do movements (a1->b1) and (a2->b2) through `tile` conflict? */
    conflicts(tile, a1, b1, a2, b2) {
        if (a1 === a2) return false;            // same lane: following, not crossing
        if (b1 === b2) return true;             // would merge into one lane
        const key = (tile.kind === 'roundabout' ? 'R' : 'S') + a1 + b1 + a2 + b2;
        let c = this._conflicts.get(key);
        if (c === undefined) {
            const p = this.path(tile, a1, b1), q = this.path(tile, a2, b2);
            c = polylineDistance(p.pts, q.pts) < this.clearance;
            this._conflicts.set(key, c);
        }
        return c;
    }
}

function bezier(p0, p1, p2, p3, n) {
    const out = [];
    for (let k = 0; k <= n; k++) {
        const t = k / n, u = 1 - t;
        out.push([
            u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
            u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
        ]);
    }
    return out;
}

/** Cumulative lengths and the tightest radius (for curve speed). */
function finish(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    let minR = Infinity;
    for (let i = 1; i + 1 < pts.length; i++) {
        const r = circumradius(pts[i - 1], pts[i], pts[i + 1]);
        if (r < minR) minR = r;
    }
    return { pts, cum, len: cum[cum.length - 1], minR };
}

function circumradius(a, b, c) {
    const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
    const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
    return area2 < 1e-9 ? Infinity : (ab * bc * ca) / (2 * area2);
}

/** Point and heading at arc length s along a path. Heading h: forward = (sin h, cos h). */
export function sample(path, s, out = {}) {
    const { pts, cum } = path;
    s = Math.max(0, Math.min(path.len, s));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const t = (s - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
    const a = pts[i - 1], b = pts[i];
    out.x = a[0] + (b[0] - a[0]) * t;
    out.z = a[1] + (b[1] - a[1]) * t;
    out.h = Math.atan2(b[0] - a[0], b[1] - a[1]);
    return out;
}

function segDist(p, q, r, s) {
    // distance between segments pq and rs (2D)
    const d = (a, b, c) => {
        const vx = b[0] - a[0], vz = b[1] - a[1];
        const L = vx * vx + vz * vz;
        const t = L ? Math.max(0, Math.min(1, ((c[0] - a[0]) * vx + (c[1] - a[1]) * vz) / L)) : 0;
        return Math.hypot(a[0] + vx * t - c[0], a[1] + vz * t - c[1]);
    };
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const d1 = cross(p, q, r), d2 = cross(p, q, s), d3 = cross(r, s, p), d4 = cross(r, s, q);
    if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) return 0;
    return Math.min(d(p, q, r), d(p, q, s), d(r, s, p), d(r, s, q));
}

export function polylineDistance(A, B) {
    let m = Infinity;
    for (let i = 1; i < A.length; i++) for (let j = 1; j < B.length; j++) {
        m = Math.min(m, segDist(A[i - 1], A[i], B[j - 1], B[j]));
        if (m === 0) return 0;
    }
    return m;
}
