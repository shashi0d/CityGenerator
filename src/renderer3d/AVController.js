/**
 * AVController — drives the AV pod mesh along the road graph.
 *
 * Uses BFS to find the shortest intersection path between two named city
 * locations, then follows the road-graph edge waypoints at a constant speed.
 *
 * Usage:
 *   const av = new AVController(podMesh, roadGraph, cityMap);
 *   av.driveRoute(['pantry', 'gym', 'office'], {
 *     onDepartStop: (id) => ...,
 *     onArriveStop: (id) => ...,
 *     onComplete:   ()   => ...,
 *   });
 *   // call av.update(delta) every frame
 */

import * as THREE from 'three';

const AV_SPEED = 18; // units per second

export class AVController {
    /**
     * @param {THREE.Group} mesh
     * @param {import('../logic/RoadGraph.js').RoadGraph} roadGraph
     * @param {import('../city/CityMap.js').CityMap} cityMap
     * @param {Array} cityItems  All city generator items (to find vehicles)
     */
    constructor(mesh, roadGraph, cityMap, cityItems = []) {
        this.mesh = mesh;
        this.roadGraph = roadGraph;
        this.cityMap = cityMap;

        /* Keep a list of all vehicles in the city to act as obstacles */
        this._obstacles = cityItems.filter(item => item.type === 'vehicle' && item.assetId !== 'av-pod');

        this._waypoints = [];   // [{x,z}] full path
        this._wpIndex = 0;
        this._progress = 0;    // 0..1 between current and next waypoint
        this._driving = false;
        this._stopMarkers = [];   // [{ locationId, waypointIndex }]
        this._cb = {};   // callbacks

        this._wheelAngle = 0;    // for wheel spin animation
        this._dodgeOffset = 0;   // current lateral offset from the path
    }

    /* ─────────────────────────────────────────────────────────────────
       BFS  (finds shortest intersection path)
    ───────────────────────────────────────────────────────────────── */

    /**
     * @param {string} fromNodeId  e.g. "0,0"
     * @param {string} toNodeId    e.g. "2,1"
     * @returns {string[] | null}  ordered node IDs, or null if unreachable
     */
    _bfs(fromNodeId, toNodeId) {
        if (fromNodeId === toNodeId) return [fromNodeId];

        const queue = [[fromNodeId]];
        const visited = new Set([fromNodeId]);

        while (queue.length) {
            const path = queue.shift();
            const cur = path[path.length - 1];
            const node = this.roadGraph.nodes.get(cur);
            if (!node) continue;

            for (const nb of (node.neighbors ?? [])) {
                if (nb === toNodeId) return [...path, nb];
                if (!visited.has(nb)) {
                    visited.add(nb);
                    queue.push([...path, nb]);
                }
            }
        }
        return null;
    }

    /**
     * Convert a node-ID path into road-graph waypoints.
     * Picks the edge whose from/to matches consecutive node pair.
     * @param {string[]} nodePath
     * @returns {{ x: number, z: number }[]}
     */
    _nodePathToWaypoints(nodePath) {
        const wps = [];
        for (let i = 0; i < nodePath.length - 1; i++) {
            const fromId = nodePath[i];
            const toId = nodePath[i + 1];
            const edge = this.roadGraph.edges.find(
                e => e.from === fromId && e.to === toId
            );
            if (!edge) continue;
            for (const wp of edge.waypoints) {
                const last = wps[wps.length - 1];
                if (last && Math.abs(last.x - wp.x) < 0.1 && Math.abs(last.z - wp.z) < 0.1) continue;
                wps.push({ x: wp.x, z: wp.z });
            }
        }
        return wps;
    }

    /* ─────────────────────────────────────────────────────────────────
       Public API
    ───────────────────────────────────────────────────────────────── */

    /**
     * Start driving through a list of named location IDs.
     * The AV starts at the first location and visits each in order.
     *
     * @param {string[]}  locationIds   ['pantry', 'gym', 'office']
     * @param {{ onDepartStop?: Function, onArriveStop?: Function, onComplete?: Function }} callbacks
     */
    driveRoute(locationIds, callbacks = {}) {
        this._cb = callbacks;

        if (!locationIds.length) {
            callbacks.onComplete?.();
            return;
        }

        /* Build a full waypoint path: current position → stop1 → stop2 → ... */
        this._waypoints = [];
        this._stopMarkers = [];

        /* Current position: find nearest node to AV mesh position */
        const startNodeId = this._nearestNodeId(
            this.mesh.position.x, this.mesh.position.z
        );

        let prevNodeId = startNodeId;

        locationIds.forEach((locId, idx) => {
            const locNodeId = this.cityMap.nodeId(locId);
            if (!locNodeId) return;

            const nodePath = this._bfs(prevNodeId, locNodeId);
            if (!nodePath) {
                console.warn(`[AVController] No path from ${prevNodeId} to ${locNodeId}`);
                return;
            }

            const segWaypoints = this._nodePathToWaypoints(nodePath);

            /* Record the index where this stop ends (for onArriveStop callback) */
            const arrivalIndex = this._waypoints.length + segWaypoints.length - 1;
            this._stopMarkers.push({ locationId: locId, waypointIndex: arrivalIndex });

            this._waypoints.push(...segWaypoints);
            prevNodeId = locNodeId;
        });

        if (this._waypoints.length === 0) {
            callbacks.onComplete?.();
            return;
        }

        /* Teleport to first waypoint if needed */
        const first = this._waypoints[0];
        this.mesh.position.set(first.x, 0, first.z);

        this._wpIndex = 0;
        this._progress = 0;
        this._driving = true;

        callbacks.onDepartStop?.(locationIds[0]);
    }

    /** Stop driving (e.g. when kiosk interaction starts). */
    pause() { this._driving = false; }
    /** Resume after pause. */
    resume() { this._driving = true; }

    /** World position of the AV mesh. */
    get position() { return this.mesh.position; }

    /* ─────────────────────────────────────────────────────────────────
       update(delta) — call every frame
    ───────────────────────────────────────────────────────────────── */

    update(delta) {
        if (!this._driving) return;

        /* ── Cache wheel meshes on first update (avoids per-frame traverse) ── */
        if (!this._wheelMeshes) {
            this._wheelMeshes = [];
            this.mesh.traverse(child => {
                if (child.isMesh && child.name?.startsWith('wheel')) {
                    this._wheelMeshes.push(child);
                }
            });
        }

        /* ── Advance position using a distance-budget loop ─────────────────
           Instead of returning when a waypoint boundary is crossed, we carry
           leftover distance into the next segment within the SAME frame.
           This means mesh.position is ALWAYS written this frame — no frozen frame.
        ─────────────────────────────────────────────────────────────────── */
        let distLeft = AV_SPEED * delta;

        while (distLeft > 0 && this._wpIndex < this._waypoints.length - 1) {
            const from = this._waypoints[this._wpIndex];
            const to = this._waypoints[this._wpIndex + 1];
            const dx = to.x - from.x;
            const dz = to.z - from.z;
            const segLen = Math.sqrt(dx * dx + dz * dz);

            if (segLen < 0.001) { this._wpIndex++; continue; }

            /* Distance remaining on the current segment */
            const remain = segLen * (1 - this._progress);

            if (distLeft >= remain) {
                /* Cross into next waypoint */
                distLeft -= remain;
                this._progress = 0;
                this._wpIndex++;

                for (const marker of this._stopMarkers) {
                    if (marker.waypointIndex === this._wpIndex) {
                        this._cb.onArriveStop?.(marker.locationId);
                    }
                }
            } else {
                /* Move within current segment */
                this._progress += distLeft / segLen;
                distLeft = 0;
            }
        }

        /* ── Route complete ── */
        if (this._wpIndex >= this._waypoints.length - 1) {
            const last = this._waypoints[this._waypoints.length - 1];
            this.mesh.position.set(last.x, 0, last.z);
            this._driving = false;
            this._cb.onComplete?.();
            return;
        }

        /* ── Compute world position for the current segment ── */
        const from = this._waypoints[this._wpIndex];
        const to = this._waypoints[this._wpIndex + 1];
        const dx = to.x - from.x;
        const dz = to.z - from.z;
        const segLen = Math.sqrt(dx * dx + dz * dz);
        const fwdX = dx / segLen;
        const fwdZ = dz / segLen;
        const rightX = fwdZ;
        const rightZ = -fwdX;

        const basePathX = from.x + dx * this._progress;
        const basePathZ = from.z + dz * this._progress;

        /* ── Dodge Logic ──────────────────────────────────────────────── */
        let targetDodge = 0;
        if (this._obstacles) {
            for (const obs of this._obstacles) {
                const ox = obs.x - basePathX;
                const oz = obs.z - basePathZ;
                const distFwd = ox * fwdX + oz * fwdZ;
                const distRight = ox * rightX + oz * rightZ;
                if (distFwd > 0 && distFwd < 35 && Math.abs(distRight) < 4) {
                    targetDodge = distRight >= 0 ? -6.5 : 6.5;
                    break;
                }
            }
        }
        const dodgeVel = (targetDodge - this._dodgeOffset) * 2.5;
        this._dodgeOffset += dodgeVel * delta;

        /* ── Position ── */
        this.mesh.position.set(
            basePathX + rightX * this._dodgeOffset,
            0,
            basePathZ + rightZ * this._dodgeOffset,
        );

        /* ── Rotation ── */
        const moveX = fwdX * AV_SPEED + rightX * dodgeVel;
        const moveZ = fwdZ * AV_SPEED + rightZ * dodgeVel;
        if (Math.abs(moveX) > 0.001 || Math.abs(moveZ) > 0.001) {
            this.mesh.rotation.y = Math.atan2(moveX, moveZ) + Math.PI;
            const len = Math.sqrt(moveX * moveX + moveZ * moveZ);
            if (!this.mesh.userData.direction) this.mesh.userData.direction = { x: 0, y: 0, z: 0 };
            this.mesh.userData.direction.x = moveX / len;
            this.mesh.userData.direction.y = 0;
            this.mesh.userData.direction.z = moveZ / len;
        }

        /* ── Wheel spin (cached — no traverse per frame) ── */
        this._wheelAngle += delta * AV_SPEED * 0.5;
        for (const w of this._wheelMeshes) w.rotation.x = this._wheelAngle;
    }

    /* ─────────────────────────────────────────────────────────────────
       Helpers
    ───────────────────────────────────────────────────────────────── */

    /** Find road-graph node closest to a world position. */
    _nearestNodeId(worldX, worldZ) {
        let bestId = null;
        let bestDist = Infinity;
        this.roadGraph.nodes.forEach(node => {
            const d = Math.hypot(node.x - worldX, node.z - worldZ);
            if (d < bestDist) { bestDist = d; bestId = node.id; }
        });
        return bestId;
    }
}
