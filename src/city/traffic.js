/**
 * Traffic — cars driving the tile lane graph.
 *
 * A car's route is a list of steps { tile, a, b }: through `tile`, in by
 * side a, out by side b. It keeps a few steps planned ahead and picks turns
 * at random (no U-turns except at dead ends).
 *
 * Junctions (and mid-block zebras) are entered only with a reservation.
 * A reservation is granted when:
 *   - the control allows it: green (or amber too late to stop); at a stop
 *     sign only after a full stop, then by gap acceptance (priority) or
 *     first-stopped-first-go (all-way); roundabouts yield to the ring
 *   - no car inside holds a conflicting movement (paths that cross or merge,
 *     from Lanes)
 *   - nobody is on the crosswalks the car will drive over
 *   - there is room for the whole car beyond the junction
 * Without one, the car stops with its nose at the junction's edge, before
 * the zebra. With these rules nothing in a junction can block anything it
 * needs, so there are no time-outs or "give up" hacks.
 *
 * Car following on lanes: brake so that v² ≤ vLeader² + 2·b·(gap − margin).
 */
import { DIRS, opposite } from './plan.js';
import { sample } from './lanes.js';
import { mulberry32 } from './random.js';

const KMH = 1 / 3.6;
const SPEED = { arterial: 50 * KMH, local: 30 * KMH };
const ACCEL = 2.2;           // m/s²
const BRAKE = 4.0;           // comfortable
const BRAKE_MAX = 7.5;
const LAT = 2.6;             // lateral acceleration in curves, m/s²
const MARGIN = 2.0;          // bumper gap when stopped
const LOOKAHEAD = 70;
const SIGNAL = { green: 14, amber: 3, allRed: 2 };
export const CAR_MODELS = [
    ['cars/sedan', 5], ['cars/hatchback-sports', 3], ['cars/suv', 4], ['cars/taxi', 2], ['cars/van', 2],
    ['cars/sedan-sports', 2], ['cars/suv-luxury', 2], ['cars/police', 1], ['cars/delivery', 1], ['cars/truck', 1],
];

export class Traffic {
    /**
     * @param {import('./plan.js').CityPlan} plan
     * @param {import('./lanes.js').Lanes} lanes
     * @param {{ isTileLoaded(tx, tz): boolean, loaded: Map }} streamer
     * @param {{ add(it), move(h, it), remove(h) } | null} renderer  null when headless
     */
    constructor(plan, lanes, streamer, renderer, kit, opts = {}) {
        this.plan = plan;
        this.lanes = lanes;
        this.streamer = streamer;
        this.renderer = renderer;
        this.kit = kit;
        this.T = kit.tile;
        this.roadY = kit.road.roadY;
        this.count = opts.count ?? 36;
        this.radius = opts.radius ?? 230;
        this.rand = mulberry32(opts.seed ?? 12345);
        this.time = 0;
        this.cars = [];
        this.occupancy = new Map();     // tile key -> Set(car)
        this.junctions = new Map();     // tile key -> Map(car -> { a, b })
        this.peds = null;               // set by the pedestrian system
        this.obstacles = [];            // the player's car etc: { x, z, r }
        this.stats = { entries: 0 };
        this._id = 0;
        this._tileCache = new Map();
        this._p = {};
    }

    // --------------------------------------------------------------- tiles

    key(t) { return t.tx + ',' + t.tz; }

    tile(tx, tz) {
        const k = tx + ',' + tz;
        let t = this._tileCache.get(k);
        if (!t) {
            t = this.plan.tile(tx, tz);
            if (t.kind === 'roundabout-part') t = this.tile(t.center[0], t.center[1]);
            if (this._tileCache.size > 20000) this._tileCache.clear();
            this._tileCache.set(k, t);
        }
        return t;
    }

    /** Neighbouring road tile through side d of t (roundabouts span 3 tiles). */
    next(t, d) {
        const step = t.kind === 'roundabout' ? 2 : 1;
        return this.tile(t.tx + DIRS[d][0] * step, t.tz + DIRS[d][1] * step);
    }

    gated(t) {
        return t.junction || t.crossing;
    }

    centre(t) {
        return { x: t.tx * this.T, z: t.tz * this.T };
    }

    // -------------------------------------------------------------- signals

    /** Signal state for traffic travelling along `axis` ('x' | 'z') at junction t. */
    signal(t, axis, time = this.time) {
        const { green, amber, allRed } = SIGNAL;
        const half = green + amber + allRed;
        const offset = ((t.tx * 73856093) ^ (t.tz * 19349663)) >>> 0;
        const phase = ((time + offset % 1000) % (2 * half) + 2 * half) % (2 * half);
        const mine = axis === 'x' ? phase : (phase + half) % (2 * half);
        if (mine < green) return { state: 'green', left: green - mine };
        if (mine < green + amber) return { state: 'amber', left: green + amber - mine };
        return { state: 'red', left: 2 * half - mine, since: mine - green - amber };
    }

    axisOf(side) { return side === 0 || side === 2 ? 'x' : 'z'; }

    // --------------------------------------------------------------- spawn

    init(x, z) {
        for (let n = 0; n < this.count * 3 && this.cars.filter(c => c.active).length < this.count; n++) this._spawn(x, z);
    }

    _pickModel() {
        const total = CAR_MODELS.reduce((s, m) => s + m[1], 0);
        let r = this.rand() * total;
        for (const [id, w] of CAR_MODELS) { if ((r -= w) < 0) return id; }
        return CAR_MODELS[0][0];
    }

    _spawn(fx, fz) {
        const chunks = [...this.streamer.loaded.values()];
        if (!chunks.length) return null;
        const c = chunks[Math.floor(this.rand() * chunks.length)];
        const cand = c.tiles.filter(t => (t.kind === 'straight' || t.kind === 'bend') && !t.crossing);
        if (!cand.length) return null;
        const t0 = cand[Math.floor(this.rand() * cand.length)];
        const t = this.tile(t0.tx, t0.tz);
        const p = this.centre(t);
        if (Math.hypot(p.x - fx, p.z - fz) > this.radius) return null;
        if ((this.occupancy.get(this.key(t))?.size ?? 0) > 0) return null;
        const sides = [0, 1, 2, 3].filter(d => (t.mask >> d) & 1);
        const a = sides[Math.floor(this.rand() * sides.length)];
        const b = sides.find(d => d !== a);
        const id = this._pickModel();
        const m = this.kit.models[id], s = this.kit.scale.cars;
        const car = {
            id: this._id++, model: id,
            length: (m.max[2] - m.min[2]) * s, width: (m.max[0] - m.min[0]) * s,
            route: [], s: 0, speed: 0, x: 0, z: 0, h: 0,
            active: true, controlled: false, parked: false,
            stoppedAt: null, stopTime: 0, handle: null,
        };
        car.route.push(this._step(t, a, b));
        car.s = car.route[0].path.len * (0.3 + this.rand() * 0.4);
        // Spawn only with clear road around (nobody to land in front of)
        const sp = sample(car.route[0].path, car.s, {});
        for (const o of this.cars) {
            if ((o.active || o.parked || o.controlled) && Math.hypot(o.x - (p.x + sp.x), o.z - (p.z + sp.z)) < 20) return null;
        }
        this._extend(car);
        if (car.route.length < 2) return null;
        this._occupy(car, t);
        this._pose(car);
        if (this.renderer) car.handle = this.renderer.add(this._placement(car));
        this.cars.push(car);
        return car;
    }

    _step(tile, a, b) {
        return { tile, a, b, path: this.lanes.path(tile, a, b), key: this.key(tile) };
    }

    /** Keep at least 4 steps planned. */
    _extend(car) {
        while (car.route.length < 5) {
            const last = car.route[car.route.length - 1];
            const n = this.next(last.tile, last.b);
            if (!n.road || !this.streamer.isTileLoaded(n.tx, n.tz)) return;
            const a = opposite(last.b);
            let options = [0, 1, 2, 3].filter(d => d !== a && (n.mask >> d) & 1);
            if (!options.length) options = [a];          // dead end: turn round
            // Straight on is likeliest; turns otherwise
            const straight = options.find(d => d === last.b);
            let b;
            if (straight != null && (options.length === 1 || this.rand() < 0.55)) b = straight;
            else {
                const turns = options.filter(d => d !== straight);
                b = turns.length ? turns[Math.floor(this.rand() * turns.length)] : options[0];
            }
            car.route.push(this._step(n, a, b));
        }
    }

    _occupy(car, t) {
        const k = this.key(t);
        let set = this.occupancy.get(k);
        if (!set) this.occupancy.set(k, (set = new Set()));
        set.add(car);
    }

    _vacate(car, t) {
        const k = this.key(t);
        const set = this.occupancy.get(k);
        if (set) { set.delete(car); if (!set.size) this.occupancy.delete(k); }
    }

    _despawn(car) {
        const st = car.route[0];
        if (st) {
            this._vacate(car, st.tile);
            this._release(car, st.key);
        }
        for (const s of car.route) this._release(car, s.key);
        if (car.handle && this.renderer) this.renderer.remove(car.handle);
        car.handle = null;
        car.active = false;
        car.parked = false;
        this.cars.splice(this.cars.indexOf(car), 1);
    }

    // --------------------------------------------------------- reservations

    _release(car, key) {
        const j = this.junctions.get(key);
        if (j) { j.delete(car); if (!j.size) this.junctions.delete(key); }
    }

    _reserved(car, step) {
        return this.junctions.get(step.key)?.has(car) ?? false;
    }

    /**
     * May `car` (approaching step index i of its route, `dist` metres from its
     * edge) enter that junction now?
     */
    _mayEnter(car, i, dist) {
        const st = car.route[i];
        const t = st.tile;
        const inside = this.junctions.get(st.key);

        // Conflicting movements already inside
        if (inside) {
            for (const [o, mv] of inside) {
                if (o !== car && this.lanes.conflicts(t, st.a, st.b, mv.a, mv.b)) return false;
            }
        }

        // People on the zebras we'd cross
        if (this.peds) {
            if (t.crossing) { if (this.peds.crossingBusy(t)) return false; }
            else if (this.peds.crosswalkBusy(t, st.a) || this.peds.crosswalkBusy(t, st.b)) return false;
        }

        if (t.junction) {
            const ctl = t.control;
            if (ctl === 'signal') {
                const sig = this.signal(t, this.axisOf(st.a));
                if (sig.state === 'red') return false;
                if (sig.state === 'amber' && dist > car.speed * car.speed / (2 * BRAKE_MAX) + 0.5) return false;
            } else if (ctl === 'allway' || (ctl === 'priority' && (this.plan.stopArms(t) >> st.a) & 1)) {
                if (car.stoppedAt !== st.key) return false;
                if (ctl === 'allway') {
                    // First stopped, first to go (ties by id)
                    for (const o of this.cars) {
                        if (o === car || o.stoppedAt !== st.key) continue;
                        const ost = o._gateStep;
                        if (!ost || ost.key !== st.key) continue;
                        if (!this.lanes.conflicts(t, st.a, st.b, ost.a, ost.b)) continue;
                        if (o.stopTime < car.stopTime || (o.stopTime === car.stopTime && o.id < car.id)) return false;
                    }
                } else {
                    // Gap acceptance against traffic on the priority road
                    for (const o of this.cars) {
                        if (o === car || !o.active || !o._gateStep) continue;
                        const ost = o._gateStep;
                        if (!ost || ost.key !== st.key || this._reserved(o, ost)) continue;
                        if ((this.plan.stopArms(t) >> ost.a) & 1) continue;
                        if (!this.lanes.conflicts(t, st.a, st.b, ost.a, ost.b)) continue;
                        if (o._gateDist < Math.max(18, o.speed * 4.5)) return false;
                    }
                }
            }
        }

        // Room for the whole car beyond the junction
        return this._roomAfter(car, i) >= car.length + MARGIN;
    }

    /** Free lane length after step i (minus cars inside it going the same way). */
    _roomAfter(car, i) {
        const st = car.route[i];
        if (i + 1 >= car.route.length) return 0;
        let room = this._gapFrom(car, i + 1, 0, LOOKAHEAD);
        const inside = this.junctions.get(st.key);
        if (inside) {
            for (const [o, mv] of inside) {
                if (o !== car && mv.b === st.b) room -= o.length + MARGIN;
            }
        }
        return room;
    }

    // ------------------------------------------------------------ following

    /**
     * Distance from `startDist` along the route (from the start of step j0)
     * to the rear of the nearest car ahead in our lane. The car itself is
     * excluded. Returns { gap, speed }.
     */
    _gapFrom(car, j0, sFrom, limit) {
        let travelled = -sFrom;
        for (let j = j0; j < car.route.length && travelled < limit; j++) {
            const st = car.route[j];
            const occ = this.occupancy.get(st.key);
            let best = Infinity;
            if (occ) {
                for (const o of occ) {
                    if (o === car || !o.route[0]) continue;
                    const os = o.route[0];
                    if (os.a !== st.a) continue;
                    if (j === j0 && o.s <= sFrom) continue;
                    const d = travelled + o.s - o.length / 2;
                    if (d < best) best = d;
                }
            }
            if (best < Infinity) return best;
            travelled += st.path.len;
        }
        return Infinity;
    }

    _leader(car) {
        const st = car.route[0];
        let best = { gap: Infinity, speed: 0 };
        let travelled = -car.s;
        for (let j = 0; j < car.route.length && travelled < LOOKAHEAD; j++) {
            const s = car.route[j];
            const occ = this.occupancy.get(s.key);
            if (occ) {
                for (const o of occ) {
                    if (o === car || !o.route[0]) continue;
                    if (o.route[0].a !== s.a) continue;
                    if (j === 0 && o.s <= car.s) continue;
                    const gap = travelled + o.s - o.length / 2 - car.length / 2;
                    if (gap < best.gap) best = { gap, speed: o.speed };
                }
            }
            if (best.gap < Infinity) return best;
            travelled += s.path.len;
        }
        void st;
        return best;
    }

    /** Player's car or other obstacles in front of us. */
    _obstacleGap(car) {
        let gap = Infinity;
        const fx = Math.sin(car.h), fz = Math.cos(car.h);
        for (const o of this.obstacles) {
            const dx = o.x - car.x, dz = o.z - car.z;
            const ahead = dx * fx + dz * fz;
            if (ahead <= 0 || ahead > 40) continue;
            if (Math.abs(dx * fz - dz * fx) > car.width / 2 + o.r + 0.5) continue;
            gap = Math.min(gap, ahead - car.length / 2 - o.r);
        }
        return gap;
    }

    // --------------------------------------------------------------- update

    update(dt, fx, fz) {
        const h = Math.min(dt, 0.1);
        const n = Math.max(1, Math.ceil(h / (1 / 30)));
        for (let k = 0; k < n; k++) this._tick(h / n, fx, fz);
    }

    _tick(dt, fx, fz) {
        this.time += dt;
        for (const car of [...this.cars]) {
            if (!car.active) {
                if (car.parked && Math.hypot(car.x - fx, car.z - fz) > this.radius * 1.3) this._despawn(car);
                continue;
            }
            if (car.controlled) continue;
            if (Math.hypot(car.x - fx, car.z - fz) > this.radius * 1.15) { this._despawn(car); continue; }
            this._drive(car, dt);
        }
        let active = this.cars.filter(c => c.active).length;
        for (let n = 0; active < this.count && n < 4; n++) if (this._spawn(fx, fz)) active++;
    }

    _drive(car, dt) {
        this._extend(car);
        const route = car.route;
        const st = route[0];
        const vmax = SPEED[st.tile.cls] ?? SPEED.local;
        let limit = vmax;

        // Curves: here and coming up
        let ahead = st.path.len - car.s;
        limit = Math.min(limit, Math.sqrt(LAT * st.path.minR));
        for (let j = 1; j < route.length && ahead < LOOKAHEAD; j++) {
            const vc = Math.sqrt(LAT * route[j].path.minR);
            limit = Math.min(limit, Math.sqrt(vc * vc + 2 * BRAKE * ahead));
            ahead += route[j].path.len;
        }

        // A light that changed after we reserved: give it back if we can stop
        {
            let d = st.path.len - car.s - car.length / 2;
            for (let j = 1; j < route.length && d < LOOKAHEAD; j++) {
                const t = route[j].tile;
                if (t.junction && t.control === 'signal' && this._reserved(car, route[j])) {
                    const sig = this.signal(t, this.axisOf(route[j].a));
                    if (sig.state !== 'green' && d > car.speed * car.speed / (2 * BRAKE) + 1) this._release(car, route[j].key);
                }
                d += route[j].path.len;
            }
        }

        // Next gate (junction or zebra) we don't hold yet
        car._gate = null;
        car._gateStep = null;
        let toEdge = st.path.len - car.s;
        for (let j = 1; j < route.length && toEdge < LOOKAHEAD; j++) {
            if (this.gated(route[j].tile) && !this._reserved(car, route[j])) {
                car._gate = j;
                car._gateStep = route[j];
                car._gateDist = toEdge - car.length / 2;
                break;
            }
            toEdge += route[j].path.len;
        }
        if (route.length < 2) {
            // Edge of the loaded world: stop at the end of the tile, then vanish
            const d = st.path.len - car.s - car.length / 2;
            limit = Math.min(limit, Math.sqrt(2 * BRAKE * Math.max(0, d - 0.3)));
            if (d < 0.5 && car.speed < 0.5) { this._despawn(car); return; }
        }
        if (car._gate != null) {
            const j = car._gate;
            const d = car._gateDist;                                   // front bumper to the junction edge
            // Full stop at a stop sign before anything else
            const t = route[j].tile;
            const stopSign = t.junction && (t.control === 'allway' || (t.control === 'priority' && (this.plan.stopArms(t) >> route[j].a) & 1));
            if (stopSign && car.stoppedAt !== route[j].key && d < 2.5 && car.speed < 0.3) {
                car.stoppedAt = route[j].key;
                car.stopTime = this.time;
            }
            // Lights: decide at the last moment; elsewhere claim the box early
            const near = t.junction && t.control === 'signal'
                ? d < car.speed * car.speed / (2 * BRAKE) + 4
                : d < Math.max(25, car.speed * car.speed / (2 * BRAKE) + 8);
            // Reservations are made in route order, one junction at a time
            if (near && j === this._firstUnreserved(car) && this._mayEnter(car, j, d)) {
                let res = this.junctions.get(route[j].key);
                if (!res) this.junctions.set(route[j].key, (res = new Map()));
                res.set(car, { a: route[j].a, b: route[j].b });
                car._gate = null;
                car._gateStep = null;
            } else {
                const stopFor = stopSign && car.stoppedAt !== route[j].key ? d : d - 0.3;
                limit = Math.min(limit, Math.sqrt(2 * BRAKE * Math.max(0, stopFor)));
                if (stopFor < 0.05) limit = 0;
            }
        }

        // Car ahead
        const lead = this._leader(car);
        if (lead.gap < Infinity) {
            const room = lead.gap - MARGIN;
            limit = Math.min(limit, Math.sqrt(Math.max(0, lead.speed * lead.speed + 2 * BRAKE * room)) * (room > 0 ? 1 : 0));
        }
        const og = this._obstacleGap(car);
        if (og < Infinity) limit = Math.min(limit, Math.sqrt(2 * BRAKE * Math.max(0, og - MARGIN)));

        // Accelerate / brake towards the limit
        if (limit > car.speed) car.speed = Math.min(limit, car.speed + ACCEL * dt);
        else car.speed = Math.max(limit, car.speed - BRAKE_MAX * dt, 0);

        car.s += car.speed * dt;
        while (car.s >= route[0].path.len && route.length > 1) {
            car.s -= route[0].path.len;
            const old = route.shift();
            this._vacate(car, old.tile);
            this._release(car, old.key);
            if (car.stoppedAt === old.key) car.stoppedAt = null;
            this._occupy(car, route[0].tile);
            if (this.gated(route[0].tile)) {
                this.stats.entries++;
                this.onEnter?.(car, route[0]);
            }
            this._extend(car);
        }
        if (route.length === 1) car.s = Math.min(car.s, route[0].path.len);
        this._pose(car);
        if (car.handle && this.renderer) this.renderer.move(car.handle, this._placement(car));
    }

    _firstUnreserved(car) {
        for (let j = 1; j < car.route.length; j++) {
            if (this.gated(car.route[j].tile) && !this._reserved(car, car.route[j])) return j;
        }
        return -1;
    }

    _pose(car) {
        const st = car.route[0];
        const c = this.centre(st.tile);
        const p = sample(st.path, car.s, this._p);
        car.x = c.x + p.x;
        car.z = c.z + p.z;
        car.h = p.h;
    }

    _placement(car) {
        return { id: car.model, x: car.x, y: this.roadY, z: car.z, rot: car.h, s: this.kit.scale.cars };
    }

    // ------------------------------------------------- player car interface

    get activeCount() { return this.cars.filter(c => c.active).length; }

    nearest(x, z) {
        let best = null, bd = Infinity;
        for (const c of this.cars) {
            if (!c.active) continue;
            const d = Math.hypot(c.x - x, c.z - z);
            if (d < bd) { bd = d; best = c; }
        }
        return best;
    }

    takeControl(car) {
        for (const st of car.route) this._release(car, st.key);
        if (car.route[0]) this._vacate(car, car.route[0].tile);
        car.route = [];
        car.controlled = true;
        car.active = false;
    }

    /** Player got out: the car stays parked where it was left until out of range. */
    release(car) {
        car.controlled = false;
        car.parked = true;
        car.speed = 0;
    }

    setPose(car, x, z, h) {
        car.x = x; car.z = z; car.h = h;
        if (car.handle && this.renderer) this.renderer.move(car.handle, this._placement(car));
    }

    /** Collision circles of the other cars, for the player's car. */
    forEachBody(fn) {
        for (const v of this.cars) {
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

    /** Is any car body near (x, z)? (pedestrians use this not to walk into cars) */
    bodyAt(x, z, pad = 0) {
        let hit = false;
        this.forEachBody((bx, bz, r) => { if (!hit && Math.hypot(bx - x, bz - z) < r + pad) hit = true; });
        return hit;
    }

    /** Cars inside / holding junction t on a movement that uses side d. */
    usesSide(t, d) {
        const inside = this.junctions.get(this.key(t));
        if (!inside) return false;
        for (const mv of inside.values()) if (mv.a === d || mv.b === d) return true;
        return false;
    }

    /**
     * Is a car waiting at the line of junction / zebra t for a movement over
     * arm d (d = -1: any)? People let it go first, so the two take turns.
     */
    waitingFor(t, d) {
        const k = this.key(t);
        for (const c of this.cars) {
            if (!c.active || !c._gateStep || c._gateStep.key !== k) continue;
            if (c._gateDist > 2.5 || c.speed > 0.5) continue;
            const st = c._gateStep;
            if (d === -1 || st.a === d || st.b === d) return true;
        }
        return false;
    }

    /** Is a car about to drive into junction t through arm d (moving, close)? */
    approaching(t, d, within = 20) {
        const k = this.key(t);
        for (const c of this.cars) {
            if (!c.active || !c._gateStep) continue;
            const st = c._gateStep;
            if (st.key !== k || st.a !== d) continue;
            if (c._gateDist < within && c.speed > 1) return true;
        }
        return false;
    }

    dispose() {
        for (const c of [...this.cars]) this._despawn(c);
    }
}
