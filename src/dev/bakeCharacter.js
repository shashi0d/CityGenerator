/**
 * Dev-only: bakes public/character.fbx (46 MB, 7 skinned meshes, ~40k
 * triangles, 4096² diffuse/normal/specular maps) into a light GLB that the
 * crowds can afford to clone dozens of times:
 *   - all parts merged into one skinned mesh on one skeleton (2 draw calls:
 *     body + hair, instead of 7)
 *   - welded and simplified with meshoptimizer, skin weights preserved
 *   - diffuse maps only, downsized; normal/specular maps dropped (people are
 *     a few dozen pixels tall at street distance)
 *   - the walk clip kept as-is (AssetManager still strips root motion)
 *
 * Run in /explore (dev server): __explore.bakeCharacter()
 */
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';

const TARGET_RATIO = 0.15;   // of the original triangle count
const TARGET_ERROR = 0.004;  // relative to mesh extent
const TEXTURE_SIZE = { body: 1024, hair: 512 };

function loadFbx(url) {
    return new Promise((resolve, reject) => {
        const loader = new FBXLoader();
        loader.setResourcePath('/');
        loader.load(url, resolve, undefined, reject);
    });
}

/** FBXLoader resolves before its textures have arrived. */
async function imageReady(texture, timeoutMs = 30000) {
    const t0 = performance.now();
    while (!(texture.image && texture.image.width > 0)) {
        if (performance.now() - t0 > timeoutMs) throw new Error('texture never loaded: ' + texture.name);
        await new Promise(r => setTimeout(r, 100));
    }
}

function downsize(texture, size, mimeType) {
    const img = texture.image;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(size, img.width);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = texture.flipY;
    t.wrapS = texture.wrapS;
    t.wrapT = texture.wrapT;
    t.userData.mimeType = mimeType;
    return t;
}

/** One skinned mesh on one skeleton, geometry groups per material. */
function mergeParts(meshes) {
    const bones = [];
    const inverses = [];
    const boneIndex = new Map();
    const materials = [];
    const geometries = [];

    for (const mesh of meshes) {
        const { skeleton } = mesh;
        const remap = skeleton.bones.map((bone, k) => {
            if (!boneIndex.has(bone)) {
                boneIndex.set(bone, bones.length);
                bones.push(bone);
                inverses.push(skeleton.boneInverses[k].clone());
            }
            return boneIndex.get(bone);
        });

        const g = mesh.geometry.clone();
        const si = g.attributes.skinIndex;
        const out = new Uint16Array(si.count * 4);
        for (let v = 0; v < si.count; v++) {
            for (let c = 0; c < 4; c++) out[v * 4 + c] = remap[si.getComponent(v, c)] ?? 0;
        }
        g.setAttribute('skinIndex', new THREE.BufferAttribute(out, 4));
        for (const name of Object.keys(g.attributes)) {
            if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].includes(name)) g.deleteAttribute(name);
        }
        g.clearGroups();

        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        let slot = materials.indexOf(mat);
        if (slot < 0) { slot = materials.length; materials.push(mat); }
        g.userData.slot = slot;
        geometries.push(g);
    }

    // Order parts by material so each material is one contiguous group
    geometries.sort((a, b) => a.userData.slot - b.userData.slot);
    const merged = mergeGeometries(geometries, false);
    const groups = [];
    let start = 0;
    for (const g of geometries) {
        const n = g.attributes.position.count;
        const last = groups[groups.length - 1];
        if (last && last.materialIndex === g.userData.slot) last.count += n;
        else groups.push({ start, count: n, materialIndex: g.userData.slot });
        start += n;
    }
    return { geometry: merged, groups, materials, skeleton: new THREE.Skeleton(bones, inverses) };
}

/** Weld, then simplify each material group; returns a compact indexed geometry. */
function simplify(geometry, groups) {
    // Non-indexed → indexed, one group at a time so groups stay contiguous
    const parts = groups.map(gr => {
        const g = new THREE.BufferGeometry();
        for (const [name, attr] of Object.entries(geometry.attributes)) {
            const size = attr.itemSize;
            const arr = attr.array.slice(gr.start * size, (gr.start + gr.count) * size);
            g.setAttribute(name, new THREE.BufferAttribute(arr, size, attr.normalized));
        }
        const welded = mergeVertices(g, 1e-4);
        const index = new Uint32Array(welded.index.array);
        const pos = new Float32Array(welded.attributes.position.array);
        // Clothes are separate shells that meet at borders: lock those so
        // garments don't pull apart. Hair is hundreds of open cards whose
        // borders are all there is, so it may collapse them.
        const hair = gr.hair;
        const ratio = hair ? 0.3 : TARGET_RATIO;
        const target = Math.floor(index.length * ratio / 3) * 3;
        const [simplified] = MeshoptSimplifier.simplify(index, pos, 3, Math.max(target, 3), hair ? TARGET_ERROR * 2 : TARGET_ERROR, hair ? [] : ['LockBorder']);
        welded.setIndex(new THREE.BufferAttribute(simplified, 1));
        return { geometry: compact(welded), materialIndex: gr.materialIndex, before: index.length / 3, after: simplified.length / 3 };
    });

    const merged = mergeGeometries(parts.map(p => p.geometry), true);
    merged.groups.forEach((gr, k) => { gr.materialIndex = parts[k].materialIndex; });
    return { geometry: merged, stats: parts.map(p => ({ before: p.before, after: p.after })) };
}

/** Drop vertices no triangle uses. */
function compact(geometry) {
    const index = geometry.index.array;
    const map = new Map();
    const order = [];
    const newIndex = new Uint32Array(index.length);
    for (let k = 0; k < index.length; k++) {
        let n = map.get(index[k]);
        if (n === undefined) { n = order.length; map.set(index[k], n); order.push(index[k]); }
        newIndex[k] = n;
    }
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(geometry.attributes)) {
        const size = attr.itemSize;
        const arr = new attr.array.constructor(order.length * size);
        for (let v = 0; v < order.length; v++) {
            for (let c = 0; c < size; c++) arr[v * size + c] = attr.array[order[v] * size + c];
        }
        g.setAttribute(name, new THREE.BufferAttribute(arr, size, attr.normalized));
    }
    g.setIndex(new THREE.BufferAttribute(newIndex, 1));
    return g;
}

export async function bakeCharacter() {
    await MeshoptSimplifier.ready;
    const fbx = await loadFbx('character.fbx');

    const meshes = [];
    fbx.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
    const parent = meshes[0].parent;
    const bindMatrix = meshes[0].bindMatrix.clone();
    const sourceTris = meshes.reduce((n, m) => n + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0);

    const { geometry, groups, materials, skeleton } = mergeParts(meshes);
    for (const gr of groups) gr.hair = /hair/i.test(materials[gr.materialIndex].name);
    const { geometry: light, stats } = simplify(geometry, groups);
    light.computeBoundingBox();
    light.computeBoundingSphere();

    for (const m of materials) if (m.map) await imageReady(m.map);
    const baked = materials.map(m => {
        const hair = /hair/i.test(m.name);
        return new THREE.MeshStandardMaterial({
            name: m.name,
            map: m.map ? downsize(m.map, hair ? TEXTURE_SIZE.hair : TEXTURE_SIZE.body, hair ? 'image/png' : 'image/jpeg') : null,
            color: 0xffffff,
            roughness: 0.85,
            metalness: 0,
            transparent: hair && m.transparent,
            alphaTest: hair ? 0.4 : 0,
            side: hair ? THREE.DoubleSide : THREE.FrontSide,
        });
    });

    const body = new THREE.SkinnedMesh(light, baked);
    body.name = 'Character';
    for (const m of meshes) m.removeFromParent();
    parent.add(body);
    body.bind(skeleton, bindMatrix);

    const clip = fbx.animations.find(a => a.duration > 0.1 && a.tracks.length);
    fbx.animations = clip ? [clip] : [];

    const glb = await new GLTFExporter().parseAsync(fbx, { binary: true, animations: fbx.animations });
    const info = {
        sourceTriangles: sourceTris,
        triangles: light.index.count / 3,
        groups: stats,
        bones: skeleton.bones.length,
        bytes: glb.byteLength,
    };
    const res = await fetch('/__dev/character', { method: 'POST', body: glb });
    info.saved = await res.text();
    return info;
}
