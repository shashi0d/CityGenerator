// Street-network invariants of the city plan
import test from 'node:test';
import assert from 'node:assert/strict';
import { CityPlan, DIRS } from '../src/city/plan.js';

const SEEDS = [1, 7, 1337, 2024];
const R = 90;

function scan(plan, fn) {
    for (let tz = -R; tz < R; tz++) for (let tx = -R; tx < R; tx++) {
        const t = plan.tile(tx, tz);
        if (t.road) fn(t, tx, tz);
    }
}

test('deterministic per seed', () => {
    const a = new CityPlan(42), b = new CityPlan(42), c = new CityPlan(43);
    let same = 0, diff = 0;
    for (let tz = -60; tz < 60; tz++) for (let tx = -60; tx < 60; tx++) {
        const ta = a.tile(tx, tz), tb = b.tile(tx, tz);
        assert.equal(ta.mask, tb.mask);
        assert.equal(ta.kind, tb.kind);
        if (ta.mask === c.tile(tx, tz).mask) same++; else diff++;
    }
    assert.ok(diff > 0, 'different seeds give different cities');
    void same;
});

for (const seed of SEEDS) {
    test(`seed ${seed}: road tiles are consistent`, () => {
        const plan = new CityPlan(seed);
        let squares = 0, asym = 0, adjacent = 0, roads = 0;
        const kinds = {};
        scan(plan, (t, tx, tz) => {
            roads++;
            kinds[t.kind] = (kinds[t.kind] || 0) + 1;
            const round = k => k.startsWith('roundabout');
            // No 2x2 blocks of asphalt outside roundabouts
            if (!round(t.kind) && plan.isRoad(tx + 1, tz) && plan.isRoad(tx, tz + 1) && plan.isRoad(tx + 1, tz + 1) &&
                ![[1, 0], [0, 1], [1, 1]].some(([a, b]) => round(plan.tile(tx + a, tz + b).kind))) squares++;
            if (t.kind === 'roundabout-part') return;
            for (let d = 0; d < 4; d++) {
                const n = plan.tile(tx + DIRS[d][0], tz + DIRS[d][1]);
                // An open side always meets an open side
                if ((t.mask >> d) & 1 && n.kind !== 'roundabout-part' && !((n.mask >> ((d + 2) & 3)) & 1)) asym++;
                if (t.junction && n.junction) adjacent++;
            }
        });
        assert.equal(squares, 0, '2x2 road squares');
        assert.equal(asym, 0, 'one-sided connections');
        assert.equal(adjacent, 0, 'junctions directly next to each other');
        for (const k of ['straight', 'bend', 'tee', 'cross']) assert.ok(kinds[k] > 0, `has ${k}`);
        assert.ok(roads > 4000, `enough road (${roads})`);
    });

    test(`seed ${seed}: every street is connected`, () => {
        const plan = new CityPlan(seed);
        const start = [plan.xl.at(0), plan.zl.at(0)];
        assert.ok(plan.isRoad(...start));
        const seen = new Set([start.join()]);
        const stack = [start];
        while (stack.length) {
            const [x, z] = stack.pop();
            for (const [dx, dz] of DIRS) {
                const a = x + dx, b = z + dz;
                if (Math.abs(a) > R || Math.abs(b) > R) continue;
                const k = a + ',' + b;
                if (!seen.has(k) && plan.isRoad(a, b)) { seen.add(k); stack.push([a, b]); }
            }
        }
        // Inside a margin, every road tile is reachable (near the window
        // edge a street may only connect outside it)
        const inner = R - 25;
        const lost = [];
        scan(plan, (t, tx, tz) => {
            if (Math.abs(tx) < inner && Math.abs(tz) < inner && !seen.has(tx + ',' + tz)) lost.push([tx, tz]);
        });
        assert.deepEqual(lost.slice(0, 5), [], `${lost.length} unreachable road tiles`);
    });
}

test('districts mix', () => {
    const plan = new CityPlan(1337);
    const seen = new Set();
    for (let k = -6; k < 6; k++) for (let m = -6; m < 6; m++) seen.add(plan.district(k, m));
    for (const d of ['downtown', 'midtown', 'suburban']) assert.ok(seen.has(d), d);
});
