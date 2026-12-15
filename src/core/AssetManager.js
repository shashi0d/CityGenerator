import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * AssetManager — loads the FBX kit listed in public/info.json and turns each
 * model into a render-ready "prefab".
 *
 * What it normalises so the rest of the code doesn't have to:
 *  - Prefabs: each model's mesh parts are baked (hierarchy transform applied
 *    to geometry) and re-pivoted per role: 'center' = bottom-centre of the
 *    bounding box, 'origin' = the model's authored origin.
 *  - Shared textures: every FBX references the same tex.png; it's uploaded once.
 *  - Character: scaled to a real-world height, root motion stripped from the
 *    walk clip (it moved the hips 1.5 m per cycle, which made walkers slide and
 *    snap back), and its natural walk speed measured so animation can be synced
 *    to movement speed.
 */
export class AssetManager {
    /**
     * @param {object} [opts]
     * @param {number} [opts.characterHeight]  character height in world units
     *   (default 2, as the /3d story renderer expects)
     */
    constructor(opts = {}) {
        this.characterHeight = opts.characterHeight ?? 2;
        this.manifest = null;
        this.assets = [];
        this.byId = new Map();
        this.generationConfig = {};
        this.models = new Map();
        this.prefabs = new Map();
        this.textures = new Map();
        this.character = null;
        this.loader = new FBXLoader();
        // FBX files reference tex.png relative to the site root
        this.loader.setResourcePath('/');
    }

    async loadManifest() {
        const response = await fetch('/info.json');
        this.manifest = await response.json();
        this.generationConfig = this.manifest.generation || {};

        const excluded = new Set(this.generationConfig.excludeAssets || []);
        this.assets = (this.manifest.assets || []).filter(a => !excluded.has(a.id));
        this.byId = new Map(this.assets.map(a => [a.id, a]));
    }

    getConfig() {
        return this.generationConfig;
    }

    /** Role settings from info.json `generation.roles` (pivot, collider, shadow). */
    roleConfig(role) {
        return this.generationConfig.roles?.[role] || {};
    }

    async loadAllModels(onProgress) {
        let done = 0;
        const total = this.assets.length + 1;
        const tick = () => onProgress?.(++done, total);
        await Promise.all([
            ...this.assets.map(a => this.loadModel(a).then(tick)),
            this.loadCharacter().then(tick),
        ]);
    }

    _shareTexture(tex) {
        if (!tex) return tex;
        // FBX textures may still be loading here, so key on name + source
        const key = `${tex.name}|${tex.image?.src || ''}`;
        if (key === '|') return tex;
        const existing = this.textures.get(key);
        if (existing && existing !== tex) {
            tex.dispose();
            return existing;
        }
        this.textures.set(key, tex);
        return tex;
    }

    _fixMaterials(object, brighten = false) {
        object.traverse(child => {
            if (!child.isMesh) return;
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of mats) {
                if (!mat) continue;
                if (mat.map) mat.map = this._shareTexture(mat.map);
                // FBX Lambert/Phong materials import dull; lift them slightly
                if (brighten && (mat.isMeshLambertMaterial || mat.isMeshPhongMaterial)) {
                    mat.color?.multiplyScalar(1.2);
                }
                if (mat.emissive) mat.emissive.setHex(0x000000);
                mat.needsUpdate = true;
            }
        });
    }

    loadModel(asset) {
        return new Promise(resolve => {
            this.loader.load(asset.path, object => {
                this._fixMaterials(object, true);
                object.updateMatrixWorld(true);

                const box = new THREE.Box3().setFromObject(object);
                const size = box.getSize(new THREE.Vector3());
                const center = box.getCenter(new THREE.Vector3());
                asset.dimensions = { x: size.x, y: size.y, z: size.z };
                asset.centerOffset = { x: center.x, y: box.min.y, z: center.z };

                this.models.set(asset.id, object);
                resolve(object);
            }, undefined, err => {
                console.warn(`Skipping ${asset.id}:`, err?.message || err);
                resolve(null);
            });
        });
    }

    /**
     * Baked, re-pivoted mesh parts for instancing.
     * @returns {{parts:{geometry:THREE.BufferGeometry, material:THREE.Material|THREE.Material[]}[], castShadow:boolean, asset:object}|null}
     */
    getPrefab(id) {
        if (this.prefabs.has(id)) return this.prefabs.get(id);
        const model = this.models.get(id);
        const asset = this.byId.get(id);
        if (!model || !asset) return null;

        const rc = this.roleConfig(asset.role);
        const pivot = rc.pivot || 'center';
        const off = asset.centerOffset;
        const shift = new THREE.Matrix4();
        if (pivot === 'center') shift.makeTranslation(-off.x, -off.y, -off.z);

        const parts = [];
        model.updateMatrixWorld(true);
        model.traverse(child => {
            if (!child.isMesh || child.isSkinnedMesh) return;
            const geometry = child.geometry.clone();
            geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(shift, child.matrixWorld));
            geometry.computeBoundingSphere();
            parts.push({ geometry, material: child.material });
        });

        const prefab = { parts, castShadow: rc.castShadow !== false, asset, pivot };
        this.prefabs.set(id, prefab);
        return prefab;
    }

    loadCharacter() {
        const heightUnits = this.characterHeight;

        // character.glb is the baked, crowd-friendly version (1 skinned mesh,
        // ~10k triangles, 1.4 MB; see src/dev/bakeCharacter.js); the 46 MB
        // FBX is the source and the fallback
        const loadGlb = () => new Promise((res, rej) => new GLTFLoader().load('/character.glb', gltf => {
            gltf.scene.animations = gltf.animations;
            res(gltf.scene);
        }, undefined, rej));
        const loadFbx = () => new Promise((res, rej) => this.loader.load('character.fbx', res, undefined, rej));

        return new Promise(resolve => {
            loadGlb().catch(() => loadFbx()).then(object => {
                object.traverse(child => {
                    if (child.isMesh) {
                        child.castShadow = true;
                        child.receiveShadow = true;
                        child.frustumCulled = false; // skinned bounds don't follow the animation
                    }
                });
                this._fixMaterials(object);

                const box = new THREE.Box3().setFromObject(object);
                const size = box.getSize(new THREE.Vector3());
                const scale = size.y > 0 ? heightUnits / size.y : 0.01;
                object.scale.setScalar(scale);

                // Strip forward root motion from the walk clip and measure it
                const clip = object.animations.find(a => a.duration > 0.1 && a.tracks.length) || null;
                let walkSpeed = heightUnits * 0.8; // units/s fallback (~1.4 m/s)
                if (clip) {
                    const hips = clip.tracks.find(t => /Hips\.position$/.test(t.name));
                    if (hips) {
                        const v = hips.values;
                        const n = v.length / 3;
                        const dx = v[3 * n - 3] - v[0], dz = v[3 * n - 1] - v[2];
                        const travel = Math.hypot(dx, dz) * scale;
                        if (travel > 0) walkSpeed = travel / clip.duration;
                        for (let k = 0; k < n; k++) {
                            v[3 * k] = v[0];
                            v[3 * k + 2] = v[2];
                        }
                    }
                }

                this.character = { object, clip, walkSpeed };
                this.models.set('character', object);
                resolve(object);
            }).catch(err => {
                console.error('Failed to load the character model:', err);
                resolve(null);
            });
        });
    }

    getModel(id) {
        return this.models.get(id);
    }

    getAsset(id) {
        return this.byId.get(id);
    }

    getAssetsByRole(role) {
        return this.assets.filter(a => a.role === role && this.models.has(a.id));
    }

    getIdsByRole(role) {
        return this.getAssetsByRole(role).map(a => a.id);
    }

    dispose() {
        for (const prefab of this.prefabs.values()) {
            for (const p of prefab.parts) p.geometry.dispose();
        }
        const mats = new Set();
        const geos = new Set();
        for (const model of this.models.values()) {
            model.traverse(c => {
                if (!c.isMesh) return;
                geos.add(c.geometry);
                (Array.isArray(c.material) ? c.material : [c.material]).forEach(m => m && mats.add(m));
            });
        }
        geos.forEach(g => g.dispose());
        mats.forEach(m => m.dispose());
        this.textures.forEach(t => t.dispose());
        this.prefabs.clear();
        this.models.clear();
        this.textures.clear();
    }
}
