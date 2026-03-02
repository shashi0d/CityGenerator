export class WaveFunctionCollapse {
    constructor(cityModel, assetManager) {
        this.cityModel = cityModel;
        this.assetManager = assetManager;
    }

    solve() {
        console.log("Generating City...");

        // 1. Initialize Grid
        const cx = Math.floor(this.cityModel.width / 2);
        const cy = Math.floor(this.cityModel.height / 2);

        // 2. Road Network Generation (Random Walker)
        const maxRoads = Math.floor(this.cityModel.width * this.cityModel.height * 0.4);
        let roadCount = 0;
        const stack = [{ x: cx, y: cy }];
        const visited = new Set([`${cx},${cy}`]);

        // Mark center as road
        this.cityModel.setCell(cx, cy, { type: 'road_candidate' });
        roadCount++;

        while (stack.length > 0 && roadCount < maxRoads) {
            const current = stack[Math.floor(Math.random() * stack.length)]; // Random pick from stack (Prim's-ish) or end (DFS)

            const directions = [
                { dx: 0, dy: -1 }, { dx: 1, dy: 0 }, { dx: 0, dy: 1 }, { dx: -1, dy: 0 }
            ];

            // Try to extend
            const dir = directions[Math.floor(Math.random() * directions.length)];
            const nx = current.x + dir.dx;
            const ny = current.y + dir.dy;
            const key = `${nx},${ny}`;

            if (this.cityModel.getCell(nx, ny) && !visited.has(key)) {
                if (Math.random() > 0.1) { // 90%
                    this.cityModel.setCell(nx, ny, { type: 'road_candidate' });
                    visited.add(key);
                    stack.push({ x: nx, y: ny });
                    roadCount++;
                }
            } else {
                if (Math.random() > 0.8) {
                    // Remove form stack if stuck
                    const idx = stack.indexOf(current);
                    if (idx > -1) stack.splice(idx, 1);
                }
            }
        }

        // 3. Resolve Assets (Autotiling)
        for (let x = 0; x < this.cityModel.width; x++) {
            for (let y = 0; y < this.cityModel.height; y++) {
                const cell = this.cityModel.getCell(x, y);
                if (cell.type === 'road_candidate') {
                    this.resolveRoad(x, y);
                } else if (cell.type === 'empty') {
                    this.tryPlaceBuilding(x, y);
                }
            }
        }
    }

    resolveRoad(x, y) {
        const n = this.isRoad(x, y - 1);
        const e = this.isRoad(x + 1, y);
        const s = this.isRoad(x, y + 1);
        const w = this.isRoad(x - 1, y);

        let assetId = 'Road_1'; // Default Straight
        let rotation = 0;

        // Logic based on neighbor count
        const sum = (n ? 1 : 0) + (e ? 1 : 0) + (s ? 1 : 0) + (w ? 1 : 0);

        if (sum === 4) {
            assetId = 'Road_Crossroads_1';
        } else if (sum === 3) {
            assetId = 'Road_Crossroads_1'; // Use generic cross for T
        } else if (sum === 2) {
            if ((n && s)) {
                assetId = 'Road_1';
                rotation = 0; // Vertical
            } else if ((e && w)) {
                assetId = 'Road_1';
                rotation = Math.PI / 2; // Horizontal
            } else {
                // Turn
                assetId = 'Road_Crossroads_1'; // Using Cross for turn for now (safe connectivity)
            }
        } else if (sum === 1) {
            // Dead end
            assetId = 'Road_1';
            if (e || w) rotation = Math.PI / 2;
        }

        this.cityModel.setCell(x, y, {
            type: 'road',
            assetId: assetId,
            rotation: rotation
        });
    }

    isRoad(x, y) {
        const cell = this.cityModel.getCell(x, y);
        return cell && (cell.type === 'road_candidate' || cell.type === 'road');
    }

    tryPlaceBuilding(x, y) {
        // Must be adjacent to road
        const n = this.isRoad(x, y - 1);
        const e = this.isRoad(x + 1, y);
        const s = this.isRoad(x, y + 1);
        const w = this.isRoad(x - 1, y);

        if (n || e || s || w) {
            // Found a road neighbor
            const buildings = this.assetManager.assets.filter(a => a.type === 'building');
            if (buildings.length > 0 && Math.random() > 0.3) {
                const b = buildings[Math.floor(Math.random() * buildings.length)];

                // Rotation logic: Face the road
                let rot = 0;
                if (s) rot = 0; // Face South
                else if (w) rot = -Math.PI / 2; // Face West
                else if (n) rot = Math.PI; // Face North
                else if (e) rot = Math.PI / 2; // Face East

                this.cityModel.setCell(x, y, {
                    type: 'building',
                    assetId: b.id,
                    rotation: rot
                });
            } else {
                // Props?
                const props = this.assetManager.assets.filter(a => a.type === 'prop');
                if (props.length > 0 && Math.random() > 0.5) {
                    const p = props[Math.floor(Math.random() * props.length)];
                    this.cityModel.setCell(x, y, {
                        type: 'prop',
                        assetId: p.id,
                        rotation: Math.random() * Math.PI * 2
                    });
                }
            }
        }
    }
}
