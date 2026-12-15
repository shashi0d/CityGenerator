import * as THREE from 'three';
import { makeWorld, fakeStreamer, fakeInstances, seeded, carOverlap } from './helpers.js';
import { TrafficSystem } from '../src/world/TrafficSystem.js';
import { PedestrianSystem } from '../src/world/PedestrianSystem.js';

const DIR_AXIS = ['x', 'z', 'x', 'z'];

/**
 * Run traffic + pedestrians headless for `seconds` around the origin and
 * record every rule violation. Deterministic (seeded) so failures replay.
 */
function carInfo(layout, c) {
    const p = c.path;
    const n = p.kind === 'lane' ? p.to : p.node;
    return { id: c.id, kind: p.kind, from: p.fromDir, dir: p.dir, node: `${n.i},${n.j}`, ctl: layout.control(n.i, n.j), s: +c.s.toFixed(1), len: +p.len.toFixed(1), speed: +c.speed.toFixed(2), junction: c.junction };
}
function describe(layout, traffic, a, b, o) {
    return { t: traffic.time.toFixed(1), depth: o.toFixed(2), a: carInfo(layout, a), b: carInfo(layout, b) };
}

export function simulate({ seed = 1, seconds = 240, cars = 36, people = 40, detail = false } = {}) {
    const { layout, am, gen } = makeWorld();
    const streamer = fakeStreamer(5);
    const mpu = layout.mpu;
    const traffic = new TrafficSystem(layout, streamer, fakeInstances(), am, {
        count: cars, radius: 260, yawOffset: 0,
    });
    traffic.rand = seeded(seed);
    const peds = new PedestrianSystem(new THREE.Scene(), layout, streamer, am, {
        count: people, speed: (gen.world.pedestrians.speedKmh / 3.6) / mpu, radius: 160,
    });
    peds.rand = seeded(seed + 1);
    traffic.pedestrians = peds.positions;
    peds.traffic = traffic;

    const v = {
        detail, overlapInfo: [], pedInfo: [],
        overlaps: [], redRuns: [], rollingStops: [], pedHits: 0, jaywalk: 0,
        entries: 0, maxStill: 0,
    };
    // Inspect every junction entry (lane → turn) before it happens
    const advance = traffic._advance.bind(traffic);
    traffic._advance = (car, fx, fz) => {
        const p = car.path;
        const before = p.kind;
        const stopped = car.stoppedAt;
        const res = advance(car, fx, fz);
        if (before === 'lane' && car.path.kind === 'turn') {
            v.entries++;
            const { i, j } = p.to;
            if (layout.control(i, j) === 'signal') {
                const sig = layout.signal(i, j, DIR_AXIS[p.dir], traffic.time);
                const sinceRed = layout.cycle - sig.left - (layout.green + layout.yellow);
                if (sig.state === 'red' && sinceRed > 0.5) v.redRuns.push(`${i},${j} ${sinceRed.toFixed(1)}s into red`);
            }
            if (layout.stopsAt(i, j, p.dir) && stopped == null) v.rollingStops.push(`${i},${j}`);
        }
        return res;
    };

    traffic.init(0, 0);
    peds.init(0, 0);
    const still = new Map();
    const dt = 1 / 20;
    const cam = new THREE.Vector3(0, 60, 0);
    for (let step = 0; step < seconds / dt; step++) {
        traffic.update(dt, 0, 0);
        peds.update(dt, 0, 0, null, cam);
        const active = traffic.vehicles.filter(c => c.active);
        for (let a = 0; a < active.length; a++) {
            for (let b = a + 1; b < active.length; b++) {
                const o = carOverlap(active[a], active[b]);
                if (o > 0.25) {
                    v.overlaps.push(o.toFixed(2));
                    if (v.detail && v.overlapInfo.length < 6) v.overlapInfo.push(describe(layout, traffic, active[a], active[b], o));
                }
            }
        }
        for (const ped of peds.peds) {
            if (!ped.active) continue;
            const p = ped.pos;
            for (const c of active) {
                const dx = p.x - c.x, dz = p.z - c.z;
                const al = Math.abs(dx * Math.sin(c.h) + dz * Math.cos(c.h));
                const la = Math.abs(dx * Math.cos(c.h) - dz * Math.sin(c.h));
                if (al < c.length / 2 - 0.2 && la < c.width / 2 - 0.2) {
                    v.pedHits++;
                    if (v.detail && v.pedInfo.length < 6) v.pedInfo.push({ t: traffic.time.toFixed(1), ped: { onRoad: !!p.onRoad, waiting: !!ped.waiting, edgeCross: ped.edge?.cross ?? null }, car: carInfo(layout, c), along: al.toFixed(1), lat: la.toFixed(1) });
                }
            }
            // On the carriageway only on a crosswalk or a closed street
            if (p.onRoad && !layout.onClosedRoad(p.x, p.z)) {
                const n = layout.nodePos(...Object.values(layout.nearestNode(p.x, p.z)));
                const dx = Math.abs(p.x - n.x), dz = Math.abs(p.z - n.z);
                const onCrosswalk = Math.abs(dx - layout.crosswalk) < 2.5 || Math.abs(dz - layout.crosswalk) < 2.5;
                if (!onCrosswalk) v.jaywalk++;
            }
        }
        for (const c of active) {
            if (c.speed < 0.3) {
                const t = (still.get(c) || 0) + dt;
                still.set(c, t);
                v.maxStill = Math.max(v.maxStill, t);
            } else still.delete(c);
        }
    }
    v.movingShare = traffic.vehicles.filter(c => c.active && c.speed > 1).length / traffic.vehicles.filter(c => c.active).length;
    v.traffic = traffic;
    v.peds = peds;
    v.layout = layout;
    return v;
}

