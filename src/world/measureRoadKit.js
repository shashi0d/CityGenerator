import * as THREE from 'three';

/**
 * measureRoadKit — derives every street dimension from the road models
 * themselves, so nothing about a particular asset pack is hard-coded.
 *
 * Straight tile (authored along Z, lateral is local X):
 *   segW         tile length along Z
 *   curb         outer edge of the sidewalk (tile half-width)
 *   carriageHalf where the kerb steps up from road to sidewalk
 *   roadY / sidewalkY  surface heights
 *   sidewalk     walking line, the middle of the sidewalk
 *   lane         lane centre line, the middle of each half-carriageway
 * Crossing tile:
 *   half         half the junction size
 *   crosswalk    centre of the zebra band, found by sampling the texture
 *                (the stripes are painted, not modelled)
 *   crosswalkHalf  half the band's width (cars stop behind its outer edge)
 *
 * Returns { kit, measured: [names of values that were measured] }. Values that
 * could not be measured are left out so WorldLayout falls back to defaults.
 */
export function measureRoadKit(am, straightId, crossingId) {
    const kit = {};
    const measured = [];
    const set = (k, v) => {
        if (Number.isFinite(v)) { kit[k] = +v.toFixed(3); measured.push(k); }
    };

    const straight = meshOf(am, straightId);
    if (straight) {
        const bb = new THREE.Box3().setFromObject(straight.group);
        set('segW', bb.max.z - bb.min.z);
        set('curb', Math.min(-bb.min.x, bb.max.x));

        const hit = x => straight.cast(x, 0);
        const road = hit(0.5)?.point.y;
        const walk = hit(kit.curb - 0.3)?.point.y;
        set('roadY', road);
        set('sidewalkY', walk);
        if (Number.isFinite(road) && Number.isFinite(walk) && walk - road > 0.02) {
            for (let x = 0.5; x < kit.curb; x += 0.05) {
                const y = hit(x)?.point.y;
                if (y !== undefined && y - road > (walk - road) / 2) { set('carriageHalf', x); break; }
            }
        }
        if (kit.carriageHalf && kit.curb) {
            set('sidewalk', (kit.carriageHalf + kit.curb) / 2);
            set('lane', kit.carriageHalf / 2);
        }
        straight.dispose();
    }

    const crossing = meshOf(am, crossingId);
    if (crossing) {
        const bb = new THREE.Box3().setFromObject(crossing.group);
        set('half', Math.min(-bb.min.x, bb.max.x, -bb.min.z, bb.max.z));
        // Zebra band: along the south arm, from the kerb line out to the tile
        // edge, find where the texture turns bright across the carriageway
        const c = kit.carriageHalf ?? 10;
        const sampler = texSampler(crossing.material);
        if (sampler && kit.half) {
            let first = null, last = null;
            for (let z = c * 0.8; z < kit.half; z += 0.2) {
                let bright = 0, n = 0;
                for (let x = -c + 0.5; x < c - 0.5; x += 0.35) {
                    const h = crossing.cast(x, z);
                    if (!h?.uv) continue;
                    n++;
                    if (sampler(h.uv) > 0.55) bright++;
                }
                if (n && bright / n > 0.25) {
                    if (first === null) first = z;
                    last = z;
                }
            }
            if (first !== null) {
                set('crosswalk', (first + last) / 2);
                set('crosswalkHalf', (last - first) / 2);
            }
        }
        crossing.dispose();
    }
    return { kit, measured };
}

function meshOf(am, id) {
    const prefab = id && am.getPrefab(id);
    if (!prefab) return null;
    const group = new THREE.Group();
    for (const p of prefab.parts) group.add(new THREE.Mesh(p.geometry, p.material));
    group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const origin = new THREE.Vector3();
    return {
        group,
        material: [].concat(prefab.parts[0].material)[0],
        cast(x, z) {
            origin.set(x, 50, z);
            ray.set(origin, down);
            return ray.intersectObject(group, true)[0] || null;
        },
        dispose() { group.clear(); },
    };
}

/** Luminance (0..1) of a material's texture at a uv, or null if unreadable. */
function texSampler(material) {
    const img = material?.map?.image;
    if (!img || !img.width || typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    try {
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, img.width, img.height).data;
        const flipY = material.map.flipY !== false;
        return uv => {
            const u = ((uv.x % 1) + 1) % 1, v = ((uv.y % 1) + 1) % 1;
            const px = Math.min(img.width - 1, Math.floor(u * img.width));
            const py = Math.min(img.height - 1, Math.floor((flipY ? 1 - v : v) * img.height));
            const k = (py * img.width + px) * 4;
            return (0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2]) / 255;
        };
    } catch {
        return null; // tainted canvas etc.
    }
}
