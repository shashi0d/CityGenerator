/**
 * auditCity — measures generated blocks against the street rules.
 *
 * Builds a sample of blocks (without rendering them) and reports:
 *  - overlaps between placed objects (2D footprints, roads excluded)
 *  - props intruding on the carriageway, the walking line or crosswalks
 *  - buildings crossing the setback line, and frontage coverage per row
 *  - traffic-light coverage per junction approach
 *  - asset usage (which models never appear) and adjacent repeats
 *
 * Dev use: `__explore.audit()` in the browser console on /explore.
 */
export function auditCity(layout, builder, am, { radius = 6 } = {}) {
    const L = layout;
    const report = {
        blocks: 0, items: 0,
        overlaps: [], onRoad: [], onWalkLine: [], onCrosswalk: [], pastFacade: [],
        rows: { count: 0, coverage: [] },
        lights: { approaches: 0, covered: 0 },
        usage: new Map(), repeats: 0, buildingsPerBlock: [],
        blockSize: [],
        controls: { signal: 0, priority: 0, allway: 0 },
        controlFaults: [],
    };
    for (const a of am.assets) if (a.dimensions) report.usage.set(a.id, 0);

    for (let bx = -radius; bx < radius; bx++) {
        for (let bz = -radius; bz < radius; bz++) {
            const { items } = builder.build(bx, bz);
            report.blocks++;
            report.items += items.length;
            const X = L.lineX(bx), X1 = L.lineX(bx + 1), Z = L.lineZ(bz), Z1 = L.lineZ(bz + 1);
            report.blockSize.push([X1 - X, Z1 - Z]);
            const ctl = L.control(bx, bz);
            report.controls[ctl]++;
            report.closedSegments = (report.closedSegments || 0) + L.segmentClosed(bx, bz, 'x') + L.segmentClosed(bx, bz, 'z');
            const arms = [0, 1, 2, 3].filter(d => !L.armClosed(bx, bz, d)).length;
            if (arms < 3) report.controlFaults.push(`node ${bx},${bz} has only ${arms} open arms`);

            const feet = [];
            let buildings = 0;
            let lights = 0;
            for (const it of items) {
                const asset = am.getAsset(it.assetId);
                report.usage.set(it.assetId, (report.usage.get(it.assetId) || 0) + 1);
                if (asset.role.startsWith('road')) continue;
                const f = footprint(am, asset, it);
                f.role = asset.role;
                f.id = it.assetId;
                feet.push(f);
                if (asset.role === 'building') buildings++;
                if (asset.role === 'traffic_light') lights++;
            }
            report.buildingsPerBlock.push(buildings);
            // Approaches = travel directions arriving from an open arm
            const approaches = [0, 1, 2, 3].filter(d => !L.armClosed(bx, bz, (d + 2) % 4));
            if (ctl === 'signal') {
                report.lights.approaches += approaches.length;
                report.lights.covered += lights;
                if (lights !== approaches.length) report.controlFaults.push(`signal ${bx},${bz}: ${lights}/${approaches.length} lights`);
            } else {
                const stops = items.filter(it => it.assetId === builder.controlSigns.stop).length;
                const want = approaches.filter(d => L.stopsAt(bx, bz, d)).length;
                if (lights) report.controlFaults.push(`${ctl} ${bx},${bz}: has traffic lights`);
                if (builder.controlSigns.stop && stops !== want) report.controlFaults.push(`${ctl} ${bx},${bz}: ${stops}/${want} stop signs`);
                if (ctl === 'priority' && (want < 1 || want > 2)) report.controlFaults.push(`priority ${bx},${bz}: ${want} stopping approaches`);
            }

            // Overlaps (any two non-road footprints)
            for (let a = 0; a < feet.length; a++) {
                for (let b = a + 1; b < feet.length; b++) {
                    const d = obbOverlap(feet[a], feet[b]);
                    if (d > 0.15) report.overlaps.push(`${feet[a].id} × ${feet[b].id} by ${d.toFixed(2)} @ block ${bx},${bz}`);
                }
            }

            // Street rules, measured against this block's own roads
            for (const f of feet) {
                const lat = lateral(L, f);
                if (f.role !== 'building') {
                    if (L.onClosedRoad(f.cx, f.cz)) continue;   // pedestrian plaza
                    if (lat.inner < L.carriageHalf - 0.05) report.onRoad.push(`${f.id} ${lat.inner.toFixed(2)} from road centre`);
                    if (Math.abs(lat.inner - L.sidewalk) < 0.7 || (lat.inner < L.sidewalk && lat.outer > L.sidewalk)) {
                        report.onWalkLine.push(`${f.id} spans ${lat.inner.toFixed(1)}..${lat.outer.toFixed(1)}`);
                    }
                    if (crosswalkHit(L, f)) report.onCrosswalk.push(f.id);
                } else if (lat.inner < L.facade - 0.3) {
                    report.pastFacade.push(`${f.id} face at ${lat.inner.toFixed(2)} (setback ${L.facade})`);
                }
            }

            // Row coverage + adjacent repeats (rows grouped by facing)
            const rows = new Map();
            for (const f of feet.filter(f => f.role === 'building')) {
                const key = Math.round(f.rot * 100);
                if (!rows.has(key)) rows.set(key, []);
                rows.get(key).push(f);
            }
            for (const [key, row] of rows) {
                const alongX = Math.abs(Math.sin(key / 100)) < 0.5;
                const pos = f => (alongX ? f.cx : f.cz);
                row.sort((a, b) => pos(a) - pos(b));
                report.rows.count++;
                let maxGap = 0;
                for (let k = 1; k < row.length; k++) {
                    const g = pos(row[k]) - row[k].w / 2 - (pos(row[k - 1]) + row[k - 1].w / 2);
                    maxGap = Math.max(maxGap, g);
                    if (row[k].id === row[k - 1].id) report.repeats++;
                }
                // N/S rows span the whole block: also count their end gaps
                if (alongX) {
                    const x0 = X + L.facade, x1 = X1 - L.facade;
                    maxGap = Math.max(maxGap, pos(row[0]) - row[0].w / 2 - x0, x1 - (pos(row[row.length - 1]) + row[row.length - 1].w / 2));
                }
                // Districts with frontage < 1 leave side gardens on purpose
                if ((builder.character(bx, bz).frontage ?? 1) >= 1) report.rows.coverage.push(maxGap);
                else report.rows.sideGardens = (report.rows.sideGardens || 0) + 1;
            }
        }
    }
    return summarise(report, am, L);
}

/**
 * World-space oriented footprint of a placed item at ground level. Poles and
 * trees use their base (collider radius): arms and canopies are overhead.
 */
function footprint(am, asset, it) {
    const base = am.roleConfig(asset.role).collider;
    if (base && typeof base === 'object' && base.r) {
        return { cx: it.x, cz: it.z, hx: base.r, hz: base.r, rot: 0, w: base.r * 2 };
    }
    const prefab = am.getPrefab(asset.id);
    const d = asset.dimensions, off = asset.centerOffset;
    // Local centre: 'center' pivot is the bbox centre; 'origin' keeps the offset
    const lx = prefab?.pivot === 'origin' ? off.x : 0;
    const lz = prefab?.pivot === 'origin' ? off.z : 0;
    const c = Math.cos(it.rotY), s = Math.sin(it.rotY);
    return {
        cx: it.x + c * lx + s * lz,
        cz: it.z - s * lx + c * lz,
        hx: d.x / 2, hz: d.z / 2, rot: it.rotY,
        w: d.x,
    };
}

function corners(f) {
    const c = Math.cos(f.rot), s = Math.sin(f.rot);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
        const x = a * f.hx, z = b * f.hz;
        return { x: f.cx + c * x + s * z, z: f.cz - s * x + c * z };
    });
}

/** Overlap depth of two oriented rectangles (SAT); 0 if apart. */
function obbOverlap(A, B) {
    const ca = corners(A), cb = corners(B);
    let min = Infinity;
    for (const f of [A, B]) {
        const c = Math.cos(f.rot), s = Math.sin(f.rot);
        for (const [ax, az] of [[c, -s], [s, c]]) {
            const pa = ca.map(p => p.x * ax + p.z * az), pb = cb.map(p => p.x * ax + p.z * az);
            const o = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
            if (o <= 0) return 0;
            min = Math.min(min, o);
        }
    }
    return min;
}

/** Nearest/farthest distance of a footprint from the nearest road centre line. */
function lateral(L, f) {
    const pts = corners(f).concat([{ x: f.cx, z: f.cz }]);
    const dist = p => {
        const dx = Math.abs(p.x - L.lineX(L.nearestLine(L.xs, p.x)));
        const dz = Math.abs(p.z - L.lineZ(L.nearestLine(L.zs, p.z)));
        return Math.min(dx, dz);
    };
    const ds = pts.map(dist);
    return { inner: Math.min(...ds), outer: Math.max(...ds) };
}

/** Does a footprint touch a crosswalk band (inside a junction arm)? */
function crosswalkHit(L, f) {
    for (const p of corners(f).concat([{ x: f.cx, z: f.cz }])) {
        const ix = L.nearestLine(L.xs, p.x), iz = L.nearestLine(L.zs, p.z);
        const dx = Math.abs(p.x - L.lineX(ix)), dz = Math.abs(p.z - L.lineZ(iz));
        const band = v => Math.abs(v - L.crosswalk) < 2.2;
        if ((band(dz) && dx < L.curb) || (band(dx) && dz < L.curb)) return true;
    }
    return false;
}

function summarise(r, am, L) {
    const avg = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
    const unused = [...r.usage].filter(([, n]) => n === 0).map(([id]) => `${id} (${am.getAsset(id).role})`);
    const byRole = {};
    for (const [id, n] of r.usage) {
        const role = am.getAsset(id).role;
        byRole[role] = (byRole[role] || 0) + n;
    }
    const cov = r.rows.coverage;
    const mpu = L.mpu;
    const sizes = k => {
        const v = r.blockSize.map(b => b[k] * mpu);
        return { minM: Math.round(Math.min(...v)), meanM: Math.round(avg(v)), maxM: Math.round(Math.max(...v)) };
    };
    return {
        blockSizeAlongX: sizes(0),
        blockSizeAlongZ: sizes(1),
        junctionControl: r.controls,
        closedSegments: r.closedSegments,
        controlFaults: r.controlFaults.length, controlFaultSamples: r.controlFaults.slice(0, 5),
        blocks: r.blocks,
        itemsPerBlock: +(r.items / r.blocks).toFixed(1),
        buildingsPerBlock: +avg(r.buildingsPerBlock).toFixed(1),
        overlaps: r.overlaps.length, overlapSamples: r.overlaps.slice(0, 8),
        propsOnRoad: r.onRoad.length, onRoadSamples: r.onRoad.slice(0, 5),
        propsOnWalkLine: r.onWalkLine.length, walkLineSamples: r.onWalkLine.slice(0, 5),
        propsOnCrosswalk: r.onCrosswalk.length,
        buildingsPastSetback: r.pastFacade.length, setbackSamples: r.pastFacade.slice(0, 5),
        rowGaps: { rows: cov.length, rowsWithSideGardens: r.rows.sideGardens || 0, meanLargestGap: +avg(cov).toFixed(1), worst: +Math.max(...cov).toFixed(1), rowsWithGapOver6: cov.filter(c => c > 6).length },
        adjacentRepeats: r.repeats,
        trafficLightCoverage: +(r.lights.covered / r.lights.approaches).toFixed(2),
        unusedAssets: unused,
        placementsByRole: byRole,
    };
}
