/**
 * Colliders — 2D (x/z) static collision shapes in a spatial hash.
 *
 * Shapes:
 *   { type:'circle', x, z, r }
 *   { type:'box', x, z, hx, hz, rot }   (oriented box, rot = Y rotation)
 *
 * Static world geometry (buildings, poles, trees, shelters) registers here
 * per streamed block and is removed when the block unloads.
 */
export class Colliders {
    constructor(cellSize = 16) {
        this.cell = cellSize;
        /** @type {Map<string, Set<object>>} */
        this.cells = new Map();
        this._seen = new Set();
        this._out = [];
    }

    _key(cx, cz) {
        return cx + ',' + cz;
    }

    _bounds(s) {
        let rx, rz;
        if (s.type === 'circle') {
            rx = rz = s.r;
        } else {
            const c = Math.abs(Math.cos(s.rot || 0)), n = Math.abs(Math.sin(s.rot || 0));
            rx = s.hx * c + s.hz * n;
            rz = s.hx * n + s.hz * c;
        }
        const k = this.cell;
        return [
            Math.floor((s.x - rx) / k), Math.floor((s.x + rx) / k),
            Math.floor((s.z - rz) / k), Math.floor((s.z + rz) / k),
        ];
    }

    add(s) {
        const [x0, x1, z0, z1] = this._bounds(s);
        for (let cx = x0; cx <= x1; cx++) {
            for (let cz = z0; cz <= z1; cz++) {
                const key = this._key(cx, cz);
                let set = this.cells.get(key);
                if (!set) this.cells.set(key, (set = new Set()));
                set.add(s);
            }
        }
    }

    remove(s) {
        const [x0, x1, z0, z1] = this._bounds(s);
        for (let cx = x0; cx <= x1; cx++) {
            for (let cz = z0; cz <= z1; cz++) {
                const key = this._key(cx, cz);
                const set = this.cells.get(key);
                if (!set) continue;
                set.delete(s);
                if (set.size === 0) this.cells.delete(key);
            }
        }
    }

    /** Shapes whose cells overlap a circle. Returned array is reused. */
    query(x, z, r) {
        const k = this.cell;
        const out = this._out;
        const seen = this._seen;
        out.length = 0;
        seen.clear();
        const x0 = Math.floor((x - r) / k), x1 = Math.floor((x + r) / k);
        const z0 = Math.floor((z - r) / k), z1 = Math.floor((z + r) / k);
        for (let cx = x0; cx <= x1; cx++) {
            for (let cz = z0; cz <= z1; cz++) {
                const set = this.cells.get(this._key(cx, cz));
                if (!set) continue;
                for (const s of set) {
                    if (!seen.has(s)) {
                        seen.add(s);
                        out.push(s);
                    }
                }
            }
        }
        return out;
    }

    clear() {
        this.cells.clear();
    }
}

/**
 * Penetration of a circle into a shape. Returns null if apart, otherwise
 * { nx, nz, depth } — the push-out normal (unit) and distance.
 */
export function circleVsShape(x, z, r, s) {
    if (s.type === 'circle') {
        const dx = x - s.x, dz = z - s.z;
        const d2 = dx * dx + dz * dz;
        const R = r + s.r;
        if (d2 >= R * R) return null;
        const d = Math.sqrt(d2) || 1e-6;
        return { nx: dx / d, nz: dz / d, depth: R - d };
    }
    // Oriented box: move circle into box space
    const rot = s.rot || 0;
    const c = Math.cos(rot), n = Math.sin(rot);
    const dx = x - s.x, dz = z - s.z;
    // Inverse of Three's Y rotation: local = R(-rot) * d
    const lx = c * dx - n * dz;
    const lz = n * dx + c * dz;
    const px = Math.max(-s.hx, Math.min(s.hx, lx));
    const pz = Math.max(-s.hz, Math.min(s.hz, lz));
    let ox = lx - px, oz = lz - pz;
    let d2 = ox * ox + oz * oz;
    let lnx, lnz, depth;
    if (d2 > 1e-9) {
        if (d2 >= r * r) return null;
        const d = Math.sqrt(d2);
        lnx = ox / d; lnz = oz / d;
        depth = r - d;
    } else {
        // Centre inside the box — push out along the shallowest axis
        const ex = s.hx - Math.abs(lx), ez = s.hz - Math.abs(lz);
        if (ex < ez) { lnx = Math.sign(lx) || 1; lnz = 0; depth = ex + r; }
        else { lnx = 0; lnz = Math.sign(lz) || 1; depth = ez + r; }
    }
    // Back to world space: R(rot) * ln
    return { nx: c * lnx + n * lnz, nz: -n * lnx + c * lnz, depth };
}
