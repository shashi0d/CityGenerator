import { mulberry32, seedOf, pick } from './random.js';

const HALF_PI = Math.PI / 2;

/**
 * BlockBuilder — deterministic contents of one streamed block.
 *
 * build(bx, bz) returns { items, colliders } for the intersection at node
 * (bx,bz), the road running east of it, the road running south of it, the
 * street furniture along those roads, and the buildings inside the block.
 * Same seed + same block = same result, so blocks can be dropped and rebuilt.
 *
 * Fixes vs the old one-shot generator:
 *  - Buildings: frontage/depth measured in the building's own frame (rotated
 *    rows used the wrong axis), facades aligned to a setback line instead of
 *    centred on it, and side rows fitted between the front/back rows so
 *    corners no longer overlap.
 *  - Street furniture sits on the outer sidewalk edge, clear of the walking
 *    line and the traffic lanes.
 *  - No static cars in traffic lanes (moving traffic is simulated instead).
 */
export class BlockBuilder {
    /**
     * @param {import('./WorldLayout.js').WorldLayout} layout
     * @param {import('../core/AssetManager.js').AssetManager} am
     */
    constructor(layout, am) {
        this.layout = layout;
        this.am = am;
        const gen = am.getConfig();
        this.density = gen.density || {};
        this.roleIds = new Map();
        this.buildings = am.getAssetsByRole('building').filter(a => a.dimensions);
        const w = gen.world || {};
        this.stopLine = w.stopLineAsset && am.getModel(w.stopLineAsset) ? w.stopLineAsset : null;
        this.lightChance = w.trafficLightChance ?? 1;
        this.courtyards = w.courtyards || { parking: 0.45, park: 0.35 };
        this.parkedCars = ['car', 'truck'].flatMap(r => am.getAssetsByRole(r))
            .filter(a => a.dimensions && a.dimensions.x < 8.5);

        // Road hierarchy tiles: arterials keep lane dashes, local streets a
        // single centre line; quiet all-way-stop corners have no zebra stripes
        const have = list => (list || []).filter(id => am.getModel(id));
        const rt = w.roadTiles || {};
        this.roadTiles = {
            arterial: have(rt.arterial).length ? have(rt.arterial) : this.ids('road_straight'),
            local: have(rt.local).length ? have(rt.local) : this.ids('road_straight'),
        };
        const jt = w.junctionTiles || {};
        this.junctionTile = c => {
            const id = jt[c];
            return id && am.getModel(id) ? id : null;
        };
        const cs = w.controlSigns || {};
        this.controlSigns = {
            stop: am.getModel(cs.stop) ? cs.stop : null,
            priority: am.getModel(cs.priority) ? cs.priority : null,
        };
        const reserved = Object.values(cs);
        this.streetSigns = this.ids('sign').filter(id => !reserved.includes(id));
    }

    /** Loaded asset ids for a role, narrowed by world.assetsByRole if set. */
    ids(role) {
        if (!this.roleIds.has(role)) {
            let ids = this.am.getIdsByRole(role);
            const only = this.am.getConfig().world?.assetsByRole?.[role];
            if (only?.length) {
                const narrowed = ids.filter(id => only.includes(id));
                if (narrowed.length) ids = narrowed;
            }
            this.roleIds.set(role, ids);
        }
        return this.roleIds.get(role);
    }

    build(bx, bz) {
        const L = this.layout;
        const rand = mulberry32(seedOf(bx, bz, L.seed));
        const items = [];
        const colliders = [];
        const ctx = { rand, items, colliders };

        const X = L.lineX(bx), X1 = L.lineX(bx + 1);
        const Z = L.lineZ(bz), Z1 = L.lineZ(bz + 1);
        const E = L.half;

        // ── Intersection ──
        const control = L.control(bx, bz);
        this._put(ctx, this.junctionTile(control) || pick(rand, this.ids('road_crossing')), X, Z, 0);
        if (control === 'signal') this._trafficLights(ctx, X, Z);
        else this._stopSigns(ctx, bx, bz, X, Z);

        // ── Road east of the node (runs along X; model is authored along Z) ──
        const nx = Math.round((X1 - X - 2 * E) / L.segW);
        const rowCls = L.rowClass(bz);
        for (let s = 0; s < nx; s++) {
            const sx = X + E + L.segW / 2 + s * L.segW;
            // Approach tiles carry the stop bar for traffic entering the
            // junction at that end (tile's bar sits at its local +Z end)
            if (s === nx - 1 && this._stopBar(rowCls, bx + 1, bz, 0)) this._put(ctx, this.stopLine, sx, Z, HALF_PI);
            else if (s === 0 && this._stopBar(rowCls, bx, bz, 2)) this._put(ctx, this.stopLine, sx, Z, -HALF_PI);
            else this._put(ctx, this._roadPiece(rand, rowCls), sx, Z, HALF_PI);
        }
        this._streetFurniture(ctx, X + E, X1 - E, Z, 'x');

        // ── Road south of the node (runs along Z) ──
        const nz = Math.round((Z1 - Z - 2 * E) / L.segW);
        const colCls = L.colClass(bx);
        for (let s = 0; s < nz; s++) {
            const sz = Z + E + L.segW / 2 + s * L.segW;
            if (s === nz - 1 && this._stopBar(colCls, bx, bz + 1, 1)) this._put(ctx, this.stopLine, X, sz, 0);
            else if (s === 0 && this._stopBar(colCls, bx, bz, 3)) this._put(ctx, this.stopLine, X, sz, Math.PI);
            else this._put(ctx, this._roadPiece(rand, colCls), X, sz, 0);
        }
        this._streetFurniture(ctx, Z + E, Z1 - E, X, 'z');

        // ── Buildings ──
        this._buildings(ctx, X + L.facade, X1 - L.facade, Z + L.facade, Z1 - L.facade);

        return { items, colliders };
    }

    _roadPiece(rand, cls) {
        if (cls === 'arterial' && rand() < (this.density.specialRoad ?? 0.08)) {
            const special = this.ids('road_special').filter(id => (this.am.getAsset(id).dimensions?.y ?? 0) < 1);
            if (special.length) return pick(rand, special);
        }
        return pick(rand, this.roadTiles[cls]);
    }

    /**
     * Does the approach into node (i,j) heading d get a painted stop bar?
     * Only local streets (the stop-line tile has the local centre line) where
     * traffic must stop: signals and stop signs.
     */
    _stopBar(cls, i, j, d) {
        if (!this.stopLine || cls !== 'local') return false;
        const L = this.layout;
        return L.control(i, j) === 'signal' || L.stopsAt(i, j, d);
    }

    /**
     * Stop signs on the near-right of every approach that must stop, priority
     * signs on the main road at priority junctions. Signs face oncoming
     * traffic (model front is local +Z), on the sidewalk before the crosswalk.
     */
    _stopSigns(ctx, i, j, X, Z) {
        const L = this.layout;
        const lat = L.carriageHalf + 0.9, along = L.crosswalk + 3;
        const approaches = [
            { d: 3, x: X + lat, z: Z + along, r: 0 },           // northbound
            { d: 1, x: X - lat, z: Z - along, r: Math.PI },     // southbound
            { d: 0, x: X - along, z: Z + lat, r: -HALF_PI },    // eastbound
            { d: 2, x: X + along, z: Z - lat, r: HALF_PI },     // westbound
        ];
        for (const a of approaches) {
            const id = L.stopsAt(i, j, a.d) ? this.controlSigns.stop : this.controlSigns.priority;
            if (id) this._put(ctx, id, a.x, a.z, a.r, L.sidewalkY);
        }
    }

    /** Place an item and register its collider (from the role config). */
    _put(ctx, assetId, x, z, rotY, y = 0) {
        if (!assetId) return;
        const asset = this.am.getAsset(assetId);
        if (!asset || !asset.dimensions) return;
        ctx.items.push({ assetId, x, y, z, rotY });

        const col = this.am.roleConfig(asset.role).collider;
        if (!col) return;
        if (col === 'box') {
            ctx.colliders.push({
                type: 'box', x, z, rot: rotY,
                hx: asset.dimensions.x / 2, hz: asset.dimensions.z / 2,
            });
        } else if (typeof col === 'object' && col.r) {
            ctx.colliders.push({ type: 'circle', x, z, r: col.r });
        }
    }

    _trafficLights(ctx, X, Z) {
        const ids = this.ids('traffic_light');
        if (!ids.length) return;
        // Every signalled approach gets a light (world.trafficLightChance)
        const chance = this.lightChance;
        const o = this.layout.curb + 1.6;
        // One per approach, on its near-right corner, arm reaching over the lanes
        // (right-hand traffic). Model arm points along local +X.
        const corners = [
            { x: X + o, z: Z + o, r: Math.PI },   // northbound
            { x: X - o, z: Z - o, r: 0 },         // southbound
            { x: X - o, z: Z + o, r: HALF_PI },   // eastbound
            { x: X + o, z: Z - o, r: -HALF_PI },  // westbound
        ];
        for (const c of corners) {
            if (ctx.rand() < chance) this._put(ctx, pick(ctx.rand, ids), c.x, c.z, c.r);
        }
    }

    /**
     * Furniture along a road between a and b (along `axis`), road centre at c.
     * Everything sits near the outer sidewalk edge.
     */
    _streetFurniture(ctx, a, b, c, axis) {
        const { rand } = ctx;
        const d = this.density;
        const L = this.layout;
        const edge = L.curb - 0.6;      // just inside the outer sidewalk edge
        const len = b - a;
        const at = (t, side, extra = 0) => {
            const off = side * (edge + extra);
            return axis === 'x' ? { x: a + t, z: c + off } : { x: c + off, z: a + t };
        };
        // Facing: rotation that turns a model's +Z toward the road centre
        const face = side => (axis === 'x' ? (side > 0 ? Math.PI : 0) : side > 0 ? -HALF_PI : HALF_PI);

        for (const side of [-1, 1]) {
            const used = [];
            const free = (t, r) => used.every(u => Math.abs(u - t) > r);
            // Street lights every ~30 units, staggered per side
            for (let t = 12 + (side > 0 ? 15 : 0); t < len - 8; t += 30) {
                const p = at(t, side);
                this._put(ctx, pick(rand, this.ids('street_light')), p.x, p.z, face(side), L.sidewalkY);
                used.push(t);
            }
            // Trees
            for (let t = 8; t < len - 8; t += 10) {
                if (free(t, 4) && rand() < (d.tree ?? 0.15) * 2) {
                    const p = at(t, side);
                    this._put(ctx, pick(rand, this.ids('tree')), p.x, p.z, rand() * Math.PI * 2, L.sidewalkY);
                    used.push(t);
                }
            }
            // Signs, hydrants, bins
            for (let t = 6; t < len - 6; t += 7) {
                if (!free(t, 3)) continue;
                const r = rand();
                if (r < (d.sign ?? 0.04)) {
                    const p = at(t, side);
                    this._put(ctx, pick(rand, this.streetSigns), p.x, p.z, face(side), L.sidewalkY);
                    used.push(t);
                } else if (r < (d.sign ?? 0.04) + (d.clutter ?? 0.01) * 6) {
                    const p = at(t, side);
                    const small = this.ids('clutter').filter(id => (this.am.getAsset(id).dimensions?.x ?? 9) < 2.5);
                    this._put(ctx, pick(rand, small), p.x, p.z, rand() * Math.PI * 2, L.sidewalkY);
                    used.push(t);
                }
            }
            // Vendor
            if (len > 50 && rand() < (d.vendor ?? 0.1)) {
                const t = 20 + rand() * (len - 40);
                if (free(t, 5)) {
                    const p = at(t, side);
                    this._put(ctx, pick(rand, this.ids('vendor')), p.x, p.z, face(side), L.sidewalkY);
                    used.push(t);
                }
            }
            // Bus/tram shelter mid-block, on the verge between kerb and
            // facades: long side along the road, clear of the walking line
            if (side > 0 && len > 60 && rand() < (d.busStop ?? 0.3)) {
                const t = len / 2;
                const id = pick(rand, this.ids('shelter'));
                const dim = id && this.am.getAsset(id).dimensions;
                if (dim && free(t, Math.max(dim.x, dim.z) / 2 + 2)) {
                    const longX = dim.x >= dim.z;
                    const depth = longX ? dim.z : dim.x;
                    const p = at(t, side, depth / 2 + 0.3);
                    let rot = longX ? 0 : HALF_PI;          // long side along world X
                    if (axis === 'z') rot += HALF_PI;       // ...or along world Z
                    this._put(ctx, id, p.x, p.z, rot);
                    used.push(t);
                }
            }
        }
    }

    /** Pack buildings along the four sides of the block interior. */
    _buildings(ctx, x0, x1, z0, z1) {
        if (!this.buildings.length || x1 - x0 < 15 || z1 - z0 < 15) return;
        const maxDepthNS = (z1 - z0) / 2 - 1;
        const maxDepthEW = (x1 - x0) / 2 - 1;

        // Rotations: building's front (local +Z) faces the street of its row
        const north = this._row(ctx, x0, x1, maxDepthNS, (t, b) => ({ x: t, z: z0 + b.dimensions.z / 2, rot: Math.PI }));
        const south = this._row(ctx, x0, x1, maxDepthNS, (t, b) => ({ x: t, z: z1 - b.dimensions.z / 2, rot: 0 }));
        const zs = z0 + north + 1, ze = z1 - south - 1;
        const west = this._row(ctx, zs, ze, maxDepthEW, (t, b) => ({ x: x0 + b.dimensions.z / 2, z: t, rot: -HALF_PI }));
        const east = this._row(ctx, zs, ze, maxDepthEW, (t, b) => ({ x: x1 - b.dimensions.z / 2, z: t, rot: HALF_PI }));

        this._courtyard(ctx, x0 + west + 3, x1 - east - 3, z0 + north + 3, z1 - south - 3);
    }

    /**
     * Fill [a,b] with buildings side by side; `place(t, asset)` gives the
     * position for a building centred at t along the row. Returns the deepest
     * building placed (so side rows and the courtyard avoid it).
     *
     * Picks only buildings that still fit, never the same model twice in a
     * row, then spreads the leftover length evenly between the buildings so a
     * row has no hole at its end.
     */
    _row(ctx, a, b, maxDepth, place) {
        const { rand } = ctx;
        const minGap = 0.8;
        const chosen = [];
        let used = 0;
        let prev = null;
        for (;;) {
            const room = b - a - used - chosen.length * minGap;
            let fits = this.buildings.filter(x => x.dimensions.x <= room && x.dimensions.z <= maxDepth);
            if (fits.length > 1 && prev) fits = fits.filter(x => x.id !== prev);
            if (!fits.length) break;
            const asset = fits[Math.floor(rand() * fits.length)];
            chosen.push(asset);
            used += asset.dimensions.x;
            prev = asset.id;
        }
        if (!chosen.length) return 0;

        // Justify: equal gaps between buildings, a little at each end
        const slack = b - a - used;
        const gap = chosen.length > 1 ? Math.min(slack / (chosen.length - 1 + 0.5), 6) : 0;
        let cursor = a + (slack - gap * (chosen.length - 1)) / 2;
        let deepest = 0;
        for (const asset of chosen) {
            const p = place(cursor + asset.dimensions.x / 2, asset);
            this._put(ctx, asset.id, p.x, p.z, p.rot);
            deepest = Math.max(deepest, asset.dimensions.z);
            cursor += asset.dimensions.x + gap;
        }
        return deepest;
    }

    /**
     * Inside of the block, behind the buildings: a car park, a small park or
     * a plain yard (seen from above and from the gaps between buildings).
     */
    _courtyard(ctx, x0, x1, z0, z1) {
        const { rand } = ctx;
        const w = x1 - x0, h = z1 - z0;
        if (w < 12 || h < 12) return;
        const r = rand();
        const c = this.courtyards;

        if (r < c.parking && this.parkedCars.length) {
            // Rows of nose-in bays along the longer side, aisle in the middle
            const alongX = w >= h;
            const len = alongX ? w : h, wid = alongX ? h : w;
            const bay = 3.6, carLen = 8;
            const rows = wid >= carLen * 2 + 6 ? 2 : wid >= carLen ? 1 : 0;
            for (let row = 0; row < rows; row++) {
                const off = row === 0 ? carLen / 2 : wid - carLen / 2;
                for (let t = bay / 2; t + bay / 2 <= len; t += bay) {
                    if (rand() > 0.7) continue; // empty bay
                    const car = this.parkedCars[Math.floor(rand() * this.parkedCars.length)];
                    // Cars face +X in model space; point them across the row
                    const facing = row === 0 ? 1 : -1;
                    const x = alongX ? x0 + t : x0 + off;
                    const z = alongX ? z0 + off : z0 + t;
                    const rot = alongX ? (facing > 0 ? -HALF_PI : HALF_PI) : (facing > 0 ? 0 : Math.PI);
                    this._put(ctx, car.id, x, z, rot + (rand() - 0.5) * 0.06);
                }
            }
        } else if (r < c.parking + c.park) {
            // Loose grid of trees
            const trees = this.ids('tree');
            const step = Math.max(7, Math.sqrt((w * h) / 70));   // at most ~70 trees
            for (let x = x0 + 4; x < x1 - 2; x += step) {
                for (let z = z0 + 4; z < z1 - 2; z += step) {
                    if (rand() < 0.75) {
                        this._put(ctx, pick(rand, trees), x + (rand() - 0.5) * 3, z + (rand() - 0.5) * 3, rand() * Math.PI * 2);
                    }
                }
            }
        }
    }
}
