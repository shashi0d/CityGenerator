/**
 * ChunkStreamer — keeps the blocks around a focus point built, and drops the
 * rest.
 *
 *  - Load: every block whose footprint is within `loadRadius` of the focus.
 *    Nearest first, at most `maxBuildsPerFrame` per frame to avoid hitches.
 *  - Unload: blocks farther than `unloadRadius` (> loadRadius, so a block on
 *    the border doesn't flicker in and out). Unloading frees its instance
 *    slots and colliders; GPU geometry is shared, so nothing to re-upload.
 */
export class ChunkStreamer {
    /**
     * @param {import('./WorldLayout.js').WorldLayout} layout
     * @param {import('./BlockBuilder.js').BlockBuilder} builder
     * @param {import('./InstancedWorld.js').InstancedWorld} world
     * @param {import('./Colliders.js').Colliders} colliders
     */
    constructor(layout, builder, world, colliders, opts) {
        this.layout = layout;
        this.builder = builder;
        this.world = world;
        this.colliders = colliders;
        this.loadRadius = opts.loadRadius;
        this.unloadRadius = opts.unloadRadius;
        this.maxBuildsPerFrame = opts.maxBuildsPerFrame ?? 2;
        this.ground = opts.ground || null;   // GroundLayer for lot surfaces
        /** @type {Map<string, {bx:number,bz:number,handles:object[],colliders:object[]}>} */
        this.loaded = new Map();
        this.queue = [];
        this._lastScan = null;
    }

    key(bx, bz) {
        return bx + ',' + bz;
    }

    _distToBlock(bx, bz, x, z) {
        const r = this.layout.blockRect(bx, bz);
        const dx = Math.max(r.x0 - x, 0, x - r.x1);
        const dz = Math.max(r.z0 - z, 0, z - r.z1);
        return Math.hypot(dx, dz);
    }

    isLoadedAt(x, z) {
        const { bx, bz } = this.layout.blockAt(x, z);
        return this.loaded.has(this.key(bx, bz));
    }

    isNodeLoaded(i, j) {
        return this.loaded.has(this.key(i, j));
    }

    /** Fraction of the wanted blocks that are built (for the loading screen). */
    get pending() {
        return this.queue.length;
    }

    update(x, z) {
        if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        // Written as !(d <= 8) so a bad previous scan can never freeze streaming
        const moved = !this._lastScan || !(Math.hypot(x - this._lastScan.x, z - this._lastScan.z) <= 8);
        if (moved) {
            this._lastScan = { x, z };
            this._scan(x, z);
        }
        let built = 0;
        while (this.queue.length && built < this.maxBuildsPerFrame) {
            const b = this.queue.shift();
            if (this.loaded.has(this.key(b.bx, b.bz))) continue;
            if (this._distToBlock(b.bx, b.bz, x, z) > this.loadRadius) continue;
            this._load(b.bx, b.bz);
            built++;
        }
    }

    /** Build everything currently wanted, synchronously (initial load). */
    fill(x, z) {
        if (!Number.isFinite(x) || !Number.isFinite(z)) throw new TypeError('fill(x, z) needs two numbers');
        this._lastScan = { x, z };
        this._scan(x, z);
        while (this.queue.length) {
            const b = this.queue.shift();
            if (!this.loaded.has(this.key(b.bx, b.bz))) this._load(b.bx, b.bz);
        }
    }

    _scan(x, z) {
        const L = this.layout;
        const R = this.loadRadius;
        const bx0 = L.blockAt(x - R, z).bx - 1, bx1 = L.blockAt(x + R, z).bx + 1;
        const bz0 = L.blockAt(x, z - R).bz - 1, bz1 = L.blockAt(x, z + R).bz + 1;

        const want = [];
        for (let bx = bx0; bx <= bx1; bx++) {
            for (let bz = bz0; bz <= bz1; bz++) {
                const d = this._distToBlock(bx, bz, x, z);
                if (d <= R && !this.loaded.has(this.key(bx, bz))) want.push({ bx, bz, d });
            }
        }
        want.sort((a, b) => a.d - b.d);
        this.queue = want;

        for (const [k, b] of this.loaded) {
            if (this._distToBlock(b.bx, b.bz, x, z) > this.unloadRadius) {
                this._unload(b);
                this.loaded.delete(k);
            }
        }
    }

    _load(bx, bz) {
        const { items, colliders, grounds = [] } = this.builder.build(bx, bz);
        const handles = [];
        for (const it of items) {
            const h = this.world.add(it.assetId, it.x, it.y, it.z, it.rotY, it.tint);
            if (h) handles.push(h);
        }
        for (const c of colliders) this.colliders.add(c);
        const groundHandles = this.ground ? grounds.map(g => this.ground.add(g)) : [];
        this.loaded.set(this.key(bx, bz), { bx, bz, handles, colliders, groundHandles });
    }

    _unload(block) {
        for (const h of block.handles) this.world.remove(h);
        for (const c of block.colliders) this.colliders.remove(c);
        if (this.ground) for (const g of block.groundHandles) this.ground.remove(g);
        block.groundHandles.length = 0;
        block.handles.length = 0;
        block.colliders.length = 0;
    }

    dispose() {
        for (const b of this.loaded.values()) this._unload(b);
        this.loaded.clear();
        this.queue.length = 0;
    }
}
