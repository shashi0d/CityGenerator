import { DIRS } from './WorldLayout.js';

/**
 * TrafficSystem — AI vehicles on the streamed street grid.
 *
 * Each car follows a lane (right-hand traffic) to the next intersection, then
 * a curve through it (straight / left / right, never a U-turn). Behaviour:
 *  - Stops at red (and at yellow if it can stop comfortably); at stop signs
 *    comes to a full stop, then goes when the junction and the priority road
 *    are clear (all-way stops: first to stop goes first).
 *  - Drives at the speed limit of its road class, with personal variation.
 *  - Keeps a gap to whatever is ahead in its path: other cars, the player's
 *    car, pedestrians on the road.
 *  - Stays near the focus: cars that drift out of range, or would drive into
 *    a block that isn't loaded, are recycled to a free lane near the focus.
 *
 * Rendering goes through an InstancedWorld (one draw call per vehicle model).
 */
const DIR_AXIS = ['x', 'z', 'x', 'z'];

export class TrafficSystem {
    /**
     * @param {import('./WorldLayout.js').WorldLayout} layout
     * @param {import('./ChunkStreamer.js').ChunkStreamer} streamer
     * @param {import('./InstancedWorld.js').InstancedWorld} world  dynamic instances
     * @param {import('../core/AssetManager.js').AssetManager} am
     */
    constructor(layout, streamer, world, am, opts) {
        this.layout = layout;
        this.streamer = streamer;
        this.world = world;
        this.am = am;
        this.count = opts.count ?? 36;
        this.radius = opts.radius;                  // keep cars within this of focus
        this.yawOffset = opts.yawOffset ?? 0;
        this.rand = Math.random;
        this.time = 0;

        const roles = ['car', 'car', 'car', 'truck', 'bus', 'emergency'];
        this.modelPool = roles.flatMap(r => am.getIdsByRole(r)).filter(id => am.getAsset(id)?.dimensions);
        this.vehicles = [];
        /** node key → cars currently driving through that junction */
        this.junctions = new Map();
        this.obstacles = [];   // [{x,z,r}] extra things to yield to (player car)
        this.pedestrians = []; // [{x,z}] positions
    }

    init(fx, fz) {
        if (!this.modelPool.length) return;
        for (let k = 0; k < this.count; k++) {
            const id = this.modelPool[Math.floor(this.rand() * this.modelPool.length)];
            const dims = this.am.getAsset(id).dimensions;
            const v = {
                id: k,
                assetId: id,
                length: dims.x,
                width: dims.z,
                handle: null,
                x: 0, z: 0, h: 0,
                speed: 0,
                drive: 0.85 + this.rand() * 0.25,   // personal speed factor
                path: null,
                s: 0,
                active: false,
                controlled: false,  // driven by the player
                parked: false,      // left by the player
            };
            this.vehicles.push(v);
            this._spawn(v, fx, fz, 0);
        }
    }

    // ─── Spawning ───────────────────────────────────────────────────────
    _spawn(v, fx, fz, minDist) {
        const L = this.layout;
        this._leaveJunction(v);
        for (let attempt = 0; attempt < 24; attempt++) {
            const ang = this.rand() * Math.PI * 2;
            const dist = minDist + this.rand() * (this.radius - minDist);
            const { i, j } = L.nearestNode(fx + Math.cos(ang) * dist, fz + Math.sin(ang) * dist);
            const d = Math.floor(this.rand() * 4);
            const f = DIRS[d];
            if (!this.streamer.isNodeLoaded(i, j) || !this.streamer.isNodeLoaded(i + f.x, j + f.z)) continue;
            if (L.armClosed(i, j, d)) continue;
            const seg = L.laneSegment(i, j, d);
            const path = this._lanePath(seg, i, j, d);
            const s = this.rand() * path.len * 0.8;
            const p = this._pointAt(path, s);
            if (Math.hypot(p.x - fx, p.z - fz) < minDist) continue;
            if (!this._clear(p.x, p.z, 14, v)) continue;
            v.path = path;
            v.s = s;
            v.nextDir = undefined;
            v.stoppedAt = null;
            v.x = p.x; v.z = p.z; v.h = p.h;
            v.speed = L.speedLimit(d, i, j) * v.drive * 0.6;
            v.active = true;
            const y = this.layout.roadY;
            if (!v.handle) v.handle = this.world.add(v.assetId, v.x, y, v.z, v.h + this.yawOffset);
            else this.world.set(v.handle, v.x, y, v.z, v.h + this.yawOffset);
            return true;
        }
        // Nowhere free right now — hide it and try again later
        v.active = false;
        if (v.handle) this.world.set(v.handle, 0, -500, 0, 0);
        return false;
    }

    _clear(x, z, r, self) {
        for (const o of this.vehicles) {
            if (o === self || !(o.active || o.controlled || o.parked)) continue;
            if (Math.hypot(o.x - x, o.z - z) < r) return false;
        }
        for (const o of this.obstacles) if (Math.hypot(o.x - x, o.z - z) < r + 6) return false;
        return true;
    }

    // ─── Paths ──────────────────────────────────────────────────────────
    _polyPath(pts) {
        const cum = [0];
        for (let k = 1; k < pts.length; k++) {
            cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
        }
        return { pts, cum, len: cum[cum.length - 1] };
    }

    _lanePath(seg, i, j, d) {
        const p = this._polyPath([seg.start, seg.end]);
        p.kind = 'lane';
        p.dir = d;
        p.from = { i, j };
        p.to = seg.to;
        return p;
    }

    _pointAt(path, s) {
        const { pts, cum } = path;
        let k = 1;
        while (k < pts.length - 1 && cum[k] < s) k++;
        const a = pts[k - 1], b = pts[k];
        const seg = cum[k] - cum[k - 1] || 1;
        const t = Math.min(1, Math.max(0, (s - cum[k - 1]) / seg));
        return {
            x: a.x + (b.x - a.x) * t,
            z: a.z + (b.z - a.z) * t,
            h: Math.atan2(b.x - a.x, b.z - a.z),
        };
    }

    /** Pick the next path once a car reaches the end of its current one. */
    _advance(v, fx, fz) {
        const L = this.layout;
        const p = v.path;
        if (p.kind === 'lane') {
            // At the stop line: enter the junction if the way is clear
            const d2 = this._nextDir(v);
            if (d2 === null) { this._spawn(v, fx, fz, 60); return 'respawned'; }
            const { i, j } = p.to;
            if (L.stopsAt(i, j, p.dir) && (v.stoppedAt == null || !this._mayGo(v))) return 'wait';
            // The same rules as on the approach, so a car held at the line
            // can never slip in on red or across someone on the crosswalk
            if (L.signal(i, j, DIR_AXIS[p.dir], this.time).state === 'red') return 'wait';
            if (!this._onNearCrosswalk(v) && this._crosswalkBusy(i, j, (p.dir + 2) % 4)) return 'wait';
            if (!this._canEnter(v)) return 'wait';
            const turn = this._polyPath(L.turnPath(i, j, p.dir, d2));
            turn.kind = 'turn';
            turn.node = { i, j };
            turn.dir = d2;
            turn.fromDir = p.dir;
            v.path = turn;
            const key = i + ',' + j;
            if (!this.junctions.has(key)) this.junctions.set(key, new Set());
            this.junctions.get(key).add(v);
            v.junction = key;
        } else {
            this._leaveJunction(v);
            const { i, j } = p.node;
            const seg = L.laneSegment(i, j, p.dir);
            v.path = this._lanePath(seg, i, j, p.dir);
            v.nextDir = undefined;
        }
        v.stoppedAt = null;
        v.committed = false;
        v.s = 0;
        return true;
    }

    _leaveJunction(v) {
        if (!v.junction) return;
        const set = this.junctions.get(v.junction);
        if (set) {
            set.delete(v);
            if (!set.size) this.junctions.delete(v.junction);
        }
        v.junction = null;
    }

    /** Turn to take at the end of the current lane (chosen once). */
    _nextDir(v) {
        if (v.nextDir !== undefined) return v.nextDir;
        const p = v.path;
        const { i, j } = p.to;
        const ok = d => {
            const f = DIRS[d];
            return !this.layout.armClosed(i, j, d)
                && this.streamer.isNodeLoaded(i + f.x, j + f.z) && this.streamer.isNodeLoaded(i, j);
        };
        // Traffic sticks to main roads: mostly straight on an arterial past
        // local streets, and local traffic tends to turn onto arterials
        const here = this.layout.roadClass(p.dir, i, j);
        const cross = this.layout.roadClass((p.dir + 1) % 4, i, j);
        let pStraight = 0.6, pRight = 0.25;
        if (here === 'arterial' && cross === 'local') { pStraight = 0.82; pRight = 0.11; }
        else if (here === 'local' && cross === 'arterial') { pStraight = 0.4; pRight = 0.35; }
        // Weighted pick among the arms that are open (T-junctions drop one)
        const options = [
            [p.dir, pStraight], [(p.dir + 1) % 4, pRight], [(p.dir + 3) % 4, 1 - pStraight - pRight],
        ].filter(([d]) => ok(d));
        let d2 = null;
        let r = this.rand() * options.reduce((s, o) => s + o[1], 0);
        for (const [d, w] of options) {
            r -= w;
            if (r <= 0) { d2 = d; break; }
        }
        if (d2 === null && options.length) d2 = options[options.length - 1][0];
        v.nextDir = d2;
        return d2;
    }

    /**
     * Junction reservation. A car may enter only if every car already in the
     * junction comes from its own approach, or from the opposite approach with
     * neither of them turning left; and its exit lane has room.
     */
    _canEnter(v) {
        const p = v.path;
        const from = p.dir;
        const to = this._nextDir(v);
        if (to === null) return true;
        const isLeft = (a, b) => b === (a + 3) % 4;
        const set = this.junctions.get(p.to.i + ',' + p.to.j);
        if (set) {
            for (const o of set) {
                if (o === v) continue;
                const of = o.path.fromDir, ot = o.path.dir;
                if (of === from) continue;
                if (of === (from + 2) % 4 && !isLeft(from, to) && !isLeft(of, ot)) continue;
                return false;
            }
        }
        for (const o of this.vehicles) {
            if (o === v || !o.active || o.path?.kind !== 'lane') continue;
            const op = o.path;
            if (op.dir === to && op.from.i === p.to.i && op.from.j === p.to.j && o.s < o.length + 6) return false;
        }
        return true;
    }

    /**
     * After a full stop: may this car go? Priority junctions — no car on the
     * main road close to the junction. All-way stops — nobody who stopped
     * earlier is still waiting (first come, first served).
     */
    _mayGo(v) {
        const L = this.layout;
        const { i, j } = v.path.to;
        const ctl = L.control(i, j);
        for (const o of this.vehicles) {
            if (o === v || !o.active) continue;
            const op = o.path;
            if (op.kind !== 'lane' || op.to.i !== i || op.to.j !== j || op.dir === v.path.dir) continue;
            if (ctl === 'priority') {
                if (L.stopsAt(i, j, op.dir)) continue;
                // Yield to main-road cars that will reach the junction soon;
                // ignore ones parked in a queue further back
                const remain = op.len - o.s;
                if (remain < Math.max(14, o.speed * 4) && (o.speed > 0.5 || remain < 6)) return false;
            } else if (o.stoppedAt != null && o.stoppedAt < v.stoppedAt) {
                // All-way stop: strictly first stopped, first to go. The
                // earliest car never waits on a later one, so there is no
                // waiting cycle.
                return false;
            }
        }
        return true;
    }

    _limit(v) {
        const p = v.path;
        const n = p.kind === 'lane' ? p.from : p.node;
        return this.layout.speedLimit(p.dir, n.i, n.j) * v.drive;
    }

    // ─── Update ─────────────────────────────────────────────────────────
    update(dt, fx, fz) {
        dt = Math.min(dt, 0.1);
        this.time += dt;
        const L = this.layout;

        for (const v of this.vehicles) {
            if (v.controlled) continue;
            if (v.parked) {
                if (Math.hypot(v.x - fx, v.z - fz) > this.radius + 40) {
                    v.parked = false;
                    this._spawn(v, fx, fz, 80);
                }
                continue;
            }
            if (!v.active) {
                if (this.rand() < 0.05) this._spawn(v, fx, fz, 80);
                continue;
            }
            if (Math.hypot(v.x - fx, v.z - fz) > this.radius + 30) {
                this._spawn(v, fx, fz, 80);
                continue;
            }

            // Target speed: cruise, limited by the gap to whatever is ahead
            const cruise = this._limit(v);
            let target = v.path.kind === 'turn' && v.path.dir !== v.path.fromDir ? Math.min(cruise, this.layout.speeds.local * 0.8) : cruise;
            const gap = this._gapAhead(v);
            target = Math.min(target, Math.sqrt(Math.max(0, 2 * 7 * (gap - 2.5))));

            // Signal at the end of a lane
            if (v.path.kind === 'lane') {
                // Distance until the front bumper reaches the stop line (the
                // lane itself ends at the junction tile's edge)
                const remain = v.path.len - v.s - Math.max(0.5, L.stopLine + v.length / 2 - L.half);
                const { i, j } = v.path.to;
                let mustStop = false, blocked = false;
                if (L.control(i, j) === 'signal') {
                    const sig = L.signal(i, j, DIR_AXIS[v.path.dir], this.time);
                    const stopDist = (v.speed * v.speed) / (2 * 7);
                    mustStop = sig.state === 'red' || (sig.state === 'yellow' && remain > stopDist * 0.8);
                } else if (L.stopsAt(i, j, v.path.dir)) {
                    // Stop sign: full stop at the line, then go when clear
                    if (v.stoppedAt == null) {
                        mustStop = true;
                        if (remain < 2.5 && v.speed < 0.4) v.stoppedAt = this.time;
                    } else if (remain < 25 && !this._mayGo(v)) blocked = true;
                }
                if (!mustStop && !blocked) blocked = remain < 25 && !this._canEnter(v);
                // Yield to anyone on the near crosswalk (it lies past the stop line)
                if (!mustStop && !blocked && remain < 25 && !this._onNearCrosswalk(v)) blocked = this._crosswalkBusy(i, j, (v.path.dir + 2) % 4);
                if ((mustStop || blocked) && remain < 60) {
                    target = Math.min(target, Math.sqrt(Math.max(0, 2 * 7 * remain)));
                }
            } else if (v.path.kind === 'turn' && !v.committed) {
                // Turning: stop short of the far crosswalk while it's in use;
                // once the bumper is past its near edge the car carries on
                // (pedestrians then wait for it, see PedestrianSystem)
                const { i, j } = v.path.node;
                const toBand = (v.path.len - v.s) - (L.half - (L.crosswalk - L.crosswalkHalf - 1)) - v.length / 2;
                if (toBand <= 0) v.committed = true;
                else if (this._crosswalkBusy(i, j, v.path.dir)) {
                    target = Math.min(target, Math.sqrt(Math.max(0, 2 * 7 * (toBand - 0.3))));
                }
            }


            if (v.speed < target) v.speed = Math.min(target, v.speed + 5 * dt);
            else v.speed = Math.max(target, v.speed - 22 * dt);

            v.s += v.speed * dt;
            while (v.s >= v.path.len) {
                const over = v.s - v.path.len;
                const res = this._advance(v, fx, fz);
                if (res === 'wait') { v.s = v.path.len; v.speed = 0; break; }
                if (res === 'respawned') break;
                if (!res || !v.active) break;
                v.s = over;
            }
            if (!v.active) continue;

            const p = this._pointAt(v.path, v.s);
            v.x = p.x; v.z = p.z;
            // Smooth heading so corners don't snap
            let dh = p.h - v.h;
            dh = Math.atan2(Math.sin(dh), Math.cos(dh));
            v.h += dh * Math.min(1, dt * 12);
            this.world.set(v.handle, v.x, L.roadY, v.z, v.h + this.yawOffset);
        }
    }

    /**
     * Arc-length gap to a car ahead on the same route (same lane, same turn,
     * or our turn's exit lane), or Infinity. The straight-ahead corridor
     * check loses the leader on a curve; this doesn't.
     */
    _routeGap(v, o) {
        const p = v.path, q = o.path;
        if (!q) return Infinity;
        const bump = (v.length + o.length) / 2;
        if (p.kind === 'lane' && q.kind === 'lane') {
            if (p.dir === q.dir && p.from.i === q.from.i && p.from.j === q.from.j && o.s > v.s) return o.s - v.s - bump;
            return Infinity;
        }
        if (p.kind === 'turn' && q.kind === 'turn') {
            // One lane per direction: whoever entered from our approach first
            // stays ahead of us until it has left the junction, whichever
            // way either of us is going
            const sameApproach = p.node.i === q.node.i && p.node.j === q.node.j && p.fromDir === q.fromDir;
            return sameApproach && o.s > v.s ? o.s - v.s - bump : Infinity;
        }
        if (p.kind === 'turn' && q.kind === 'lane') {
            const exit = q.dir === p.dir && q.from.i === p.node.i && q.from.j === p.node.j;
            return exit ? p.len - v.s + o.s - bump : Infinity;
        }
        if (p.kind === 'lane' && q.kind === 'turn') {
            const entered = q.fromDir === p.dir && q.node.i === p.to.i && q.node.j === p.to.j;
            return entered ? p.len - v.s + o.s - bump : Infinity;
        }
        return Infinity;
    }

    /** Distance to the nearest thing in this car's corridor (bumper to bumper). */
    _gapAhead(v) {
        const fx = Math.sin(v.h), fz = Math.cos(v.h);
        const half = v.length / 2;
        let gap = 80;
        for (const o of this.vehicles) {
            if (o !== v && o.active) gap = Math.min(gap, this._routeGap(v, o));
        }
        const check = (x, z, r, lat) => {
            const dx = x - v.x, dz = z - v.z;
            const ahead = dx * fx + dz * fz;
            if (ahead <= 0 || ahead > 60) return;
            const side = Math.abs(dx * fz - dz * fx);
            if (side > lat) return;
            gap = Math.min(gap, ahead - half - r);
        };
        for (const o of this.vehicles) {
            if (o === v || !(o.active || o.parked)) continue;
            // Inside a junction, reservation (_canEnter) already guarantees
            // cars from other approaches are on non-crossing paths, so only
            // cars from our own approach (the ones we follow) matter. This is
            // what keeps junctions deadlock-free without any time-outs.
            if (v.junction && o.junction === v.junction && o.path.fromDir !== v.path.fromDir) continue;
            check(o.x, o.z, o.length / 2, (v.width + o.width) / 2 + 0.6);
        }
        for (const o of this.obstacles) check(o.x, o.z, o.r, v.width / 2 + o.r + 0.6);
        for (const p of this.pedestrians) {
            // People on the sidewalk (incl. waiting at the kerb) aren't in the
            // way; yielding to them deadlocks unsignalled crossings
            if (!p.onRoad) continue;
            // Only people in front of the bumper are in the way; someone
            // level with our flank is passing us, and waiting for them while
            // they wait for us to clear their path would deadlock
            const ahead = (p.x - v.x) * fx + (p.z - v.z) * fz;
            if (ahead < half - 0.5) continue;
            check(p.x, p.z, 0.6, v.width / 2 + 1.6);
        }
        return gap;
    }

    /**
     * Is it safe to step onto the crosswalk a→b? No car on or right next to
     * it, and no moving car whose heading takes it across the crosswalk
     * soon (turning cars included; cars passing parallel don't count).
     */
    crossingClear(a, b) {
        const ex = b.x - a.x, ez = b.z - a.z;
        const len2 = ex * ex + ez * ez;
        for (const v of this.vehicles) {
            if (!(v.active || v.controlled)) continue;
            // Distance from the car to the crosswalk segment
            let t = ((v.x - a.x) * ex + (v.z - a.z) * ez) / len2;
            t = Math.max(0, Math.min(1, t));
            const d = Math.hypot(v.x - (a.x + ex * t), v.z - (a.z + ez * t));
            if (d < v.length / 2 + 2) return false;
            if (d > 45) continue;
            // A stopped car counts too if it's waiting to cross right here
            // (otherwise a steady stream of people starves it); one held by a
            // red light isn't going anywhere
            const waitingHere = v.speed < 1 && d < v.length / 2 + 6 && !this._heldByRed(v);
            if (v.speed < 1 && !waitingHere) continue;
            // Where does the car's heading ray meet the crosswalk line?
            const hx = Math.sin(v.h), hz = Math.cos(v.h);
            const den = hx * ez - hz * ex;
            if (Math.abs(den) < 1e-6) continue;                  // parallel
            const ax = a.x - v.x, az = a.z - v.z;
            const dist = (ax * ez - az * ex) / den;               // along the ray
            const u = (ax * hz - az * hx) / den;                  // along the crosswalk
            const pad = 2 / Math.sqrt(len2);
            if (dist > 0 && dist < 12 + v.speed * 3 + v.length / 2 && u > -pad && u < 1 + pad) return false;
        }
        return true;
    }

    /**
     * Is the car's front already over the crosswalk it's approaching? Then it
     * clears it rather than stopping on it (people wait for it instead).
     */
    _onNearCrosswalk(v) {
        const L = this.layout;
        const front = L.half + (v.path.len - v.s) - v.length / 2;   // from the junction centre
        return front < L.crosswalk + L.crosswalkHalf + 0.5;
    }

    /** Is this car waiting at a red light? */
    _heldByRed(v) {
        const p = v.path;
        if (p.kind !== 'lane') return false;
        const { i, j } = p.to;
        return this.layout.signal(i, j, DIR_AXIS[p.dir], this.time).state === 'red';
    }

    /** Is anyone on the crosswalk across arm `arm` of junction (i,j)? */
    _crosswalkBusy(i, j, arm) {
        const L = this.layout;
        const n = L.nodePos(i, j);
        const f = DIRS[arm];
        for (const p of this.pedestrians) {
            if (!p.onRoad) continue;
            const dx = p.x - n.x, dz = p.z - n.z;
            const along = dx * f.x + dz * f.z;
            const lat = Math.abs(dx * f.z - dz * f.x);
            if (Math.abs(along - L.crosswalk) < L.crosswalkHalf + 1.5 && lat < L.carriageHalf + 1) return true;
        }
        return false;
    }

    /** Is (x,z) inside any car's footprint grown by `pad`? */
    bodyAt(x, z, pad = 0) {
        for (const v of this.vehicles) {
            if (!(v.active || v.controlled || v.parked)) continue;
            const dx = x - v.x, dz = z - v.z;
            if (dx * dx + dz * dz > (v.length + pad) ** 2) continue;
            const al = Math.abs(dx * Math.sin(v.h) + dz * Math.cos(v.h));
            const la = Math.abs(dx * Math.cos(v.h) - dz * Math.sin(v.h));
            if (al < v.length / 2 + pad && la < v.width / 2 + pad) return true;
        }
        return false;
    }

    // ─── Player takeover ────────────────────────────────────────────────
    /**
     * Car to take over for "Drive": the nearest one driving straight along a
     * lane (one caught mid-turn would start out aimed at the kerb).
     */
    nearest(x, z) {
        let best = null, bd = Infinity, any = null, ad = Infinity;
        for (const v of this.vehicles) {
            if (!v.active || v.controlled) continue;
            const d = Math.hypot(v.x - x, v.z - z);
            if (d < ad) { ad = d; any = v; }
            const straight = v.path.kind === 'lane' && v.s > 4 && v.s < v.path.len - 12;
            if (straight && d < bd) { bd = d; best = v; }
        }
        if (best) best.h = this._pointAt(best.path, best.s).h; // exact lane heading
        return best || any;
    }

    takeControl(v) {
        this._leaveJunction(v);
        v.controlled = true;
        v.active = false;
        v.parked = false;
    }

    /** Player got out: the car stays where it was left until out of range. */
    release(v) {
        v.controlled = false;
        v.parked = true;
        v.speed = 0;
    }

    /** Move a controlled car's instance. */
    setPose(v, x, z, h) {
        v.x = x; v.z = z; v.h = h;
        // Player can mount the kerb, so follow the actual surface
        this.world.set(v.handle, x, this.layout.surfaceY(x, z), z, h + this.yawOffset);
    }

    /** Collision circles of non-player cars, for the player's car. */
    forEachBody(fn) {
        for (const v of this.vehicles) {
            if (v.controlled || !(v.active || v.parked)) continue;
            const fx = Math.sin(v.h), fz = Math.cos(v.h);
            const r = v.width / 2;
            const n = Math.max(1, Math.round((v.length - v.width) / r));
            for (let k = 0; k <= n; k++) {
                const t = -v.length / 2 + r + (k / n) * (v.length - 2 * r);
                fn(v.x + fx * t, v.z + fz * t, r, v);
            }
        }
    }

    get activeCount() {
        return this.vehicles.filter(v => v.active).length;
    }
}
