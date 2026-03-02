import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * PedestrianSystem — Manages walking characters.
 */
export class PedestrianSystem {
    constructor(scene, assetManager, sidewalkGraph, options = {}) {
        this.scene = scene;
        this.am = assetManager;
        this.graph = sidewalkGraph;
        this.count = options.count || 50;
        this.speed = options.speed || 15; // walking speed

        this.pedestrians = [];
        this.mixers = [];
    }

    init() {
        const original = this.am.getModel('character');
        if (!original) {
            console.warn('PedestrianSystem: Character model not found');
            return;
        }

        console.log(`Initializing ${this.count} pedestrians...`);

        for (let i = 0; i < this.count; i++) {
            // Use SkeletonUtils.clone for skinned meshes to ensure animation works correctly on clones
            const clone = SkeletonUtils.clone(original);

            // Re-bind animation mixer to the NEW clone
            const mixer = new THREE.AnimationMixer(clone);
            if (original.animations && original.animations.length > 0) {
                const action = mixer.clipAction(original.animations[0]);
                // Randomize start time so they don't walk in perfect sync
                action.startAt(Math.random() * action.getClip().duration);
                action.play();
            }
            this.mixers.push(mixer);

            // Shadow props
            clone.traverse(child => {
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true;
                    // Ensure materials are cloned if we want color variations later
                    // For now, shared material is fine for performance
                }
            });

            this.scene.add(clone);

            // Pick random start node
            const startNode = this.graph.getRandomNode();

            this.pedestrians.push({
                mesh: clone,
                currentNode: startNode,
                targetNode: null,
                speed: this.speed * (0.8 + Math.random() * 0.4), // Variance
                mixer: mixer
            });

            if (startNode) {
                clone.position.set(startNode.x, 0, startNode.z);
                if (i < 5) {
                    console.log(`Pedestrian ${i} spawned at ${startNode.x.toFixed(1)}, ${startNode.z.toFixed(1)}`);
                }

                // DEBUG: Add red sphere above head to see where they are
                const debugGeo = new THREE.SphereGeometry(1, 8, 8);
                const debugMat = new THREE.MeshBasicMaterial({ color: 0xff0000, wireframe: true });
                const debugMesh = new THREE.Mesh(debugGeo, debugMat);
                debugMesh.position.y = 5; // Float above head
                clone.add(debugMesh);

                this.pickNextTarget(this.pedestrians[i]);
            } else {
                console.warn(`Pedestrian ${i}: No start node found. Hiding.`);
                clone.visible = false;
            }
        }
        console.log(`PedestrianSystem: Spawned ${this.pedestrians.length} pedestrians.`);

        // DEBUG: Visualize graph nodes
        // this.debugGraph();
    }

    debugGraph() {
        const geo = new THREE.SphereGeometry(0.3, 4, 4);
        const mat = new THREE.MeshBasicMaterial({ color: 0x0000ff });
        this.graph.nodes.forEach(node => {
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(node.x, 0.5, node.z);
            this.scene.add(mesh);
        });
    }

    pickNextTarget(ped) {
        if (!ped.currentNode) return;

        const neighbors = ped.currentNode.neighbors;
        if (neighbors.length === 0) return;

        // Pick random neighbor, but try not to go back if possible (simple history?)
        // For now just random
        const nextId = neighbors[Math.floor(Math.random() * neighbors.length)];
        const nextNode = this.graph.nodes.get(nextId);

        ped.targetNode = nextNode;

        // Face target
        if (nextNode) {
            this._faceToward(ped.mesh, nextNode);
        }
    }

    _faceToward(mesh, target) {
        const dx = target.x - mesh.position.x;
        const dz = target.z - mesh.position.z;
        const angle = Math.atan2(dx, dz);
        mesh.rotation.y = angle;
    }

    update(dt) {
        // Update animations
        this.mixers.forEach(m => m.update(dt));

        // Move pedestrians
        for (const ped of this.pedestrians) {
            if (!ped.targetNode) continue;

            const pos = ped.mesh.position;
            const target = ped.targetNode;

            const dx = target.x - pos.x;
            const dz = target.z - pos.z;
            const dist = Math.sqrt(dx * dx + dz * dz);

            const step = ped.speed * dt;

            if (step >= dist) {
                // Arrived
                pos.set(target.x, 0, target.z);
                ped.currentNode = ped.targetNode;
                this.pickNextTarget(ped);
            } else {
                // Move
                pos.x += (dx / dist) * step;
                pos.z += (dz / dist) * step;
            }
        }
    }
}
