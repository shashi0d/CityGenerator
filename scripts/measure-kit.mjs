/**
 * Measures the Kenney city kits in public/kenney and writes src/city/kit.json.
 *
 *   npm run kit          (re-run after changing the asset packs)
 *
 * Nothing about the road geometry is typed by hand: lane width, kerb,
 * sidewalk, crosswalk band and which sides of each road tile are open are all
 * read from the triangles. tests/kit.test.js re-measures and fails if
 * kit.json is stale.
 *
 * Conventions (shared with src/city): 1 kit unit = METERS_PER_UNIT metres,
 * directions 0 = +x (E), 1 = +z (S), 2 = -x (W), 3 = -z (N).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT_DIR = path.join(ROOT, 'public/kenney');
const OUT = path.join(ROOT, 'src/city/kit.json');

// The one deliberate choice: Kenney draws a 3-lane-width tile as 1 unit; at
// 10 m a lane is 3 m and a building storey ~3.2 m, which is life size.
const METERS_PER_UNIT = 10;
// Cars are modelled at a different scale from the city; fit them to the lane
const CAR_WIDTH_OF_LANE = 0.72;
const PACKS = ['roads', 'commercial', 'suburban', 'industrial', 'cars'];

// ---------------------------------------------------------------- GLB reading

function readGlb(file) {
    const b = fs.readFileSync(file);
    const len = b.readUInt32LE(12);
    const json = JSON.parse(b.toString('utf8', 20, 20 + len));
    const bin = 20 + len + 8;
    const read = ai => {
        const a = json.accessors[ai];
        const v = json.bufferViews[a.bufferView];
        const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
        const bytes = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType];
        const get = { 5126: 'readFloatLE', 5125: 'readUInt32LE', 5123: 'readUInt16LE', 5121: 'readUInt8' }[a.componentType];
        const stride = v.byteStride || n * bytes;
        const out = [];
        for (let i = 0; i < a.count; i++) {
            const o = bin + (v.byteOffset || 0) + (a.byteOffset || 0) + i * stride;
            const row = [];
            for (let c = 0; c < n; c++) row.push(b[get](o + c * bytes));
            out.push(n === 1 ? row[0] : row);
        }
        return out;
    };
    return { json, read };
}

const mat4 = n => {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation || [0, 0, 0, 1];
    const [sx, sy, sz] = n.scale || [1, 1, 1];
    const [tx, ty, tz] = n.translation || [0, 0, 0];
    return [
        (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
        2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
        2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
        tx, ty, tz, 1,
    ];
};
const mul = (a, b) => {
    const r = new Array(16).fill(0);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k];
    return r;
};
const apply = (M, p) => [0, 1, 2].map(k => M[k] * p[0] + M[4 + k] * p[1] + M[8 + k] * p[2] + M[12 + k]);

/** World-space triangles (with UVs) of a GLB's default scene. */
function triangles(file) {
    const { json, read } = readGlb(file);
    const tris = [];
    const visit = (ni, M) => {
        const n = json.nodes[ni];
        const W = mul(M, mat4(n));
        if (n.mesh != null) {
            for (const p of json.meshes[n.mesh].primitives) {
                const P = read(p.attributes.POSITION).map(q => apply(W, q));
                const U = p.attributes.TEXCOORD_0 != null ? read(p.attributes.TEXCOORD_0) : P.map(() => [0, 0]);
                const I = p.indices != null ? read(p.indices) : P.map((_, i) => i);
                for (let i = 0; i < I.length; i += 3) {
                    tris.push([I[i], I[i + 1], I[i + 2]].map(k => ({ x: P[k][0], y: P[k][1], z: P[k][2], u: U[k][0], v: U[k][1] })));
                }
            }
        }
        for (const c of n.children || []) visit(c, W);
    };
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    for (const ni of json.scenes[json.scene || 0].nodes) visit(ni, I);
    return { tris, animations: (json.animations || []).map(a => a.name) };
}

/** Topmost surface at (x, z): { y, uv } or null. */
function probe(tris, x, z) {
    let best = null;
    for (const [a, b, c] of tris) {
        const den = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
        if (Math.abs(den) < 1e-12) continue;
        const l1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / den;
        const l2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
        const y = l1 * a.y + l2 * b.y + l3 * c.y;
        if (!best || y > best.y + 1e-6) best = { y, uv: (a.u.toFixed(3) + ',' + a.v.toFixed(3)) };
    }
    return best;
}

const bounds = tris => {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) for (const p of t) {
        const q = [p.x, p.y, p.z];
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], q[k]); max[k] = Math.max(max[k], q[k]); }
    }
    return { min, max };
};

// ------------------------------------------------------------------ measure

const r4 = v => Math.round(v * 1e4) / 1e4;
const models = {};
const tris = {};
for (const pack of PACKS) {
    for (const f of fs.readdirSync(path.join(KIT_DIR, pack)).filter(f => f.endsWith('.glb')).sort()) {
        const id = pack + '/' + f.slice(0, -4);
        const t = triangles(path.join(KIT_DIR, pack, f));
        tris[id] = t.tris;
        const { min, max } = bounds(t.tris);
        models[id] = { min: min.map(r4), max: max.map(r4), tris: t.tris.length };
        if (t.animations.length) models[id].animations = t.animations;
    }
}

// Road cross-section, from the straight tile (runs along x)
const straight = tris['roads/road-straight'];
const centre = probe(straight, 0, 0);
const prof = [];
for (let k = 0; k <= 500; k++) {
    const z = k / 1000;                      // 0 .. 0.5 across the half tile
    const p = probe(straight, 0.25, z);
    prof.push({ z, y: p ? p.y : null, uv: p ? p.uv : null });
}
// Asphalt: same palette entry as the centre of the lane (skip the centre line)
const laneProbe = probe(straight, 0.25, 0.15);
const asphaltHalf = prof.filter(p => p.uv === laneProbe.uv).reduce((m, p) => Math.max(m, p.z), 0);
const roadY = laneProbe.y;
const kerb = prof.find(p => p.y != null && p.y > roadY + 1e-4);
const sidewalkY = kerb.y;
const curb = kerb.z;
if (!(asphaltHalf > 0.1 && curb > asphaltHalf && sidewalkY > roadY)) throw new Error('road profile not understood');

// Crosswalk band inside a junction tile: stripes on the N arm of crossroad-path
const cross = tris['roads/road-crossroad-path'];
// Zebra stripes sit across the arm; find their spacing from the first one
const xs = [];
for (let k = -300; k <= 300; k++) xs.push(k / 1000);
const along = xs.map(x => probe(cross, x, -0.37)?.uv);
const asphaltUv = probe(cross, 0, 0)?.uv;
const stripeX = xs.filter((x, i) => along[i] && along[i] !== asphaltUv && along[i] !== probe(cross, 0, -0.49)?.uv);
const stripeUv = probe(cross, stripeX[Math.floor(stripeX.length / 2)], -0.37)?.uv;
const band = [];
for (let k = 0; k <= 500; k++) {
    const z = -k / 1000;
    if (stripeX.some(x => probe(cross, x, z)?.uv === stripeUv)) band.push(-z);
}
const crosswalk = { inner: Math.min(...band), outer: Math.max(...band) };
if (!(crosswalk.inner >= asphaltHalf - 0.05 && crosswalk.outer <= 0.5)) throw new Error('crosswalk band not found');

// Roundabout ring: asphalt between the island and the outer kerb, measured
// along the diagonal (no arms there)
const ring = tris['roads/road-roundabout'];
const ringHits = [];
for (let k = 0; k <= 1500; k++) {
    const r = k / 1000;
    const p = probe(ring, r / Math.SQRT2, r / Math.SQRT2);
    if (p && p.uv === laneProbe.uv) ringHits.push(r);
}
const roundabout = { inner: Math.min(...ringHits), outer: Math.max(...ringHits) };
if (!(roundabout.outer > roundabout.inner + 0.2)) throw new Error('roundabout ring not found');

// Which sides of each road tile carry the carriageway
const ROAD_TILES = /^roads\/road-(straight|crossing|crossroad(-path|-line)?|intersection(-path|-line)?|bend|end|end-round|roundabout|driveway-single|driveway-double)$/;
for (const [id, m] of Object.entries(models)) {
    if (!ROAD_TILES.test(id)) continue;
    const half = (m.max[0] - m.min[0]) / 2;   // 0.5 for 1x1 tiles, 1.5 for the roundabout
    const mid = [[half - 0.01, 0], [0, half - 0.01], [-half + 0.01, 0], [0, -half + 0.01]];
    m.open = mid.map(([x, z]) => {
        const p = probe(tris[id], x, z);
        return !!p && p.y < sidewalkY - 1e-4;
    });
    m.footprint = Math.round(half * 2);
}

// Two-lane roads: one lane each way, from the centre line to the edge line
const laneWidth = asphaltHalf;
const sedan = models['cars/sedan'];
const carScale = (laneWidth * CAR_WIDTH_OF_LANE) / (sedan.max[0] - sedan.min[0]);

const M = METERS_PER_UNIT;
const kit = {
    _doc: 'Generated by scripts/measure-kit.mjs from public/kenney. Do not edit. Lengths in metres unless noted.',
    metersPerUnit: M,
    tile: M,
    road: {
        roadY: r4(roadY * M),
        sidewalkY: r4(sidewalkY * M),
        asphaltHalf: r4(asphaltHalf * M),
        laneCenter: r4(laneWidth / 2 * M),   // middle of the right-hand lane, from the centre line
        laneWidth: r4(laneWidth * M),
        curb: r4(curb * M),
        crosswalkInner: r4(crosswalk.inner * M),
        crosswalkOuter: r4(crosswalk.outer * M),
        ringInner: r4(roundabout.inner * M),
        ringOuter: r4(roundabout.outer * M),
    },
    // Scale applied to each pack's models (cars are fitted to the lane)
    scale: { roads: M, commercial: M, suburban: M, industrial: M, cars: r4(carScale * M) },
    models,
};

const text = JSON.stringify(kit, null, 1) + '\n';
if (process.argv.includes('--check')) {
    const old = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (old !== text) { console.error('src/city/kit.json is stale: run npm run kit'); process.exit(1); }
    console.log('kit.json up to date');
} else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, text);
    console.log('wrote', path.relative(ROOT, OUT), Object.keys(models).length, 'models', JSON.stringify(kit.road), 'car scale', kit.scale.cars);
}
