/**
 * Headless city: plan + builder + streamer + traffic + pedestrians, no
 * rendering. simulate() runs it and records every rule broken.
 */
import fs from 'fs';
import { CityPlan } from '../src/city/plan.js';
import { CellBuilder } from '../src/city/builder.js';
import { CityStreamer } from '../src/city/streamer.js';
import { Lanes } from '../src/city/lanes.js';
import { Traffic } from '../src/city/traffic.js';
import { Pedestrians } from '../src/city/peds.js';

export const kit = JSON.parse(fs.readFileSync(new URL('../src/city/kit.json', import.meta.url)));

export function makeCity(seed = 1337, opts = {}) {
    const plan = new CityPlan(seed);
    const builder = new CellBuilder(plan, kit);
    const colliders = { n: 0, add() { this.n++; }, remove() { this.n--; } };
    const renderer = { n: 0, add() { this.n++; return {}; }, remove() { this.n--; } };
    const streamer = new CityStreamer(plan, builder, renderer, colliders, null, { radius: opts.radius ?? 260 });
    return { plan, builder, streamer, colliders, renderer };
}

/** Oriented-box overlap (separating axis), boxes { x, z, h, hl, hw }. */
export function obbOverlap(a, b) {
    const axes = [a.h, a.h + Math.PI / 2, b.h, b.h + Math.PI / 2].map(h => [Math.sin(h), Math.cos(h)]);
    const proj = (o, [ax, az]) => {
        const f = [Math.sin(o.h), Math.cos(o.h)], r = [Math.cos(o.h), -Math.sin(o.h)];
        const c = o.x * ax + o.z * az;
        const e = Math.abs(f[0] * ax + f[1] * az) * o.hl + Math.abs(r[0] * ax + r[1] * az) * o.hw;
        return [c - e, c + e];
    };
    let depth = Infinity;
    for (const ax of axes) {
        const [a0, a1] = proj(a, ax), [b0, b1] = proj(b, ax);
        const d = Math.min(a1, b1) - Math.max(a0, b0);
        if (d <= 0) return 0;
        depth = Math.min(depth, d);
    }
    return depth;
}

export function simulate({ seed = 1, seconds = 240, cars = 36, people = 40, dt = 1 / 30 } = {}) {
    const city = makeCity(seed);
    const { plan, streamer } = city;
    const lanes = new Lanes(kit);
    const fx = plan.xl.at(0) * kit.tile, fz = (plan.zl.at(0) + 3) * kit.tile;
    streamer.fill(fx, fz);
    const traffic = new Traffic(plan, lanes, streamer, null, kit, { count: cars, seed, radius: 230 });
    const peds = new Pedestrians(null, plan, traffic, streamer, kit, null, { count: people, seed: seed * 7, radius: 150 });
    traffic.init(fx, fz);
    peds.init(fx, fz);

    const v = { overlaps: [], redRuns: [], rolling: [], pedHits: [], jaywalk: [], maxStill: 0, entries: 0, moving: 0, samples: 0, crossings: 0 };
    traffic.onEnter = (car, st) => {
        const t = st.tile;
        if (t.junction && t.control === 'signal') {
            const sig = traffic.signal(t, traffic.axisOf(st.a));
            if (sig.state === 'red' && sig.since > 1.0) v.redRuns.push({ t: traffic.time.toFixed(1), car: car.id, at: st.key, since: sig.since.toFixed(2) });
        }
        const stopArm = t.junction && (t.control === 'allway' || (t.control === 'priority' && (plan.stopArms(t) >> st.a) & 1));
        if (stopArm && car.stoppedAt !== st.key) v.rolling.push({ t: traffic.time.toFixed(1), car: car.id, at: st.key });
    };
    const still = new Map();
    const T = kit.tile, curb = kit.road.curb;
    const steps = Math.round(seconds / dt);
    for (let n = 0; n < steps; n++) {
        traffic.update(dt, fx, fz);
        peds.update(dt, fx, fz, null);
        const active = traffic.cars.filter(c => c.active);
        // Cars overlapping (bodies shrunk a little: the models are rounded)
        for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
            const a = active[i], b = active[j];
            if (Math.hypot(a.x - b.x, a.z - b.z) > 8) continue;
            const d = obbOverlap({ x: a.x, z: a.z, h: a.h, hl: a.length * 0.45, hw: a.width * 0.42 }, { x: b.x, z: b.z, h: b.h, hl: b.length * 0.45, hw: b.width * 0.42 });
            if (d > 0.05) v.overlaps.push({ t: traffic.time.toFixed(1), a: a.id, b: b.id, at: [a.route[0].key, b.route[0].key], depth: d.toFixed(2),
                ma: [a.route[0].tile.kind, a.route[0].a, a.route[0].b, +a.s.toFixed(1), +a.speed.toFixed(1)], mb: [b.route[0].tile.kind, b.route[0].a, b.route[0].b, +b.s.toFixed(1), +b.speed.toFixed(1)] });
        }
        for (const p of peds.people) {
            for (const c of active) {
                if (Math.hypot(p.x - c.x, p.z - c.z) > 4) continue;
                if (obbOverlap({ x: p.x, z: p.z, h: 0, hl: 0.25, hw: 0.25 }, { x: c.x, z: c.z, h: c.h, hl: c.length / 2, hw: c.width / 2 }) > 0.02) {
                    v.pedHits.push({ t: traffic.time.toFixed(1), car: c.id, at: c.route[0].key });
                }
            }
            // On the carriageway without being on a zebra?
            if (!p.onZebra) {
                const tx = Math.round(p.x / T), tz = Math.round(p.z / T);
                const t = traffic.tile(tx, tz);
                if (t.road && t.kind !== 'roundabout') {
                    const lx = p.x - t.tx * T, lz = p.z - t.tz * T;
                    const inX = Math.abs(lz) < curb - 0.2 && ((t.mask & 5) !== 0);
                    const inZ = Math.abs(lx) < curb - 0.2 && ((t.mask & 10) !== 0);
                    if ((t.kind === 'straight' && (t.mask === 5 ? Math.abs(lz) < curb - 0.2 : Math.abs(lx) < curb - 0.2)) ||
                        (t.junction && Math.abs(lx) < curb - 0.2 && Math.abs(lz) < curb - 0.2)) {
                        v.jaywalk.push({ t: traffic.time.toFixed(1), at: t.tx + ',' + t.tz, lx: lx.toFixed(1), lz: lz.toFixed(1) });
                    }
                    void inX; void inZ;
                }
            }
        }
        for (const c of active) {
            const s = c.speed < 0.1 ? (still.get(c) ?? 0) + dt : 0;
            still.set(c, s);
            if (s > v.maxStill) { v.maxStill = s; v.stillest = { car: c.id, at: c.route[0]?.key, gate: c._gateStep?.key ?? null }; }
        }
        if (n % 15 === 0) { v.samples += active.length; v.moving += active.filter(c => c.speed > 0.5).length; }
    }
    v.entries = traffic.stats.entries;
    v.crossings = peds.stats.crossings;
    v.movingShare = v.moving / Math.max(1, v.samples);
    v.traffic = traffic; v.peds = peds; v.plan = plan;
    return v;
}
