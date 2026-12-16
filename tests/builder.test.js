// What the builder places: nothing overlaps, nothing on the road, and the
// streamer cleans up after itself
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCity, kit } from './citySim.js';
import { auditCity } from '../src/city/audit.js';

for (const seed of [1337, 1, 99]) {
    test(`seed ${seed}: placements are clean`, () => {
        const { plan, builder } = makeCity(seed);
        const cells = [];
        for (let k = -3; k < 3; k++) for (let m = -3; m < 3; m++) cells.push([k, m]);
        const r = auditCity(plan, builder, kit, { cells });
        assert.equal(r.overlaps, 0, r.samples.overlaps.join('; '));
        assert.equal(r.onRoad, 0, r.samples.onRoad.join('; '));
        assert.equal(r.offLot, 0, r.samples.offLot.join('; '));
        assert.ok(r.buildings > 500, `buildings ${r.buildings}`);
    });
}

test('builder is deterministic', () => {
    const a = makeCity(5).builder.build(1, -2), b = makeCity(5).builder.build(1, -2);
    assert.deepEqual(a.items, b.items);
});

test('streaming keeps a bounded set and releases everything', () => {
    const { streamer, renderer, colliders } = makeCity(1337);
    let maxLoaded = 0;
    for (let i = 0; i <= 40; i++) {
        const x = i * 60, z = Math.sin(i / 5) * 300;
        streamer.update(x, z);
        streamer.fill?.(x, z);
        maxLoaded = Math.max(maxLoaded, streamer.loaded.size);
    }
    assert.ok(maxLoaded > 0 && maxLoaded < 40, `loaded ${maxLoaded}`);
    streamer.dispose();
    assert.equal(streamer.loaded.size, 0);
    assert.equal(renderer.n, 0, 'renderer instances released');
    assert.equal(colliders.n, 0, 'colliders released');
});
