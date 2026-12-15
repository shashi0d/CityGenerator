import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, kitFixture } from './helpers.js';
import { DIRS } from '../src/world/WorldLayout.js';

test('layout uses the measured road kit, not hard-coded offsets', () => {
    const { layout } = makeWorld();
    for (const k of ['lane', 'sidewalk', 'crosswalk', 'curb', 'carriageHalf', 'half', 'segW', 'roadY', 'sidewalkY']) {
        assert.equal(layout[k], kitFixture.roadKit[k], k);
    }
    // Geometry sanity: lane inside the carriageway, walking line on the sidewalk
    assert.ok(layout.lane < layout.carriageHalf);
    assert.ok(layout.sidewalk > layout.carriageHalf && layout.sidewalk < layout.curb);
    assert.ok(layout.crosswalk > layout.carriageHalf && layout.crosswalk < layout.half);
});

test('street grid is deterministic per seed', () => {
    const a = makeWorld(), b = makeWorld();
    for (let i = -20; i <= 20; i++) {
        assert.equal(a.layout.lineX(i), b.layout.lineX(i));
        assert.equal(a.layout.lineZ(i), b.layout.lineZ(i));
    }
    const c = makeWorld(4242);
    const differs = [...Array(20).keys()].some(i => c.layout.lineX(i) !== a.layout.lineX(i));
    assert.ok(differs, 'a different seed gives a different city');
});

test('block lengths stay inside their district ranges (metres)', () => {
    const { layout, gen } = makeWorld();
    const scale = gen.world.streets.longAxisScale;
    for (let i = -60; i < 60; i++) {
        for (const [axis, sc] of [[layout.xs, scale], [layout.zs, 1]]) {
            const t = axis.district(i).type;
            const m = (axis.line(i + 1) - axis.line(i)) * layout.mpu;
            // Rounded to whole road tiles, so allow one tile of slack
            const tile = layout.segW * layout.mpu;
            assert.ok(m >= t.blockMinM * sc - tile && m <= t.blockMaxM * sc + tile, `${t.name} block ${m.toFixed(0)} m`);
        }
    }
});

test('junction control follows the road hierarchy', () => {
    const { layout } = makeWorld();
    for (let i = -25; i <= 25; i++) {
        for (let j = -25; j <= 25; j++) {
            const a = layout.colClass(i) === 'arterial', b = layout.rowClass(j) === 'arterial';
            const c = layout.control(i, j);
            if (a && b) assert.equal(c, 'signal');
            else if (!a && !b) assert.equal(c, 'allway');
            else assert.ok(c === 'signal' || c === 'priority');
            if (c === 'priority') {
                // only the local road stops
                for (let d = 0; d < 4; d++) assert.equal(layout.stopsAt(i, j, d), layout.roadClass(d, i, j) === 'local');
            }
        }
    }
});

test('closed streets: local only, at most one arm per junction, network stays connected', () => {
    const { layout } = makeWorld();
    const R = 30;
    let closed = 0;
    for (let i = -R; i <= R; i++) {
        for (let j = -R; j <= R; j++) {
            const arms = [0, 1, 2, 3].filter(d => layout.armClosed(i, j, d));
            assert.ok(arms.length <= 1, `node ${i},${j} lost ${arms.length} arms`);
            if (layout.segmentClosed(i, j, 'x')) { closed++; assert.equal(layout.rowClass(j), 'local'); }
            if (layout.segmentClosed(i, j, 'z')) { closed++; assert.equal(layout.colClass(i), 'local'); }
        }
    }
    assert.ok(closed > 10, 'some streets are closed');
    // Every node reachable by car from the origin
    const seen = new Set(['0,0']);
    const queue = [[0, 0]];
    while (queue.length) {
        const [i, j] = queue.pop();
        for (let d = 0; d < 4; d++) {
            if (layout.armClosed(i, j, d)) continue;
            const n = [i + DIRS[d].x, j + DIRS[d].z];
            if (Math.abs(n[0]) > R || Math.abs(n[1]) > R) continue;
            const k = n.join(',');
            if (!seen.has(k)) { seen.add(k); queue.push(n); }
        }
    }
    assert.equal(seen.size, (2 * R + 1) ** 2);
});
