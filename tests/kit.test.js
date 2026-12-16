// The measured road kit (src/city/kit.json) must match the GLBs in public/kenney
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { kit } from './citySim.js';

test('kit.json is up to date with the models', () => {
    execFileSync(process.execPath, ['scripts/measure-kit.mjs', '--check'], { stdio: 'pipe' });
});

test('road profile is sane', () => {
    const r = kit.road;
    assert.equal(kit.tile, 10);
    assert.ok(r.sidewalkY > r.roadY);
    assert.ok(r.laneCenter > 0 && r.laneCenter < r.asphaltHalf && r.asphaltHalf < r.curb && r.curb < kit.tile / 2);
    assert.ok(r.crosswalkInner >= r.asphaltHalf && r.crosswalkOuter <= kit.tile / 2 && r.crosswalkOuter > r.crosswalkInner);
    assert.ok(r.ringInner < r.ringOuter);
});
