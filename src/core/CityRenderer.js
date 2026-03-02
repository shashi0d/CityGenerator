import * as THREE from 'three';

/**
 * Renders placed items from CityGenerator as cloned objects.
 * Uses a wrapper group to handle centering and rotation for non-road items.
 */
export class CityRenderer {
    constructor(scene, assetManager) {
        this.scene = scene;
        this.assetManager = assetManager;
        this.placedObjects = [];
    }

    clear() {
        for (const obj of this.placedObjects) {
            this.scene.remove(obj);
        }
        this.placedObjects = [];
    }

    renderItems(items) {
        this.clear();

        for (const item of items) {
            const original = this.assetManager.getModel(item.assetId);
            if (!original) continue;

            const asset = this.assetManager.getAsset(item.assetId);
            const clone = original.clone();

            if (asset && asset.type === 'road') {
                // Roads: apply geometry-level rotation (vertex transform)
                // Object-level rotation doesn't visually work with these FBX models
                if (item.rotY) {
                    clone.traverse(child => {
                        if (child.isMesh) {
                            child.geometry = child.geometry.clone();
                            child.geometry.rotateY(item.rotY);
                        }
                    });
                }
                clone.position.set(item.x, item.y, item.z);
                this.scene.add(clone);
                this.placedObjects.push(clone);
            } else if (item.rotY && asset && asset.centerOffset) {
                // Non-road items: use wrapper group for proper centered rotation
                const wrapper = new THREE.Group();
                clone.position.set(
                    -asset.centerOffset.x,
                    -asset.centerOffset.y,
                    -asset.centerOffset.z
                );
                wrapper.add(clone);
                wrapper.position.set(item.x, item.y, item.z);
                wrapper.rotation.set(0, item.rotY, 0);
                this.scene.add(wrapper);
                this.placedObjects.push(wrapper);
            } else {
                clone.position.set(item.x, item.y, item.z);
                this.scene.add(clone);
                this.placedObjects.push(clone);
            }
        }

        console.log(`Rendered ${this.placedObjects.length} objects`);
    }

    // Gallery mode
    renderGallery(assets) {
        this.clear();
        const spacing = 60;
        const cols = 10;

        assets.forEach((asset, index) => {
            const model = this.assetManager.getModel(asset.id);
            if (!model) return;

            const clone = model.clone();
            const col = index % cols;
            const row = Math.floor(index / cols);

            clone.position.set(col * spacing, 0, row * spacing);
            this.scene.add(clone);
            this.placedObjects.push(clone);

            const text = `${asset.id}\n${asset.dimensions ? `${asset.dimensions.x.toFixed(1)}×${asset.dimensions.z.toFixed(1)}` : '?'}`;
            const label = this.createTextLabel(text);
            label.position.set(col * spacing, (asset.dimensions?.y || 10) + 5, row * spacing);
            this.scene.add(label);
            this.placedObjects.push(label);
        });
    }

    createTextLabel(message) {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = 512;
        canvas.height = 256;

        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.font = 'Bold 36px Arial';
        ctx.fillStyle = '#222';
        ctx.textAlign = 'center';

        const lines = message.split('\n');
        lines.forEach((line, i) => {
            ctx.fillText(line, canvas.width / 2, canvas.height / 2 + i * 44 - 16);
        });

        const texture = new THREE.CanvasTexture(canvas);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture }));
        sprite.scale.set(20, 10, 1);
        return sprite;
    }
}
