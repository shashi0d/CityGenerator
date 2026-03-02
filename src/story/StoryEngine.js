/**
 * StoryEngine — Renderer-agnostic story state machine.
 *
 * Parses a Story JSON, manages node traversal, and emits events.
 * Renderers (3D, scroll) subscribe to events and handle presentation.
 * The engine never touches Three.js, the DOM, or any renderer directly.
 *
 * Event flow:
 *   engine.start()
 *     → 'story:start'
 *     → 'node:enter'  (for each node)
 *       → 'camera:update', 'character:action', 'overlay:show', etc.
 *     → 'node:exit'
 *   engine.advance() / engine.chooseBranch()
 *     → next 'node:enter' ...
 *   → 'story:complete'
 *
 * Usage:
 *   const engine = new StoryEngine(storyJSON);
 *   engine.on('node:enter', ({ node }) => { ... });
 *   engine.start();
 */

import {
    STORY_STATES,
    STORY_EVENTS,
    NODE_TYPES,
    validateStory,
} from './schema.js';

export class StoryEngine extends EventTarget {

    /**
     * @param {import('./schema.js').Story} story
     */
    constructor(story) {
        super();

        // Validate on load
        const { valid, errors } = validateStory(story);
        if (!valid) {
            console.error('StoryEngine: Invalid story schema:', errors);
            throw new Error(`Invalid story: ${errors.join(', ')}`);
        }

        this.story = story;

        // Build O(1) node lookup
        /** @type {Map<string, import('./schema.js').StoryNode>} */
        this.nodeMap = new Map(story.nodes.map(n => [n.id, n]));

        // Build adjacency: nodeId → [{ to, branch }]
        /** @type {Map<string, Array<{to: string, branch?: string}>>} */
        this.edgeMap = new Map();
        for (const edge of (story.edges || [])) {
            if (!this.edgeMap.has(edge.from)) this.edgeMap.set(edge.from, []);
            this.edgeMap.get(edge.from).push({ to: edge.to, branch: edge.branch });
        }

        this.state         = STORY_STATES.IDLE;
        this.currentNode   = null;
        this.previousNode  = null;
        this.history       = [];   // Stack of visited node IDs
        this._autoTimer    = null; // For auto-advance on timed nodes
    }

    // ─── Public API ───────────────────────────────────────────────────────────

    /** Start the story from the first node. */
    start() {
        if (this.state !== STORY_STATES.IDLE) {
            console.warn('StoryEngine: already started');
            return;
        }

        this._emit(STORY_EVENTS.STORY_START, { story: this.story });
        this._enterNode(this.story.nodes[0]);
    }

    /**
     * Advance to the next node (for linear nodes).
     * Call this when a timed node completes or user taps to continue.
     */
    advance() {
        if (!this.currentNode) return;
        if (this.state === STORY_STATES.COMPLETE) return;

        // If node has branches, must use chooseBranch()
        if (this.currentNode.branches?.length > 0) {
            console.warn('StoryEngine: node has branches — use chooseBranch(branchId)');
            return;
        }

        this._exitCurrentNode();
        const next = this._resolveNext(this.currentNode);
        if (next) {
            this._enterNode(next);
        } else {
            this._complete();
        }
    }

    /**
     * Choose a branch at a BRANCH or INTERACTIVE node.
     * @param {string} branchId
     */
    chooseBranch(branchId) {
        if (!this.currentNode?.branches) {
            console.warn('StoryEngine: current node has no branches');
            return;
        }

        const branch = this.currentNode.branches.find(b => b.id === branchId);
        if (!branch) {
            console.warn(`StoryEngine: branch "${branchId}" not found`);
            return;
        }

        this._emit(STORY_EVENTS.BRANCH_HIDE);
        this._exitCurrentNode();

        const next = this.nodeMap.get(branch.next);
        if (next) {
            this._enterNode(next);
        } else {
            this._complete();
        }
    }

    /** Pause story (stops auto-advance timer). */
    pause() {
        if (this.state !== STORY_STATES.PLAYING) return;
        this._clearAutoTimer();
        this.state = STORY_STATES.PAUSED;
        this._emit(STORY_EVENTS.STORY_PAUSE);
    }

    /** Resume story from pause. */
    resume() {
        if (this.state !== STORY_STATES.PAUSED) return;
        this.state = STORY_STATES.PLAYING;
        this._emit(STORY_EVENTS.STORY_RESUME);

        // Restart auto-advance if node had remaining duration
        if (this.currentNode?.duration && this._pausedTimeRemaining > 0) {
            this._startAutoTimer(this._pausedTimeRemaining);
        }
    }

    /**
     * Called by renderer when a ZOOM_TO_UI interaction is complete.
     * (e.g. user submitted the route scheduler form)
     */
    onUIComplete() {
        if (this.state !== STORY_STATES.WAITING) return;
        this._emit(STORY_EVENTS.UI_CLOSE, {
            uiComponent: this.currentNode?.uiComponent,
        });
        this.state = STORY_STATES.PLAYING;
        this.advance();
    }

    /** Go back to the previous node (for debugging / builder preview). */
    back() {
        if (this.history.length === 0) return;
        const prevId = this.history.pop();
        const prev   = this.nodeMap.get(prevId);
        if (!prev) return;
        this._clearAutoTimer();
        this._emit(STORY_EVENTS.NODE_EXIT, { node: this.currentNode });
        this.currentNode = null;
        this._enterNode(prev, true); // skipHistory = true
    }

    /**
     * Jump directly to a node by ID. Used by builder preview mode.
     * @param {string} nodeId
     */
    jumpTo(nodeId) {
        const node = this.nodeMap.get(nodeId);
        if (!node) {
            console.warn(`StoryEngine: node "${nodeId}" not found`);
            return;
        }
        this._clearAutoTimer();
        if (this.currentNode) {
            this._emit(STORY_EVENTS.NODE_EXIT, { node: this.currentNode });
        }
        this.state = STORY_STATES.PLAYING;
        this._enterNode(node, true);
    }

    /** Convenience: attach an event listener with cleaner syntax. */
    on(eventName, handler) {
        this.addEventListener(eventName, (e) => handler(e.detail));
        return this; // chainable
    }

    /** Remove a listener. */
    off(eventName, handler) {
        this.removeEventListener(eventName, handler);
        return this;
    }

    // ─── Private: Node Lifecycle ──────────────────────────────────────────────

    /**
     * @param {import('./schema.js').StoryNode} node
     * @param {boolean} skipHistory
     */
    _enterNode(node, skipHistory = false) {
        const previous = this.currentNode;

        if (!skipHistory && previous) {
            this.history.push(previous.id);
        }

        this.previousNode = previous;
        this.currentNode  = node;
        this.state        = STORY_STATES.PLAYING;

        // Emit transition out from previous node
        if (previous?.transition?.out) {
            this._emit(STORY_EVENTS.TRANSITION_OUT, { type: previous.transition.out });
        }

        // Emit transition in for this node
        if (node.transition?.in) {
            this._emit(STORY_EVENTS.TRANSITION_IN, { type: node.transition.in });
        }

        // Emit node enter (renderers do their setup here)
        this._emit(STORY_EVENTS.NODE_ENTER, { node, previousNode: previous });

        // Emit typed sub-events based on node type
        this._dispatchNodeEvents(node);

        // Auto-advance if node has a duration and no branches
        if (node.duration && !node.branches?.length) {
            this._startAutoTimer(node.duration);
        }

        // Nodes that require user action go into WAITING state
        if (node.type === NODE_TYPES.ZOOM_TO_UI ||
            node.type === NODE_TYPES.INTERACTIVE) {
            this._clearAutoTimer();
            this.state = STORY_STATES.WAITING;
        }
    }

    _exitCurrentNode() {
        if (!this.currentNode) return;
        this._clearAutoTimer();
        this._emit(STORY_EVENTS.NODE_EXIT, { node: this.currentNode });
    }

    /**
     * Dispatch fine-grained events based on node type.
     * Renderers only need to subscribe to what they care about.
     * @param {import('./schema.js').StoryNode} node
     */
    _dispatchNodeEvents(node) {

        // Camera update
        if (node.camera) {
            this._emit(STORY_EVENTS.CAMERA_UPDATE, { camera: node.camera });
        }

        // Character action
        if (node.character && node.action) {
            this._emit(STORY_EVENTS.CHARACTER_ACTION, {
                characterId: node.character,
                action:      node.action,
                path:        node.path   || [],
                speed:       node.speed  || 1.0,
            });
        }

        // Overlays — schedule each by triggerAt
        if (node.overlays?.length) {
            node.overlays.forEach(overlay => {
                setTimeout(() => {
                    // Only emit if still on same node
                    if (this.currentNode?.id === node.id) {
                        this._emit(STORY_EVENTS.OVERLAY_SHOW, overlay);
                        if (overlay.duration) {
                            setTimeout(() => {
                                if (this.currentNode?.id === node.id) {
                                    this._emit(STORY_EVENTS.OVERLAY_HIDE);
                                }
                            }, overlay.duration * 1000);
                        }
                    }
                }, (overlay.triggerAt || 0) * 1000);
            });
        }

        // Branch choices
        if (node.branches?.length) {
            this._emit(STORY_EVENTS.BRANCH_SHOW, { branches: node.branches });
        }

        // UI handoff (zoom into AV screen)
        if (node.type === NODE_TYPES.ZOOM_TO_UI) {
            this._emit(STORY_EVENTS.UI_OPEN, {
                uiComponent: node.uiComponent,
                screen:      node.screen,
                vehicle:     node.vehicle,
                zoomDuration: node.zoomDuration || 2,
            });
        }
    }

    // ─── Private: Graph Navigation ────────────────────────────────────────────

    /**
     * Resolve the next node from the edge map or inline `next` field.
     * @param {import('./schema.js').StoryNode} node
     * @returns {import('./schema.js').StoryNode | null}
     */
    _resolveNext(node) {
        // Try edge map first (builder-generated edges)
        const edges = this.edgeMap.get(node.id) || [];
        const linearEdge = edges.find(e => !e.branch);
        if (linearEdge) return this.nodeMap.get(linearEdge.to) || null;

        // Fallback: inline `next` field
        if (node.next) return this.nodeMap.get(node.next) || null;

        return null;
    }

    // ─── Private: Timer ───────────────────────────────────────────────────────

    _startAutoTimer(seconds) {
        this._clearAutoTimer();
        this._timerStart   = Date.now();
        this._timerSeconds = seconds;
        this._autoTimer = setTimeout(() => {
            if (this.state === STORY_STATES.PLAYING) {
                this.advance();
            }
        }, seconds * 1000);
    }

    _clearAutoTimer() {
        if (this._autoTimer) {
            clearTimeout(this._autoTimer);
            this._autoTimer = null;

            // Store remaining time for resume
            if (this._timerStart) {
                const elapsed = (Date.now() - this._timerStart) / 1000;
                this._pausedTimeRemaining = Math.max(0, this._timerSeconds - elapsed);
            }
        }
    }

    // ─── Private: Completion ──────────────────────────────────────────────────

    _complete() {
        this._clearAutoTimer();
        this.state = STORY_STATES.COMPLETE;
        this._emit(STORY_EVENTS.STORY_COMPLETE);
    }

    // ─── Private: Event Helper ────────────────────────────────────────────────

    _emit(eventName, detail = {}) {
        this.dispatchEvent(new CustomEvent(eventName, { detail, bubbles: false }));
    }

    // ─── Debug Helpers ────────────────────────────────────────────────────────

    /** Print current state to console (useful during development). */
    debug() {
        console.group('StoryEngine State');
        console.log('State:        ', this.state);
        console.log('Current node: ', this.currentNode?.id, '—', this.currentNode?.label);
        console.log('History:      ', this.history);
        console.log('Total nodes:  ', this.nodeMap.size);
        console.groupEnd();
    }

    /** Get a list of all nodes with their connection info (for builder). */
    getGraphData() {
        return {
            nodes: this.story.nodes.map(n => ({
                id:       n.id,
                type:     n.type,
                label:    n.label,
                branches: n.branches,
            })),
            edges: this.story.edges || [],
        };
    }
}
