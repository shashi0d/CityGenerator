/**
 * Headless stand-ins for the browser-only parts of /explore, built from the
 * real config (public/info.json) and the measured asset/road-kit snapshot
 * (tests/fixtures/kit.json, saved by __explore.saveFixture() in dev).
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { WorldLayout } from '../src/world/WorldLayout.js';
import { BlockBuilder } from '../src/world/BlockBuilder.js';
import { mulberry32 } from '../src/world/random.js';

const root = new URL('..', import.meta.url);
export const info = JSON.parse(readFileSync(new URL('public/info.json', root), 'utf8'));
export const kitFixture = JSON.parse(readFileSync(new URL('tests/fixtures/kit.json', root), 'utf8'));

/** Same surface as AssetManager, as far as src/world uses it. */
export function fakeAssetManager() {
    const gen = info.generation;
    const assets = kitFixture.assets;
    const byId = new Map(assets.map(a => [a.id, a]));
    const roleConfig = role => gen.roles?.[role] || {};
    return {
        assets,
        getConfig: () => gen,
        roleConfig,
        getAsset: id => byId.get(id),
        getModel: id => (byId.has(id) ? {} : undefined),
        getAssetsByRole: role => assets.filter(a => a.role === role),
        getIdsByRole: role => assets.filter(a => a.role === role).map(a => a.id),
        getPrefab: id => (byId.has(id) ? { asset: byId.get(id), pivot: roleConfig(byId.get(id).role).pivot || 'center', parts: [] } : null),
        // A bare skeleton-less character: enough for PedestrianSystem's logic
        character: { object: new THREE.Object3D(), clip: null, walkSpeed: 1 },
    };
}

export function makeWorld(seedOverride) {
    const gen = structuredClone(info.generation);
    if (seedOverride !== undefined) gen.world.seed = seedOverride;
    const am = fakeAssetManager();
    am.getConfig = () => gen;
    const layout = new WorldLayout(gen, kitFixture.roadKit);
    const builder = new BlockBuilder(layout, am);
    return { gen, am, layout, builder };
}

/** Streamer stand-in: every node within `r` of the origin counts as loaded. */
export function fakeStreamer(r) {
    return {
        isNodeLoaded: (i, j) => Math.abs(i) <= r && Math.abs(j) <= r,
        isLoadedAt: () => true,
    };
}

/** InstancedWorld stand-in that only tracks live handles. */
export function fakeInstances() {
    const live = new Set();
    return {
        live,
        add(assetId) { const h = { assetId }; live.add(h); return h; },
        set() {},
        remove(h) { live.delete(h); },
        flush() {},
    };
}

export const seeded = seed => mulberry32(seed);

/** Oriented-box overlap depth (SAT) of two cars {x,z,h,length,width}; 0 if apart. */
export function carOverlap(a, b) {
    const corners = v => {
        const fx = Math.sin(v.h), fz = Math.cos(v.h);
        const rx = Math.cos(v.h), rz = -Math.sin(v.h);
        const hl = v.length / 2, hw = v.width / 2;
        return [[hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw]].map(([l, w]) => ({ x: v.x + fx * l + rx * w, z: v.z + fz * l + rz * w }));
    };
    const ca = corners(a), cb = corners(b);
    let min = Infinity;
    for (const v of [a, b]) {
        for (const [ax, az] of [[Math.sin(v.h), Math.cos(v.h)], [Math.cos(v.h), -Math.sin(v.h)]]) {
            const pa = ca.map(p => p.x * ax + p.z * az), pb = cb.map(p => p.x * ax + p.z * az);
            const o = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
            if (o <= 0) return 0;
            min = Math.min(min, o);
        }
    }
    return min;
}
