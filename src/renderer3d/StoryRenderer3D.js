/**
 * StoryRenderer3D — bridges StoryEngine events to a Three.js scene.
 *
 * Responsibilities:
 *  • Owns the Three.js renderer, scene, camera
 *  • Loads the city (full FBX pipeline → procedural fallback on error)
 *  • Builds story assets: AV pod, character placeholders → FBX characters
 *  • Subscribes to all StoryEngine events and translates them to 3D
 *  • Fires callbacks into the React layer for HTML overlays / UI
 *
 * Driving story flow (handled here, not in story JSON):
 *  • After route selection → startRoute(locationIds)
 *  • Per-stop: onArriveStop callback → React shows arrival popup
 *  • At school stop → spawn 2 kids, animate them boarding
 *  • Route complete → engine.onUIComplete() → n6-end
 */

import * as THREE from 'three';
import { StoryEngine } from '../story/StoryEngine.js';
import { STORY_EVENTS } from '../story/schema.js';
import { CameraController } from './CameraController.js';
import { CharacterController3D } from './CharacterController3D.js';

/* Lazy-imported so failure doesn't break the renderer */
let AssetManager, CityGenerator, CityRenderer, RoadGraph, CityMap, AVController, KioskSystem;

export class StoryRenderer3D {

    /**
     * @param {HTMLCanvasElement} canvas
     * @param {object} callbacks
     * @param {Function} [callbacks.onLoading]       (message: string) => void
     * @param {Function} [callbacks.onReady]         () => void
     * @param {Function} [callbacks.onNodeChange]    (node) => void
     * @param {Function} [callbacks.onOverlay]       (overlay) => void
     * @param {Function} [callbacks.onOverlayHide]   () => void
     * @param {Function} [callbacks.onUIOpen]        (detail) => void
     * @param {Function} [callbacks.onUIClose]       () => void
     * @param {Function} [callbacks.onBranches]      (branches) => void
     * @param {Function} [callbacks.onBranchHide]    () => void
     * @param {Function} [callbacks.onTransitionIn]  (type: string) => void
     * @param {Function} [callbacks.onTransitionOut] (type: string) => void
     * @param {Function} [callbacks.onStoryEnd]      () => void
     * @param {Function} [callbacks.onArriveStop]    ({ locationId, location }) => void
     * @param {Function} [callbacks.onDepartStop]    ({ locationId }) => void
     * @param {Function} [callbacks.onRouteComplete] () => void
     */
    constructor(canvas, callbacks = {}) {
        this.canvas = canvas;
        this.cb = callbacks;

        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.camCtrl = null;
        this.charCtrl = null;
        this.engine = null;
        this._avPod = null;
        this._avPos = new THREE.Vector3(20, 0, 10);

        this._raf = null;
        this._lastTime = 0;
        this._elapsed = 0;
        this._disposed = false;
        this._ro = null;

        /* Navigation + AV */
        this._roadGraph = null;
        this._cityMap = null;
        this._avCtrl = null;
        this._kioskSystem = null;
        this._assetManager = null;

        /* Boarding path computed after city loads */
        this._boardingPath = null;
        this._sarahStart = null;

        /* City root group — all world geometry lives here so interior mode can hide it */
        this._cityRoot = null;

        /* AV pod mesh refs for interior mode toggling */
        this._avBodyMesh = null;
        this._avStripeMesh = null;

        /* Named HUD panel meshes — used by hitTest for raycasting */
        this._hudMeshes = [];
    }

    /* ─────────────────────────────────────────────────────────────────────
       Async init
    ───────────────────────────────────────────────────────────────────── */

    async init(story) {
        this._setupScene();
        this._setupLights();
        this._setupRenderer();

        /* ── AV pod from story assets ─────────────────────────────────── */
        const avAsset = story.assets?.vehicles?.find(v => v.id === 'av-pod');
        this._buildAVPod(this._avPos, avAsset?.screens ?? []);

        /* ── Load city + nav graph ────────────────────────────────────── */
        this.cb.onLoading?.('Loading city…');
        try {
            const mods = await import('../core/AssetManager.js');
            AssetManager = mods.AssetManager;
            const g = await import('../logic/CityGenerator.js');
            CityGenerator = g.CityGenerator;
            const r = await import('../core/CityRenderer.js');
            CityRenderer = r.CityRenderer;
            const rg = await import('../logic/RoadGraph.js');
            RoadGraph = rg.RoadGraph;
            const cm = await import('../city/CityMap.js');
            CityMap = cm.CityMap;
            const av = await import('./AVController.js');
            AVController = av.AVController;
            const ks = await import('./KioskSystem.js');
            KioskSystem = ks.KioskSystem;

            const am = new AssetManager();
            await am.loadManifest();
            await am.loadAllModels();
            this._assetManager = am;

            const gen = new CityGenerator(am);
            const items = gen.generate();
            const ren = new CityRenderer(this._cityRoot, am);
            ren.renderItems(items);

            /* Navigation */
            const roadGraph = new RoadGraph();
            roadGraph.buildFromGenerator(gen);
            this._roadGraph = roadGraph;
            this._cityMap = new CityMap(roadGraph);

            /* Kiosks */
            this._kioskSystem = new KioskSystem(this._cityRoot, this._cityMap);
            this._kioskSystem.build();

            /* Move AV to real pickup position */
            const pickup = this._cityMap.avPickupPosition();
            this._avPos.set(pickup.x, 0, pickup.z);
            if (this._avPod) this._avPod.position.copy(this._avPos);

            /* AV controller */
            if (this._avPod) {
                this._avCtrl = new AVController(this._avPod, this._roadGraph, this._cityMap, items);
            }

            /* Compute Sarah's boarding path — she starts nearby, walks to pod */
            this._sarahStart = { x: pickup.x + 4, y: 0, z: pickup.z + 10 };
            this._boardingPath = [
                { x: this._sarahStart.x, z: this._sarahStart.z },
                { x: pickup.x, z: pickup.z },
            ];

            /* Spawn Sarah at computed start using FBX model */
            this.charCtrl.getOrCreate('sarah', this._sarahStart, this._assetManager);

        } catch (err) {
            console.warn('[StoryRenderer3D] City load failed; using minimal scene:', err.message);
            this._buildMinimalCity();

            /* Fallback boarding path relative to default AV position */
            this._sarahStart = { x: this._avPos.x + 4, y: 0, z: this._avPos.z + 10 };
            this._boardingPath = [
                { x: this._sarahStart.x, z: this._sarahStart.z },
                { x: this._avPos.x, z: this._avPos.z },
            ];
            this.charCtrl.getOrCreate('sarah', this._sarahStart, null);
        }

        /* ── Story engine ─────────────────────────────────────────────── */
        this.cb.onLoading?.('Preparing story…');
        this.engine = new StoryEngine(story);
        this._bindEvents();

        /* ── Snap camera to low cinematic near AV for story start ───────
           This avoids lerping from aerial height 130 when n1 fires.
           Position: 20 units left, 6 high, 15 behind the AV pod.      */
        const av = this._avPos;
        this.camCtrl.snap(
            { x: av.x - 20, y: 6, z: av.z + 15 },
            { x: av.x, y: 1, z: av.z },
            55,
        );

        /* ── Resize observer ──────────────────────────────────────────── */
        const container = this.canvas.parentElement;
        if (container) {
            this._ro = new ResizeObserver(() => this._onResize());
            this._ro.observe(container);
        }

        this._loop(0);
        this.cb.onReady?.();
        return this;
    }

    /* ─────────────────────────────────────────────────────────────────────
       Story engine → 3D bridge
    ───────────────────────────────────────────────────────────────────── */

    _bindEvents() {
        const e = this.engine;
        const cb = this.cb;

        e.on(STORY_EVENTS.NODE_ENTER, ({ node }) => {
            cb.onNodeChange?.(node);
            this._applyNodeCamera(node);
        });

        e.on(STORY_EVENTS.CAMERA_UPDATE, ({ camera }) => {
            this._applyCameraConfig(camera);
        });

        e.on(STORY_EVENTS.CHARACTER_ACTION, ({ characterId, action, path, speed }) => {
            const mesh = this.charCtrl.getOrCreate(characterId);

            if (action === 'walk' || action === 'run') {
                /* Use computed boarding path when story node has no path */
                const usePath = (characterId === 'sarah' && (!path || path.length === 0))
                    ? this._boardingPath
                    : path;
                if (usePath?.length > 0) {
                    /* When sarah reaches the AV, hide her and signal boarding complete */
                    const onComplete = (characterId === 'sarah')
                        ? () => {
                            const sarahMesh = this.charCtrl.get('sarah');
                            if (sarahMesh) sarahMesh.visible = false;
                            this.cb.onBoardingComplete?.();
                        }
                        : null;
                    this.charCtrl.walkPath(characterId, usePath, action === 'run' ? 6 : 3.5, onComplete);
                }
            } else if (action === 'idle') {
                this.charCtrl.idle(characterId);
            } else if (action === 'sit') {
                this.charCtrl.sit(characterId);
            } else if (action === 'enter_vehicle' && this._avPod) {
                const podPos = this._avPos;
                this.charCtrl.walkPath(
                    characterId,
                    [{ x: mesh.position.x, z: mesh.position.z }, { x: podPos.x, z: podPos.z }],
                    4,
                );
            }
        });

        e.on(STORY_EVENTS.OVERLAY_SHOW, (overlay) => { cb.onOverlay?.(overlay); });
        e.on(STORY_EVENTS.OVERLAY_HIDE, () => { cb.onOverlayHide?.(); });

        e.on(STORY_EVENTS.BRANCH_SHOW, ({ branches }) => { cb.onBranches?.(branches); });
        e.on(STORY_EVENTS.BRANCH_HIDE, () => { cb.onBranchHide?.(); });

        e.on(STORY_EVENTS.UI_OPEN, (detail) => {
            const extra = detail.uiComponent === 'route-scheduler'
                ? { locations: this._cityMap?.routeableLocations() ?? [] }
                : {};
            /* Zoom camera to the relevant screen before showing UI */
            this._zoomToScreen(detail.screen);
            cb.onUIOpen?.({ ...detail, ...extra });
        });

        e.on(STORY_EVENTS.UI_CLOSE, () => { cb.onUIClose?.(); });

        e.on(STORY_EVENTS.TRANSITION_IN, ({ type }) => { cb.onTransitionIn?.(type); });
        e.on(STORY_EVENTS.TRANSITION_OUT, ({ type }) => { cb.onTransitionOut?.(type); });

        e.on(STORY_EVENTS.STORY_COMPLETE, () => { cb.onStoryEnd?.(); });
    }

    /* ─────────────────────────────────────────────────────────────────────
       Camera helpers
    ───────────────────────────────────────────────────────────────────── */

    _applyNodeCamera(node) {
        if (node.camera) {
            this._applyCameraConfig(node.camera, node);
            return;
        }
        switch (node.type) {
            case 'VEHICLE_ENTER': {
                const sarah = this.charCtrl.get('sarah');
                if (sarah) this.camCtrl.chase(sarah, { distance: 12, height: 6 });
                break;
            }
            case 'INTERACTIVE':
            case 'BRANCH':
            case 'WAIT':
                break;
            default:
                break;
        }
    }

    _applyCameraConfig(cam, node) {
        const cc = this.camCtrl;
        switch (cam.type) {
            case 'aerial':
                cc.aerial({
                    orbit: cam.orbit === true,
                    orbitSpeed: cam.orbitSpeed ?? 0.015,
                    distance: cam.distance ?? 160,
                    height: cam.height ?? 130,
                    fov: cam.fov ?? 52,
                    orbitCenter: this._avPos,
                });
                break;

            case 'chase': {
                /* If target is av-pod, chase the pod mesh; otherwise chase the character */
                const target = cam.target === 'av-pod'
                    ? this._avPod
                    : (this.charCtrl.get(node?.character ?? 'sarah')
                        ?? this.charCtrl.getOrCreate(node?.character ?? 'sarah'));
                if (target) cc.chase(target, {
                    distance: cam.distance ?? 15,
                    height: cam.height ?? 7,
                    fov: cam.fov ?? 62,
                });
                break;
            }

            case 'cinematic':
                if (cam.position && cam.target) {
                    const tgt = typeof cam.target === 'string'
                        ? (cam.target === 'av-pod' ? this._avPos : this._avPos)
                        : cam.target;
                    cc.cinematic(cam.position, tgt, { fov: cam.fov ?? 55 });
                } else {
                    cc.cinematic(
                        { x: this._avPos.x - 20, y: 6, z: this._avPos.z + 15 },
                        { x: this._avPos.x, y: 1, z: this._avPos.z },
                        { fov: cam.fov ?? 55 },
                    );
                }
                break;

            case 'interior':
                cc.interior(this._avPos, { fov: cam.fov ?? 80 });
                break;

            case 'interior_follow':
                if (this._avPod) cc.interiorFollow(this._avPod, { fov: cam.fov ?? 80 });
                break;

            case 'pull_back':
                cc.pullBack();
                break;

            case 'zoom_to_target': {
                const screen = this._avPod?.getObjectByName('avScreen');
                const pos = screen
                    ? screen.getWorldPosition(new THREE.Vector3())
                    : this._avPos.clone().add(new THREE.Vector3(0, 1.8, -1.5));
                cc.zoomToTarget(pos, { fov: cam.fov ?? 32 });
                break;
            }

            case 'locked':
                if (cam.position && cam.target) {
                    cc.locked(cam.position, cam.target, { fov: cam.fov });
                }
                break;

            default:
                break;
        }
    }

    /** Zoom camera to the AV screen specified by screen ID */
    _zoomToScreen(screenId) {
        if (!this._avPod) return;
        const screenMesh = screenId
            ? this._avPod.getObjectByName(`avScreen-${screenId}`)
            : this._avPod.getObjectByName('avScreen');
        const target = screenMesh ?? this._avPod.getObjectByName('avScreen');
        if (!target) return;
        const wp = target.getWorldPosition(new THREE.Vector3());
        this.camCtrl.zoomToTarget(wp, { fov: 32 });
    }

    /* ─────────────────────────────────────────────────────────────────────
       Public playback controls (called from React page)
    ───────────────────────────────────────────────────────────────────── */

    start() { this.engine?.start(); }
    advance() { this.engine?.advance(); }
    chooseBranch(id) { this.engine?.chooseBranch(id); }
    onUIComplete() { this.engine?.onUIComplete(); }
    pause() { this.engine?.pause(); }
    resume() { this.engine?.resume(); }

    /**
     * Start the AV driving a user-selected route.
     * Switches camera to chase the pod, fires per-stop React callbacks,
     * spawns kids at school, and ends the story when route is done.
     * @param {string[]} locationIds
     */
    startRoute(locationIds) {
        if (!this._avCtrl) {
            console.warn('[StoryRenderer3D] startRoute: AVController not ready');
            /* Still advance story so it doesn't freeze */
            this.engine?.onUIComplete();
            return;
        }

        this._kioskSystem?.resetTriggers();

        /* Snap camera back to interior seat position (avoids lerp drift from
           the HUD-zoom position), then lock to pod for the drive */
        if (this._avPod) {
            /* Compute initial world positions using pod's current transform */
            const camL = new THREE.Vector3(0, 1.70, 0.60);
            const lookL = new THREE.Vector3(0, 1.50, -2.50);
            this._avPod.localToWorld(camL);
            this._avPod.localToWorld(lookL);
            this.camCtrl.snap(camL, lookL, 80);
            this.camCtrl.interiorFollow(this._avPod, { fov: 80 });
        }

        /* Parent Sarah inside the AV pod so she rides along with it */
        const sarahMesh = this.charCtrl.get('sarah');
        if (sarahMesh && this._avPod) {
            this.charCtrl.sit('sarah');          // pose her legs in seated position
            if (sarahMesh.parent) sarahMesh.parent.remove(sarahMesh);
            this._avPod.add(sarahMesh);
            /* Seat position in AV local space — y=-0.32 offsets root down so
               the bent-leg pose lands the hips on the seat cushion (y≈0.68 pod-local) */
            sarahMesh.position.set(0.4, -0.32, 0.30);
            sarahMesh.rotation.set(0, Math.PI, 0);
            sarahMesh.visible = true;
        }

        this._avCtrl.driveRoute(locationIds, {
            onDepartStop: (id) => {
                this.cb.onDepartStop?.({ locationId: id });
            },

            onArriveStop: (id) => {
                const loc = this._cityMap?.location(id);
                this._avCtrl.pause();

                /* School stop — spawn kids and animate them boarding */
                if (id === 'school') {
                    this._spawnKids();
                    /* Resume after kids "board" (3 s) */
                    setTimeout(() => this._avCtrl.resume(), 3000);
                }

                this.cb.onArriveStop?.({ locationId: id, location: loc });
            },

            onComplete: () => {
                this.cb.onRouteComplete?.();
                /* Advance story engine from n5-driving to n6-end */
                this.engine?.onUIComplete();
            },
        });
    }

    /**
     * Resume AV after user dismisses arrival popup.
     */
    resumeFromStop() {
        this._avCtrl?.resume();
    }

    /**
     * Switch the scene to interior-of-AV view.
     * Called from ThreeDPage during the boarding fade transition (while screen is black).
     * • Hides city world (ground, buildings, roads)
     * • Hides characters (Sarah is now inside)
     * • Makes AV body render from inside (BackSide) for visible interior walls
     * • Removes exterior accent stripe (causes pillar artefact from inside)
     * • Snaps camera instantly inside the pod — no lerp visible during fade
     */
    enterInteriorMode() {
        /* City stays visible — we see the world through the transparent pod walls */

        /* Hide Sarah (she's inside the pod now) */
        this.charCtrl.characters.forEach(mesh => { mesh.visible = false; });

        /* AV body → DoubleSide semi-transparent glass so interior walls and
           exterior city are both visible simultaneously                       */
        if (this._avBodyMesh) {
            const m = this._avBodyMesh.material;
            m.side = THREE.DoubleSide;
            m.transparent = true;
            m.opacity = 0.28;     // glass-like; exterior bleeds through
            m.needsUpdate = true;
        }

        /* Hide accent stripe — causes visual rib artefact from inside the capsule */
        if (this._avStripeMesh) this._avStripeMesh.visible = false;

        /* Tighten near plane so the capsule walls never clip the camera view */
        this.camera.near = 0.05;
        this.camera.updateProjectionMatrix();

        /* Snap camera instantly to interior seat position (during fade blackout) */
        const av = this._avPos;
        this.camCtrl.snap(
            { x: av.x, y: av.y + 1.7, z: av.z + 0.6 },
            { x: av.x, y: av.y + 1.5, z: av.z - 2.5 },
            80,
        );
        /* Activate interior mode — enables Y-axis drag-to-look once n3 starts */
        this.camCtrl.interior(av, { fov: 80 });
    }

    /**
     * Forward pointer-drag look delta to camera when in interior mode.
     * @param {number} dx  horizontal pixels
     * @param {number} dy  vertical pixels
     */
    applyLookDelta(dx, dy) {
        this.camCtrl?.applyLookDelta(dx, dy);
    }

    /**
     * Raycast from a canvas client coordinate against the interactive HUD panels.
     * Returns the first-hit mesh name, or null if nothing was hit.
     * @param {number} clientX
     * @param {number} clientY
     * @returns {string|null}
     */
    hitTest(clientX, clientY) {
        if (!this._hudMeshes.length) return null;
        const rect = this.canvas.getBoundingClientRect();
        const ndc = new THREE.Vector2(
            ((clientX - rect.left) / rect.width) * 2 - 1,
            -((clientY - rect.top) / rect.height) * 2 + 1,
        );
        const ray = new THREE.Raycaster();
        ray.setFromCamera(ndc, this.camera);
        const hits = ray.intersectObjects(this._hudMeshes, false);
        return hits.length > 0 ? hits[0].object.name : null;
    }

    /**
     * Zoom camera to a named screen (called when user opens video/LMS).
     * @param {'screen-route'|'screen-video'|'screen-jobs'} screenId
     */
    zoomToScreenById(screenId) {
        this._zoomToScreen(screenId);
    }

    /**
     * Zoom camera toward the front ride HUD panel (avHUD-ride), then fire onDone.
     * Called by React "Start Ride" button — animates the camera zooming into the
     * display before the route scheduler overlay slides in.
     * @param {Function} onDone  fired once camera has settled at target
     */
    zoomToRideHUD(onDone) {
        const rideMesh = this._hudMeshes.find(m => m.name === 'avHUD-ride');
        if (!rideMesh) { onDone?.(); return; }
        const wp = rideMesh.getWorldPosition(new THREE.Vector3());
        this.camCtrl.zoomToTarget(wp, { fov: 32, onDone });
    }

    /* ─────────────────────────────────────────────────────────────────────
       Kid spawning
    ───────────────────────────────────────────────────────────────────── */

    _spawnKids() {
        const base = this._cityMap?.location('school') ?? { x: 0, z: 0 };
        const offsets = [{ x: base.x + 4, z: base.z + 3 }, { x: base.x - 3, z: base.z + 5 }];

        offsets.forEach((pos, i) => {
            const id = `kid-${i + 1}`;
            if (this.charCtrl.get(id)) return; /* already spawned */

            const kid = this.charCtrl.getOrCreate(id, { x: pos.x, y: 0, z: pos.z }, this._assetManager);

            /* Scale kids smaller */
            kid.scale.multiplyScalar(0.78);

            /* Walk toward AV pod */
            this.charCtrl.walkPath(id, [
                { x: pos.x, z: pos.z },
                { x: this._avPos.x, z: this._avPos.z },
            ], 3);
        });
    }

    /* ─────────────────────────────────────────────────────────────────────
       Scene setup
    ───────────────────────────────────────────────────────────────────── */

    _setupScene() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0xB8CCE0);
        this.scene.fog = new THREE.FogExp2(0xB8CCE0, 0.003);

        const W = this.canvas.clientWidth || window.innerWidth;
        const H = this.canvas.clientHeight || window.innerHeight;

        this.camera = new THREE.PerspectiveCamera(60, W / H, 0.1, 2000);
        this.camera.position.set(0, 120, 150);

        this.camCtrl = new CameraController(this.camera);
        this.camCtrl.syncFromCamera();
        this.camCtrl.aerial({ orbit: false });

        this.charCtrl = new CharacterController3D(this.scene);

        /* City root — all city/world meshes go here so we can hide them in interior mode */
        this._cityRoot = new THREE.Group();
        this._cityRoot.name = 'cityRoot';
        this.scene.add(this._cityRoot);
    }

    _setupLights() {
        const sun = new THREE.DirectionalLight(0xFFF4E0, 1.9);
        sun.position.set(100, 250, 80);
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        sun.shadow.camera.near = 1;
        sun.shadow.camera.far = 600;
        sun.shadow.camera.left = -350;
        sun.shadow.camera.right = 350;
        sun.shadow.camera.top = 350;
        sun.shadow.camera.bottom = -350;
        this.scene.add(sun);

        const fill = new THREE.DirectionalLight(0xC0D8F0, 0.5);
        fill.position.set(-80, 60, -100);
        this.scene.add(fill);

        this.scene.add(new THREE.AmbientLight(0xD0E0F0, 0.65));

        const ground = new THREE.Mesh(
            new THREE.PlaneGeometry(2000, 2000),
            new THREE.MeshLambertMaterial({ color: 0x587A58 }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.receiveShadow = true;
        this._cityRoot.add(ground);
    }

    _setupRenderer() {
        const W = this.canvas.clientWidth || window.innerWidth;
        const H = this.canvas.clientHeight || window.innerHeight;

        /* Try antialias first (ideal quality), fall back without for Mac GPUs
           that reject MSAA, or browsers with limited WebGL support.          */
        let renderer = null;
        for (const antialias of [true, false]) {
            try {
                renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias });
                break;
            } catch (e) {
                console.warn('[StoryRenderer3D] WebGL init failed (antialias=' + antialias + '):', e.message);
            }
        }
        if (!renderer) {
            throw Object.assign(
                new Error('WebGL is not supported on this device or browser.'),
                { code: 'WEBGL_UNAVAILABLE' },
            );
        }

        this.renderer = renderer;
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.setSize(W, H, false);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.1;
    }

    /* ─────────────────────────────────────────────────────────────────────
       AV Pod
    ───────────────────────────────────────────────────────────────────── */

    _buildAVPod(pos, screens = []) {
        const pod = new THREE.Group();
        pod.name = 'avPod';

        /* Capsule body — elongated along Z (front-to-back) so AV drives nose-first */
        const bodyGeo = new THREE.CapsuleGeometry(1.5, 3.0, 8, 20);
        const bodyMat = new THREE.MeshPhysicalMaterial({
            color: 0xDDE8F5,
            metalness: 0.2,
            roughness: 0.15,
            transparent: true,
            opacity: 0.97,
        });
        const body = new THREE.Mesh(bodyGeo, bodyMat);
        body.rotation.x = -Math.PI / 2;
        body.position.y = 1.5;
        body.castShadow = true;
        pod.add(body);
        this._avBodyMesh = body;

        /* Accent stripe — same orientation as body */
        const stripeGeo = new THREE.CapsuleGeometry(1.52, 3.05, 4, 20);
        const stripeMat = new THREE.MeshBasicMaterial({ color: 0x5457E5 });
        const stripe = new THREE.Mesh(stripeGeo, stripeMat);
        stripe.rotation.x = -Math.PI / 2;
        stripe.position.y = 1.5;
        stripe.scale.set(0.04, 0.04, 1);
        pod.add(stripe);
        this._avStripeMesh = stripe;

        /* Wheels — x=±0.8 (left/right), z=±1.9 (front/rear) to match Z-aligned capsule */
        const wGeo = new THREE.TorusGeometry(0.44, 0.16, 6, 18);
        const wMat = new THREE.MeshLambertMaterial({ color: 0x1A1A2E });
        [[-0.8, -1.9], [0.8, -1.9], [-0.8, 1.9], [0.8, 1.9]].forEach(([x, z], i) => {
            const w = new THREE.Mesh(wGeo, wMat);
            w.rotation.y = Math.PI / 2;
            w.position.set(x, 0.44, z);
            w.name = `wheel-${i}`;
            pod.add(w);
        });

        /* Story-JSON driven screens (kept for legacy/API compatibility) */
        const screenColors = { front: 0x1A3AFF, left: 0x0E9FA6, right: 0x7C3AED };
        const screenOffsets = {
            front: { x: 0, y: 1.6, z: -1.5 },
            left: { x: -1.5, y: 1.6, z: 0 },
            right: { x: 1.5, y: 1.6, z: 0 },
            rear: { x: 0, y: 1.6, z: 1.5 },
        };
        screens.forEach(s => {
            const off = screenOffsets[s.wall] ?? screenOffsets.front;
            const sGeo = new THREE.PlaneGeometry(1.1, 0.7);
            const sMat = new THREE.MeshBasicMaterial({
                color: screenColors[s.wall] ?? 0x1A3AFF,
                side: THREE.DoubleSide,
            });
            const mesh = new THREE.Mesh(sGeo, sMat);
            mesh.position.set(off.x, off.y, off.z);
            mesh.name = `avScreen-${s.id}`;
            if (s.wall === 'front') mesh.rotation.y = Math.PI;
            if (s.wall === 'left') mesh.rotation.y = Math.PI / 2;
            if (s.wall === 'right') mesh.rotation.y = -Math.PI / 2;
            pod.add(mesh);
        });

        /* Primary screen alias */
        const primary = pod.getObjectByName(`avScreen-${screens[0]?.id}`)
            ?? pod.children.find(c => c.name?.startsWith('avScreen'));
        if (primary) primary.name = 'avScreen';

        /* ── Seats ─────────────────────────────────────────────────────── */
        const seatMat = new THREE.MeshLambertMaterial({ color: 0x16192E });
        const cushionMat = new THREE.MeshLambertMaterial({ color: 0x1E2244 });
        [[-0.52, 0], [0.52, 0]].forEach(([sx]) => {
            /* Seat base */
            const base = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.10, 0.54), seatMat);
            base.position.set(sx, 0.60, 0.35);
            pod.add(base);
            /* Cushion */
            const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.46), cushionMat);
            cushion.position.set(sx, 0.68, 0.30);
            pod.add(cushion);
            /* Seat back */
            const back = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.50, 0.09), seatMat);
            back.position.set(sx, 0.95, 0.58);
            pod.add(back);
        });

        /* ── HUD display panels ─────────────────────────────────────────
           Four always-present interactive displays.
           Named meshes are added to this._hudMeshes for raycasting.
        ─────────────────────────────────────────────────────────────── */
        this._hudMeshes = [];

        const hudDefs = [
            /* Front-centre: Ride Request  — straight ahead, always visible */
            {
                name: 'avHUD-ride', x: 0, y: 1.52, z: -1.28, w: 1.70, h: 0.92,
                color: 0x0A1BCC, rotX: 0, rotY: 0
            },
            /* Left wall: Navigation map   — look left */
            {
                name: 'avHUD-nav', x: -1.24, y: 1.52, z: -0.20, w: 1.06, h: 0.68,
                color: 0x076D7E, rotX: 0, rotY: Math.PI / 2
            },
            /* Right wall: System status  — look right */
            {
                name: 'avHUD-status', x: 1.24, y: 1.52, z: -0.20, w: 1.06, h: 0.68,
                color: 0x5E08C8, rotX: 0, rotY: -Math.PI / 2
            },
            /* Forward-top strip: ambient — visible above main panel */
            {
                name: 'avHUD-ambient', x: 0, y: 2.28, z: -1.08, w: 2.20, h: 0.24,
                color: 0x009AAE, rotX: Math.PI / 10, rotY: 0
            },
        ];

        hudDefs.forEach(cfg => {
            /* Compute the panel's face direction (local +Z → world) to position glow behind */
            const faceDir = new THREE.Vector3(0, 0, 1)
                .applyEuler(new THREE.Euler(cfg.rotX, cfg.rotY, 0));

            /* Glow border — larger, transparent, sits behind the panel */
            const glowGeo = new THREE.PlaneGeometry(cfg.w + 0.14, cfg.h + 0.12);
            const glowMat = new THREE.MeshBasicMaterial({
                color: cfg.color, transparent: true, opacity: 0.20,
                side: THREE.DoubleSide, depthWrite: false,
            });
            const glow = new THREE.Mesh(glowGeo, glowMat);
            glow.position.set(
                cfg.x - faceDir.x * 0.012,
                cfg.y - faceDir.y * 0.012,
                cfg.z - faceDir.z * 0.012,
            );
            glow.rotation.set(cfg.rotX, cfg.rotY, 0);
            pod.add(glow);

            /* Main panel — solid, named for raycasting */
            const panelGeo = new THREE.PlaneGeometry(cfg.w, cfg.h);
            const panelMat = new THREE.MeshBasicMaterial({
                color: cfg.color, side: THREE.DoubleSide,
            });
            const panel = new THREE.Mesh(panelGeo, panelMat);
            panel.position.set(cfg.x, cfg.y, cfg.z);
            panel.rotation.set(cfg.rotX, cfg.rotY, 0);
            panel.name = cfg.name;
            pod.add(panel);
            this._hudMeshes.push(panel);

            /* Inner dark content area — smaller, semi-transparent, in front */
            const innerGeo = new THREE.PlaneGeometry(cfg.w - 0.12, cfg.h - 0.10);
            const innerMat = new THREE.MeshBasicMaterial({
                color: 0x010510, transparent: true, opacity: 0.68,
                side: THREE.DoubleSide, depthWrite: false,
            });
            const inner = new THREE.Mesh(innerGeo, innerMat);
            inner.position.set(
                cfg.x + faceDir.x * 0.008,
                cfg.y + faceDir.y * 0.008,
                cfg.z + faceDir.z * 0.008,
            );
            inner.rotation.set(cfg.rotX, cfg.rotY, 0);
            inner.renderOrder = 1;
            pod.add(inner);
        });

        pod.position.copy(pos);
        this.scene.add(pod);
        this._avPod = pod;
    }

    /* ─────────────────────────────────────────────────────────────────────
       Minimal city fallback
    ───────────────────────────────────────────────────────────────────── */

    _buildMinimalCity() {
        const roadMat = new THREE.MeshLambertMaterial({ color: 0x383840 });
        const rng = (lo, hi) => lo + Math.random() * (hi - lo);

        for (let i = -4; i <= 4; i++) {
            const hr = new THREE.Mesh(new THREE.PlaneGeometry(600, 7), roadMat);
            hr.rotation.x = -Math.PI / 2;
            hr.position.set(0, 0.01, i * 50);
            this._cityRoot.add(hr);

            const vr = new THREE.Mesh(new THREE.PlaneGeometry(7, 600), roadMat);
            vr.rotation.x = -Math.PI / 2;
            vr.position.set(i * 50, 0.01, 0);
            this._cityRoot.add(vr);
        }

        const hues = [0x8090A4, 0x9098A8, 0x7888A0, 0xA0A8B8];
        for (let x = -4; x <= 4; x++) {
            for (let z = -4; z <= 4; z++) {
                const h = rng(8, 50);
                const w = rng(18, 28);
                const d = rng(18, 28);
                const b = new THREE.Mesh(
                    new THREE.BoxGeometry(w, h, d),
                    new THREE.MeshLambertMaterial({ color: hues[Math.floor(Math.random() * 4)] }),
                );
                b.position.set(x * 50 + rng(-5, 5), h / 2, z * 50 + rng(-5, 5));
                b.castShadow = true;
                b.receiveShadow = true;
                this._cityRoot.add(b);
            }
        }
    }

    /* ─────────────────────────────────────────────────────────────────────
       Render loop
    ───────────────────────────────────────────────────────────────────── */

    _loop(time) {
        if (this._disposed) return;
        this._raf = requestAnimationFrame(t => this._loop(t));

        const delta = Math.min((time - this._lastTime) / 1000, 0.1);
        this._lastTime = time;

        if (delta > 0) {
            this._elapsed += delta;
            this.camCtrl?.update(delta);
            this.charCtrl?.update(delta);
            this._avCtrl?.update(delta);
            this._kioskSystem?.update(delta, this._elapsed);
        }

        this.renderer.render(this.scene, this.camera);
    }

    _onResize() {
        const el = this.canvas.parentElement;
        if (!el || !this.renderer) return;
        const W = el.clientWidth;
        const H = el.clientHeight;
        this.camera.aspect = W / H;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(W, H, false);
    }

    /* ─────────────────────────────────────────────────────────────────────
       Disposal
    ───────────────────────────────────────────────────────────────────── */

    dispose() {
        this._disposed = true;
        cancelAnimationFrame(this._raf);
        this._ro?.disconnect();
        this.charCtrl?.dispose();
        this.renderer?.dispose();
        this._avCtrl = null;
        this._kioskSystem = null;
        this._cityMap = null;
        this._roadGraph = null;
    }
}
