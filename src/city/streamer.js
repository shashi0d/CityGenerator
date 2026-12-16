/**
 * CityStreamer — keeps the macro cells around a focus point built.
 *
 * A chunk is one macro cell (interior + its west/north arterials). Chunks
 * whose bounds come within `radius` of the focus are built, nearest first,
 * within a per-frame time budget; chunks beyond `unloadRadius` are removed
 * along with their instances, colliders and ground. Everything is rebuilt
 * identically if you come back.
 */
export class CityStreamer {
    /**
     * @param {import('./plan.js').CityPlan} plan
     * @param {import('./builder.js').CellBuilder} builder
     * @param {{ add(it): any, remove(h): void }} renderer
     * @param {{ add(s): void, remove(s): void }} colliders
     * @param {{ add(r): any, remove(h): void } | null} ground
     */
    constructor(plan, builder, renderer, colliders, ground, opts = {}) {
        this.plan = plan;
        this.builder = builder;
        this.renderer = renderer;
        this.colliders = colliders;
        this.ground = ground;
        this.T = builder.T;
        this.radius = opts.radius ?? 260;
        this.unloadRadius = opts.unloadRadius ?? this.radius + 80;
        this.budgetMs = opts.budgetMs ?? 6;
        this.loaded = new Map();
        this.queue = [];
        this.onLoad = null;
        this.onUnload = null;
    }

    key(k, m) { return k + ',' + m; }

    /** Chunk (k, m) that owns tile (tx, tz). */
    chunkOf(tx, tz) {
        return [this.plan.xl.find(tx), this.plan.zl.find(tz)];
    }

    isTileLoaded(tx, tz) {
        const [k, m] = this.chunkOf(tx, tz);
        return this.loaded.has(this.key(k, m));
    }

    /** World bounds of chunk (k, m), metres. */
    bounds(k, m) {
        const T = this.T, p = this.plan;
        return { x0: (p.xl.at(k) - 0.5) * T, x1: (p.xl.at(k + 1) - 0.5) * T, z0: (p.zl.at(m) - 0.5) * T, z1: (p.zl.at(m + 1) - 0.5) * T };
    }

    _dist(b, x, z) {
        const dx = Math.max(b.x0 - x, 0, x - b.x1), dz = Math.max(b.z0 - z, 0, z - b.z1);
        return Math.hypot(dx, dz);
    }

    _wanted(x, z, r) {
        const T = this.T, p = this.plan;
        const out = [];
        const k0 = p.xl.find(Math.floor((x - r) / T)), k1 = p.xl.find(Math.ceil((x + r) / T));
        const m0 = p.zl.find(Math.floor((z - r) / T)), m1 = p.zl.find(Math.ceil((z + r) / T));
        for (let k = k0; k <= k1; k++) {
            for (let m = m0; m <= m1; m++) {
                const d = this._dist(this.bounds(k, m), x, z);
                if (d <= r) out.push({ k, m, d });
            }
        }
        return out.sort((a, b) => a.d - b.d);
    }

    update(x, z) {
        if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        for (const [key, c] of this.loaded) {
            if (this._dist(this.bounds(c.k, c.m), x, z) > this.unloadRadius) this._unload(key, c);
        }
        this.queue = this._wanted(x, z, this.radius).filter(c => !this.loaded.has(this.key(c.k, c.m)));
        const t0 = performance.now();
        while (this.queue.length && performance.now() - t0 < this.budgetMs) {
            const c = this.queue.shift();
            this._load(c.k, c.m);
        }
    }

    /** Build everything in range now (start-up, teleports, tests). */
    fill(x, z) {
        if (!Number.isFinite(x) || !Number.isFinite(z)) throw new TypeError('fill() needs numbers');
        for (const c of this._wanted(x, z, this.radius)) {
            if (!this.loaded.has(this.key(c.k, c.m))) this._load(c.k, c.m);
        }
        this.queue = [];
    }

    get pending() { return this.queue.length; }

    _load(k, m) {
        const out = this.builder.build(k, m);
        const chunk = {
            k, m,
            handles: out.items.map(it => this.renderer.add(it)),
            colliders: out.colliders,
            grounds: this.ground ? out.grounds.map(g => this.ground.add(g)) : [],
            tiles: out.tiles,
        };
        for (const c of out.colliders) this.colliders.add(c);
        this.loaded.set(this.key(k, m), chunk);
        this.onLoad?.(chunk);
    }

    _unload(key, c) {
        for (const h of c.handles) this.renderer.remove(h);
        for (const s of c.colliders) this.colliders.remove(s);
        if (this.ground) for (const g of c.grounds) this.ground.remove(g);
        this.loaded.delete(key);
        this.onUnload?.(c);
    }

    dispose() {
        for (const [key, c] of [...this.loaded]) this._unload(key, c);
    }
}
