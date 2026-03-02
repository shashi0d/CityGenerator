/**
 * Data-Driven Manhattan Block Layout City Generator
 * 
 * ALL parameters come from info.json `generation` config.
 * ALL asset queries use roles (e.g. 'road_straight', 'tree'), never hardcoded IDs.
 * If models are swapped, just assign the right roles in info.json.
 *
 * Road model dimensions (measured at runtime from loaded models):
 *   - Horizontal roads: rotated 90° → segmentWidth(X) × segmentLength(Z)
 *   - Vertical roads: no rotation → segmentLength(X) × segmentWidth(Z)
 */
export class CityGenerator {
    constructor(assetManager) {
        this.am = assetManager;
        const cfg = this.am.getConfig();

        // Grid size
        this.gridX = cfg.grid?.x || 5;
        this.gridZ = cfg.grid?.z || 5;

        // Road dimensions from config
        this.segmentWidth = cfg.road?.segmentWidth || 10;
        this.intersectionSize = cfg.road?.intersectionSize || 42;

        // Placement parameters
        this.sidewalkOffset = cfg.sidewalkOffset || 14;
        this.buildingMargin = cfg.buildingMargin || 8;
        this.buildingFootprint = cfg.buildingFootprint || 18;
        this.laneOffset = cfg.laneOffset || 2.5;

        // Density settings
        this.density = cfg.density || {};
        this.vehicleWeights = cfg.vehicleWeights || { car: 0.55, truck: 0.23, special: 0.17, construction: 0.05 };

        // Segment variation
        const minSegs = cfg.segments?.min || 5;
        const maxSegs = cfg.segments?.max || 14;

        // Generate varied column/row widths
        this.columnSegments = this.generateVariedSizes(this.gridX, minSegs, maxSegs);
        this.rowSegments = this.generateVariedSizes(this.gridZ, minSegs, maxSegs);

        // Pre-compute intersection positions
        this.columnX = [0];
        for (let c = 0; c < this.gridX; c++) {
            this.columnX.push(this.columnX[c] + this.intersectionSize + this.columnSegments[c] * this.segmentWidth);
        }
        this.rowZ = [0];
        for (let r = 0; r < this.gridZ; r++) {
            this.rowZ.push(this.rowZ[r] + this.intersectionSize + this.rowSegments[r] * this.segmentWidth);
        }

        this.totalW = this.columnX[this.gridX];
        this.totalH = this.rowZ[this.gridZ];

        // Pre-cache role-based asset ID lists
        this._roleCache = {};

        this.placedItems = [];
    }

    /** Get all loaded asset IDs for a given role (cached) */
    ids(role) {
        if (!this._roleCache[role]) {
            this._roleCache[role] = this.am.getIdsByRole(role);
        }
        return this._roleCache[role];
    }

    generateVariedSizes(count, min, max) {
        const sizes = [];
        for (let i = 0; i < count; i++) {
            sizes.push(min + Math.floor(Math.random() * (max - min + 1)));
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
        const specialChance = this.density.specialRoad || 0.08;

        for (let gx = 0; gx <= this.gridX; gx++) {
            for (let gz = 0; gz <= this.gridZ; gz++) {
                const ix = this.columnX[gx] - hx;
                const iz = this.rowZ[gz] - hz;

                // ── Intersection ──
                this.place('road', this.pick(this.ids('road_crossing')), ix, 0, iz, 0);

                // ── Horizontal roads (along X) — rotated 90° ──
                if (gx < this.gridX) {
                    const nSegs = this.columnSegments[gx];
                    for (let s = 0; s < nSegs; s++) {
                        const sx = ix + this.intersectionSize / 2 + this.segmentWidth / 2 + s * this.segmentWidth;
                        let assetId;
                        if (s === 0 || s === nSegs - 1) {
                            assetId = this.pick(this.ids('road_crosswalk'));
                        } else if (Math.random() < specialChance) {
                            assetId = this.pick(this.ids('road_special'));
                        } else {
                            assetId = this.pick(this.ids('road_straight'));
                        }
                        this.place('road', assetId, sx, 0, iz, Math.PI / 2);
                    }
                }

                // ── Vertical roads (along Z) — no rotation ──
                if (gz < this.gridZ) {
                    const nSegs = this.rowSegments[gz];
                    for (let s = 0; s < nSegs; s++) {
                        const sz = iz + this.intersectionSize / 2 + this.segmentWidth / 2 + s * this.segmentWidth;
                        let assetId;
                        if (s === 0 || s === nSegs - 1) {
                            assetId = this.pick(this.ids('road_crosswalk'));
                        } else if (Math.random() < specialChance) {
                            assetId = this.pick(this.ids('road_special'));
                        } else {
                            assetId = this.pick(this.ids('road_straight'));
                        }
                        this.place('road', assetId, ix, 0, sz, 0);
                    }
                }
            }
        }
    }

    // ─── PHASE 2: BUILDINGS ──────────────────────────────────────────────
    placeBuildings() {
        const hx = this.totalW / 2;
        const hz = this.totalH / 2;
        const buildingAssets = this.am.getAssetsByRole('building');
        if (buildingAssets.length === 0) return;

        const margin = this.buildingMargin;
        const gap = 3; // Minimum gap between buildings

        for (let gx = 0; gx < this.gridX; gx++) {
            for (let gz = 0; gz < this.gridZ; gz++) {
                const blockLeft = this.columnX[gx] + this.intersectionSize / 2 - hx;
                const blockRight = this.columnX[gx + 1] - this.intersectionSize / 2 - hx;
                const blockTop = this.rowZ[gz] + this.intersectionSize / 2 - hz;
                const blockBottom = this.rowZ[gz + 1] - this.intersectionSize / 2 - hz;

                const blockW = blockRight - blockLeft;
                const blockH = blockBottom - blockTop;

                // North edge — buildings face south (rotY=0), pack along X
                this.packBuildingsAlongEdge(
                    buildingAssets, blockLeft + margin, blockRight - margin,
                    'x', blockTop + margin, 0, gap
                );

                // South edge — buildings face north (rotY=PI), pack along X
                this.packBuildingsAlongEdge(
                    buildingAssets, blockLeft + margin, blockRight - margin,
                    'x', blockBottom - margin, Math.PI, gap
                );

                // West edge — buildings face east (rotY=-PI/2), pack along Z
                this.packBuildingsAlongEdge(
                    buildingAssets, blockTop + margin, blockBottom - margin,
                    'z', blockLeft + margin, -Math.PI / 2, gap
                );

                // East edge — buildings face west (rotY=PI/2), pack along Z
                this.packBuildingsAlongEdge(
                    buildingAssets, blockTop + margin, blockBottom - margin,
                    'z', blockRight - margin, Math.PI / 2, gap
                );
            }
        }
    }

    /**
     * Pack buildings along an edge without overlap.
     * Picks random buildings, checks their actual dimension along the packing axis,
     * and advances a cursor. Stops when no more buildings fit.
     *
     * @param {Array} assets - Available building assets (with loaded dimensions)
     * @param {number} startPos - Start of available space along packing axis
     * @param {number} endPos - End of available space along packing axis
     * @param {string} axis - 'x' for horizontal edges, 'z' for vertical edges
     * @param {number} fixedPos - Fixed position on the other axis
     * @param {number} rotY - Rotation for buildings on this edge
     * @param {number} gap - Minimum gap between buildings
     */
    packBuildingsAlongEdge(assets, startPos, endPos, axis, fixedPos, rotY, gap) {
        const available = endPos - startPos;
        if (available < 10) return; // Too small for any building

        let cursor = startPos;
        let attempts = 0;
        const maxAttempts = 50; // Safety limit

        while (cursor < endPos && attempts < maxAttempts) {
            attempts++;

            // Pick a random building
            const asset = assets[Math.floor(Math.random() * assets.length)];
            if (!asset || !asset.dimensions) continue;

            // Get building width along the packing axis
            // For rotY=0 or PI (N/S edges), buildings pack along X → use dim.x
            // For rotY=±PI/2 (E/W edges), buildings are rotated → their X dim becomes Z
            const isRotated = (Math.abs(rotY) === Math.PI / 2);
            const bWidth = isRotated ? asset.dimensions.z : asset.dimensions.x;

            // Check if this building fits
            if (cursor + bWidth > endPos) {
                // Try a smaller building next time
                continue;
            }

            // Place building centered within its footprint
            const centerPos = cursor + bWidth / 2;

            if (axis === 'x') {
                this.place('building', asset.id, centerPos, 0, fixedPos, rotY);
            } else {
                this.place('building', asset.id, fixedPos, 0, centerPos, rotY);
            }

            cursor += bWidth + gap;
        }
    }

    // ─── PHASE 3: PROPS ──────────────────────────────────────────────────
    placeProps() {
        const hx = this.totalW / 2;
        const hz = this.totalH / 2;
        const sw = this.sidewalkOffset;
        const d = this.density;

        for (let gx = 0; gx <= this.gridX; gx++) {
            for (let gz = 0; gz <= this.gridZ; gz++) {
                const ix = this.columnX[gx] - hx;
                const iz = this.rowZ[gz] - hz;

                // ── Traffic lights at intersection corners ──
                const tlOff = this.intersectionSize / 2 + 2;
                const corners = [
                    { dx: -tlOff, dz: -tlOff, r: 0 },
                    { dx: tlOff, dz: -tlOff, r: Math.PI / 2 },
                    { dx: tlOff, dz: tlOff, r: Math.PI },
                    { dx: -tlOff, dz: tlOff, r: -Math.PI / 2 },
                ];
                for (const c of corners) {
                    if (Math.random() < (d.trafficLight || 0.7)) {
                        this.place('prop', this.pick(this.ids('traffic_light')), ix + c.dx, 0, iz + c.dz, c.r);
                    }
                }

                // ── Props along horizontal roads (X direction) ──
                if (gx < this.gridX) {
                    const nSegs = this.columnSegments[gx];
                    for (let s = 0; s < nSegs; s++) {
                        const sx = ix + this.intersectionSize / 2 + this.segmentWidth / 2 + s * this.segmentWidth;

                        // Trees (skip near intersections)
                        if (s > 1 && s < nSegs - 2) {
                            if (Math.random() < (d.tree || 0.3))
                                this.place('prop', this.pick(this.ids('tree')), sx, 0, iz - sw, 0);
                            if (Math.random() < (d.tree || 0.3))
                                this.place('prop', this.pick(this.ids('tree')), sx, 0, iz + sw, 0);
                        }

                        // Street lights every 3rd segment
                        if (s % 3 === 1)
                            this.place('prop', this.pick(this.ids('street_light')), sx, 0, iz - sw + 2, 0);
                        if (s % 3 === 2 && s < nSegs - 1)
                            this.place('prop', this.pick(this.ids('street_light')), sx, 0, iz + sw - 2, Math.PI);

                        // Signs
                        if (Math.random() < (d.sign || 0.06))
                            this.place('prop', this.pick(this.ids('sign')), sx + 2, 0, iz - sw, Math.random() * Math.PI * 2);

                        // Clutter
                        if (Math.random() < (d.clutter || 0.04))
                            this.place('prop', this.pick(this.ids('clutter')), sx, 0, iz - sw + 1, Math.random() * Math.PI * 2);
                    }

                    // Bus stop (one per long road)
                    if (nSegs > 7 && Math.random() < (d.busStop || 0.5)) {
                        const midSeg = Math.floor(nSegs / 2);
                        const bsx = ix + this.intersectionSize / 2 + this.segmentWidth / 2 + midSeg * this.segmentWidth;
                        this.place('prop', this.pick(this.ids('shelter')), bsx, 0, iz + sw, Math.PI);
                    }

                    // Vendor
                    if (Math.random() < (d.vendor || 0.25)) {
                        const vs = 2 + Math.floor(Math.random() * Math.max(1, nSegs - 4));
                        const vsx = ix + this.intersectionSize / 2 + this.segmentWidth / 2 + vs * this.segmentWidth;
                        this.place('prop', this.pick(this.ids('vendor')), vsx, 0, iz - sw + 1, 0);
                    }
                }

                // ── Props along vertical roads (Z direction) ──
                if (gz < this.gridZ) {
                    const nSegs = this.rowSegments[gz];
                    for (let s = 0; s < nSegs; s++) {
                        const sz = iz + this.intersectionSize / 2 + this.segmentWidth / 2 + s * this.segmentWidth;

                        if (s > 1 && s < nSegs - 2) {
                            if (Math.random() < (d.tree || 0.3))
                                this.place('prop', this.pick(this.ids('tree')), ix - sw, 0, sz, 0);
                            if (Math.random() < (d.tree || 0.3))
                                this.place('prop', this.pick(this.ids('tree')), ix + sw, 0, sz, 0);
                        }

                        if (s % 3 === 1)
                            this.place('prop', this.pick(this.ids('street_light')), ix - sw + 2, 0, sz, Math.PI / 2);
                        if (s % 3 === 2 && s < nSegs - 1)
                            this.place('prop', this.pick(this.ids('street_light')), ix + sw - 2, 0, sz, -Math.PI / 2);

                        if (Math.random() < (d.sign || 0.06))
                            this.place('prop', this.pick(this.ids('sign')), ix + sw, 0, sz + 2, Math.random() * Math.PI * 2);

                        if (Math.random() < (d.clutter || 0.04))
                            this.place('prop', this.pick(this.ids('clutter')), ix + sw - 1, 0, sz, Math.random() * Math.PI * 2);
                    }

                    if (nSegs > 7 && Math.random() < (d.busStop || 0.5)) {
                        const midSeg = Math.floor(nSegs / 2);
                        const bsz = iz + this.intersectionSize / 2 + this.segmentWidth / 2 + midSeg * this.segmentWidth;
                        this.place('prop', this.pick(this.ids('shelter')), ix - sw, 0, bsz, Math.PI / 2);
                    }
                }
            }
        }

        // Big signs at select intersections
        const bigSignCount = d.bigSign || 4;
        for (let i = 0; i < bigSignCount; i++) {
            const gx = Math.floor(Math.random() * (this.gridX + 1));
            const gz = Math.floor(Math.random() * (this.gridZ + 1));
            const ix = this.columnX[gx] - this.totalW / 2;
            const iz = this.rowZ[gz] - this.totalH / 2;
            this.place('prop', this.pick(this.ids('big_sign')), ix + sw + 3, 0, iz - sw - 3, Math.PI / 4);
        }
    }

    // ─── PHASE 4: VEHICLES ───────────────────────────────────────────────
    placeVehicles() {
        const hx = this.totalW / 2;
        const hz = this.totalH / 2;
        const vDensity = this.density.vehicle || 0.25;
        const pDensity = this.density.parkedCar || 0.4;

        for (let gx = 0; gx <= this.gridX; gx++) {
            for (let gz = 0; gz <= this.gridZ; gz++) {
                const ix = this.columnX[gx] - hx;
                const iz = this.rowZ[gz] - hz;

                // Vehicles on horizontal roads
                if (gx < this.gridX) {
                    const nSegs = this.columnSegments[gx];
                    for (let s = 1; s < nSegs - 1; s += 2) {
                        if (Math.random() < vDensity) {
                            const sx = ix + this.intersectionSize / 2 + this.segmentWidth / 2 + s * this.segmentWidth;
                            const lane = Math.random() < 0.5 ? -this.laneOffset : this.laneOffset;
                            this.place('vehicle', this.pickVehicle(), sx, 0, iz + lane, lane > 0 ? 0 : Math.PI);
                        }
                    }
                }

                // Vehicles on vertical roads
                if (gz < this.gridZ) {
                    const nSegs = this.rowSegments[gz];
                    for (let s = 1; s < nSegs - 1; s += 2) {
                        if (Math.random() < vDensity) {
                            const sz = iz + this.intersectionSize / 2 + this.segmentWidth / 2 + s * this.segmentWidth;
                            const lane = Math.random() < 0.5 ? -this.laneOffset : this.laneOffset;
                            this.place('vehicle', this.pickVehicle(), ix + lane, 0, sz, lane > 0 ? Math.PI / 2 : -Math.PI / 2);
                        }
                    }
                }
            }
        }

        // Parked vehicles along block edges
        for (let gx = 0; gx < this.gridX; gx++) {
            for (let gz = 0; gz < this.gridZ; gz++) {
                if (Math.random() < pDensity) {
                    const blockLeft = this.columnX[gx] + this.intersectionSize / 2 - hx;
                    const blockTop = this.rowZ[gz] + this.intersectionSize / 2 - hz;
                    const blockW = this.columnSegments[gx] * this.segmentWidth;

                    const count = 1 + Math.floor(Math.random() * 2);
                    for (let i = 0; i < count; i++) {
                        const px = blockLeft + 10 + Math.random() * (blockW - 20);
                        const pz = blockTop - 5;
                        this.place('vehicle', this.pick(this.ids('car')), px, 0, pz, Math.PI * 0.5 + (Math.random() - 0.5) * 0.2);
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
        if (!arr || arr.length === 0) return null;
        return arr[Math.floor(Math.random() * arr.length)];
    }

    pickFrom(assetArray) {
        if (!assetArray || assetArray.length === 0) return null;
        return assetArray[Math.floor(Math.random() * assetArray.length)].id;
    }

    /** Pick a vehicle using weighted distribution from config */
    pickVehicle() {
        const w = this.vehicleWeights;
        const r = Math.random();
        const carW = w.car || 0.55;
        const truckW = w.truck || 0.23;
        const specialW = w.special || 0.17;

        if (r < carW) return this.pick(this.ids('car'));
        if (r < carW + truckW) return this.pick(this.ids('truck'));
        if (r < carW + truckW + specialW) {
            // "special" = emergency + bus
            const pool = [...this.ids('emergency'), ...this.ids('bus')];
            return this.pick(pool);
        }
        return this.pick(this.ids('construction'));
    }
}
