import * as THREE from 'three';

/**
 * VehicleAnimator — Animates a pool of AI vehicles along the road graph.
 *
 * Spawns a configurable number of vehicles, each following a random path
 * of waypoints. When a vehicle reaches the end of its path, it picks a
 * new random route from its current intersection.
 */
export class VehicleAnimator {
    /**
     * @param {THREE.Scene} scene
     * @param {import('../core/AssetManager.js').AssetManager} assetManager
     * @param {import('./RoadGraph.js').RoadGraph} roadGraph
     * @param {object} options
     */
    constructor(scene, assetManager, roadGraph, options = {}) {
        this.scene = scene;
        this.am = assetManager;
        this.graph = roadGraph;
        this.poolSize = options.poolSize || 30;
        this.speed = options.speed || 15; // units per second
        this.pathLength = options.pathLength || 8; // edges per path

        /** @type {Array<{mesh: THREE.Object3D, waypoints: Array<{x:number,z:number}>, wpIndex: number, speed: number}>} */
        this.vehicles = [];
    }

    /**
     * Initialize the vehicle pool — clone models and place on random paths.
     */
    init() {
        // Get available car/truck asset IDs
        const carIds = this.am.getIdsByRole('car');
        const truckIds = this.am.getIdsByRole('truck');
        const busIds = this.am.getIdsByRole('bus');
        const allIds = [...carIds, ...truckIds, ...busIds];

        if (allIds.length === 0) {
            console.warn('VehicleAnimator: No vehicle assets available');
            return;
        }

        for (let i = 0; i < this.poolSize; i++) {
            const assetId = allIds[Math.floor(Math.random() * allIds.length)];
            const original = this.am.getModel(assetId);
            if (!original) continue;

            const asset = this.am.getAsset(assetId);
            const clone = original.clone();

            // Deep-clone materials to avoid texture sharing issues
            clone.traverse(child => {
                if (child.isMesh && child.material) {
                    child.material = Array.isArray(child.material)
                        ? child.material.map(m => m.clone())
                        : child.material.clone();
                }
            });

            // Wrap in group for proper rotation
            const wrapper = new THREE.Group();
            if (asset && asset.centerOffset) {
                clone.position.set(
                    -asset.centerOffset.x,
                    -asset.centerOffset.y,
                    -asset.centerOffset.z
                );
            }
            wrapper.add(clone);
            wrapper.visible = false; // Hidden until placed on path
            this.scene.add(wrapper);

            // Get random path
            const edgePath = this.graph.getRandomPath(this.pathLength);
            const waypoints = this.graph.flattenPath(edgePath);

            // Speed variation: ±30%
            const vSpeed = this.speed * (0.7 + Math.random() * 0.6);

            this.vehicles.push({
                mesh: wrapper,
                waypoints,
                wpIndex: 0,
                speed: vSpeed,
                assetId,
                currentEdgePath: edgePath,
                lastDirection: edgePath.length > 0 ? edgePath[edgePath.length - 1].direction : null
            });

            // Place at first waypoint
            if (waypoints.length >= 2) {
                wrapper.position.set(waypoints[0].x, 0, waypoints[0].z);
                this._faceToward(wrapper, waypoints[1]);
                wrapper.visible = true;
            }
        }

        console.log(`VehicleAnimator: ${this.vehicles.length} AI vehicles initialized`);
    }

    /**
     * Update all AI vehicles. Call each frame.
     * @param {number} dt - Delta time in seconds
     */
    update(dt) {
        for (const v of this.vehicles) {
            if (!v.waypoints || v.waypoints.length < 2) continue;
            if (v.wpIndex >= v.waypoints.length - 1) {
                // Reached end of path — pick new path
                this._reassignPath(v);
                continue;
            }

            const target = v.waypoints[v.wpIndex + 1];
            const pos = v.mesh.position;
            const dx = target.x - pos.x;
            const dz = target.z - pos.z;
            const dist = Math.sqrt(dx * dx + dz * dz);

            const step = v.speed * dt;

            if (step >= dist) {
                // Reached waypoint
                pos.set(target.x, 0, target.z);
                v.wpIndex++;

                // Face next waypoint
                if (v.wpIndex < v.waypoints.length - 1) {
                    this._faceToward(v.mesh, v.waypoints[v.wpIndex + 1]);
                }
            } else {
                // Move toward waypoint
                const ratio = step / dist;
                pos.x += dx * ratio;
                pos.z += dz * ratio;

                // Smooth rotation toward target
                this._faceTowardSmooth(v.mesh, target, dt * 5);
            }
        }
    }

    /**
     * Reassign a new random path to a vehicle from its current position.
     */
    _reassignPath(v) {
        // Find nearest node to current position
        const pos = v.mesh.position;
        let nearestNode = null;
        let nearestDist = Infinity;

        for (const node of this.graph.nodes.values()) {
            const d = Math.abs(node.x - pos.x) + Math.abs(node.z - pos.z);
            if (d < nearestDist) {
                nearestDist = d;
                nearestNode = node;
            }
        }

        if (!nearestNode) return;

        // Get new path from nearest intersection
        const edges = this.graph.getEdgesFrom(nearestNode.id);
        if (edges.length === 0) return;

        // Build a multi-edge path, avoiding U-turns
        const newPath = [];
        let currentId = nearestNode.id;
        let lastDir = v.lastDirection || null;

        // Opposite direction map for U-turn prevention
        const opposite = { north: 'south', south: 'north', east: 'west', west: 'east' };

        for (let i = 0; i < this.pathLength; i++) {
            let available = this.graph.getEdgesFrom(currentId);
            if (available.length === 0) break;

            // Filter out U-turns (opposite direction)
            if (lastDir && available.length > 1) {
                const filtered = available.filter(e => e.direction !== opposite[lastDir]);
                if (filtered.length > 0) available = filtered;
            }

            const edge = available[Math.floor(Math.random() * available.length)];
            newPath.push(edge);
            lastDir = edge.direction;
            currentId = edge.to;
        }

        const waypoints = this.graph.flattenPath(newPath);
        if (waypoints.length < 2) return;

        v.waypoints = waypoints;
        v.wpIndex = 0;
        v.currentEdgePath = newPath;
        v.lastDirection = newPath.length > 0 ? newPath[newPath.length - 1].direction : null;
        v.mesh.position.set(waypoints[0].x, 0, waypoints[0].z);
        this._faceToward(v.mesh, waypoints[1]);
    }

    /**
     * Instantly face a mesh toward a target point.
     */
    _faceToward(mesh, target) {
        const angle = Math.atan2(target.x - mesh.position.x, target.z - mesh.position.z);
        mesh.rotation.y = angle + Math.PI / 2; // +90° (FBX models face along X-axis)
    }

    /**
     * Smoothly interpolate rotation toward a target point.
     */
    _faceTowardSmooth(mesh, target, factor) {
        const targetAngle = Math.atan2(target.x - mesh.position.x, target.z - mesh.position.z) + Math.PI / 2;

        // Shortest angle interpolation
        let diff = targetAngle - mesh.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;

        mesh.rotation.y += diff * Math.min(factor, 1);
    }

    /**
     * Get the mesh of a specific AI vehicle (for driving mode takeover).
     */
    getVehicleMesh(index) {
        return this.vehicles[index]?.mesh || null;
    }

    /**
     * Remove a vehicle from AI control (when player takes over).
     */
    disableVehicle(index) {
        if (this.vehicles[index]) {
            this.vehicles[index].waypoints = [];
        }
    }

    /**
     * Re-enable a vehicle for AI control.
     */
    enableVehicle(index, position) {
        if (this.vehicles[index]) {
            this.vehicles[index].mesh.position.copy(position);
            this._reassignPath(this.vehicles[index]);
        }
    }
}
