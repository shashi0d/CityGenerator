/**
 * Story Schema — Constants, Type Definitions, Validator
 *
 * This is the contract between:
 *   - Story Builder  (/builder)  → produces story JSON
 *   - 3D Renderer    (/3d)       → consumes story JSON
 *   - Scroll Renderer (/web)     → consumes story JSON
 *
 * Both renderers interpret the same data differently.
 * The schema never specifies HOW to render — only WHAT the story contains.
 */

// ─── Node Types ───────────────────────────────────────────────────────────────
// Every node in the story graph has one of these types.

export const NODE_TYPES = {
    SCENE_OPEN:      'SCENE_OPEN',      // Opens a scene — sets atmosphere, camera, city state
    CHARACTER_MOVE:  'CHARACTER_MOVE',  // Character follows a path, camera follows character
    VEHICLE_ENTER:   'VEHICLE_ENTER',   // Character boards a vehicle, cinematic camera sequence
    ZOOM_TO_UI:      'ZOOM_TO_UI',      // Camera zooms into AV screen → replaced by HTML UI
    INTERACTIVE:     'INTERACTIVE',     // Story pauses, user picks a branch or triggers action
    BRANCH:          'BRANCH',          // Story splits into multiple paths (user choice)
    WAIT:            'WAIT',            // Hold for N seconds or until user triggers advance
    SCENE_END:       'SCENE_END',       // Closing sequence — camera pulls back, fade out
};

// ─── Camera Types ─────────────────────────────────────────────────────────────

export const CAMERA_TYPES = {
    AERIAL:         'aerial',         // High altitude, looking down, optional orbit
    CHASE:          'chase',          // Follows a character at street level (third-person)
    CINEMATIC:      'cinematic',      // Scripted keyframe sequence
    LOCKED:         'locked',         // Fixed position, no movement
    INTERIOR:       'interior',       // Inside a vehicle, slight sway
    PULL_BACK:      'pull_back',      // Reverse zoom — pulls away from subject to aerial
    ZOOM_TO_TARGET: 'zoom_to_target', // Zooms toward a specific 3D element (AV screen)
};

// ─── Transition Types ─────────────────────────────────────────────────────────

export const TRANSITION_TYPES = {
    CUT:       'cut',       // Instant — no animation
    FADE:      'fade',      // Fade to black, then fade in
    DISSOLVE:  'dissolve',  // Cross-fade between two scenes
    FREEZE:    'freeze',    // Scene pauses on last frame
    ZOOM_IN:   'zoom_in',   // Camera pushes toward target (into AV screen)
    ZOOM_OUT:  'zoom_out',  // Camera pulls away from target (out of AV screen)
};

// ─── Character Actions ────────────────────────────────────────────────────────

export const CHARACTER_ACTIONS = {
    IDLE:          'idle',          // Standing still
    WALK:          'walk',          // Walking along a path
    RUN:           'run',           // Running along a path
    ENTER_VEHICLE: 'enter_vehicle', // Boarding animation toward vehicle
    SIT:           'sit',           // Seated inside vehicle
    INTERACT:      'interact',      // Reaching toward a screen/object
};

// ─── UI Components ────────────────────────────────────────────────────────────
// IDs for HTML interfaces that replace 3D screens on zoom

export const UI_COMPONENTS = {
    ROUTE_SCHEDULER:    'route-scheduler',
    VIDEO_CONFERENCING: 'video-conferencing',
    JOB_COACHING:       'job-coaching',
};

// ─── Screen Wall Positions (inside AV Pod) ────────────────────────────────────

export const SCREEN_WALLS = {
    FRONT: 'front',
    LEFT:  'left',
    RIGHT: 'right',
    REAR:  'rear',
    FLOOR: 'floor',
    CEIL:  'ceil',
};

// ─── Story States ─────────────────────────────────────────────────────────────

export const STORY_STATES = {
    IDLE:     'idle',     // Not started
    PLAYING:  'playing',  // Actively running a node
    PAUSED:   'paused',   // User paused or interactive break
    WAITING:  'waiting',  // Waiting for user action (branch pick, UI complete)
    COMPLETE: 'complete', // Story finished
};

// ─── Events emitted by StoryEngine ───────────────────────────────────────────
// Renderers subscribe to these. Engine never calls renderer directly.

export const STORY_EVENTS = {
    // Story lifecycle
    STORY_START:    'story:start',    // { story }
    STORY_PAUSE:    'story:pause',    // {}
    STORY_RESUME:   'story:resume',   // {}
    STORY_COMPLETE: 'story:complete', // {}

    // Node lifecycle
    NODE_ENTER: 'node:enter', // { node, previousNode }
    NODE_EXIT:  'node:exit',  // { node }

    // Camera
    CAMERA_UPDATE: 'camera:update', // { camera: CameraConfig }

    // Character
    CHARACTER_ACTION: 'character:action', // { characterId, action, path, speed }

    // Overlays (text labels floating in scene / web section text)
    OVERLAY_SHOW: 'overlay:show', // { text, duration, position, style }
    OVERLAY_HIDE: 'overlay:hide', // {}

    // Branch (user must choose)
    BRANCH_SHOW: 'branch:show', // { branches: [{ id, label }] }
    BRANCH_HIDE: 'branch:hide', // {}

    // UI handoff (zoom into AV screen → real HTML)
    UI_OPEN:  'ui:open',  // { uiComponent, screen }
    UI_CLOSE: 'ui:close', // { uiComponent }

    // Transitions
    TRANSITION_IN:  'transition:in',  // { type }
    TRANSITION_OUT: 'transition:out', // { type }
};

// ─── JSDoc Type Definitions ───────────────────────────────────────────────────

/**
 * @typedef {Object} Vector3
 * @property {number} x
 * @property {number} y
 * @property {number} z
 */

/**
 * @typedef {Object} PathPoint
 * @property {number} x
 * @property {number} z
 * @property {string} [label]         - Location name (shown as overlay)
 * @property {number} [pauseDuration] - Seconds to pause at this point
 */

/**
 * @typedef {Object} CameraKeyframe
 * @property {Vector3}        [position]
 * @property {Vector3|string} [target]   - Vector3 or element ID to look at
 * @property {number}         [fov]
 * @property {number}         [duration] - Seconds to reach this keyframe
 * @property {string}         [ease]     - Easing function name
 */

/**
 * @typedef {Object} CameraConfig
 * @property {string}           type
 * @property {Vector3}          [position]
 * @property {Vector3|string}   [target]        - Vector3 or element/character ID
 * @property {number}           [fov]
 * @property {boolean}          [orbit]
 * @property {number}           [orbitSpeed]
 * @property {number}           [distance]      - For chase cam: distance behind target
 * @property {number}           [height]        - For chase cam: height above target
 * @property {CameraKeyframe[]} [sequence]      - For cinematic cam: keyframe list
 */

/**
 * @typedef {Object} Overlay
 * @property {string} text
 * @property {number} triggerAt     - Seconds from node start
 * @property {number} duration      - Seconds to display
 * @property {string} [position]    - 'top' | 'center' | 'bottom'
 * @property {string} [style]       - 'title' | 'subtitle' | 'caption'
 */

/**
 * @typedef {Object} Branch
 * @property {string} id
 * @property {string} label
 * @property {string} next          - Node ID to go to
 * @property {string} [icon]        - Optional icon name
 * @property {string} [description] - Longer description shown in web mode
 */

/**
 * @typedef {Object} AVScreen
 * @property {string} id
 * @property {string} uiComponent   - From UI_COMPONENTS
 * @property {string} wall          - From SCREEN_WALLS
 * @property {string} [label]       - Display name on the screen
 */

/**
 * @typedef {Object} AVVehicle
 * @property {string}    id
 * @property {string}    type       - 'procedural'
 * @property {string}    variant    - 'capsule' | 'box'
 * @property {Vector3}   [position]
 * @property {AVScreen[]} screens
 */

/**
 * @typedef {Object} StoryCharacter
 * @property {string} id
 * @property {string} label
 * @property {string} model         - Asset ID from AssetManager ('character')
 * @property {Vector3} [startPosition]
 */

/**
 * @typedef {Object} StoryNode
 * @property {string}        id
 * @property {string}        type          - From NODE_TYPES
 * @property {string}        label
 * @property {number}        [duration]    - Seconds, null = wait for trigger
 * @property {string}        [next]        - Node ID, null = end
 * @property {Branch[]}      [branches]
 * @property {CameraConfig}  [camera]
 * @property {Overlay[]}     [overlays]
 * @property {string}        [character]   - Character ID
 * @property {string}        [action]      - From CHARACTER_ACTIONS
 * @property {PathPoint[]}   [path]        - For CHARACTER_MOVE
 * @property {string}        [vehicle]     - Vehicle ID
 * @property {string}        [screen]      - AVScreen ID (for ZOOM_TO_UI)
 * @property {string}        [uiComponent] - From UI_COMPONENTS (for ZOOM_TO_UI)
 * @property {number}        [zoomDuration]
 * @property {string}        [resumeOn]    - 'submit' | 'close' | 'timer' | 'advance'
 * @property {{ in: string, out: string }} [transition]
 */

/**
 * @typedef {Object} StoryEdge
 * @property {string} from
 * @property {string} to
 * @property {string} [branch]     - Branch ID if this edge is a branch path
 * @property {string} [label]
 */

/**
 * @typedef {Object} Story
 * @property {{ id, title, version, author, createdAt, modes }} meta
 * @property {{ characters: StoryCharacter[], vehicles: AVVehicle[] }}  assets
 * @property {StoryNode[]} nodes
 * @property {StoryEdge[]} edges
 */

// ─── Validator ────────────────────────────────────────────────────────────────

/**
 * Validates a story object against the schema.
 * Returns { valid: boolean, errors: string[] }
 *
 * @param {Story} story
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateStory(story) {
    const errors = [];

    if (!story) { errors.push('Story is null or undefined'); return { valid: false, errors }; }

    // Meta
    if (!story.meta?.id)    errors.push('meta.id is required');
    if (!story.meta?.title) errors.push('meta.title is required');

    // Nodes
    if (!Array.isArray(story.nodes) || story.nodes.length === 0) {
        errors.push('story.nodes must be a non-empty array');
        return { valid: false, errors };
    }

    const nodeIds = new Set(story.nodes.map(n => n.id));

    story.nodes.forEach((node, i) => {
        const prefix = `nodes[${i}] (${node.id || '?'})`;

        if (!node.id)   errors.push(`${prefix}: id is required`);
        if (!node.type) errors.push(`${prefix}: type is required`);
        if (node.type && !Object.values(NODE_TYPES).includes(node.type)) {
            errors.push(`${prefix}: unknown type "${node.type}"`);
        }
        if (node.next && !nodeIds.has(node.next)) {
            errors.push(`${prefix}: next references unknown node "${node.next}"`);
        }
        if (node.branches) {
            node.branches.forEach(b => {
                if (!nodeIds.has(b.next)) {
                    errors.push(`${prefix}: branch "${b.id}" references unknown node "${b.next}"`);
                }
            });
        }
        if (node.type === NODE_TYPES.ZOOM_TO_UI && !node.uiComponent) {
            errors.push(`${prefix}: ZOOM_TO_UI requires uiComponent`);
        }
    });

    // Assets
    if (story.assets?.characters) {
        story.assets.characters.forEach((c, i) => {
            if (!c.id)    errors.push(`assets.characters[${i}]: id is required`);
            if (!c.model) errors.push(`assets.characters[${i}]: model is required`);
        });
    }

    return { valid: errors.length === 0, errors };
}

/**
 * Creates a minimal valid empty story scaffold.
 * Used by the Story Builder when creating a new story.
 *
 * @param {string} id
 * @param {string} title
 * @returns {Story}
 */
export function createEmptyStory(id, title) {
    return {
        meta: {
            id,
            title,
            version: '1.0',
            author: '',
            createdAt: new Date().toISOString(),
            modes: ['3d', 'web'],
        },
        assets: {
            characters: [],
            vehicles: [],
        },
        nodes: [
            {
                id: 'start',
                type: NODE_TYPES.SCENE_OPEN,
                label: 'Opening Scene',
                duration: 5,
                next: null,
                transition: { in: 'fade', out: 'dissolve' },
                camera: {
                    type: CAMERA_TYPES.AERIAL,
                    position: { x: 0, y: 200, z: 0 },
                    target:   { x: 0, y: 0,   z: 0 },
                    fov: 60,
                    orbit: true,
                    orbitSpeed: 0.05,
                },
                overlays: [],
            },
        ],
        edges: [],
    };
}
