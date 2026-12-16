/**
 * CellBuilder — turns one macro cell of the CityPlan into things to draw.
 *
 * A chunk is a macro cell's interior plus its west and north arterials and
 * their crossing, so every tile belongs to exactly one chunk.
 *
 * Output (all deterministic in (seed, k, m)):
 *   items      { id, x, y, z, rot, s }   kit model placements (instanced)
 *   colliders  boxes / circles for the player car
 *   grounds    lot surfaces { x0, x1, z0, z1, y, kind }
 *   tiles      the road tiles of the chunk (for traffic and pedestrians)
 *
 * Buildings stand on the lots facing the street they front; nothing is
 * placed where it would overlap something already placed (checked with
 * footprints, see `occupied`).
 */
import { DIRS, opposite } from './plan.js';
import { mulberry32, seedOf, pick } from './random.js';

const ROAD_MODEL = {
    straight: 'roads/road-straight',
    crossing: 'roads/road-crossing',
    bend: 'roads/road-bend',
    end: 'roads/road-end-round',
    tee: 'roads/road-intersection-path',
    cross: 'roads/road-crossroad-path',
    roundabout: 'roads/road-roundabout',
};

// Side (direction at rotation 0) each pack's buildings have their entrance
// on: houses face +z, shops and works -z. Props (lights, signs) face +z.
const FRONT = { suburban: 1, commercial: 3, industrial: 3 };
const FRONT_DIR = 1;

const LAND = {
    downtown: { setback: 0.6, ground: 'paving', gap: [0, 0.6], tall: 0.22 },
    midtown: { setback: 1.2, ground: 'paving', gap: [0.5, 2.5], tall: 0.1 },
    suburban: { setback: 5, ground: 'lawn', gap: [3, 6], tall: 0 },
    industrial: { setback: 4, ground: 'yard', gap: [3, 8], tall: 0 },
    park: { setback: 0, ground: 'park', gap: [0, 0], tall: 0 },
};

export class CellBuilder {
    /**
     * @param {import('./plan.js').CityPlan} plan
     * @param {object} kit  src/city/kit.json
     */
    constructor(plan, kit) {
        this.plan = plan;
        this.kit = kit;
        this.T = kit.tile;
        this.road = kit.road;
        const ids = Object.keys(kit.models);
        const of = re => ids.filter(id => re.test(id)).sort();
        this.models = {
            shops: of(/^commercial\/building-[a-n]$/),
            towers: of(/^commercial\/building-skyscraper-/),
            houses: of(/^suburban\/building-type-/),
            works: of(/^industrial\/building-[a-t]$/),
            trees: ['suburban/tree-large', 'suburban/tree-small'],
            containers: of(/^industrial\/shipping-container-/),
            tanks: of(/^industrial\/detail-tank/),
            parasols: ['commercial/detail-parasol-a', 'commercial/detail-parasol-b'],
            parked: ['cars/sedan', 'cars/hatchback-sports', 'cars/suv', 'cars/van', 'cars/taxi', 'cars/sedan-sports', 'cars/suv-luxury'],
        };
        for (const [k, v] of Object.entries(this.models)) {
            if (!v.length || v.some(id => !kit.models[id])) throw new Error('kit is missing models for ' + k);
        }
    }

    /** Every kit model this builder can place (for preloading). */
    requiredModels() {
        return [...new Set([
            ...Object.values(ROAD_MODEL),
            'roads/traffic-light', 'roads/road-sign-stop', 'roads/light-curved',
            ...Object.values(this.models).flat(),
        ])];
    }

    /** Footprint of a model in metres at rotation k*90°, relative to its origin. */
    footprint(id, k) {
        const m = this.kit.models[id];
        const s = this.kit.scale[id.split('/')[0]];
        const corners = [[m.min[0], m.min[2]], [m.max[0], m.min[2]], [m.max[0], m.max[2]], [m.min[0], m.max[2]]];
        const c = Math.round(Math.cos(k * Math.PI / 2)), n = Math.round(Math.sin(k * Math.PI / 2));
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const [x, z] of corners) {
            const X = (x * c + z * n) * s, Z = (-x * n + z * c) * s;
            x0 = Math.min(x0, X); x1 = Math.max(x1, X); z0 = Math.min(z0, Z); z1 = Math.max(z1, Z);
        }
        return { x0, x1, z0, z1, h: (m.max[1] - m.min[1]) * s };
    }

    /** Rotation (quarter turns) that turns a road model's open sides into `mask`. */
    roadRotation(id, mask) {
        const open = this.kit.models[id].open;
        for (let k = 0; k < 4; k++) {
            let m = 0;
            for (let d = 0; d < 4; d++) if (open[d]) m |= 1 << ((d - k) & 3);
            if (m === mask) return k;
        }
        throw new Error(`no rotation of ${id} gives mask ${mask}`);
    }

    /** Tiles of chunk (k, m): interior, west arterial, north arterial, NW crossing. */
    chunkTiles(k, m) {
        const { x0, z0, w, h } = this.plan.cellRect(k, m);
        const out = [];
        for (let tz = z0 - 1; tz < z0 + h; tz++) {
            for (let tx = x0 - 1; tx < x0 + w; tx++) out.push(this.plan.tile(tx, tz));
        }
        return out;
    }

    build(k, m) {
        const plan = this.plan;
        const T = this.T;
        const rand = mulberry32(seedOf(k, m, plan.seed ^ 0x3c6ef372));
        const ctx = { items: [], colliders: [], grounds: [], tiles: [], occupied: [], rand };
        const tiles = this.chunkTiles(k, m);

        for (const t of tiles) {
            if (t.road) {
                if (t.kind !== 'roundabout-part') ctx.tiles.push(t);
                this._roadTile(ctx, t);
            }
        }
        this._lots(ctx, k, m);
        return ctx;
    }

    // ------------------------------------------------------------- roads

    _roadTile(ctx, t) {
        if (t.kind === 'roundabout-part') return;
        const T = this.T;
        const x = t.tx * T, z = t.tz * T;
        let kind = t.kind;
        // Zebra on the arms of a roundabout: that's where people cross
        if (t.crossing) kind = 'crossing';
        const id = ROAD_MODEL[kind];
        const rot = this.roadRotation(id, t.mask);
        this._item(ctx, id, x, 0, z, rot);

        if (t.junction && t.control === 'signal') this._signals(ctx, t);
        if (t.junction && (t.control === 'priority' || t.control === 'allway')) this._stopSigns(ctx, t);
        if (kind === 'straight' && (t.tx * 7 + t.tz * 13) % 3 === 0) this._streetLight(ctx, t);
    }

    /** One traffic light per approach, on the kerb to the right of it. */
    _signals(ctx, t) {
        const T = this.T, r = this.road;
        for (let d = 0; d < 4; d++) {
            if (!((t.mask >> d) & 1)) continue;
            // Traffic arriving from side d heads opposite(d); its right is (d+1)&3 from... compute vectors
            const [ax, az] = DIRS[d];            // towards the arm
            const [rx, rz] = DIRS[(d + 3) & 3];  // right-hand kerb of traffic coming in from arm d
            const off = r.curb + 0.4;
            const x = t.tx * T + ax * (T / 2 - 0.6) + rx * off;
            const z = t.tz * T + az * (T / 2 - 0.6) + rz * off;
            // Light faces the approaching traffic (towards arm d)
            this._item(ctx, 'roads/traffic-light', x, r.sidewalkY, z, (FRONT_DIR - d) & 3);
            ctx.colliders.push({ type: 'circle', x, z, r: 0.35 });
        }
    }

    _stopSigns(ctx, t) {
        const T = this.T, r = this.road;
        const arms = t.control === 'allway' ? t.mask : this.plan.stopArms(t);
        for (let d = 0; d < 4; d++) {
            if (!((arms >> d) & 1)) continue;
            const [ax, az] = DIRS[d];
            const [rx, rz] = DIRS[(d + 3) & 3];
            const off = r.curb + 0.4;
            const x = t.tx * T + ax * (T / 2 - 0.4) + rx * off;
            const z = t.tz * T + az * (T / 2 - 0.4) + rz * off;
            this._item(ctx, 'roads/road-sign-stop', x, r.sidewalkY, z, (FRONT_DIR - d) & 3);
            ctx.colliders.push({ type: 'circle', x, z, r: 0.25 });
        }
    }

    _streetLight(ctx, t) {
        const T = this.T, r = this.road;
        const along = t.mask === 5 ? 0 : 1;        // axis the road runs along
        const side = ((t.tx + t.tz) & 1) ? 1 : -1;
        const off = r.curb + 0.5;
        const x = t.tx * T + (along === 1 ? side * off : 0);
        const z = t.tz * T + (along === 0 ? side * off : 0);
        // The arm reaches over the road (model arm points along local -z)
        const toRoad = along === 0 ? (side > 0 ? 3 : 1) : (side > 0 ? 2 : 0);
        this._item(ctx, 'roads/light-curved', x, r.sidewalkY, z, (3 - toRoad) & 3);
        ctx.colliders.push({ type: 'circle', x, z, r: 0.3 });
    }

    // -------------------------------------------------------------- lots

    _lots(ctx, k, m) {
        const plan = this.plan, T = this.T;
        const { x0, z0, w, h } = plan.cellRect(k, m);
        const district = plan.district(k, m);
        const land = LAND[district];
        const cell = plan.cell(k, m);
        const isLot = (i, j) => i >= 0 && j >= 0 && i < w && j < h && cell.road[j * w + i] !== 1 && !this._underRoundabout(x0 + i, z0 + j);

        // Ground: one rect per lot tile, merged along rows
        const y = this.road.sidewalkY;
        for (let j = 0; j < h; j++) {
            let start = -1;
            for (let i = 0; i <= w; i++) {
                const lot = i < w && isLot(i, j);
                if (lot && start < 0) start = i;
                if (!lot && start >= 0) {
                    ctx.grounds.push({ x0: (x0 + start - 0.5) * T, x1: (x0 + i - 0.5) * T, z0: (z0 + j - 0.5) * T, z1: (z0 + j + 0.5) * T, y, kind: land.ground });
                    start = -1;
                }
            }
        }

        // Blocks: connected lot tiles
        const seen = new Uint8Array(w * h);
        for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
                if (seen[j * w + i] || !isLot(i, j)) continue;
                const block = [];
                const stack = [[i, j]];
                seen[j * w + i] = 1;
                while (stack.length) {
                    const [a, b] = stack.pop();
                    block.push([a, b]);
                    for (const [dx, dz] of DIRS) {
                        const c = a + dx, e = b + dz;
                        if (isLot(c, e) && !seen[e * w + c]) { seen[e * w + c] = 1; stack.push([c, e]); }
                    }
                }
                this._block(ctx, block.map(([a, b]) => [x0 + a, z0 + b]), district, land);
            }
        }
    }

    _underRoundabout(tx, tz) {
        const { k, m } = this.plan.locate(tx, tz);
        return !!this.plan._roundaboutAround(tx, tz, k, m);
    }

    /** Fill one block (list of lot tiles) for its district. */
    _block(ctx, tiles, district, land) {
        const T = this.T, plan = this.plan;
        const set = new Set(tiles.map(t => t[0] + ',' + t[1]));
        const has = (x, z) => set.has(x + ',' + z);
        const roadAt = (x, z) => !has(x, z) && plan.isRoad(x, z) && plan.tile(x, z).kind !== 'roundabout-part';

        // Frontage runs: maximal straight runs of lot tiles whose side d faces a road
        const runs = [];
        for (let d = 0; d < 4; d++) {
            const [dx, dz] = DIRS[d];
            const along = d === 0 || d === 2 ? [0, 1] : [1, 0];
            const done = new Set();
            for (const [x, z] of tiles) {
                if (done.has(x + ',' + z) || !roadAt(x + dx, z + dz)) continue;
                // Walk back to the run start, then forward
                let sx = x, sz = z;
                while (has(sx - along[0], sz - along[1]) && roadAt(sx - along[0] + dx, sz - along[1] + dz)) { sx -= along[0]; sz -= along[1]; }
                const run = [];
                let cx = sx, cz = sz;
                while (has(cx, cz) && roadAt(cx + dx, cz + dz)) { run.push([cx, cz]); done.add(cx + ',' + cz); cx += along[0]; cz += along[1]; }
                runs.push({ d, tiles: run });
            }
        }
        // Longest frontages first: they get the best buildings and win corners
        runs.sort((a, b) => b.tiles.length - a.tiles.length);

        if (district === 'park') {
            this._park(ctx, tiles);
            return;
        }
        for (const run of runs) this._frontage(ctx, run, district, land, has);
        this._backlot(ctx, tiles, district, has);
    }

    /** Buildings along one frontage run, entrances facing the road. */
    _frontage(ctx, run, district, land, has) {
        const T = this.T, rand = ctx.rand;
        const d = run.d;
        const [nx, nz] = DIRS[d];                       // towards the road
        const along = d === 0 || d === 2 ? [0, 1] : [1, 0];
        const pool = this._buildingPool(district);
        const facing = FRONT[pool[0]?.split('/')[0]] ?? FRONT_DIR;
        const rot = (facing - d) & 3;
        const first = run.tiles[0], last = run.tiles[run.tiles.length - 1];
        // Frontage line (lot edge at the road) and the run's extent along it
        const edge = (d === 0 || d === 2 ? first[0] : first[1]) * T + (d === 0 || d === 1 ? T / 2 : -T / 2);
        const u0 = (d === 0 || d === 2 ? first[1] : first[0]) * T - T / 2;
        const u1 = (d === 0 || d === 2 ? last[1] : last[0]) * T + T / 2;
        // Depth available behind the frontage, in tiles
        let depth = 0;
        for (let q = 0; q < 8; q++) {
            const ok = run.tiles.every(([x, z]) => has(x - nx * q, z - nz * q));
            if (!ok) break;
            depth = q + 1;
        }
        const maxDepth = depth * T - land.setback - 1;

        let u = u0 + land.gap[0] + rand() * (land.gap[1] - land.gap[0]);
        let guard = 0;
        while (u < u1 - 4 && guard++ < 40) {
            const room = u1 - u;
            const fits = pool.filter(id => {
                const f = this.footprint(id, rot);
                const wAlong = d === 0 || d === 2 ? f.z1 - f.z0 : f.x1 - f.x0;
                const dIn = d === 0 || d === 2 ? f.x1 - f.x0 : f.z1 - f.z0;
                return wAlong <= room && dIn <= maxDepth;
            });
            if (!fits.length) break;
            const id = this._choose(fits, district, rand);
            const f = this.footprint(id, rot);
            const wAlong = d === 0 || d === 2 ? f.z1 - f.z0 : f.x1 - f.x0;
            // Place so the front face sits `setback` behind the frontage line
            const front = edge - (d === 0 || d === 1 ? 1 : -1) * land.setback;
            let x, z;
            if (d === 0 || d === 2) {
                x = d === 0 ? front - f.x1 : front - f.x0;
                z = u - f.z0;
            } else {
                z = d === 1 ? front - f.z1 : front - f.z0;
                x = u - f.x0;
            }
            const box = { x0: x + f.x0, x1: x + f.x1, z0: z + f.z0, z1: z + f.z1 };
            if (this._free(ctx, box, 0.3)) {
                this._item(ctx, id, x, this.road.sidewalkY, z, rot);
                ctx.occupied.push(box);
                ctx.colliders.push({ type: 'box', x: (box.x0 + box.x1) / 2, z: (box.z0 + box.z1) / 2, hx: (box.x1 - box.x0) / 2, hz: (box.z1 - box.z0) / 2, rot: 0 });
                if (district === 'suburban') this._yard(ctx, box, d, land);
                u += wAlong + land.gap[0] + rand() * (land.gap[1] - land.gap[0]);
            } else {
                u += 2;
            }
        }
    }

    _buildingPool(district) {
        const M = this.models;
        if (district === 'downtown') return [...M.shops, ...M.towers];
        if (district === 'midtown') return M.shops.filter(id => this.footprint(id, 0).h < 20);
        if (district === 'suburban') return M.houses;
        if (district === 'industrial') return M.works;
        return [];
    }

    /** Prefer tall buildings downtown, varied picks elsewhere. */
    _choose(fits, district, rand) {
        if (district === 'downtown' && rand() < LAND.downtown.tall) {
            const tall = fits.filter(id => this.footprint(id, 0).h > 22);
            if (tall.length) return pick(rand, tall);
        }
        return pick(rand, fits);
    }

    /** Front path, a tree and a planter for a house. */
    _yard(ctx, box, d, land) {
        const rand = ctx.rand;
        const [nx, nz] = DIRS[d];
        const cx = (box.x0 + box.x1) / 2, cz = (box.z0 + box.z1) / 2;
        const half = d === 0 || d === 2 ? (box.x1 - box.x0) / 2 : (box.z1 - box.z0) / 2;
        const side = d === 0 || d === 2 ? (box.z1 - box.z0) / 2 : (box.x1 - box.x0) / 2;
        // Tree in the front garden, off to one side
        const s = rand() < 0.5 ? -1 : 1;
        const tx = cx + nx * (half + land.setback / 2) + (d === 1 || d === 3 ? s * side * 0.6 : 0);
        const tz = cz + nz * (half + land.setback / 2) + (d === 0 || d === 2 ? s * side * 0.6 : 0);
        const tree = pick(rand, this.models.trees);
        const tb = { x0: tx - 1.2, x1: tx + 1.2, z0: tz - 1.2, z1: tz + 1.2 };
        if (this._free(ctx, tb, 0.2)) {
            this._item(ctx, tree, tx, this.road.sidewalkY, tz, Math.floor(rand() * 4));
            ctx.occupied.push(tb);
            ctx.colliders.push({ type: 'circle', x: tx, z: tz, r: 0.5 });
        }
    }

    /** What happens behind the buildings. */
    _backlot(ctx, tiles, district, has) {
        const T = this.T, rand = ctx.rand, y = this.road.sidewalkY;
        for (const [tx, tz] of tiles) {
            const x = tx * T, z = tz * T;
            const box = { x0: x - T / 2 + 0.5, x1: x + T / 2 - 0.5, z0: z - T / 2 + 0.5, z1: z + T / 2 - 0.5 };
            if (!this._free(ctx, box, 0)) continue;
            if (district === 'downtown' || district === 'midtown') {
                const r = rand();
                if (r < (district === 'midtown' ? 0.3 : 0.2)) {
                    // A few parking bays on asphalt
                    ctx.grounds.push({ x0: x - T / 2, x1: x + T / 2, z0: z - T / 2, z1: z + T / 2, y: y + 0.02, kind: 'asphalt' });
                    const id = pick(rand, this.models.parked);
                    const f = this.footprint(id, 0);
                    for (const off of [-2.6, 0, 2.6]) {
                        if (rand() < 0.3) continue;
                        const b = { x0: x + off + f.x0, x1: x + off + f.x1, z0: z + f.z0, z1: z + f.z1 };
                        if (!inside(b, box) || !this._free(ctx, b, 0.2)) continue;
                        this._item(ctx, id, x + off, y, z, rand() < 0.5 ? 0 : 2);
                        ctx.occupied.push(b);
                        ctx.colliders.push({ type: 'box', x: x + off, z, hx: (f.x1 - f.x0) / 2, hz: (f.z1 - f.z0) / 2, rot: 0 });
                    }
                } else if (district === 'midtown') {
                    // Shared garden
                    ctx.grounds.push({ x0: x - T / 2, x1: x + T / 2, z0: z - T / 2, z1: z + T / 2, y: y + 0.02, kind: 'garden' });
                    const n = 1 + Math.floor(rand() * 2);
                    for (let q = 0; q < n; q++) this._tree(ctx, x + (rand() - 0.5) * 6, z + (rand() - 0.5) * 6);
                } else {
                    // Plaza: trees, now and then a café parasol
                    ctx.grounds.push({ x0: x - T / 2, x1: x + T / 2, z0: z - T / 2, z1: z + T / 2, y: y + 0.02, kind: 'plaza' });
                    if (rand() < 0.5) this._tree(ctx, x + (rand() - 0.5) * 5, z + (rand() - 0.5) * 5);
                    else if (rand() < 0.5) this._prop(ctx, pick(rand, this.models.parasols), x + (rand() - 0.5) * 3, z + (rand() - 0.5) * 3, 1.6);
                }
            } else if (district === 'suburban') {
                if (rand() < 0.45) this._tree(ctx, x + (rand() - 0.5) * 5, z + (rand() - 0.5) * 5);
            } else if (district === 'industrial') {
                const r = rand();
                if (r < 0.35) {
                    const id = pick(rand, this.models.containers);
                    const k = rand() < 0.5 ? 0 : 1;
                    const f = this.footprint(id, k);
                    const b = { x0: x + f.x0, x1: x + f.x1, z0: z + f.z0, z1: z + f.z1 };
                    if (inside(b, box) && this._free(ctx, b, 0.3)) {
                        this._item(ctx, id, x, y, z, k);
                        ctx.occupied.push(b);
                        ctx.colliders.push({ type: 'box', x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2, hx: (b.x1 - b.x0) / 2, hz: (b.z1 - b.z0) / 2, rot: 0 });
                    }
                } else if (r < 0.45) {
                    const id = pick(rand, this.models.tanks);
                    const f = this.footprint(id, 0);
                    const b = { x0: x + f.x0, x1: x + f.x1, z0: z + f.z0, z1: z + f.z1 };
                    if (inside(b, box) && this._free(ctx, b, 0.3)) {
                        this._item(ctx, id, x, y, z, 0);
                        ctx.occupied.push(b);
                        ctx.colliders.push({ type: 'circle', x, z, r: Math.max(f.x1 - f.x0, f.z1 - f.z0) / 2 });
                    }
                }
            }
        }
    }

    _park(ctx, tiles) {
        const T = this.T, rand = ctx.rand;
        for (const [tx, tz] of tiles) {
            const n = 1 + Math.floor(rand() * 3);
            for (let q = 0; q < n; q++) this._tree(ctx, tx * T + (rand() - 0.5) * 8, tz * T + (rand() - 0.5) * 8);
        }
    }

    _prop(ctx, id, x, z, r) {
        const b = { x0: x - r, x1: x + r, z0: z - r, z1: z + r };
        if (!this._free(ctx, b, 0.3)) return;
        this._item(ctx, id, x, this.road.sidewalkY, z, Math.floor(ctx.rand() * 4));
        ctx.occupied.push(b);
        ctx.colliders.push({ type: 'circle', x, z, r: 0.3 });
    }

    _tree(ctx, x, z) {
        const rand = ctx.rand;
        const b = { x0: x - 1.2, x1: x + 1.2, z0: z - 1.2, z1: z + 1.2 };
        if (!this._free(ctx, b, 0.3)) return;
        this._item(ctx, pick(rand, this.models.trees), x, this.road.sidewalkY, z, Math.floor(rand() * 4));
        ctx.occupied.push(b);
        ctx.colliders.push({ type: 'circle', x, z, r: 0.5 });
    }

    _free(ctx, b, pad) {
        for (const o of ctx.occupied) {
            if (b.x0 < o.x1 + pad && b.x1 > o.x0 - pad && b.z0 < o.z1 + pad && b.z1 > o.z0 - pad) return false;
        }
        return true;
    }

    _item(ctx, id, x, y, z, k) {
        ctx.items.push({ id, x, y, z, rot: (k & 3) * Math.PI / 2, s: this.kit.scale[id.split('/')[0]] });
    }
}

export { opposite };

function inside(b, box) {
    return b.x0 >= box.x0 && b.x1 <= box.x1 && b.z0 >= box.z0 && b.z1 <= box.z1;
}
