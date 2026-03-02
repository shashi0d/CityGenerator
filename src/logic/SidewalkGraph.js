/**
 * SidewalkGraph — Waypoint graph for pedestrians.
 * Generates paths along sidewalks and crosswalks.
 */
export class SidewalkGraph {
    constructor() {
        /** @type {Map<string, {x:number, z:number, neighbors:string[]}>} */
        this.nodes = new Map();
        this.edges = [];
    }

    buildFromGenerator(generator) {
        const hx = generator.totalW / 2;
        const hz = generator.totalH / 2;
        const sw = generator.sidewalkOffset; // e.g. 14

        // 1. Create nodes at all 4 corners of every potential intersection
        // Node naming: "gx,gz,corner" where corner is 0=NW, 1=NE, 2=SE, 3=SW
        // NW: (-1, -1), NE: (+1, -1), SE: (+1, +1), SW: (-1, +1) relative to center

        for (let gx = 0; gx <= generator.gridX; gx++) {
            for (let gz = 0; gz <= generator.gridZ; gz++) {
                const cx = generator.columnX[gx] - hx;
                const cz = generator.rowZ[gz] - hz;

                const corners = [
                    { id: `${gx},${gz}_0`, x: cx - sw, z: cz - sw }, // NW
                    { id: `${gx},${gz}_1`, x: cx + sw, z: cz - sw }, // NE
                    { id: `${gx},${gz}_2`, x: cx + sw, z: cz + sw }, // SE
                    { id: `${gx},${gz}_3`, x: cx - sw, z: cz + sw }  // SW
                ];

                corners.forEach(c => {
                    this.nodes.set(c.id, { x: c.x, z: c.z, neighbors: [] });
                });

                // Connect corners for crosswalks (always connect for now, or check for road presence)
                // In this grid city, every intersection has roads, so we can connect freely inside the intersection
                // But pedestrians should only cross if there is a crosswalk (usually at road endings)
                // For simplicity, let's assume pedestrians can walk around the intersection corners

                this.addEdge(corners[0].id, corners[1].id); // N crossing
                this.addEdge(corners[1].id, corners[2].id); // E crossing
                this.addEdge(corners[2].id, corners[3].id); // S crossing
                this.addEdge(corners[3].id, corners[0].id); // W crossing
            }
        }

        // 2. Connect intersections along roads

        // Horizontal roads (connect East of current to West of next)
        for (let gz = 0; gz <= generator.gridZ; gz++) {
            for (let gx = 0; gx < generator.gridX; gx++) {
                // Current intersection
                const currNE = `${gx},${gz}_1`;
                const currSE = `${gx},${gz}_2`;

                // Next intersection
                const nextNW = `${gx + 1},${gz}_0`;
                const nextSW = `${gx + 1},${gz}_3`;

                this.addEdge(currNE, nextNW); // Top sidewalk (North side of road)
                this.addEdge(currSE, nextSW); // Bottom sidewalk (South side of road)
            }
        }

        // Vertical roads (connect South of current to North of next)
        for (let gx = 0; gx <= generator.gridX; gx++) {
            for (let gz = 0; gz < generator.gridZ; gz++) {
                // Current intersection
                const currSW = `${gx},${gz}_3`;
                const currSE = `${gx},${gz}_2`;

                // Next intersection
                const nextNW = `${gx},${gz + 1}_0`;
                const nextNE = `${gx},${gz + 1}_1`;

                this.addEdge(currSW, nextNW); // Left sidewalk (West side of road)
                this.addEdge(currSE, nextNE); // Right sidewalk (East side of road)
            }
        }

        console.log(`SidewalkGraph built: ${this.nodes.size} nodes`);
    }

    addEdge(idA, idB) {
        const nodeA = this.nodes.get(idA);
        const nodeB = this.nodes.get(idB);
        if (nodeA && nodeB) {
            if (!nodeA.neighbors.includes(idB)) nodeA.neighbors.push(idB);
            if (!nodeB.neighbors.includes(idA)) nodeB.neighbors.push(idA);
        }
    }

    // Get a random node
    getRandomNode() {
        const keys = Array.from(this.nodes.keys());
        const key = keys[Math.floor(Math.random() * keys.length)];
        return this.nodes.get(key);
    }
}
