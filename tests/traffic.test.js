import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate } from './sim.js';

for (const seed of [1, 2, 3]) {
    test(`traffic + pedestrians obey the rules for 4 simulated minutes (seed ${seed})`, () => {
        const v = simulate({ seed });
        assert.deepEqual(v.overlaps, [], 'cars never overlap');
        assert.deepEqual(v.redRuns, [], 'nobody enters on red');
        assert.deepEqual(v.rollingStops, [], 'full stop at every stop sign');
        assert.equal(v.pedHits, 0, 'no pedestrian inside a car');
        assert.equal(v.jaywalk, 0, 'pedestrians only on crosswalks/plazas');
        // Longest legitimate wait: a red phase plus a queue ahead of you
        assert.ok(v.maxStill < 90, `a car stood still for ${v.maxStill.toFixed(0)} s (deadlock?)`);
        assert.ok(v.entries > 250, `only ${v.entries} junction entries: traffic barely flows`);
    });
}
