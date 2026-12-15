import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, fakeInstances } from './helpers.js';
import { auditCity } from '../src/world/auditCity.js';
import { ChunkStreamer } from '../src/world/ChunkStreamer.js';
import { Colliders } from '../src/world/Colliders.js';

test('blocks rebuild identically (safe to unload and reload)', () => {
    const { builder } = makeWorld();
    for (const [bx, bz] of [[0, 0], [-3, 7], [12, -9]]) {
        assert.deepEqual(builder.build(bx, bz), builder.build(bx, bz));
    }
});

test('city audit passes on a 16x16 block sample', () => {
    const { layout, builder, am } = makeWorld();
    const r = auditCity(layout, builder, am, { radius: 8 });
    assert.equal(r.overlaps, 0, r.overlapSamples.join('; '));
    assert.equal(r.propsOnRoad, 0, r.onRoadSamples.join('; '));
    assert.equal(r.propsOnWalkLine, 0, r.walkLineSamples.join('; '));
    assert.equal(r.propsOnCrosswalk, 0);
    assert.equal(r.buildingsPastSetback, 0, r.setbackSamples.join('; '));
    assert.equal(r.controlFaults, 0, r.controlFaultSamples.join('; '));
    assert.equal(r.adjacentRepeats, 0);
    assert.equal(r.rowGaps.rowsWithGapOver6, 0);
    assert.equal(r.trafficLightCoverage, 1);
});

test('audit passes for other seeds too', () => {
    for (const seed of [7, 99, 2024]) {
        const { layout, builder, am } = makeWorld(seed);
        const r = auditCity(layout, builder, am, { radius: 5 });
        assert.equal(r.overlaps + r.propsOnRoad + r.propsOnWalkLine + r.propsOnCrosswalk + r.controlFaults + r.adjacentRepeats, 0, `seed ${seed}: ${JSON.stringify(r.overlapSamples.concat(r.controlFaultSamples))}`);
    }
});

test('streaming over 5 km keeps memory bounded and frees everything', () => {
    const { layout, builder } = makeWorld();
    const inst = fakeInstances();
    const colliders = new Colliders(16);
    const grounds = new Set();
    const ground = { add: g => { const h = { g }; grounds.add(h); return h; }, remove: h => grounds.delete(h) };
    const loadR = 200 / layout.mpu, unloadR = 250 / layout.mpu;
    const s = new ChunkStreamer(layout, builder, inst, colliders, { loadRadius: loadR, unloadRadius: unloadR, maxBuildsPerFrame: 2, ground });
    s.fill(0, 0);
    let maxBlocks = 0, maxInst = 0;
    for (let step = 0; step < 2000; step++) {
        const t = step * 4;              // 4 units per frame, ~5 km total
        s.update(t * 0.8, t * 0.6 - 300 * Math.sin(step / 200));
        maxBlocks = Math.max(maxBlocks, s.loaded.size);
        maxInst = Math.max(maxInst, inst.live.size);
    }
    assert.ok(maxBlocks < 60, `blocks ${maxBlocks}`);
    assert.ok(maxInst < 12000, `instances ${maxInst}`);
    s.dispose();
    assert.equal(inst.live.size, 0);
    assert.equal(grounds.size, 0);
    assert.equal(colliders.cells.size, 0, 'all colliders removed');
});

test('streamer ignores a non-numeric focus instead of freezing', () => {
    const { layout, builder } = makeWorld();
    const s = new ChunkStreamer(layout, builder, fakeInstances(), new Colliders(16), { loadRadius: 100, unloadRadius: 150 });
    s.update(NaN, 0);
    s.update(0, 0);
    assert.ok(s.pending > 0 || s.loaded.size > 0);
});
