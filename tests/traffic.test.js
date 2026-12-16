// Headless traffic + pedestrian simulation around the central junction
import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate } from './citySim.js';

for (const seed of [1, 2, 3]) {
    test(`seed ${seed}: traffic flows without crashes or violations`, () => {
        const r = simulate({ seed, seconds: 180, cars: 36, people: 40 });
        const none = (list, what) => assert.equal(list.length, 0, `${what}: ${JSON.stringify(list.slice(0, 3))}`);
        none(r.overlaps, 'car overlaps');
        none(r.redRuns, 'red-light runs');
        none(r.rolling, 'stop-sign rolls');
        none(r.pedHits, 'cars hitting people');
        none(r.jaywalk, 'people crossing off zebras');
        assert.ok(r.maxStill < 90, `a car stood still ${r.maxStill.toFixed(1)} s`);
        assert.ok(r.entries > 300, `junction entries ${r.entries}`);
        assert.ok(r.crossings > 200, `zebra crossings ${r.crossings}`);
        assert.ok(r.movingShare > 0.5, `moving share ${r.movingShare}`);
    });
}
