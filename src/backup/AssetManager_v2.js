import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

export class AssetManager {
    constructor() {
        this.manifest = null;
        this.assets = [];
        this.models = new Map();
        this.loader = new FBXLoader();
        // Set resource path to root so FBX models can find tex.png
        this.loader.setResourcePath('/');
    }

    async loadManifest() {
        const response = await fetch('/info.json');
        this.manifest = await response.json();
        this.assets = this.manifest.assets;
        console.log('Manifest loaded:', this.assets.length, 'assets');
    }

    async loadAllModels() {
        const promises = this.assets.map(asset => this.loadModel(asset));
        await Promise.all(promises);
        console.log(`Models loaded: ${this.models.size} / ${this.assets.length}`);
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

    getAssetsByIds(ids) {
        return ids.map(id => this.getAsset(id)).filter(a => a && this.models.has(a.id));
    }
}
