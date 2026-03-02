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
     */
    constructor(mesh, roadGraph, cityMap) {
        this.mesh      = mesh;
        this.roadGraph = roadGraph;
        this.cityMap   = cityMap;

        this._waypoints   = [];   // [{x,z}] full path
        this._wpIndex     = 0;
        this._progress    = 0;    // 0..1 between current and next waypoint
        this._driving     = false;
        this._stopMarkers = [];   // [{ locationId, waypointIndex }]
        this._cb          = {};   // callbacks

        this._wheelAngle  = 0;    // for wheel spin animation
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

        const queue   = [[fromNodeId]];
        const visited = new Set([fromNodeId]);

        while (queue.length) {
            const path = queue.shift();
            const cur  = path[path.length - 1];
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
            const toId   = nodePath[i + 1];
            const edge   = this.roadGraph.edges.find(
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
        this._waypoints  = [];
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

        this._wpIndex  = 0;
        this._progress = 0;
        this._driving  = true;

        callbacks.onDepartStop?.(locationIds[0]);
    }

    /** Stop driving (e.g. when kiosk interaction starts). */
    pause()  { this._driving = false; }
    /** Resume after pause. */
    resume() { this._driving = true;  }

    /** World position of the AV mesh. */
    get position() { return this.mesh.position; }

    /* ─────────────────────────────────────────────────────────────────
       update(delta) — call every frame
    ───────────────────────────────────────────────────────────────── */

    update(delta) {
        if (!this._driving) return;
        if (this._wpIndex >= this._waypoints.length - 1) {
            this._driving = false;
            this._cb.onComplete?.();
            return;
        }

        const from    = this._waypoints[this._wpIndex];
        const to      = this._waypoints[this._wpIndex + 1];
        const dx      = to.x - from.x;
        const dz      = to.z - from.z;
        const segLen  = Math.sqrt(dx * dx + dz * dz);

        if (segLen < 0.001) { this._wpIndex++; return; }

        this._progress += (AV_SPEED * delta) / segLen;

        if (this._progress >= 1) {
            this._progress = 0;
            this._wpIndex++;

            /* Check if we arrived at a named stop */
            for (const marker of this._stopMarkers) {
                if (marker.waypointIndex === this._wpIndex) {
                    this._cb.onArriveStop?.(marker.locationId);
                }
            }
            return;
        }

        /* Interpolate position */
        this.mesh.position.set(
            from.x + dx * this._progress,
            0,
            from.z + dz * this._progress,
        );

        /* Face direction of travel — also store on userData for chase camera */
        if (Math.abs(dx) > 0.01 || Math.abs(dz) > 0.01) {
            this.mesh.rotation.y = Math.atan2(dx, dz);
            const len = Math.sqrt(dx * dx + dz * dz);
            if (!this.mesh.userData.direction) {
                this.mesh.userData.direction = { x: 0, y: 0, z: 0 };
            }
            this.mesh.userData.direction.x = dx / len;
            this.mesh.userData.direction.y = 0;
            this.mesh.userData.direction.z = dz / len;
        }

        /* Spin wheels */
        this._wheelAngle += delta * AV_SPEED * 0.5;
        this.mesh.traverse(child => {
            if (child.isMesh && child.name?.startsWith('wheel')) {
                child.rotation.x = this._wheelAngle;
            }
        });
    }

    /* ─────────────────────────────────────────────────────────────────
       Helpers
    ───────────────────────────────────────────────────────────────── */

    /** Find road-graph node closest to a world position. */
    _nearestNodeId(worldX, worldZ) {
        let bestId   = null;
        let bestDist = Infinity;
        this.roadGraph.nodes.forEach(node => {
            const d = Math.hypot(node.x - worldX, node.z - worldZ);
            if (d < bestDist) { bestDist = d; bestId = node.id; }
        });
        return bestId;
    }
}
