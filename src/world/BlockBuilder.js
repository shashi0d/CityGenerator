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
        this._put(ctx, pick(rand, this.ids('road_crossing')), X, Z, 0);
        this._trafficLights(ctx, X, Z);

        // ── Road east of the node (runs along X; model is authored along Z) ──
        const nx = Math.round((X1 - X - 2 * E) / L.segW);
        for (let s = 0; s < nx; s++) {
            const sx = X + E + L.segW / 2 + s * L.segW;
            this._put(ctx, this._roadPiece(rand), sx, Z, HALF_PI);
        }
        this._streetFurniture(ctx, X + E, X1 - E, Z, 'x');

        // ── Road south of the node (runs along Z) ──
        const nz = Math.round((Z1 - Z - 2 * E) / L.segW);
        for (let s = 0; s < nz; s++) {
            const sz = Z + E + L.segW / 2 + s * L.segW;
            this._put(ctx, this._roadPiece(rand), X, sz, 0);
        }
        this._streetFurniture(ctx, Z + E, Z1 - E, X, 'z');

        // ── Buildings ──
        this._buildings(ctx, X + L.facade, X1 - L.facade, Z + L.facade, Z1 - L.facade);

        return { items, colliders };
    }

    _roadPiece(rand) {
        if (rand() < (this.density.specialRoad ?? 0.08)) {
            const special = this.ids('road_special').filter(id => (this.am.getAsset(id).dimensions?.y ?? 0) < 1);
            if (special.length) return pick(rand, special);
        }
        return pick(rand, this.ids('road_straight'));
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
        const chance = this.density.trafficLight ?? 0.6;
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
                    this._put(ctx, pick(rand, this.ids('sign')), p.x, p.z, face(side), L.sidewalkY);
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
            // Bus/tram shelter mid-block, set back onto the verge
            if (side > 0 && len > 60 && rand() < (d.busStop ?? 0.3)) {
                const t = len / 2;
                if (free(t, 6)) {
                    const p = at(t, side, 1.8);
                    const rot = axis === 'x' ? HALF_PI : 0;
                    this._put(ctx, pick(rand, this.ids('shelter')), p.x, p.z, rot);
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
        const zs = z0 + north + 2, ze = z1 - south - 2;
        this._row(ctx, zs, ze, maxDepthEW, (t, b) => ({ x: x0 + b.dimensions.z / 2, z: t, rot: -HALF_PI }));
        this._row(ctx, zs, ze, maxDepthEW, (t, b) => ({ x: x1 - b.dimensions.z / 2, z: t, rot: HALF_PI }));
    }

    /**
     * Fill [a,b] with buildings side by side; `place(t, asset)` gives the
     * position for a building centred at t along the row. Returns the deepest
     * building placed (so side rows can avoid the corners).
     */
    _row(ctx, a, b, maxDepth, place) {
        const { rand } = ctx;
        let cursor = a;
        let deepest = 0;
        let misses = 0;
        while (cursor < b && misses < 12) {
            const asset = this.buildings[Math.floor(rand() * this.buildings.length)];
            const w = asset.dimensions.x, dep = asset.dimensions.z;
            if (cursor + w > b || dep > maxDepth) { misses++; continue; }
            const p = place(cursor + w / 2, asset);
            this._put(ctx, asset.id, p.x, p.z, p.rot);
            deepest = Math.max(deepest, dep);
            cursor += w + 1 + rand() * 2;
            misses = 0;
        }
        return deepest;
    }
}
