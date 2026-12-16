/**
 * CityPlan — the street network of an endless city, on a lattice of road
 * tiles (one Kenney road tile = kit.tile metres).
 *
 * Structure
 *   - Arterials run along macro lines in x and z whose spacing varies
 *     (14–22 tiles). Where two arterials cross there is a signalled
 *     crossroad or a roundabout (3x3 tiles).
 *   - Between arterials is a macro cell, a district with its own street
 *     pattern:
 *       downtown   tight grid (blocks 40–70 m), every street through
 *       midtown    the same grid with streets removed: L-bends, T-junctions,
 *                  dead ends, larger blocks
 *       suburban   a loop road with cul-de-sacs and one or two links out
 *       industrial superblocks (a cross or a single street)
 *       park       no streets, or one through road
 *   - Local street positions in a cell come from the strip it sits in
 *     (per macro column / row), so a street that reaches an arterial lines
 *     up with the street opposite: arterial junctions are clean T's or +'s.
 *
 * Everything is a pure function of (seed, tile coordinates): any tile can be
 * asked for in any order, which is what streaming needs.
 *
 * Directions: 0 = E (+x), 1 = S (+z), 2 = W (-x), 3 = N (-z).
 */
import { hash2, mulberry32, seedOf } from './random.js';

export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
export const opposite = d => (d + 2) & 3;
export const DISTRICTS = ['downtown', 'midtown', 'suburban', 'industrial', 'park'];

const ARTERIAL_GAP = [14, 22];     // tiles between arterials
const STREET_GAP = [5, 8];         // tiles between local streets (block 4–7 tiles)

/** Positions of the macro lines along one axis, in tiles. Line 0 is at 0. */
class Lines {
    constructor(seed, salt, [min, max]) {
        this.seed = seed;
        this.salt = salt;
        this.min = min;
        this.max = max;
        this.pos = new Map([[0, 0]]);
        this.lo = 0;
        this.hi = 0;
    }

    gap(k) {
        return this.min + Math.floor(hash2(k, this.salt, this.seed) * (this.max - this.min + 1));
    }

    at(k) {
        while (this.hi < k) { this.pos.set(this.hi + 1, this.pos.get(this.hi) + this.gap(this.hi)); this.hi++; }
        while (this.lo > k) { this.pos.set(this.lo - 1, this.pos.get(this.lo) - this.gap(this.lo - 1)); this.lo--; }
        return this.pos.get(k);
    }

    /** Index k of the line at or before tile t. */
    find(t) {
        let k = Math.floor(t / ((this.min + this.max) / 2));
        while (this.at(k) > t) k--;
        while (this.at(k + 1) <= t) k++;
        return k;
    }
}

export class CityPlan {
    /**
     * @param {number} seed
     * @param {object} [opts]  roundaboutChance, closeChance (midtown street removal)
     */
    constructor(seed = 1337, opts = {}) {
        this.seed = seed | 0;
        this.xl = new Lines(this.seed, 11, ARTERIAL_GAP);
        this.zl = new Lines(this.seed, 29, ARTERIAL_GAP);
        this.roundaboutChance = opts.roundaboutChance ?? 0.3;
        this.closeChance = opts.closeChance ?? 0.35;
        this._cells = new Map();
        this._strips = new Map();
    }

    // ------------------------------------------------------------ macro grid

    /** Macro cell containing tile (tx, tz) and whether the tile is on its west / north arterial. */
    locate(tx, tz) {
        const k = this.xl.find(tx), m = this.zl.find(tz);
        return { k, m, onX: this.xl.at(k) === tx, onZ: this.zl.at(m) === tz };
    }

    /** Tile bounds of a macro cell's interior (exclusive of its arterials). */
    cellRect(k, m) {
        const x0 = this.xl.at(k) + 1, z0 = this.zl.at(m) + 1;
        return { x0, z0, w: this.xl.at(k + 1) - x0, h: this.zl.at(m + 1) - z0 };
    }

    district(k, m) {
        const key = 'd' + k + ',' + m;
        let d = this._cells.get(key);
        if (d) return d;
        const r = Math.hypot(k + 0.5, m + 0.5);
        const h = hash2(k, m, this.seed ^ 0x5bd1e995);
        const n = valueNoise(k / 2.7, m / 2.7, this.seed);
        if (r < 1.3) d = 'downtown';
        else if (h < 0.07) d = 'park';
        else if (r < 2.6) d = n < 0.6 ? 'downtown' : 'midtown';
        else if (n < 0.22) d = 'industrial';
        else if (n < 0.62) d = 'suburban';
        else d = 'midtown';
        this._cells.set(key, d);
        return d;
    }

    /** Local street offsets (from the interior's first tile) for macro strip k of an axis. */
    strip(axis, k, len) {
        const key = axis + k;
        let s = this._strips.get(key);
        if (s) return s;
        const rand = mulberry32(seedOf(k, axis === 'x' ? 71 : 113, this.seed));
        s = [];
        let c = 2 + Math.floor(rand() * 3);
        while (c <= len - 3) {
            s.push(c);
            c += STREET_GAP[0] + Math.floor(rand() * (STREET_GAP[1] - STREET_GAP[0] + 1));
        }
        this._strips.set(key, s);
        return s;
    }

    roundabout(k, m) {
        return hash2(k, m, this.seed ^ 0x2545f491) < this.roundaboutChance;
    }

    // ----------------------------------------------------------------- cells

    /**
     * Street layout of a macro cell: a w*h road mask in local tiles plus the
     * entries it uses on each edge (local offsets).
     */
    cell(k, m) {
        const key = k + ',' + m;
        let c = this._cells.get(key);
        if (c) return c;
        if (this._cells.size > 4000) this._cells.clear();
        c = buildCell(this, k, m);
        this._cells.set(key, c);
        return c;
    }

    // ----------------------------------------------------------------- tiles

    /** Is tile (tx, tz) part of the carriageway network? */
    isRoad(tx, tz) {
        const { k, m, onX, onZ } = this.locate(tx, tz);
        if (onX || onZ) return true;
        const rb = this._roundaboutAround(tx, tz, k, m);
        if (rb) return true;
        const r = this.cellRect(k, m);
        return this.cell(k, m).road[(tz - r.z0) * r.w + (tx - r.x0)] === 1;
    }

    /** The roundabout whose 3x3 footprint covers (tx, tz), if any: { cx, cz }. */
    _roundaboutAround(tx, tz, k, m) {
        for (const kk of [k, k + 1]) {
            const cx = this.xl.at(kk);
            if (Math.abs(tx - cx) > 1) continue;
            for (const mm of [m, m + 1]) {
                const cz = this.zl.at(mm);
                if (Math.abs(tz - cz) > 1) continue;
                if (this.roundabout(kk, mm)) return { cx, cz, k: kk, m: mm };
            }
        }
        return null;
    }

    /**
     * Everything about one tile.
     *   road:  false for lots (then: district, cell k/m, local i/j)
     *   mask:  4 bits, bit d set if the carriageway continues in direction d
     *   kind:  'straight' | 'bend' | 'end' | 'tee' | 'cross' | 'roundabout' | 'roundabout-part'
     *   cls:   'arterial' | 'local'
     *   control (junctions): 'signal' | 'priority' | 'allway' | 'roundabout'
     */
    tile(tx, tz) {
        const { k, m, onX, onZ } = this.locate(tx, tz);
        const rb = this._roundaboutAround(tx, tz, k, m);
        if (rb) {
            if (rb.cx === tx && rb.cz === tz) {
                return { tx, tz, road: true, mask: 15, kind: 'roundabout', cls: 'arterial', control: 'roundabout', junction: true, size: 3 };
            }
            return { tx, tz, road: true, kind: 'roundabout-part', center: [rb.cx, rb.cz], cls: 'arterial', mask: 0 };
        }
        if (!onX && !onZ) {
            const r = this.cellRect(k, m);
            const i = tx - r.x0, j = tz - r.z0;
            if (this.cell(k, m).road[j * r.w + i] !== 1) {
                return { tx, tz, road: false, k, m, i, j, district: this.district(k, m) };
            }
        }
        let mask = 0;
        for (let d = 0; d < 4; d++) {
            if (this.isRoad(tx + DIRS[d][0], tz + DIRS[d][1])) mask |= 1 << d;
        }
        const cls = onX || onZ ? 'arterial' : 'local';
        const n = bitCount(mask);
        const kind = n === 4 ? 'cross' : n === 3 ? 'tee' : n === 1 ? 'end'
            : (mask === 5 || mask === 10) ? 'straight' : 'bend';
        const t = { tx, tz, road: true, mask, kind, cls, junction: n >= 3 };
        if (t.junction) t.control = this._control(tx, tz, k, m, onX, onZ, mask);
        // Arms next to a roundabout carry a zebra: people cross there
        if (kind === 'straight' && cls === 'arterial') {
            for (let d = 0; d < 4; d++) {
                if (!((mask >> d) & 1)) continue;
                const nk = this.locate(tx + DIRS[d][0], tz + DIRS[d][1]);
                if (this._roundaboutAround(tx + DIRS[d][0], tz + DIRS[d][1], nk.k, nk.m)) { t.crossing = true; break; }
            }
        }
        if (!onX && !onZ) t.district = this.district(k, m);
        return t;
    }

    _control(tx, tz, k, m, onX, onZ, mask) {
        if (onX && onZ) return 'signal';
        if (onX || onZ) {
            // Arterial meets a local street: lights downtown, stop signs elsewhere
            const near = onX ? [this.district(k - 1, m), this.district(k, m)] : [this.district(k, m - 1), this.district(k, m)];
            return near.includes('downtown') ? 'signal' : 'priority';
        }
        return bitCount(mask) === 4 ? 'allway' : 'priority';
    }

    /**
     * Arms of a junction that must stop (priority control): the stem of a T,
     * or the local arms where a local street meets an arterial.
     */
    stopArms(t) {
        if (t.control !== 'priority') return 0;
        const { onX, onZ } = this.locate(t.tx, t.tz);
        if (onX) return t.mask & 0b0101;   // arterial runs N-S: E/W arms stop
        if (onZ) return t.mask & 0b1010;   // arterial runs E-W: N/S arms stop
        // Local T: the arm without an opposite stops
        for (let d = 0; d < 4; d++) {
            if ((t.mask >> d) & 1 && !((t.mask >> opposite(d)) & 1)) return 1 << d;
        }
        return 0;
    }

    /** Tile coordinates → world centre (metres), given the kit's tile size. */
    static centre(tx, tz, tile) {
        return { x: tx * tile, z: tz * tile };
    }
}

// --------------------------------------------------------------------------

function bitCount(n) {
    let c = 0;
    while (n) { c += n & 1; n >>= 1; }
    return c;
}

function valueNoise(x, z, seed) {
    const x0 = Math.floor(x), z0 = Math.floor(z);
    const fx = x - x0, fz = z - z0;
    const s = t => t * t * (3 - 2 * t);
    const h = (a, b) => hash2(a, b, seed ^ 0x68e31da4);
    const a = h(x0, z0) + (h(x0 + 1, z0) - h(x0, z0)) * s(fx);
    const b = h(x0, z0 + 1) + (h(x0 + 1, z0 + 1) - h(x0, z0 + 1)) * s(fx);
    return a + (b - a) * s(fz);
}

/** Street layout inside one macro cell. */
function buildCell(plan, k, m) {
    const { w, h } = plan.cellRect(k, m);
    const district = plan.district(k, m);
    const rand = mulberry32(seedOf(k, m, plan.seed ^ 0x1b873593));
    const P = plan.strip('x', k, w);   // columns (x offsets) of N-S streets
    const Q = plan.strip('z', m, h);   // rows (z offsets) of E-W streets
    const road = new Uint8Array(w * h);
    const set = (i, j) => { if (i >= 0 && j >= 0 && i < w && j < h) road[j * w + i] = 1; };
    const vline = (i, j0, j1) => { for (let j = j0; j <= j1; j++) set(i, j); };
    const hline = (j, i0, i1) => { for (let i = i0; i <= i1; i++) set(i, j); };

    if (district === 'downtown' || district === 'midtown') {
        // Full grid as segments between junction points, then (midtown) remove some
        const segs = gridSegments(P, Q, w, h);
        let keep = segs.map(() => true);
        if (district === 'midtown') keep = thinGrid(segs, keep, rand, plan.closeChance, w, h);
        segs.forEach((s, n) => {
            if (!keep[n]) return;
            if (s.axis === 'v') vline(s.at, s.from, s.to);
            else hline(s.at, s.from, s.to);
        });
    } else if (district === 'suburban') {
        suburb(w, h, P, Q, rand, vline, hline);
    } else if (district === 'industrial') {
        const c = P[Math.floor(P.length / 2)], r = Q[Math.floor(Q.length / 2)];
        const mode = rand();
        if (c != null && mode < 0.7) vline(c, 0, h - 1);
        if (r != null && mode > 0.35) hline(r, 0, w - 1);
    } else if (district === 'park') {
        const r = Q[Math.floor(Q.length / 2)];
        if (r != null && rand() < 0.5) hline(r, 0, w - 1);
    }
    return { k, m, w, h, district, road };
}

/** Grid street segments between consecutive junction points (edges included). */
function gridSegments(P, Q, w, h) {
    const segs = [];
    const rows = [-1, ...Q, h];      // -1 / h = the arterials
    const cols = [-1, ...P, w];
    for (const c of P) {
        for (let n = 0; n + 1 < rows.length; n++) {
            segs.push({ axis: 'v', at: c, from: rows[n] + 1, to: rows[n + 1] - 1, a: [c, rows[n]], b: [c, rows[n + 1]] });
        }
    }
    for (const r of Q) {
        for (let n = 0; n + 1 < cols.length; n++) {
            segs.push({ axis: 'h', at: r, from: cols[n] + 1, to: cols[n + 1] - 1, a: [cols[n], r], b: [cols[n + 1], r] });
        }
    }
    // Junction points are also road tiles: segment ranges above exclude them,
    // so add each crossing back via its segments (from/to cover up to it)
    for (const s of segs) {
        if (s.a[0] >= 0 && s.a[1] >= 0 && s.a[0] < w && s.a[1] < h) s.from = s.axis === 'v' ? s.a[1] : s.a[0];
        if (s.b[0] >= 0 && s.b[1] >= 0 && s.b[0] < w && s.b[1] < h) s.to = s.axis === 'v' ? s.b[1] : s.b[0];
    }
    return segs;
}

/**
 * Remove some grid segments (midtown) while every remaining street stays
 * connected to the arterials. Segments are edges between junction points;
 * points outside the cell interior are the arterials ('out').
 */
function thinGrid(segs, keep, rand, chance, w, h) {
    const id = p => (p[0] < 0 || p[1] < 0 || p[0] >= w || p[1] >= h) ? 'out' : p[0] + ',' + p[1];
    const ends = segs.map(s => [id(s.a), id(s.b)]);

    const connected = () => {
        const adj = new Map();
        segs.forEach((_, n) => {
            if (!keep[n]) return;
            const [a, b] = ends[n];
            if (!adj.has(a)) adj.set(a, []);
            if (!adj.has(b)) adj.set(b, []);
            adj.get(a).push(b);
            adj.get(b).push(a);
        });
        if (!adj.has('out')) return false;
        const seen = new Set(['out']);
        const stack = ['out'];
        while (stack.length) for (const v of adj.get(stack.pop())) if (!seen.has(v)) { seen.add(v); stack.push(v); }
        return seen.size === adj.size;
    };

    const order = segs.map((_, n) => n);
    for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
    }
    let removed = 0;
    for (const n of order) {
        if (removed >= segs.length * chance) break;
        keep[n] = false;
        if (connected()) removed++;
        else keep[n] = true;
    }
    return keep;
}

/** Loop road with links out and cul-de-sacs inside. */
function suburb(w, h, P, Q, rand, vline, hline) {
    const x0 = 3, x1 = w - 4, z0 = 3, z1 = h - 4;
    hline(z0, x0, x1); hline(z1, x0, x1);
    vline(x0, z0, z1); vline(x1, z0, z1);

    // Links to the arterials: on two sides (one if unlucky), on strip streets
    // that meet the loop away from its corners
    const cols = P.filter(c => c >= x0 + 2 && c <= x1 - 2);
    const rows = Q.filter(r => r >= z0 + 2 && r <= z1 - 2);
    const sides = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [sides[i], sides[j]] = [sides[j], sides[i]]; }
    let links = 0;
    for (const side of sides) {
        if (links >= 2) break;
        const pool = side === 1 || side === 3 ? cols : rows;
        if (!pool.length) continue;
        const at = pool[Math.floor(rand() * pool.length)];
        if (side === 3) vline(at, 0, z0);          // north
        else if (side === 1) vline(at, z1, h - 1); // south
        else if (side === 2) hline(at, 0, x0);     // west
        else hline(at, x1, w - 1);                 // east
        links++;
    }
    if (!links) vline(Math.floor((x0 + x1) / 2), 0, z0);

    // Cul-de-sacs into the loop, across its longer side
    const vertical = (x1 - x0) >= (z1 - z0);
    const inner = vertical ? z1 - z0 - 1 : x1 - x0 - 1;
    const maxLen = Math.floor(inner / 2) - 1;
    if (maxLen < 2) return;
    const along = vertical ? P.filter(c => c >= x0 + 3 && c <= x1 - 3) : Q.filter(r => r >= z0 + 3 && r <= z1 - 3);
    for (const at of along) {
        for (const fromStart of [true, false]) {
            if (rand() < 0.3) continue;
            const len = 2 + Math.floor(rand() * (maxLen - 1));
            if (vertical) {
                if (fromStart) vline(at, z0 + 1, z0 + len); else vline(at, z1 - len, z1 - 1);
            } else {
                if (fromStart) hline(at, x0 + 1, x0 + len); else hline(at, x1 - len, x1 - 1);
            }
        }
    }
}
