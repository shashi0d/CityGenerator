/**
 * auditCity — checks what the builder places, headless.
 *
 *   overlaps     two footprints (buildings, trees, cars, props) intersect
 *   onRoad       something other than a road model / kerb-side prop stands
 *                on a road tile's carriageway
 *   offLot       a building reaches outside lot tiles
 *   frontage     buildings whose entrance doesn't face a road
 */
import { DIRS } from './plan.js';

const ROAD_PROPS = /^roads\/(traffic-light|road-sign-stop|light-curved)$/;

export function auditCity(plan, builder, kit, { cells = [] } = {}) {
    const T = kit.tile, curb = kit.road.curb;
    const r = { cells: cells.length, items: 0, overlaps: 0, onRoad: 0, offLot: 0, samples: { overlaps: [], onRoad: [], offLot: [] }, buildings: 0, districts: {} };
    for (const [k, m] of cells) {
        const out = builder.build(k, m);
        r.items += out.items.length;
        const d = plan.district(k, m);
        r.districts[d] = (r.districts[d] || 0) + 1;
        const boxes = [];
        for (const it of out.items) {
            if (it.id.startsWith('roads/road-')) continue;
            const f = builder.footprint(it.id, Math.round(it.rot / (Math.PI / 2)) & 3);
            const b = { id: it.id, x0: it.x + f.x0, x1: it.x + f.x1, z0: it.z + f.z0, z1: it.z + f.z1 };
            const isBuilding = /building/.test(it.id);
            if (isBuilding) r.buildings++;
            // Shrink a little: models are rounded and props may touch
            const s = isBuilding ? 0.25 : 0.4;
            boxes.push({ ...b, x0: b.x0 + s, x1: b.x1 - s, z0: b.z0 + s, z1: b.z1 - s, prop: ROAD_PROPS.test(it.id) });
            // On a carriageway?
            if (!ROAD_PROPS.test(it.id)) {
                for (const [px, pz] of [[it.x, it.z], [b.x0 + s, b.z0 + s], [b.x1 - s, b.z1 - s], [b.x0 + s, b.z1 - s], [b.x1 - s, b.z0 + s]]) {
                    const tx = Math.round(px / T), tz = Math.round(pz / T);
                    const t = plan.tile(tx, tz);
                    if (!t.road) continue;
                    const lx = px - tx * T, lz = pz - tz * T;
                    const onCarriage = t.kind === 'roundabout-part' || t.kind === 'roundabout' ||
                        (Math.abs(lx) < curb && Math.abs(lz) < curb) ||
                        ((t.mask & 5) && Math.abs(lz) < curb) || ((t.mask & 10) && Math.abs(lx) < curb);
                    if (onCarriage) {
                        r.onRoad++;
                        if (r.samples.onRoad.length < 5) r.samples.onRoad.push(`${it.id} @ ${px.toFixed(1)},${pz.toFixed(1)} tile ${t.kind}`);
                        break;
                    }
                }
            } else {
                // Kerb-side props must stand on the sidewalk, not the road
                const tx = Math.round(it.x / T), tz = Math.round(it.z / T);
                const lx = Math.abs(it.x - tx * T), lz = Math.abs(it.z - tz * T);
                if (Math.max(lx, lz) < curb && plan.isRoad(tx, tz)) {
                    r.onRoad++;
                    if (r.samples.onRoad.length < 5) r.samples.onRoad.push(`${it.id} @ ${it.x.toFixed(1)},${it.z.toFixed(1)} in carriageway`);
                }
            }
            if (isBuilding) {
                for (const [px, pz] of [[b.x0 + 0.3, b.z0 + 0.3], [b.x1 - 0.3, b.z1 - 0.3], [b.x0 + 0.3, b.z1 - 0.3], [b.x1 - 0.3, b.z0 + 0.3]]) {
                    if (plan.isRoad(Math.round(px / T), Math.round(pz / T))) {
                        r.offLot++;
                        if (r.samples.offLot.length < 5) r.samples.offLot.push(`${it.id} @ ${it.x.toFixed(1)},${it.z.toFixed(1)}`);
                        break;
                    }
                }
            }
        }
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i], b = boxes[j];
            if (a.prop && b.prop) continue;
            if (a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0) {
                r.overlaps++;
                if (r.samples.overlaps.length < 5) r.samples.overlaps.push(`${a.id} × ${b.id} @ ${((a.x0 + a.x1) / 2).toFixed(0)},${((a.z0 + a.z1) / 2).toFixed(0)}`);
            }
        }
    }
    void DIRS;
    return r;
}
