/**
 * KitRenderer — draws kit models as instances.
 *
 * Each (model, mesh part) gets one growable InstancedMesh shared by every
 * streamed chunk, so draw calls scale with the number of distinct models in
 * view, not with the number of objects. Instances are removed by swapping
 * the last one into the hole.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class KitRenderer {
    constructor(scene, { base = '/kenney/', shadows = true } = {}) {
        this.scene = scene;
        this.base = base;
        this.shadows = shadows;
        this.models = new Map();   // id -> { parts: [{ geometry, material, matrix }] }
        this.pools = new Map();    // id#part -> pool
        this.loader = new GLTFLoader();
        this.materials = new Map();
    }

    /** Load the given model ids (in parallel). */
    async load(ids, onProgress) {
        let done = 0;
        await Promise.all(ids.map(async id => {
            if (this.models.has(id)) return;
            const gltf = await this.loader.loadAsync(this.base + id + '.glb');
            gltf.scene.updateMatrixWorld(true);
            const parts = [];
            gltf.scene.traverse(o => {
                if (!o.isMesh) return;
                parts.push({ geometry: o.geometry, material: this._material(o.material), matrix: o.matrixWorld.clone() });
            });
            this.models.set(id, { parts, animations: gltf.animations, scene: gltf.scene });
            onProgress?.(++done / ids.length, id);
        }));
    }

    /** One material per pack palette, shared by every model of the pack. */
    _material(mat) {
        const key = mat.map?.image?.src || mat.name;
        let m = this.materials.get(key);
        if (!m) {
            m = mat;
            if (m.map) {
                m.map.colorSpace = THREE.SRGBColorSpace;
                m.map.anisotropy = 4;
            }
            m.side = THREE.FrontSide;
            this.materials.set(key, m);
        }
        return m;
    }

    _pool(id, n) {
        const key = id + '#' + n;
        let pool = this.pools.get(key);
        if (!pool) {
            const part = this.models.get(id).parts[n];
            pool = { part, mesh: null, capacity: 0, count: 0, owners: [], dirty: false };
            this.pools.set(key, pool);
        }
        return pool;
    }

    _grow(pool, need) {
        if (pool.capacity >= need) return;
        const capacity = Math.max(16, Math.ceil(need * 1.5));
        const mesh = new THREE.InstancedMesh(pool.part.geometry, pool.part.material, capacity);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = this.shadows;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        if (pool.mesh) {
            mesh.instanceMatrix.array.set(pool.mesh.instanceMatrix.array.subarray(0, pool.count * 16));
            this.scene.remove(pool.mesh);
            pool.mesh.dispose();
        }
        mesh.count = pool.count;
        this.scene.add(mesh);
        pool.mesh = mesh;
        pool.capacity = capacity;
    }

    /** World matrix for a placement { x, y, z, rot, s }. */
    static placement(it, out = new THREE.Matrix4()) {
        _q.setFromAxisAngle(_up, it.rot || 0);
        _p.set(it.x, it.y || 0, it.z);
        _s.setScalar(it.s || 1);
        return out.compose(_p, _q, _s);
    }

    /** Add a placement; returns a handle for remove() / move(). */
    add(it) {
        const model = this.models.get(it.id);
        if (!model) throw new Error('model not loaded: ' + it.id);
        const base = KitRenderer.placement(it, new THREE.Matrix4());
        const handle = { id: it.id, slots: [] };
        model.parts.forEach((part, n) => {
            const pool = this._pool(it.id, n);
            this._grow(pool, pool.count + 1);
            const i = pool.count++;
            _m.multiplyMatrices(base, part.matrix);
            pool.mesh.setMatrixAt(i, _m);
            pool.owners[i] = { handle, n };
            handle.slots[n] = i;
            pool.mesh.count = pool.count;
            pool.dirty = true;
        });
        return handle;
    }

    /** Move an existing instance (traffic). */
    move(handle, it) {
        const model = this.models.get(handle.id);
        const base = KitRenderer.placement(it, new THREE.Matrix4());
        model.parts.forEach((part, n) => {
            const pool = this._pool(handle.id, n);
            _m.multiplyMatrices(base, part.matrix);
            pool.mesh.setMatrixAt(handle.slots[n], _m);
            pool.dirty = true;
        });
    }

    remove(handle) {
        const model = this.models.get(handle.id);
        model.parts.forEach((_, n) => {
            const pool = this._pool(handle.id, n);
            const i = handle.slots[n];
            const last = --pool.count;
            if (i !== last) {
                pool.mesh.getMatrixAt(last, _m);
                pool.mesh.setMatrixAt(i, _m);
                const moved = pool.owners[last];
                pool.owners[i] = moved;
                moved.handle.slots[moved.n] = i;
            }
            pool.owners.length = pool.count;
            pool.mesh.count = pool.count;
            pool.dirty = true;
        });
        handle.slots.length = 0;
    }

    /** Push changed matrices to the GPU (once per frame). */
    flush() {
        let draws = 0, instances = 0;
        for (const pool of this.pools.values()) {
            if (pool.dirty && pool.mesh) {
                pool.mesh.instanceMatrix.needsUpdate = true;
                pool.dirty = false;
            }
            if (pool.count) { draws++; instances += pool.count; }
        }
        return { draws, instances };
    }

    dispose() {
        for (const pool of this.pools.values()) {
            if (pool.mesh) { this.scene.remove(pool.mesh); pool.mesh.dispose(); }
        }
        this.pools.clear();
    }
}
