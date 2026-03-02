/**
 * Manhattan Block Layout City Generator — v2
 * 
 * Features:
 *   - Significant block size variation (columns/rows have random widths)
 *   - Crosswalks placed adjacent to intersections
 *   - Props placed on sidewalks, not on road surface
 *   - Full vehicle variety (no trains/trams)
 *   - Larger 5×5 grid for bigger city
 *
 * Road model dimensions:
 *   - Straight (Road_1/2/3): 29.4 (X) × 10 (Z) — long side along X
 *   - Intersection (Road_Crossroads_*): 42 × 42 square
 *
 * Horizontal roads: rotated 90° → 10(X) × 29.4(Z), stacked along X by 10
 * Vertical roads: no rotation → 29.4(X) × 10(Z), stacked along Z by 10
 */
export class CityGenerator {
    constructor(assetManager, options = {}) {
        this.am = assetManager;

        // Grid size
        this.gridX = options.gridX || 5;
        this.gridZ = options.gridZ || 5;
        this.intersectionSize = 42;
        this.roadWidth = 10; // Segment size used for stacking

        // Generate varied column/row widths
        // Each value = number of road segments between intersections
        this.columnSegments = this.generateVariedSizes(this.gridX, options);
        this.rowSegments = this.generateVariedSizes(this.gridZ, options);

        // Pre-compute column X positions and row Z positions
        this.columnX = [0]; // X position of each intersection column
        for (let c = 0; c < this.gridX; c++) {
            const blockLen = this.columnSegments[c] * this.roadWidth;
            this.columnX.push(this.columnX[c] + this.intersectionSize + blockLen);
        }

        this.rowZ = [0]; // Z position of each intersection row
        for (let r = 0; r < this.gridZ; r++) {
            const blockLen = this.rowSegments[r] * this.roadWidth;
            this.rowZ.push(this.rowZ[r] + this.intersectionSize + blockLen);
        }

        // Total city size
        this.totalW = this.columnX[this.gridX];
        this.totalH = this.rowZ[this.gridZ];

        this.placedItems = [];
    }

    /**
     * Generate varied segment counts for each row/column.
     * Creates blocks that range from small (5 segments = 50 units)
     * to large (12 segments = 120 units).
     */
    generateVariedSizes(count, options) {
        const minSegs = options.minSegments || 5;
        const maxSegs = options.maxSegments || 14;
        const sizes = [];
        for (let i = 0; i < count; i++) {
            sizes.push(minSegs + Math.floor(Math.random() * (maxSegs - minSegs + 1)));
        }
        return sizes;
    }

    generate() {
        this.placedItems = [];
        console.log(`Generating city: ${this.gridX}×${this.gridZ} blocks`);
        console.log(`  Column segments: [${this.columnSegments.join(', ')}]`);
        console.log(`  Row segments:    [${this.rowSegments.join(', ')}]`);
        console.log(`  City size: ${this.totalW.toFixed(0)} × ${this.totalH.toFixed(0)}`);

        this.placeRoads();
        this.placeBuildings();
        this.placeProps();
        this.placeVehicles();

        console.log(`Total placed items: ${this.placedItems.length}`);
        return this.placedItems;
    }

    // ─── PHASE 1: ROADS ──────────────────────────────────────────────────
    placeRoads() {
        const hx = this.totalW / 2;
        const hz = this.totalH / 2;

        const intersectionIds = ['Road_Crossroads_1', 'Road_Crossroads_2', 'Road_Crossroads_3', 'Road_Crossroads_4'];
        const straightIds = ['Road_1', 'Road_2', 'Road_3'];
        const midSpecials = ['Road_Manhole_1', 'Road_Manhole_2', 'Road_Roadworks'];

        for (let gx = 0; gx <= this.gridX; gx++) {
            for (let gz = 0; gz <= this.gridZ; gz++) {
                const ix = this.columnX[gx] - hx;
                const iz = this.rowZ[gz] - hz;

                // ── Intersection ──
                this.place('road', this.pick(intersectionIds), ix, 0, iz, 0);

                // ── Horizontal roads (along X) — rotated 90° ──
                if (gx < this.gridX) {
                    const nSegs = this.columnSegments[gx];
                    for (let s = 0; s < nSegs; s++) {
                        const sx = ix + this.intersectionSize / 2 + this.roadWidth / 2 + s * this.roadWidth;
                        const sz = iz;
                        let assetId;
                        // First & last segments = crosswalk/stopline
                        if (s === 0 || s === nSegs - 1) {
                            assetId = this.pick(['Road_Crosswalk', 'Road_Stopline_1', 'Road_Stopline_2']);
                        } else if (Math.random() < 0.08) {
                            assetId = this.pick(midSpecials);
                        } else {
                            assetId = this.pick(straightIds);
                        }
                        this.place('road', assetId, sx, 0, sz, Math.PI / 2);
                    }
                }

                // ── Vertical roads (along Z) — no rotation ──
                if (gz < this.gridZ) {
                    const nSegs = this.rowSegments[gz];
                    for (let s = 0; s < nSegs; s++) {
                        const sx = ix;
                        const sz = iz + this.intersectionSize / 2 + this.roadWidth / 2 + s * this.roadWidth;
                        let assetId;
                        if (s === 0 || s === nSegs - 1) {
                            assetId = this.pick(['Road_Crosswalk', 'Road_Stopline_1', 'Road_Stopline_2']);
                        } else if (Math.random() < 0.08) {
                            assetId = this.pick(midSpecials);
                        } else {
                            assetId = this.pick(straightIds);
                        }
                        this.place('road', assetId, sx, 0, sz, 0);
                    }
                }
            }
        }
    }

    // ─── PHASE 2: BUILDINGS ──────────────────────────────────────────────
    placeBuildings() {
        const hx = this.totalW / 2;
        const hz = this.totalH / 2;
        const buildingAssets = this.am.getAssetsByType('building');
        if (buildingAssets.length === 0) return;

        for (let gx = 0; gx < this.gridX; gx++) {
            for (let gz = 0; gz < this.gridZ; gz++) {
                // Block bounds (inset from intersections)
                const blockLeft = this.columnX[gx] + this.intersectionSize / 2 - hx;
                const blockRight = this.columnX[gx + 1] - this.intersectionSize / 2 - hx;
                const blockTop = this.rowZ[gz] + this.intersectionSize / 2 - hz;
                const blockBottom = this.rowZ[gz + 1] - this.intersectionSize / 2 - hz;

                const blockW = blockRight - blockLeft;
                const blockH = blockBottom - blockTop;
                const margin = 8;

                // Dynamically compute building counts based on block size
                const bSize = 18;
                const countX = Math.max(1, Math.floor((blockW - 2 * margin) / bSize));
                const countZ = Math.max(1, Math.floor((blockH - 2 * margin) / bSize));

                // ── North edge ──
                for (let i = 0; i < countX; i++) {
                    const bx = blockLeft + margin + (i + 0.5) * (blockW - 2 * margin) / countX;
                    const bz = blockTop + margin;
                    this.place('building', this.pickRandom(buildingAssets).id, bx, 0, bz, 0);
                }
                // ── South edge ──
                for (let i = 0; i < countX; i++) {
                    const bx = blockLeft + margin + (i + 0.5) * (blockW - 2 * margin) / countX;
                    const bz = blockBottom - margin;
                    this.place('building', this.pickRandom(buildingAssets).id, bx, 0, bz, Math.PI);
                }
                // ── West edge ──
                for (let i = 0; i < countZ; i++) {
                    const bx = blockLeft + margin;
                    const bz = blockTop + margin + (i + 0.5) * (blockH - 2 * margin) / countZ;
                    this.place('building', this.pickRandom(buildingAssets).id, bx, 0, bz, -Math.PI / 2);
                }
                // ── East edge ──
                for (let i = 0; i < countZ; i++) {
                    const bx = blockRight - margin;
                    const bz = blockTop + margin + (i + 0.5) * (blockH - 2 * margin) / countZ;
                    this.place('building', this.pickRandom(buildingAssets).id, bx, 0, bz, Math.PI / 2);
                }
            }
        }
    }

    // ─── PHASE 3: PROPS ──────────────────────────────────────────────────
    placeProps() {
        const hx = this.totalW / 2;
        const hz = this.totalH / 2;

        // Categorize props by function
        const treesIds = ['Tree_1', 'Tree_2'];
        const lightIds = ['Light'];
        const trafficIds = ['Traffic_Light_1', 'Traffic_Light_2'];
        const signIds = ['Road_Sign_1', 'Road_Sign_2', 'Road_Sign_3', 'Road_Sign_4',
            'Road_Sign_5', 'Road_Sign_6', 'Road_Sign_7'];
        const bigSignIds = ['Big_Road_Sing_1', 'Big_Road_Sing_2'];
        const clutterIds = ['Hydrant', 'Trash_Big', 'Trash_Small', 'Cone',
            'Trash_Bag_1', 'Trash_Bag_2', 'Trash_Bag_3',
            'Box_1', 'Box_2', 'Box_3', 'Box_4'];
        const vendorIds = ['Hot_Dog', 'Newspaper_Stand'];
        const shelterIds = ['Bus_Stop', 'Tram_Stop_1', 'Tram_Stop_2'];
        const barrierIds = ['Barrier_1', 'Barrier_2', 'Road_Barrier'];

        // Sidewalk offset from road center — road model is 29.4 wide total
        // Dark road surface ~10 in center, sidewalks ~9.7 each side
        // Place props at sidewalk center: ~14-15 from road center
        const sidewalkOffset = 14;

        for (let gx = 0; gx <= this.gridX; gx++) {
            for (let gz = 0; gz <= this.gridZ; gz++) {
                const ix = this.columnX[gx] - hx;
                const iz = this.rowZ[gz] - hz;

                // ── Traffic lights at intersection corners ──
                const tlOff = this.intersectionSize / 2 + 2;
                const trafficCorners = [
                    { dx: -tlOff, dz: -tlOff, r: 0 },
                    { dx: tlOff, dz: -tlOff, r: Math.PI / 2 },
                    { dx: tlOff, dz: tlOff, r: Math.PI },
                    { dx: -tlOff, dz: tlOff, r: -Math.PI / 2 },
                ];
                for (const c of trafficCorners) {
                    if (Math.random() < 0.7) {
                        this.place('prop', this.pick(trafficIds), ix + c.dx, 0, iz + c.dz, c.r);
                    }
                }

                // ── Props along horizontal roads (X direction) ──
                if (gx < this.gridX) {
                    const nSegs = this.columnSegments[gx];
                    for (let s = 0; s < nSegs; s++) {
                        const sx = ix + this.intersectionSize / 2 + this.roadWidth / 2 + s * this.roadWidth;

                        // Trees on sidewalk (skip near intersections)
                        if (s > 1 && s < nSegs - 2) {
                            if (Math.random() < 0.3) {
                                this.place('prop', this.pick(treesIds), sx, 0, iz - sidewalkOffset, 0);
                            }
                            if (Math.random() < 0.3) {
                                this.place('prop', this.pick(treesIds), sx, 0, iz + sidewalkOffset, 0);
                            }
                        }

                        // Street lights (every ~30 units = 3 segments)
                        if (s % 3 === 1) {
                            this.place('prop', this.pick(lightIds), sx, 0, iz - sidewalkOffset + 2, 0);
                        }
                        if (s % 3 === 2 && s < nSegs - 1) {
                            this.place('prop', this.pick(lightIds), sx, 0, iz + sidewalkOffset - 2, Math.PI);
                        }

                        // Road signs (sparse)
                        if (Math.random() < 0.06) {
                            this.place('prop', this.pick(signIds), sx + 2, 0, iz - sidewalkOffset, Math.random() * Math.PI * 2);
                        }

                        // Clutter (very sparse)
                        if (Math.random() < 0.04) {
                            this.place('prop', this.pick(clutterIds), sx, 0, iz - sidewalkOffset + 1, Math.random() * Math.PI * 2);
                        }
                    }

                    // Bus stop (one per long road, sidewalk)
                    if (nSegs > 7 && Math.random() < 0.5) {
                        const midSeg = Math.floor(nSegs / 2);
                        const bsx = ix + this.intersectionSize / 2 + this.roadWidth / 2 + midSeg * this.roadWidth;
                        this.place('prop', this.pick(shelterIds), bsx, 0, iz + sidewalkOffset, Math.PI);
                    }

                    // Vendor (one per road, sidewalk)
                    if (Math.random() < 0.25) {
                        const vs = 2 + Math.floor(Math.random() * Math.max(1, nSegs - 4));
                        const vsx = ix + this.intersectionSize / 2 + this.roadWidth / 2 + vs * this.roadWidth;
                        this.place('prop', this.pick(vendorIds), vsx, 0, iz - sidewalkOffset + 1, 0);
                    }
                }

                // ── Props along vertical roads (Z direction) ──
                if (gz < this.gridZ) {
                    const nSegs = this.rowSegments[gz];
                    for (let s = 0; s < nSegs; s++) {
                        const sz = iz + this.intersectionSize / 2 + this.roadWidth / 2 + s * this.roadWidth;

                        // Trees on sidewalk
                        if (s > 1 && s < nSegs - 2) {
                            if (Math.random() < 0.3) {
                                this.place('prop', this.pick(treesIds), ix - sidewalkOffset, 0, sz, 0);
                            }
                            if (Math.random() < 0.3) {
                                this.place('prop', this.pick(treesIds), ix + sidewalkOffset, 0, sz, 0);
                            }
                        }

                        // Street lights
                        if (s % 3 === 1) {
                            this.place('prop', this.pick(lightIds), ix - sidewalkOffset + 2, 0, sz, Math.PI / 2);
                        }
                        if (s % 3 === 2 && s < nSegs - 1) {
                            this.place('prop', this.pick(lightIds), ix + sidewalkOffset - 2, 0, sz, -Math.PI / 2);
                        }

                        // Road signs
                        if (Math.random() < 0.06) {
                            this.place('prop', this.pick(signIds), ix + sidewalkOffset, 0, sz + 2, Math.random() * Math.PI * 2);
                        }

                        // Clutter
                        if (Math.random() < 0.04) {
                            this.place('prop', this.pick(clutterIds), ix + sidewalkOffset - 1, 0, sz, Math.random() * Math.PI * 2);
                        }
                    }

                    // Bus stop on vertical road
                    if (nSegs > 7 && Math.random() < 0.5) {
                        const midSeg = Math.floor(nSegs / 2);
                        const bsz = iz + this.intersectionSize / 2 + this.roadWidth / 2 + midSeg * this.roadWidth;
                        this.place('prop', this.pick(shelterIds), ix - sidewalkOffset, 0, bsz, Math.PI / 2);
                    }
                }
            }
        }

        // ── Big road signs at select intersections ──
        for (let i = 0; i < 4; i++) {
            const gx = Math.floor(Math.random() * (this.gridX + 1));
            const gz = Math.floor(Math.random() * (this.gridZ + 1));
            const ix = this.columnX[gx] - hx;
            const iz = this.rowZ[gz] - hz;
            this.place('prop', this.pick(bigSignIds), ix + sidewalkOffset + 3, 0, iz - sidewalkOffset - 3, Math.PI / 4);
        }
    }

    // ─── PHASE 4: VEHICLES ───────────────────────────────────────────────
    placeVehicles() {
        const hx = this.totalW / 2;
        const hz = this.totalH / 2;

        const carIds = [
            'Car_1_1', 'Car_1_2', 'Car_1_3',
            'Car_2_1', 'Car_2_2', 'Car_2_3',
            'Car_3_1', 'Car_3_2', 'Car_3_3'
        ];
        const truckIds = [
            'Truck_1', 'Truck_2', 'Truck_3',
            'Pickup_1', 'Pickup_2', 'Pickup_3',
            'Main_Truck_1', 'Main_Truck_2', 'Main_Truck_3', 'Main_Truck_4',
            'Gas_Truck'
        ];
        const specialIds = ['Taxi', 'Police', 'Ambulance', 'Fire_Truck',
            'Bus_1', 'Bus_2', 'Bus_3'];
        const constructionIds = ['Bulldozer', 'Excavator'];

        const laneOffset = 2.5;

        for (let gx = 0; gx <= this.gridX; gx++) {
            for (let gz = 0; gz <= this.gridZ; gz++) {
                const ix = this.columnX[gx] - hx;
                const iz = this.rowZ[gz] - hz;

                // Vehicles on horizontal roads
                if (gx < this.gridX) {
                    const nSegs = this.columnSegments[gx];
                    for (let s = 1; s < nSegs - 1; s += 2) {
                        if (Math.random() < 0.25) {
                            const sx = ix + this.intersectionSize / 2 + this.roadWidth / 2 + s * this.roadWidth;
                            const lane = Math.random() < 0.5 ? -laneOffset : laneOffset;
                            const vId = this.pickVehicle(carIds, truckIds, specialIds, constructionIds);
                            this.place('vehicle', vId, sx, 0, iz + lane, lane > 0 ? 0 : Math.PI);
                        }
                    }
                }

                // Vehicles on vertical roads
                if (gz < this.gridZ) {
                    const nSegs = this.rowSegments[gz];
                    for (let s = 1; s < nSegs - 1; s += 2) {
                        if (Math.random() < 0.25) {
                            const sz = iz + this.intersectionSize / 2 + this.roadWidth / 2 + s * this.roadWidth;
                            const lane = Math.random() < 0.5 ? -laneOffset : laneOffset;
                            const vId = this.pickVehicle(carIds, truckIds, specialIds, constructionIds);
                            this.place('vehicle', vId, ix + lane, 0, sz, lane > 0 ? Math.PI / 2 : -Math.PI / 2);
                        }
                    }
                }
            }
        }

        // Parked vehicles along some blocks (on sidewalk edges)
        for (let gx = 0; gx < this.gridX; gx++) {
            for (let gz = 0; gz < this.gridZ; gz++) {
                const blockLeft = this.columnX[gx] + this.intersectionSize / 2 - hx;
                const blockTop = this.rowZ[gz] + this.intersectionSize / 2 - hz;
                const blockW = this.columnSegments[gx] * this.roadWidth;
                const blockH = this.rowSegments[gz] * this.roadWidth;

                // Sparse parked cars along north edge of block
                if (Math.random() < 0.4) {
                    const count = 1 + Math.floor(Math.random() * 2);
                    for (let i = 0; i < count; i++) {
                        const px = blockLeft + 10 + Math.random() * (blockW - 20);
                        const pz = blockTop - 5;
                        this.place('vehicle', this.pick(carIds), px, 0, pz, Math.PI * 0.5 + (Math.random() - 0.5) * 0.2);
                    }
                }
            }
        }
    }

    // ─── HELPERS ─────────────────────────────────────────────────────────
    place(type, assetId, x, y, z, rotY) {
        if (!assetId) return;
        if (!this.am.getModel(assetId)) return;
        this.placedItems.push({ type, assetId, x, y, z, rotY: rotY || 0 });
    }

    pick(arr) {
        const available = arr.filter(id => this.am.getModel(id));
        if (available.length === 0) return null;
        return available[Math.floor(Math.random() * available.length)];
    }

    pickRandom(assetArray) {
        return assetArray[Math.floor(Math.random() * assetArray.length)];
    }

    pickVehicle(carIds, truckIds, specialIds, constructionIds) {
        const r = Math.random();
        if (r < 0.55) return this.pick(carIds);
        if (r < 0.78) return this.pick(truckIds);
        if (r < 0.95) return this.pick(specialIds);
        return this.pick(constructionIds);
    }
}
