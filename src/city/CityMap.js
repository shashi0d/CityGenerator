/**
 * CityMap — semantic overlay on top of the procedural city.
 *
 * After the RoadGraph is built, CityMap maps human-readable named locations
 * to real-world positions by reading intersection grid coordinates.
 *
 * For a 3×3 block grid, intersections are at gx ∈ [0..3], gz ∈ [0..3].
 * Locations are assigned to specific grid corners.
 */

/* ── Named location definitions ─────────────────────────────────────── */
export const LOCATION_DEFS = [
    { id: 'home',    name: "Sarah's Home",  emoji: '🏠', gx: 0, gz: 0, type: 'home'    },
    { id: 'pantry',  name: 'Smart Pantry',  emoji: '🛒', gx: 2, gz: 1, type: 'retail',  stopAction: 'pantry'    },
    { id: 'gym',     name: 'Urban Gym',     emoji: '💪', gx: 3, gz: 0, type: 'fitness', stopAction: 'wellness'  },
    { id: 'office',  name: 'Tech Campus',   emoji: '💼', gx: 3, gz: 3, type: 'work',    stopAction: 'job-coaching' },
    { id: 'school',  name: 'Lincoln School',emoji: '🏫', gx: 0, gz: 3, type: 'school',  stopAction: 'pickup-kids' },
    { id: 'cafe',    name: 'City Café',     emoji: '☕', gx: 2, gz: 2, type: 'cafe',    stopAction: 'video-conferencing' },
];

/* ── Kiosk definitions (interactive displays on city streets) ────────── */
export const KIOSK_DEFS = [
    {
        id: 'career_kiosk',
        label: 'Career Center',
        nearLocation: 'office',
        uiComponent: 'job-coaching',
        offsetX: 15, offsetZ: -10,
    },
    {
        id: 'wellness_kiosk',
        label: 'Wellness Hub',
        nearLocation: 'gym',
        uiComponent: 'video-conferencing',
        offsetX: -10, offsetZ: 15,
    },
    {
        id: 'school_kiosk',
        label: 'School Pickup',
        nearLocation: 'school',
        uiComponent: null,
        offsetX: 10, offsetZ: 10,
    },
    {
        id: 'pantry_kiosk',
        label: 'Smart Pantry',
        nearLocation: 'pantry',
        uiComponent: 'pantry',
        offsetX: -12, offsetZ: -12,
    },
];

/* ── CityMap class ───────────────────────────────────────────────────── */
export class CityMap {
    /**
     * @param {import('../logic/RoadGraph.js').RoadGraph} roadGraph
     */
    constructor(roadGraph) {
        /** @type {Record<string, LocationEntry>} */
        this.locations = {};
        this._roadGraph = roadGraph;

        LOCATION_DEFS.forEach(def => {
            const node = roadGraph.nodes.get(`${def.gx},${def.gz}`);
            if (!node) {
                console.warn(`[CityMap] No road node for location "${def.id}" at (${def.gx},${def.gz})`);
                return;
            }
            this.locations[def.id] = {
                ...def,
                x:      node.x,
                z:      node.z,
                nodeId: node.id,
            };
        });

        /* ── Kiosks get world positions offset from their anchor location ── */
        /** @type {KioskEntry[]} */
        this.kiosks = KIOSK_DEFS.map(k => {
            const loc = this.locations[k.nearLocation];
            if (!loc) return null;
            return {
                ...k,
                x: loc.x + (k.offsetX ?? 0),
                z: loc.z + (k.offsetZ ?? 0),
            };
        }).filter(Boolean);
    }

    /* ── Accessors ──────────────────────────────────────────────────── */

    /** @returns {LocationEntry | undefined} */
    location(id) { return this.locations[id]; }

    /** @returns {LocationEntry[]} */
    allLocations() { return Object.values(this.locations); }

    /** Locations that can be added to the route (all except home) */
    routeableLocations() {
        return this.allLocations().filter(l => l.id !== 'home');
    }

    /** Road-graph node ID for BFS pathfinding */
    nodeId(locationId) { return this.locations[locationId]?.nodeId ?? null; }

    /**
     * Position of the road lane just outside the home intersection — this is
     * where the AV pod parks while Sarah boards.
     * Returns the first waypoint of the eastbound edge leaving node "0,0".
     * @returns {{ x: number, z: number }}
     */
    avPickupPosition() {
        const edge = this._roadGraph.edges.find(
            e => e.from === '0,0' && e.direction === 'east'
        );
        if (edge?.waypoints?.[0]) return edge.waypoints[0];
        const home = this.locations['home'];
        return home ? { x: home.x + 25, z: home.z - 2.5 } : { x: 25, z: -2.5 };
    }
}

/**
 * @typedef {{ id:string, name:string, emoji:string, gx:number, gz:number,
 *             type:string, stopAction?:string, x:number, z:number, nodeId:string }} LocationEntry
 * @typedef {{ id:string, label:string, nearLocation:string, uiComponent:string|null,
 *             x:number, z:number }} KioskEntry
 */
