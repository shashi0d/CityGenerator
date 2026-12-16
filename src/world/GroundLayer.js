import * as THREE from 'three';

/**
 * GroundLayer — the surfaces of the city blocks (lawns, gardens, paving,
 * car parks, hedges), drawn as one InstancedMesh of flat rectangles.
 *
 * Each rectangle is a scaled unit quad with a per-instance colour. The
 * texture is a soft procedural noise mapped in world space (not per quad), so
 * patches of any size get the same grain and neighbouring patches line up.
 * Rectangles of one block never overlap, so they can all sit at one height.
 */
export const GROUND_COLORS = {
    // Cool greys and greens that sit with the Kenney palette
    paving: 0xb4b8c4,
    plaza: 0xc6c3bd,
    asphalt: 0x6a6e7c,
    grass: 0x6f9a4a,
    lawn: 0x76a24f,
    garden: 0x6c9a48,
    park: 0x63923f,
    hedge: 0x3f6a2e,
    yard: 0x9da0a8,
};

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _c = new THREE.Color();

export class GroundLayer {
    constructor(scene, { capacity = 4096, texScale = 0.06 } = {}) {
        this.scene = scene;
        const geo = new THREE.PlaneGeometry(1, 1);
        geo.rotateX(-Math.PI / 2);
        this.material = new THREE.MeshLambertMaterial({ map: noiseTexture(), color: 0xffffff });
        this.material.onBeforeCompile = shader => {
            // World-space UVs so the grain doesn't stretch with quad size
            shader.vertexShader = shader.vertexShader.replace(
                '#include <uv_vertex>',
                `#include <uv_vertex>
                #ifdef USE_MAP
                    vMapUv = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xz * ${texScale.toFixed(4)};
                #endif`,
            );
        };
        this.geo = geo;
        this.capacity = 0;
        this.count = 0;
        this.owners = [];
        this.mesh = null;
        this._grow(capacity);
        this.dirty = false;
    }

    _grow(capacity) {
        const old = this.mesh;
        const mesh = new THREE.InstancedMesh(this.geo, this.material, capacity);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.count = this.count;
        if (old) {
            mesh.instanceMatrix.array.set(old.instanceMatrix.array.subarray(0, this.count * 16));
            mesh.instanceColor.array.set(old.instanceColor.array.subarray(0, this.count * 3));
            this.scene.remove(old);
            old.dispose();
        }
        this.scene.add(mesh);
        this.mesh = mesh;
        this.capacity = capacity;
    }

    /** rect: { x0, x1, z0, z1, y, kind, shade? (0.9..1.1) } → handle */
    add(r) {
        if (this.count >= this.capacity) this._grow(this.capacity * 2);
        const slot = this.count++;
        const handle = { slot };
        this.owners[slot] = handle;
        _p.set((r.x0 + r.x1) / 2, r.y, (r.z0 + r.z1) / 2);
        _s.set(Math.max(0.01, r.x1 - r.x0), 1, Math.max(0.01, r.z1 - r.z0));
        _m.compose(_p, _q, _s);
        this.mesh.setMatrixAt(slot, _m);
        _c.set(GROUND_COLORS[r.kind] ?? GROUND_COLORS.paving).multiplyScalar(r.shade ?? 1);
        this.mesh.setColorAt(slot, _c);
        this.mesh.count = this.count;
        this.dirty = true;
        return handle;
    }

    remove(handle) {
        if (handle.slot < 0) return;
        const last = this.count - 1;
        if (handle.slot !== last) {
            this.mesh.getMatrixAt(last, _m);
            this.mesh.setMatrixAt(handle.slot, _m);
            this.mesh.getColorAt(last, _c);
            this.mesh.setColorAt(handle.slot, _c);
            const moved = this.owners[last];
            moved.slot = handle.slot;
            this.owners[handle.slot] = moved;
        }
        this.owners[last] = undefined;
        this.count = last;
        this.mesh.count = this.count;
        handle.slot = -1;
        this.dirty = true;
    }

    flush() {
        if (!this.dirty) return;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.mesh.instanceColor.needsUpdate = true;
        this.dirty = false;
    }

    dispose() {
        this.scene.remove(this.mesh);
        this.mesh.dispose();
        this.geo.dispose();
        this.material.map?.dispose();
        this.material.dispose();
    }
}

/** Soft, tileable grayscale grain (values ~0.8-1.0) so flat colours read as material. */
function noiseTexture(size = 128) {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    // Value noise at two octaves, wrapped so the texture tiles
    const grid = (n, seed) => {
        const g = [];
        let s = seed;
        for (let k = 0; k < n * n; k++) {
            s = (s * 1664525 + 1013904223) >>> 0;
            g.push(s / 4294967296);
        }
        return (x, y) => {
            const fx = (x / size) * n, fy = (y / size) * n;
            const x0 = Math.floor(fx), y0 = Math.floor(fy);
            const tx = fx - x0, ty = fy - y0;
            const at = (a, b) => g[((b % n) * n) + (a % n)];
            const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
            const top = at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx;
            const bot = at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx;
            return top * (1 - sy) + bot * sy;
        };
    };
    const a = grid(8, 7), b = grid(32, 13);
    let s = 99;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            s = (s * 1664525 + 1013904223) >>> 0;
            const v = 0.8 + 0.1 * a(x, y) + 0.07 * b(x, y) + 0.03 * (s / 4294967296);
            const k = (y * size + x) * 4;
            img.data[k] = img.data[k + 1] = img.data[k + 2] = Math.round(v * 255);
            img.data[k + 3] = 255;
        }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
}
