/**
 * RoadGraph — Waypoint graph built from CityGenerator's intersection grid.
 *
 * Nodes: intersection centers with lane-offset positions.
 * Edges: straight connections between adjacent intersections along roads.
 * Used by VehicleAnimator for AI pathfinding.
 */
export class RoadGraph {
    constructor() {
        /** @type {Map<string, {id:string, x:number, z:number, neighbors:string[]}>} */
        this.nodes = new Map();
        /** @type {Array<{from:string, to:string, waypoints:Array<{x:number,z:number}>}>} */
        this.edges = [];
    }

    /**
     * Build the road graph from CityGenerator data.
     * Creates lane-aware waypoints at each intersection and connects them.
     */
    buildFromGenerator(generator) {
        const hx = generator.totalW / 2;
        const hz = generator.totalH / 2;
        const lane = generator.laneOffset;
        const iSize = generator.intersectionSize;
        const segW = generator.segmentWidth;

        // Create intersection nodes
        for (let gx = 0; gx <= generator.gridX; gx++) {
            for (let gz = 0; gz <= generator.gridZ; gz++) {
                const cx = generator.columnX[gx] - hx;
                const cz = generator.rowZ[gz] - hz;

                // Each intersection gets 4 lane nodes (approach/departure points)
                // Named: "gx,gz,dir" where dir = N,S,E,W
                const nodeId = `${gx},${gz}`;

                // Center node (for intersection traversal)
                this.nodes.set(nodeId, {
                    id: nodeId,
                    x: cx, z: cz,
                    gx, gz,
                    neighbors: []
                });
            }
        }

        // Create edges along horizontal roads (X direction)
        for (let gz = 0; gz <= generator.gridZ; gz++) {
            for (let gx = 0; gx < generator.gridX; gx++) {
                const fromId = `${gx},${gz}`;
                const toId = `${gx + 1},${gz}`;
                const fromNode = this.nodes.get(fromId);
                const toNode = this.nodes.get(toId);

                if (!fromNode || !toNode) continue;

                // Eastbound lane (positive X, offset -lane in Z)
                const eastWaypoints = this._buildLaneWaypoints(
                    fromNode.x + iSize / 2, fromNode.z - lane,
                    toNode.x - iSize / 2, toNode.z - lane,
                    'x'
                );

                // Westbound lane (negative X, offset +lane in Z)
                const westWaypoints = this._buildLaneWaypoints(
                    toNode.x - iSize / 2, toNode.z + lane,
                    fromNode.x + iSize / 2, fromNode.z + lane,
                    'x'
                );

                this.edges.push({
                    from: fromId, to: toId,
                    direction: 'east',
                    waypoints: eastWaypoints
                });

                this.edges.push({
                    from: toId, to: fromId,
                    direction: 'west',
                    waypoints: westWaypoints
                });

                fromNode.neighbors.push(toId);
                toNode.neighbors.push(fromId);
            }
        }

        // Create edges along vertical roads (Z direction)
        for (let gx = 0; gx <= generator.gridX; gx++) {
            for (let gz = 0; gz < generator.gridZ; gz++) {
                const fromId = `${gx},${gz}`;
                const toId = `${gx},${gz + 1}`;
                const fromNode = this.nodes.get(fromId);
                const toNode = this.nodes.get(toId);

                if (!fromNode || !toNode) continue;

                // Southbound lane (positive Z, offset +lane in X)
                const southWaypoints = this._buildLaneWaypoints(
                    fromNode.x + lane, fromNode.z + iSize / 2,
                    toNode.x + lane, toNode.z - iSize / 2,
                    'z'
                );

                // Northbound lane (negative Z, offset -lane in X)
                const northWaypoints = this._buildLaneWaypoints(
                    toNode.x - lane, toNode.z - iSize / 2,
                    fromNode.x - lane, fromNode.z + iSize / 2,
                    'z'
                );

                this.edges.push({
                    from: fromId, to: toId,
                    direction: 'south',
                    waypoints: southWaypoints
                });

                this.edges.push({
                    from: toId, to: fromId,
                    direction: 'north',
                    waypoints: northWaypoints
                });

                // Neighbors already added if horizontal edges exist, add if not
                if (!fromNode.neighbors.includes(toId)) fromNode.neighbors.push(toId);
                if (!toNode.neighbors.includes(fromId)) toNode.neighbors.push(fromId);
            }
        }

        console.log(`RoadGraph built: ${this.nodes.size} nodes, ${this.edges.length} edges`);
    }

    /**
     * Build waypoints for a lane segment.
     * Start and end are the lane-offset entry/exit points.
     */
    _buildLaneWaypoints(x1, z1, x2, z2, axis) {
        const waypoints = [];
        waypoints.push({ x: x1, z: z1 });
        waypoints.push({ x: x2, z: z2 });
        return waypoints;
    }

    /**
     * Get all edges leaving from a node in a compatible direction.
     * Used by AI to pick next road at an intersection.
     */
    getEdgesFrom(nodeId) {
        return this.edges.filter(e => e.from === nodeId);
    }

    /**
     * Pick a random path of N edges starting from a random node.
     */
    getRandomPath(length = 5) {
        // Pick random start node
        const nodeArr = Array.from(this.nodes.values());
        if (nodeArr.length === 0) return [];

        let current = nodeArr[Math.floor(Math.random() * nodeArr.length)];
        const path = [];

        for (let i = 0; i < length; i++) {
            const edges = this.getEdgesFrom(current.id);
            if (edges.length === 0) break;

            const edge = edges[Math.floor(Math.random() * edges.length)];
            path.push(edge);

            current = this.nodes.get(edge.to);
            if (!current) break;
        }

        return path;
    }

    /**
     * Flatten a path of edges into a single waypoint array.
     */
    flattenPath(edgePath) {
        const waypoints = [];
        for (const edge of edgePath) {
            for (const wp of edge.waypoints) {
                // Skip duplicate waypoints at junctions
                const last = waypoints[waypoints.length - 1];
                if (last && Math.abs(last.x - wp.x) < 0.1 && Math.abs(last.z - wp.z) < 0.1) continue;
                waypoints.push({ ...wp });
            }
        }
        return waypoints;
    }
}
