import * as THREE from 'three';

/**
 * InstancedWorld — one InstancedMesh per (asset, mesh part), shared by every
 * placement of that asset across all streamed blocks.
 *
 * Why: the old renderer cloned every object (and every rotated road's
 * geometry), so draw calls and memory grew with city size. Here draw calls
 * stay roughly constant (one per asset part in use) no matter how much of
 * the world is loaded, and unloading a block just frees instance slots.
 *
 * Each asset's mesh parts are baked once: the FBX hierarchy transform (which
 * is what made object-level rotation look wrong on roads) is applied to the
 * geometry, plus the pivot policy ('center' = bottom-centre of the bounding
 * box, 'origin' = authored origin, e.g. the pole of a traffic light).
 */
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();
const WHITE = new THREE.Color(1, 1, 1);

export class InstancedWorld {
    /**
     * @param {THREE.Scene} scene
     * @param {import('../core/AssetManager.js').AssetManager} am
     */
    constructor(scene, am) {
        this.scene = scene;
        this.am = am;
        /** @type {Map<string, object>} */
        this.pools = new Map();
        this.dirty = new Set();
    }

    _createPool(assetId) {
        const prefab = this.am.getPrefab(assetId);
        if (!prefab) return null;
        const pool = { assetId, prefab, capacity: 0, count: 0, owners: [], meshes: [] };
        this._grow(pool, 16);
        this.pools.set(assetId, pool);
        return pool;
    }

    _grow(pool, capacity) {
        const old = pool.meshes;
        pool.meshes = pool.prefab.parts.map((part, k) => {
            const mesh = new THREE.InstancedMesh(part.geometry, part.material, capacity);
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            mesh.castShadow = pool.prefab.castShadow;
            mesh.receiveShadow = true;
            // Instances span the whole loaded area; the bounding sphere would be
            // stale as slots move, so skip per-mesh frustum culling.
            mesh.frustumCulled = false;
            mesh.count = pool.count;
            // Per-instance tint (multiplies the material colour); white = none.
            // Created up front so the shader is compiled with it once.
            mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
            mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
            if (old[k]) {
                mesh.instanceMatrix.array.set(old[k].instanceMatrix.array.subarray(0, pool.count * 16));
                mesh.instanceColor.array.set(old[k].instanceColor.array.subarray(0, pool.count * 3));
                this.scene.remove(old[k]);
                old[k].dispose(); // frees the instance buffer only; geometry is shared
            }
            this.scene.add(mesh);
            return mesh;
        });
        pool.capacity = capacity;
    }

    /**
     * Add a placement. Returns a handle used to move/remove it, or null if the
     * asset isn't loaded.
     */
    add(assetId, x, y, z, rotY, tint = null) {
        const pool = this.pools.get(assetId) || this._createPool(assetId);
        if (!pool) return null;
        if (pool.count >= pool.capacity) this._grow(pool, pool.capacity * 2);
        const handle = { pool, slot: pool.count };
        pool.owners[pool.count] = handle;
        pool.count++;
        for (const mesh of pool.meshes) mesh.count = pool.count;
        this.set(handle, x, y, z, rotY);
        _c.set(tint ?? WHITE);
        for (const mesh of pool.meshes) mesh.setColorAt(handle.slot, _c);
        return handle;
    }

    set(handle, x, y, z, rotY) {
        const pool = handle.pool;
        _p.set(x, y, z);
        _q.setFromAxisAngle(_up, rotY);
        _m.compose(_p, _q, _s);
        for (const mesh of pool.meshes) mesh.setMatrixAt(handle.slot, _m);
        this.dirty.add(pool);
    }

    /** Swap-remove: the last instance moves into the freed slot. */
    remove(handle) {
        const pool = handle.pool;
        if (!pool || handle.slot < 0) return;
        const last = pool.count - 1;
        if (handle.slot !== last) {
            const moved = pool.owners[last];
            for (const mesh of pool.meshes) {
                mesh.getMatrixAt(last, _m);
                mesh.setMatrixAt(handle.slot, _m);
                mesh.getColorAt(last, _c);
                mesh.setColorAt(handle.slot, _c);
            }
            moved.slot = handle.slot;
            pool.owners[handle.slot] = moved;
        }
        pool.owners[last] = undefined;
        pool.count = last;
        for (const mesh of pool.meshes) mesh.count = pool.count;
        handle.slot = -1;
        this.dirty.add(pool);
    }

    /** Upload changed instance buffers. Call once per frame before render. */
    flush() {
        for (const pool of this.dirty) {
            for (const mesh of pool.meshes) {
                mesh.instanceMatrix.needsUpdate = true;
                mesh.instanceColor.needsUpdate = true;
            }
        }
        this.dirty.clear();
    }

    stats() {
        let instances = 0;
        for (const p of this.pools.values()) instances += p.count;
        return { pools: this.pools.size, instances };
    }

    dispose() {
        for (const pool of this.pools.values()) {
            for (const mesh of pool.meshes) {
                this.scene.remove(mesh);
                mesh.dispose();
            }
        }
        this.pools.clear();
        this.dirty.clear();
    }
}
