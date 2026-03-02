import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

export class AssetManager {
    constructor() {
        this.manifest = null;
        this.assets = [];
        this.generationConfig = {};
        this.models = new Map();
        this.loader = new FBXLoader();
        // Set resource path to root so FBX models can find tex.png
        this.loader.setResourcePath('/');
    }

    async loadManifest() {
        const response = await fetch('/info.json');
        this.manifest = await response.json();

        // Store generation config
        this.generationConfig = this.manifest.generation || {};

        // Filter out excluded assets
        const excluded = new Set(this.generationConfig.excludeAssets || []);
        this.assets = (this.manifest.assets || []).filter(a => !excluded.has(a.id));

        console.log('Manifest loaded:', this.assets.length, 'assets');
        if (excluded.size > 0) {
            console.log(`  Excluded ${excluded.size} assets:`, [...excluded].join(', '));
        }
    }

    /** Get the generation config from info.json */
    getConfig() {
        return this.generationConfig;
    }

    async loadAllModels() {
        const promises = this.assets.map(asset => this.loadModel(asset));
        // Manually load character
        promises.push(this.loadCharacter());
        await Promise.all(promises);
        console.log(`Models loaded: ${this.models.size} / ${this.assets.length + 1}`);
    }

    loadCharacter() {
        return new Promise((resolve) => {
            this.loader.load('character.fbx', (object) => {
                object.traverse((child) => {
                    if (child.isMesh) {
                        child.castShadow = true;
                        child.receiveShadow = true;
                    }
                });

                // Compute bounding box to determine natural size
                const box = new THREE.Box3().setFromObject(object);
                const size = new THREE.Vector3();
                box.getSize(size);
                console.log(`Character Size: ${size.x.toFixed(3)} x ${size.y.toFixed(3)} x ${size.z.toFixed(3)}`);

                // Auto-scale to ~2 units tall
                // If size.y is reasonable, use it. Otherwise fallback.
                let scale = 0.01;
                if (size.y > 0) {
                    scale = 2.0 / size.y;
                }

                // Safety clamp
                if (!isFinite(scale) || scale === 0) scale = 0.01;

                console.log(`Auto-scaling character. Original H: ${size.y.toFixed(3)}. Target H: 2.0. Factor: ${scale.toFixed(5)}`);
                object.scale.set(scale, scale, scale);
                console.log(`Character Bounding Box: min(${box.min.x.toFixed(2)}, ${box.min.y.toFixed(2)}, ${box.min.z.toFixed(2)}) max(${box.max.x.toFixed(2)}, ${box.max.y.toFixed(2)}, ${box.max.z.toFixed(2)})`);
                console.log(`Character Size: ${size.x.toFixed(3)} x ${size.y.toFixed(3)} x ${size.z.toFixed(3)}`);

                // FORCE SCALE: User reported "huge". Auto-scale might be failing due to weird bounds.
                // Trying a fixed small scale to PROVE we can shrink it.
                // const scale = 0.005;
                // console.log(`Forcing scale to ${scale}`);
                // object.scale.set(scale, scale, scale);

                // Re-center if needed (FBX often have offset origins)
                // We want the feet (bottom of box) to be at 0
                // After scaling, the visual offset needs to be applied
                // However, modifying position of the root object might be tricky if cloned
                // It's often better to not bake position into the asset if we can avoid it, 
                // but let's see where the origin is.
                // For now, let's just trust the scale fix.

                // Setup animation mixer
                object.mixer = new THREE.AnimationMixer(object);
                if (object.animations && object.animations.length > 0) {
                    console.log(`Character has ${object.animations.length} animations:`);
                    object.animations.forEach((anim, i) => {
                        console.log(`  [${i}] "${anim.name}" (duration: ${anim.duration.toFixed(2)}s)`);
                    });

                    const action = object.mixer.clipAction(object.animations[0]);
                    action.play();
                } else {
                    console.warn('AssetManager: character.fbx has no animations.');
                }

                this.models.set('character', object);
                console.log('Loaded character.fbx');
                resolve(object);
            }, undefined, (err) => {
                console.error('Failed to load character.fbx:', err);
                resolve(null);
            });
        });
    }

    loadModel(asset) {
        return new Promise((resolve) => {
            this.loader.load(asset.path, (object) => {
                // Fix materials - FBX often loads with wrong material settings
                object.traverse((child) => {
                    if (child.isMesh) {
                        child.castShadow = true;
                        child.receiveShadow = true;

                        // Fix dull materials - ensure they respond to light properly
                        if (child.material) {
                            const mats = Array.isArray(child.material) ? child.material : [child.material];
                            mats.forEach(mat => {
                                // Convert to MeshStandardMaterial if it's MeshPhongMaterial or similar
                                // FBX loader often creates MeshPhongMaterial which can look flat
                                if (mat.isMeshPhongMaterial || mat.isMeshLambertMaterial) {
                                    // Boost the existing material properties
                                    if (mat.color) mat.color.multiplyScalar(1.2);
                                    mat.needsUpdate = true;
                                }
                                // Ensure emissive doesn't wash out the model
                                if (mat.emissive) {
                                    mat.emissive.setHex(0x000000);
                                }
                            });
                        }
                    }
                });

                // Compute Bounding Box
                const box = new THREE.Box3().setFromObject(object);
                const size = new THREE.Vector3();
                const center = new THREE.Vector3();
                box.getSize(size);
                box.getCenter(center);

                asset.dimensions = { x: size.x, y: size.y, z: size.z };
                // Store center offset so we can re-center the model on the grid
                asset.centerOffset = { x: center.x, y: box.min.y, z: center.z };

                console.log(`Loaded ${asset.id}: ${size.x.toFixed(1)} x ${size.y.toFixed(1)} x ${size.z.toFixed(1)}`);

                this.models.set(asset.id, object);
                resolve(object);
            }, undefined, (err) => {
                console.warn(`Skipping ${asset.id}:`, err.message || err);
                resolve(null);
            });
        });
    }

    getModel(id) {
        return this.models.get(id);
    }

    getAsset(id) {
        return this.assets.find(a => a.id === id);
    }

    getAssetsByType(type) {
        return this.assets.filter(a => a.type === type && this.models.has(a.id));
    }

    /** Query loaded assets by their semantic role (e.g. 'road_straight', 'tree', 'car') */
    getAssetsByRole(role) {
        return this.assets.filter(a => a.role === role && this.models.has(a.id));
    }

    /** Get IDs of loaded assets matching a role */
    getIdsByRole(role) {
        return this.getAssetsByRole(role).map(a => a.id);
    }

    getAssetsByIds(ids) {
        return ids.map(id => this.getAsset(id)).filter(a => a && this.models.has(a.id));
    }
}
