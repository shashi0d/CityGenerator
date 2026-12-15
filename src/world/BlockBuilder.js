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
        // Car-park bays are 3.6 wide: only vehicles that fit; vans and small
        // trucks park in service yards instead
        this.serviceVehicles = ['car', 'truck'].flatMap(r => am.getAssetsByRole(r))
            .filter(a => a.dimensions && a.dimensions.x < 8.5);
        this.parkedCars = this.serviceVehicles.filter(a => a.dimensions.z < 3.3);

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
        const grounds = [];
        const ctx = { rand, items, colliders, grounds, character: this.character(bx, bz) };

        const X = L.lineX(bx), X1 = L.lineX(bx + 1);
        const Z = L.lineZ(bz), Z1 = L.lineZ(bz + 1);
        const E = L.half;

        // ── Intersection ──
        const control = L.control(bx, bz);
        this._put(ctx, this.junctionTile(control) || pick(rand, this.ids('road_crossing')), X, Z, 0);
        if (control === 'signal') this._trafficLights(ctx, bx, bz, X, Z);
        else this._stopSigns(ctx, bx, bz, X, Z);

        // ── Road east of the node (runs along X; model is authored along Z) ──
        const nx = Math.round((X1 - X - 2 * E) / L.segW);
        const rowCls = L.rowClass(bz);
        const closedX = L.segmentClosed(bx, bz, 'x');
        for (let s = 0; s < nx; s++) {
            const sx = X + E + L.segW / 2 + s * L.segW;
            // Approach tiles carry the stop bar for traffic entering the
            // junction at that end (tile's bar sits at its local +Z end)
            if (closedX) this._put(ctx, pick(rand, this.roadTiles.local), sx, Z, HALF_PI);
            else if (s === nx - 1 && this._stopBar(rowCls, bx + 1, bz, 0)) this._put(ctx, this.stopLine, sx, Z, HALF_PI);
            else if (s === 0 && this._stopBar(rowCls, bx, bz, 2)) this._put(ctx, this.stopLine, sx, Z, -HALF_PI);
            else this._put(ctx, this._roadPiece(rand, rowCls), sx, Z, HALF_PI);
        }
        this._streetFurniture(ctx, X + E, X1 - E, Z, 'x');
        if (closedX) this._plaza(ctx, X + E, X1 - E, Z, 'x');

        // ── Road south of the node (runs along Z) ──
        const nz = Math.round((Z1 - Z - 2 * E) / L.segW);
        const colCls = L.colClass(bx);
        const closedZ = L.segmentClosed(bx, bz, 'z');
        for (let s = 0; s < nz; s++) {
            const sz = Z + E + L.segW / 2 + s * L.segW;
            if (closedZ) this._put(ctx, pick(rand, this.roadTiles.local), X, sz, 0);
            else if (s === nz - 1 && this._stopBar(colCls, bx, bz + 1, 1)) this._put(ctx, this.stopLine, X, sz, 0);
            else if (s === 0 && this._stopBar(colCls, bx, bz, 3)) this._put(ctx, this.stopLine, X, sz, Math.PI);
            else this._put(ctx, this._roadPiece(rand, colCls), X, sz, 0);
        }
        this._streetFurniture(ctx, Z + E, Z1 - E, X, 'z');
        if (closedZ) this._plaza(ctx, Z + E, Z1 - E, X, 'z');

        // ── Buildings ──
        this._buildings(ctx, X + L.facade, X1 - L.facade, Z + L.facade, Z1 - L.facade);

        return { items, colliders, grounds };
    }

    /**
     * Look of a block: the more spacious of the districts its two axes fall
     * in (a residential street crossing a downtown avenue stays residential).
     */
    character(bx, bz) {
        const L = this.layout;
        const a = L.xs.district(bx).type, b = L.zs.district(bz).type;
        const t = a.blockMinM >= b.blockMinM ? a : b;
        return t.character || DEFAULT_CHARACTER[t.name] || DEFAULT_CHARACTER.midtown;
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
            if (L.armClosed(i, j, (a.d + 2) % 4)) continue;   // no traffic comes from a plaza
            const id = L.stopsAt(i, j, a.d) ? this.controlSigns.stop : this.controlSigns.priority;
            if (id) this._put(ctx, id, a.x, a.z, a.r, L.sidewalkY);
        }
    }

    /** Place an item and register its collider (from the role config). */
    _put(ctx, assetId, x, z, rotY, y, tint = null) {
        if (!assetId) return;
        const asset = this.am.getAsset(assetId);
        if (!asset || !asset.dimensions) return;
        // Road tiles carry their own height; everything else stands on the
        // sidewalk/lot grade unless told otherwise (e.g. plaza on the road)
        if (y === undefined) y = asset.role.startsWith('road') ? 0 : this.layout.sidewalkY;
        ctx.items.push({ assetId, x, y, z, rotY, tint });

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

    _trafficLights(ctx, i, j, X, Z) {
        const ids = this.ids('traffic_light');
        if (!ids.length) return;
        // Every signalled approach gets a light (world.trafficLightChance)
        const chance = this.lightChance;
        const o = this.layout.curb + 1.6;
        // One per approach, on its near-right corner, arm reaching over the lanes
        // (right-hand traffic). Model arm points along local +X.
        const corners = [
            { d: 3, x: X + o, z: Z + o, r: Math.PI },   // northbound
            { d: 1, x: X - o, z: Z - o, r: 0 },         // southbound
            { d: 0, x: X - o, z: Z + o, r: HALF_PI },   // eastbound
            { d: 2, x: X + o, z: Z - o, r: -HALF_PI },  // westbound
        ];
        for (const c of corners) {
            if (this.layout.armClosed(i, j, (c.d + 2) % 4)) continue;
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

    /**
     * Street closed to traffic: barriers across both ends, then trees,
     * stalls and benches down the middle of the old carriageway.
     */
    _plaza(ctx, a, b, c, axis) {
        const { rand } = ctx;
        const L = this.layout;
        const at = (t, off) => (axis === 'x' ? { x: a + t, z: c + off } : { x: c + off, z: a + t });
        const across = axis === 'x' ? 0 : HALF_PI;          // barrier long side across the road
        const barriers = this.ids('barrier').filter(id => (this.am.getAsset(id).dimensions?.x ?? 0) > 4);
        if (barriers.length) {
            const w = this.am.getAsset(barriers[0]).dimensions.x;
            const n = Math.max(1, Math.floor((2 * L.carriageHalf) / (w + 0.3)));
            for (const t of [1.2, b - a - 1.2]) {
                for (let k = 0; k < n; k++) {
                    const off = -((n - 1) * (w + 0.3)) / 2 + k * (w + 0.3);
                    const p = at(t, off);
                    this._put(ctx, pick(rand, barriers), p.x, p.z, across, L.roadY);
                }
            }
        }
        const len = b - a;
        for (let t = 9; t < len - 9; t += 8 + rand() * 4) {
            const p = at(t, (rand() - 0.5) * 4);
            const r = rand();
            if (r < 0.55) this._put(ctx, pick(rand, this.ids('tree')), p.x, p.z, rand() * Math.PI * 2, L.roadY);
            else if (r < 0.75) this._put(ctx, pick(rand, this.ids('vendor')), p.x, p.z, rand() * Math.PI * 2, L.roadY);
            else if (r < 0.9) this._put(ctx, pick(rand, this.ids('street_light')), p.x, p.z, across, L.roadY);
        }
    }

    /**
     * The block interior: building rows facing all four streets, lot
     * surfaces (forecourts/lawns around the buildings) and whatever fills the
     * middle — back gardens, a park, a car park or a service yard — chosen
     * by the district's character.
     */
    _buildings(ctx, x0, x1, z0, z1) {
        const L = this.layout;
        const ch = ctx.character;
        // Lot = everything between the sidewalks, at sidewalk grade
        const lot = { x0: x0 - (L.facade - L.curb), x1: x1 + (L.facade - L.curb), z0: z0 - (L.facade - L.curb), z1: z1 + (L.facade - L.curb) };
        if (!this.buildings.length || x1 - x0 < 15 || z1 - z0 < 15) {
            this._ground(ctx, lot, ch.ground);
            return;
        }
        const maxDepthNS = (z1 - z0) / 2 - 1;
        const maxDepthEW = (x1 - x0) / 2 - 1;

        // Rotations: building's front (local +Z) faces the street of its row
        const north = this._row(ctx, x0, x1, maxDepthNS, (t, b) => ({ x: t, z: z0 + b.dimensions.z / 2, rot: Math.PI }));
        const south = this._row(ctx, x0, x1, maxDepthNS, (t, b) => ({ x: t, z: z1 - b.dimensions.z / 2, rot: 0 }));
        const zs = z0 + north + 1, ze = z1 - south - 1;
        const west = this._row(ctx, zs, ze, maxDepthEW, (t, b) => ({ x: x0 + b.dimensions.z / 2, z: t, rot: -HALF_PI }));
        const east = this._row(ctx, zs, ze, maxDepthEW, (t, b) => ({ x: x1 - b.dimensions.z / 2, z: t, rot: HALF_PI }));

        // Courtyard behind the rows; the ring around it is forecourt/lawn
        const c = { x0: x0 + west + 2, x1: x1 - east - 2, z0: z0 + north + 2, z1: z1 - south - 2 };
        if (c.x1 - c.x0 < 10 || c.z1 - c.z0 < 10) {
            this._ground(ctx, lot, ch.ground);
            return;
        }
        this._ground(ctx, { ...lot, z1: c.z0 }, ch.ground);
        this._ground(ctx, { ...lot, z0: c.z1 }, ch.ground);
        this._ground(ctx, { x0: lot.x0, x1: c.x0, z0: c.z0, z1: c.z1 }, ch.ground);
        this._ground(ctx, { x0: c.x1, x1: lot.x1, z0: c.z0, z1: c.z1 }, ch.ground);
        this._courtyard(ctx, c);
    }

    _ground(ctx, r, kind, shade = 1) {
        if (r.x1 - r.x0 < 0.05 || r.z1 - r.z0 < 0.05) return;
        ctx.grounds.push({ ...r, y: this.layout.sidewalkY - 0.002, kind, shade });
    }

    /**
     * Fill [a,b] with buildings side by side; `place(t, asset)` gives the
     * position for a building centred at t along the row. Returns the deepest
     * building placed (so side rows and the courtyard avoid it).
     *
     * Picks only buildings that still fit, never the same model twice in a
     * row, then spreads the leftover length evenly. Districts with a
     * frontage below 1 leave some plots empty (side gardens), never the
     * corner ones.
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

        const slack = b - a - used;
        const gap = chosen.length > 1 ? Math.min(slack / (chosen.length - 1 + 0.5), 6) : 0;
        let cursor = a + (slack - gap * (chosen.length - 1)) / 2;
        let deepest = 0;
        const frontage = ctx.character.frontage ?? 1;
        let lastPlaced = null;
        chosen.forEach((asset, k) => {
            const corner = k === 0 || k === chosen.length - 1;
            // Leaving a plot empty must not put two identical models side by side
            const mayDrop = !corner && chosen[k + 1].id !== lastPlaced;
            if (!mayDrop || rand() < frontage) {
                lastPlaced = asset.id;
                const p = place(cursor + asset.dimensions.x / 2, asset);
                this._put(ctx, asset.id, p.x, p.z, p.rot, undefined, this._tint(rand));
                deepest = Math.max(deepest, asset.dimensions.z);
            }
            cursor += asset.dimensions.x + gap;
        });
        return deepest;
    }

    /** Subtle per-building colour variation so 9 models don't read as stamps. */
    _tint(rand) {
        const tints = BUILDING_TINTS;
        const t = tints[Math.floor(rand() * tints.length)];
        const v = 0.92 + rand() * 0.14;
        return { r: t[0] * v, g: t[1] * v, b: t[2] * v };
    }

    /** Middle of the block, per the district character. */
    _courtyard(ctx, c) {
        const { rand } = ctx;
        const kinds = ctx.character.courtyards;
        let r = rand() * Object.values(kinds).reduce((a, b) => a + b, 0);
        let kind = 'yard';
        for (const [k, w] of Object.entries(kinds)) {
            r -= w;
            if (r < 0) { kind = k; break; }
        }
        if (kind === 'parking' && !this.parkedCars.length) kind = 'yard';
        if (kind === 'parking') this._parking(ctx, c);
        else if (kind === 'park') this._park(ctx, c);
        else if (kind === 'gardens') this._gardens(ctx, c);
        else this._yard(ctx, c);
    }

    _parking(ctx, c) {
        const { rand } = ctx;
        this._ground(ctx, c, 'asphalt');
        const w = c.x1 - c.x0, h = c.z1 - c.z0;
        const alongX = w >= h;
        const len = alongX ? w : h, wid = alongX ? h : w;
        const bay = 3.6, carLen = 8;
        const rows = wid >= carLen * 2 + 6 ? 2 : wid >= carLen ? 1 : 0;
        for (let row = 0; row < rows; row++) {
            const off = row === 0 ? carLen / 2 + 0.5 : wid - carLen / 2 - 0.5;
            for (let t = bay; t + bay / 2 <= len - 2; t += bay) {
                if (rand() > 0.55) continue; // empty bay
                const car = this.parkedCars[Math.floor(rand() * this.parkedCars.length)];
                const facing = row === 0 ? 1 : -1;
                const x = alongX ? c.x0 + t : c.x0 + off;
                const z = alongX ? c.z0 + off : c.z0 + t;
                const rot = alongX ? (facing > 0 ? -HALF_PI : HALF_PI) : (facing > 0 ? 0 : Math.PI);
                this._put(ctx, car.id, x, z, rot + (rand() - 0.5) * 0.12);
            }
        }
    }

    _park(ctx, c) {
        const { rand } = ctx;
        this._ground(ctx, c, 'park');
        const w = c.x1 - c.x0, h = c.z1 - c.z0;
        const trees = this.ids('tree');
        const step = Math.max(7, Math.sqrt((w * h) / 60));
        // Jittered grid, clamped so no tree leaves the courtyard
        const m = 2.5;
        const clamp = (v, a, b) => Math.min(b - m, Math.max(a + m, v));
        for (let x = c.x0 + 4; x < c.x1 - 3; x += step) {
            for (let z = c.z0 + 4; z < c.z1 - 3; z += step) {
                if (rand() < 0.7) {
                    const tx = clamp(x + (rand() - 0.5) * step * 0.6, c.x0, c.x1);
                    const tz = clamp(z + (rand() - 0.5) * step * 0.6, c.z0, c.z1);
                    this._put(ctx, pick(rand, trees), tx, tz, rand() * Math.PI * 2);
                }
            }
        }
    }

    /**
     * Back gardens: the courtyard is split down the middle (each half
     * belongs to the row facing away from it), then into plots across that,
     * with hedges between plots and the odd tree.
     */
    _gardens(ctx, c) {
        const { rand } = ctx;
        const trees = this.ids('tree');
        const w = c.x1 - c.x0, h = c.z1 - c.z0;
        const alongX = w >= h;                 // plots line up along the long side
        const hedge = 0.7;
        const mid = alongX ? (c.z0 + c.z1) / 2 : (c.x0 + c.x1) / 2;
        const halves = alongX
            ? [{ ...c, z1: mid - hedge / 2 }, { ...c, z0: mid + hedge / 2 }]
            : [{ ...c, x1: mid - hedge / 2 }, { ...c, x0: mid + hedge / 2 }];
        this._ground(ctx, alongX ? { ...c, z0: mid - hedge / 2, z1: mid + hedge / 2 } : { ...c, x0: mid - hedge / 2, x1: mid + hedge / 2 }, 'hedge');
        // Very deep halves get a back hedge, so plots stay garden-sized
        // (≤ ~24 units deep) and the rest becomes a shared green
        const maxDepth = 24;
        for (const half of [...halves]) {
            const d0 = alongX ? half.z0 : half.x0, d1 = alongX ? half.z1 : half.x1;
            if (d1 - d0 <= maxDepth + 6) continue;
            const nearRow = half === halves[0] ? d0 : d1;      // plots hug the row they belong to
            const cut = half === halves[0] ? nearRow + maxDepth : nearRow - maxDepth;
            const green = half === halves[0] ? [cut + hedge, d1] : [d0, cut - hedge];
            const hedgeBand = half === halves[0] ? [cut, cut + hedge] : [cut - hedge, cut];
            const set = (r, [p, q]) => (alongX ? { ...r, z0: p, z1: q } : { ...r, x0: p, x1: q });
            this._ground(ctx, set(half, hedgeBand), 'hedge');
            this._ground(ctx, set(half, green), 'park');
            const trees = this.ids('tree');
            const gl = alongX ? [half.x0, half.x1] : [half.z0, half.z1];
            for (let t = gl[0] + 6; t < gl[1] - 4; t += 9 + rand() * 6) {
                const g = (green[0] + green[1]) / 2 + (rand() - 0.5) * Math.max(0, green[1] - green[0] - 5);
                if (rand() < 0.6) this._put(ctx, pick(rand, trees), alongX ? t : g, alongX ? g : t, rand() * Math.PI * 2);
            }
            Object.assign(half, set(half, half === halves[0] ? [d0, cut] : [cut, d1]));
        }
        for (const half of halves) {
            const a0 = alongX ? half.x0 : half.z0, a1 = alongX ? half.x1 : half.z1;
            let t = a0;
            while (t < a1 - 0.1) {
                let plot = 9 + rand() * 8;
                if (a1 - (t + plot) < 7) plot = a1 - t;       // don't leave a sliver
                const p = alongX ? { ...half, x0: t, x1: Math.min(a1, t + plot - hedge) } : { ...half, z0: t, z1: Math.min(a1, t + plot - hedge) };
                this._ground(ctx, p, rand() < 0.15 ? 'yard' : 'garden', 0.9 + rand() * 0.2);
                if (t + plot < a1) {
                    const hdg = alongX ? { ...half, x0: t + plot - hedge, x1: t + plot } : { ...half, z0: t + plot - hedge, z1: t + plot };
                    this._ground(ctx, hdg, 'hedge');
                }
                const pw = (p.x1 - p.x0), pd = (p.z1 - p.z0);
                if (rand() < 0.45 && pw > 5 && pd > 5) {
                    this._put(ctx, pick(rand, trees), p.x0 + pw * (0.3 + rand() * 0.4), p.z0 + pd * (0.3 + rand() * 0.4), rand() * Math.PI * 2);
                }
                t += plot;
            }
        }
    }

    /**
     * Service yard: concrete with delivery vehicles parked against the back
     * walls, clusters of crates/barrels, and a tree island in big ones.
     */
    _yard(ctx, c) {
        const { rand } = ctx;
        this._ground(ctx, c, 'yard');
        const w = c.x1 - c.x0, h = c.z1 - c.z0;
        const alongX = w >= h;
        const len = alongX ? w : h;
        // Vehicles nose-in along both long edges
        if (this.serviceVehicles.length) {
            const depth = alongX ? h : w;
            for (const edge of depth >= 2 * 9 + 4 ? [0, 1] : [0]) {
                // Ends of the yard are kept for crate stacks (t = 5 ± 2.2)
                for (let t = 12 + rand() * 6; t < len - 12; t += 9 + rand() * 14) {
                    const car = this.serviceVehicles[Math.floor(rand() * this.serviceVehicles.length)];
                    const off = edge === 0 ? 4.5 : (alongX ? h : w) - 4.5;
                    const x = alongX ? c.x0 + t : c.x0 + off, z = alongX ? c.z0 + off : c.z0 + t;
                    const rot = alongX ? (edge === 0 ? -HALF_PI : HALF_PI) : (edge === 0 ? 0 : Math.PI);
                    this._put(ctx, car.id, x, z, rot + (rand() - 0.5) * 0.15);
                }
            }
        }
        // Crate/barrel clusters near the ends
        const stock = this.ids('clutter').filter(id => /Box|Barrel|Crate|Pallet/i.test(id));
        if (stock.length) {
            for (const t of [5, len - 5]) {
                const cx = alongX ? c.x0 + t : (c.x0 + c.x1) / 2, cz = alongX ? (c.z0 + c.z1) / 2 : c.z0 + t;
                for (let k = 0; k < 4; k++) {
                    if (rand() < 0.25) continue;
                    const ox = ((k % 2) - 0.5) * 2.6, oz = (Math.floor(k / 2) - 0.5) * 2.6;
                    this._put(ctx, pick(rand, stock), cx + ox, cz + oz, (rand() - 0.5) * 0.4);
                }
            }
        }
        // Planted island down the middle of large yards
        if (len > 60 && (alongX ? h : w) > 24) {
            const isl = alongX
                ? { x0: c.x0 + 14, x1: c.x1 - 14, z0: (c.z0 + c.z1) / 2 - 2, z1: (c.z0 + c.z1) / 2 + 2 }
                : { x0: (c.x0 + c.x1) / 2 - 2, x1: (c.x0 + c.x1) / 2 + 2, z0: c.z0 + 14, z1: c.z1 - 14 };
            // Island sits on the yard: carve the yard around it is overkill; a
            // hedge-coloured strip reads as a planter from any distance
            ctx.grounds.push({ ...isl, y: this.layout.sidewalkY + 0.01, kind: 'hedge', shade: 1.1 });
            for (let t = 16; t < len - 16; t += 10) {
                const p = alongX ? { x: c.x0 + t, z: (c.z0 + c.z1) / 2 } : { x: (c.x0 + c.x1) / 2, z: c.z0 + t };
                this._put(ctx, pick(rand, this.ids('tree')), p.x, p.z, rand() * Math.PI * 2);
            }
        }
    }
}

/** Multipliers on building textures: neutral, warm, cool, sandy, rosy. */
const BUILDING_TINTS = [
    [1, 1, 1], [1.06, 0.98, 0.9], [0.92, 0.97, 1.05], [1.04, 1.02, 0.92], [1.05, 0.95, 0.95], [0.96, 1.0, 0.96],
];

/** District look, by district name, unless info.json gives a `character`. */
const DEFAULT_CHARACTER = {
    downtown: { ground: 'paving', frontage: 1, courtyards: { parking: 0.5, yard: 0.35, park: 0.15 } },
    midtown: { ground: 'paving', frontage: 0.95, courtyards: { parking: 0.3, gardens: 0.35, park: 0.2, yard: 0.15 } },
    residential: { ground: 'lawn', frontage: 0.78, courtyards: { gardens: 0.75, park: 0.2, parking: 0.05 } },
};
