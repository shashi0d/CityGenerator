/**
 * WebScrollRenderer — Three.js renderer for the scroll-driven web story.
 *
 * Architecture mirrors StoryRenderer3D but replaces StoryEngine with
 * direct scroll-driven camera control.
 *
 * Usage:
 *   const r = new WebScrollRenderer(canvas, { onLoading, onReady, onError });
 *   await r.init();
 *   r.setSection(0..5);          // called from scroll handler
 *   r.startRoute(locationIds);   // called when user confirms route
 *   r.dispose();                 // on unmount
 */

import * as THREE from 'three';
import { CameraController } from './CameraController.js';
import { CharacterController3D } from './CharacterController3D.js';
import { CSS3DRenderer, CSS3DObject } from 'three/examples/jsm/renderers/CSS3DRenderer.js';

/* Lazy imports — same pattern as StoryRenderer3D so city failure degrades */
let AssetManager, CityGenerator, CityRenderer, RoadGraph, CityMap, AVController;

export class WebScrollRenderer {

    /**
     * @param {HTMLCanvasElement} canvas
     * @param {{ onLoading?: Function, onReady?: Function, onError?: Function,
     *           onArriveStop?: Function, onRouteComplete?: Function }} cbs
     */
    constructor(canvas, cbs = {}) {
        this.canvas = canvas;
        this.cb = cbs;

        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.camCtrl = null;
        this.charCtrl = null;

        this._avPod = null;
        this._avBodyMesh = null;
        this._avPos = new THREE.Vector3(20, 0, 10);
        this._avCtrl = null;
        this._cityMap = null;
        this._cityRoot = null;
        this._assetMgr = null;

        this._raf = null;
        this._clock = new THREE.Clock();
        this._section = -1;
        this._resizeHandler = null;

        this._pickupPos = null;   // THREE.Vector3 — real AV city position
        this._sarahWalked = false;  // trigger boarding walk only once
        this._routeStarted = false;  // trigger AV drive only once

        /* AV body opacity — lerped each frame toward _avFadeTarget */
        this._avFadeCurrent = 1.0;
        this._avFadeTarget = 1.0;

        /* CSS3D — HTML overlay in 3D space for the center AV screen */
        this._css3dRenderer = null;
        this._css3dScene = null;
        this._css3dScreenEl = null;  // the raw <div> callers can portal into
        this._css3dScreenObj = null;  // CSS3DObject in the scene
    }

    /* ─────────────────────────────────────────────────────────────────────
       Public API
    ───────────────────────────────────────────────────────────────────── */

    async init() {
        this._setupScene();
        this._setupLights();
        this._setupRenderer();
        this._buildAVPod(this._avPos);

        this.cb.onLoading?.('Loading city…');

        try {
            const mods = await import('../core/AssetManager.js');
            AssetManager = mods.AssetManager;
            const g = await import('../logic/CityGenerator.js');
            CityGenerator = g.CityGenerator;
            const rc = await import('../core/CityRenderer.js');
            CityRenderer = rc.CityRenderer;
            const rg = await import('../logic/RoadGraph.js');
            RoadGraph = rg.RoadGraph;
            const cm = await import('../city/CityMap.js');
            CityMap = cm.CityMap;
            const av = await import('./AVController.js');
            AVController = av.AVController;

            const am = new AssetManager();
            await am.loadManifest();
            await am.loadAllModels();
            this._assetMgr = am;

            const gen = new CityGenerator(am);
            const items = gen.generate();
            const ren = new CityRenderer(this._cityRoot, am);
            ren.renderItems(items);

            const roadGraph = new RoadGraph();
            roadGraph.buildFromGenerator(gen);
            this._cityMap = new CityMap(roadGraph);

            /* Move AV to real city pickup position */
            const pickup = this._cityMap.avPickupPosition();
            this._avPos.set(pickup.x, 0, pickup.z);
            this._pickupPos = this._avPos.clone();
            if (this._avPod) this._avPod.position.copy(this._avPos);

            /* Reposition the CSS3D screen now that we know the real pickup coords */
            if (this._css3dScreenObj) {
                this._css3dScreenObj.position.set(
                    this._avPos.x,
                    this._avPos.y + 1.6,
                    this._avPos.z - 1.3,
                );
            }

            if (this._avPod) {
                this._avCtrl = new AVController(
                    this._avPod, roadGraph, this._cityMap, items,
                );
            }

            /* Spawn Sarah at boarding position */
            const sarahStart = { x: pickup.x + 4, y: 0, z: pickup.z + 10 };
            this.charCtrl.getOrCreate('sarah', sarahStart, am);

        } catch (err) {
            console.warn('[WebScrollRenderer] City load failed; fallback scene:', err.message);
            this._buildMinimalCity();
        }

        /* Start with aerial camera orbiting the AV */
        this.camCtrl.aerial({
            orbit: true,
            orbitSpeed: 0.008,
            distance: 160,
            height: 120,
            orbitCenter: this._avPos,
            fov: 55,
        });

        /* Snap camera to initial position (avoids lerp from default) */
        const av = this._avPos;
        this.camCtrl.snap(
            { x: av.x - 20, y: 6, z: av.z + 15 },
            { x: av.x, y: 1, z: av.z },
            55,
        );
        /* Now activate aerial to smoothly zoom out */
        this.camCtrl.aerial({
            orbit: true,
            orbitSpeed: 0.008,
            distance: 160,
            height: 120,
            orbitCenter: this._avPos,
            fov: 55,
        });

        this._startLoop();
        this.cb.onReady?.();
    }

    /**
     * Switch the camera mode based on which story section is active.
     * Called by WebPage's scroll / IntersectionObserver handler.
     * @param {number} idx  0 = hero, 1 = boarding, 2 = interior, 3 = route, 4 = driving, 5 = end
     */
    setSection(idx) {
        if (idx === this._section) return;
        this._section = idx;
        this._applyCameraForSection(idx);
    }

    /**
     * Start the AV driving along the user's chosen route.
     * Switches camera to interior-follow mode.
     * @param {string[]} locationIds
     * @param {{ onArriveStop?: Function, onRouteComplete?: Function }} cbs
     */
    startRoute(locationIds, cbs = {}) {
        if (!this._avCtrl) {
            console.warn('[WebScrollRenderer] AVController not ready');
            cbs.onRouteComplete?.();
            return;
        }
        this._routeStarted = true;

        /* Snap camera inside pod, then follow */
        if (this._avPod) {
            const camL = new THREE.Vector3(0, 1.70, 0.60);
            const lookL = new THREE.Vector3(0, 1.50, -2.50);
            this._avPod.localToWorld(camL);
            this._avPod.localToWorld(lookL);
            this.camCtrl.snap(camL, lookL, 80);
            this.camCtrl.interiorFollow(this._avPod, { fov: 80 });
        }

        /* Parent Sarah inside AV */
        const sarahMesh = this.charCtrl.get('sarah');
        if (sarahMesh && this._avPod) {
            this.charCtrl.sit?.('sarah');
            if (sarahMesh.parent) sarahMesh.parent.remove(sarahMesh);
            this._avPod.add(sarahMesh);
            sarahMesh.position.set(0.4, -0.32, 0.30);
            sarahMesh.rotation.set(0, Math.PI, 0);
            sarahMesh.visible = true;
        }

        this._avCtrl.driveRoute(locationIds, {
            onArriveStop: (id) => {
                const loc = this._cityMap?.location(id);
                this._avCtrl.pause();
                cbs.onArriveStop?.({ locationId: id, location: loc });
                this.cb.onArriveStop?.({ locationId: id, location: loc });
            },
            onDepartStop: (id) => {
                this._avCtrl.resume();
            },
            onComplete: () => {
                cbs.onRouteComplete?.();
                this.cb.onRouteComplete?.();
                /* Drift camera back to aerial */
                this.camCtrl.pullBack();
            },
        });
    }

    /** Resume AV after stop popup dismissed */
    resumeFromStop() {
        this._avCtrl?.resume();
    }

    /** Forward interior look-delta from pointer drag */
    applyLookDelta(dx, dy) {
        this.camCtrl?.applyLookDelta(dx, dy);
    }

    dispose() {
        if (this._raf) cancelAnimationFrame(this._raf);
        if (this._resizeHandler) window.removeEventListener('resize', this._resizeHandler);
        this.renderer?.dispose();
        this._css3dRenderer?.domElement.remove();
    }

    /**
     * Returns the raw <div> that the CSS3DObject wraps.
     * React callers can createPortal() into this to render any component
     * on the AV centre screen in 3D space.
     * @returns {HTMLDivElement | null}
     */
    getScreenDomElement() {
        return this._css3dScreenEl ?? null;
    }

    /* ─────────────────────────────────────────────────────────────────────
       Camera section mapping
    ───────────────────────────────────────────────────────────────────── */

    _applyCameraForSection(idx) {
        const cc = this.camCtrl;
        const pos = this._avPos;

        switch (idx) {

            case 0: /* Hero — aerial orbit */
                cc.aerial({
                    orbit: true,
                    orbitSpeed: 0.008,
                    distance: 160,
                    height: 120,
                    orbitCenter: pos,
                    fov: 55,
                });
                break;

            case 1: /* Boarding — cinematic street level, looking at AV */
                cc.cinematic(
                    { x: pos.x - 20, y: 6, z: pos.z + 15 },
                    { x: pos.x, y: 1, z: pos.z },
                    { fov: 52 },
                );

                /* Ensure AV body is fully opaque before boarding begins */
                this._avFadeTarget = 1.0;
                this._avFadeCurrent = 1.0;
                if (this._avBodyMesh) {
                    this._avBodyMesh.material.opacity = 1.0;
                    this._avBodyMesh.material.transparent = false;
                    this._avBodyMesh.material.side = THREE.FrontSide;
                    this._avBodyMesh.material.needsUpdate = true;
                }

                /* Walk Sarah from her spawn point across to the AV door — one-shot */
                if (!this._sarahWalked && this.charCtrl.get('sarah')) {
                    this._sarahWalked = true;

                    this.charCtrl.walkPath('sarah', [
                        { x: pos.x + 4, y: 0, z: pos.z + 10 },  // spawn position
                        { x: pos.x + 3, y: 0, z: pos.z + 7 },  // cross the street
                        { x: pos.x + 1.5, y: 0, z: pos.z + 4 },  // approach AV
                        { x: pos.x + 0.4, y: 0, z: pos.z + 1.5 }, // arrive at door
                    ], 3, () => {
                        /* Phase 2 — Sarah sits inside the AV */
                        const sarahMesh = this.charCtrl.get('sarah');
                        if (sarahMesh && this._avPod) {
                            /* Reparent into pod so she moves with the AV */
                            if (sarahMesh.parent) sarahMesh.parent.remove(sarahMesh);
                            this._avPod.add(sarahMesh);
                            sarahMesh.position.set(0.4, -0.32, 0.30);
                            sarahMesh.rotation.set(0, Math.PI, 0);
                            sarahMesh.visible = true;
                            this.charCtrl.sit('sarah');
                        }

                        /* Phase 3 — Fade AV outer shell to glass over ~2 s */
                        if (this._avBodyMesh) {
                            this._avBodyMesh.material.transparent = true;
                            this._avBodyMesh.material.side = THREE.DoubleSide;
                            this._avBodyMesh.material.needsUpdate = true;
                        }
                        this._avFadeTarget = 0.28;
                    });
                }
                break;

            case 2: /* Interior parked — first person in pod */
                /* Fade AV body to glass if not already there */
                if (this._avBodyMesh) {
                    const m = this._avBodyMesh.material;
                    m.side = THREE.DoubleSide;
                    m.transparent = true;
                    m.needsUpdate = true;
                }
                /* Hide the accent stripe — it clips through the interior camera view */
                if (this._avStripeMesh) this._avStripeMesh.visible = false;
                this._avFadeTarget = 0.28;
                this.camera.near = 0.05;
                this.camera.updateProjectionMatrix();
                /* Show CSS3D screen */
                if (this._css3dScreenEl) this._css3dScreenEl.style.display = 'block';
                /* Slow alpha → cinematic fly-in from the boarding angle into the pod.
                   0.028 ≈ 2 seconds to 97% of target — no snap, full smooth travel. */
                cc.interior(pos, { fov: 80, alpha: 0.028 });
                break;

            case 3: /* Route scheduler — still interior, screen visible */
                cc.interior(pos, { fov: 72 });
                /* Show CSS3D screen */
                if (this._css3dScreenEl) this._css3dScreenEl.style.display = 'block';
                break;

            case 4: /* En Route — interior follow pod */
                if (this._avPod) cc.interiorFollow(this._avPod, { fov: 80 });
                break;

            case 5: /* End — pull back */
                /* Fade AV body back to opaque, restore accent stripe */
                if (this._avBodyMesh) {
                    this._avBodyMesh.material.side = THREE.FrontSide;
                    this._avBodyMesh.material.needsUpdate = true;
                }
                if (this._avStripeMesh) this._avStripeMesh.visible = true;
                /* Hide CSS3D screen */
                if (this._css3dScreenEl) this._css3dScreenEl.style.display = 'none';
                this._avFadeTarget = 1.0;
                this.camera.near = 0.1;
                this.camera.updateProjectionMatrix();
                cc.pullBack();
                break;

            default:
                /* Hide CSS3D screen for any other section (0, 1, 4) */
                if (this._css3dScreenEl) this._css3dScreenEl.style.display = 'none';
                break;
        }
    }

    /* ─────────────────────────────────────────────────────────────────────
       Scene / renderer setup  (mirrors StoryRenderer3D exactly)
    ───────────────────────────────────────────────────────────────────── */

    _setupScene() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0xB8CCE0);
        this.scene.fog = new THREE.FogExp2(0xB8CCE0, 0.003);

        const W = window.innerWidth;
        const H = window.innerHeight;

        this.camera = new THREE.PerspectiveCamera(60, W / H, 0.1, 2000);
        this.camera.position.set(0, 120, 150);

        this.camCtrl = new CameraController(this.camera);
        this.camCtrl.syncFromCamera();

        this.charCtrl = new CharacterController3D(this.scene);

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
        const W = window.innerWidth;
        const H = window.innerHeight;

        /* Try antialias first (ideal), then without — some Mac GPUs reject MSAA.
           Both attempts use the live canvas to avoid the false-positive probe issue. */
        let renderer = null;
        for (const antialias of [true, false]) {
            try {
                renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias });
                break;
            } catch (e) {
                console.warn('[WebScrollRenderer] WebGL init failed (antialias=' + antialias + '):', e.message);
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

        /* CSS3DRenderer — overlaid on top of the WebGL canvas in the same parent */
        const css = new CSS3DRenderer();
        css.setSize(W, H);
        css.domElement.style.position = 'absolute';
        css.domElement.style.top = '0';
        css.domElement.style.left = '0';
        css.domElement.style.pointerEvents = 'none'; // pass scroll/pointer through
        const parent = this.canvas.parentElement;
        if (parent) {
            if (getComputedStyle(parent).position === 'static') {
                parent.style.position = 'relative';
            }
            parent.appendChild(css.domElement);
        }
        this._css3dRenderer = css;
        this._css3dScene = new THREE.Scene();

        this._resizeHandler = () => {
            const W = window.innerWidth;
            const H = window.innerHeight;
            this.camera.aspect = W / H;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(W, H, false);
            this._css3dRenderer?.setSize(W, H);
        };
        window.addEventListener('resize', this._resizeHandler);
    }

    _buildAVPod(pos) {
        const pod = new THREE.Group();
        pod.name = 'avPod';

        /* Body */
        const bodyGeo = new THREE.CapsuleGeometry(1.5, 3.0, 8, 20);
        const bodyMat = new THREE.MeshPhysicalMaterial({
            color: 0xDDE8F5,
            metalness: 0.2,
            roughness: 0.15,
            transparent: false,
            opacity: 1.0,
        });
        const body = new THREE.Mesh(bodyGeo, bodyMat);
        body.rotation.x = -Math.PI / 2;
        body.position.y = 1.5;
        body.castShadow = true;
        pod.add(body);
        this._avBodyMesh = body;

        /* Accent stripe */
        const stripeGeo = new THREE.CapsuleGeometry(1.52, 3.05, 4, 20);
        const stripeMat = new THREE.MeshBasicMaterial({ color: 0x5457E5 });
        const stripe = new THREE.Mesh(stripeGeo, stripeMat);
        stripe.rotation.x = -Math.PI / 2;
        stripe.position.y = 1.5;
        stripe.scale.set(0.04, 0.04, 1);
        pod.add(stripe);
        this._avStripeMesh = stripe;
        stripe.visible = false;  // hidden — clips through interior camera

        /* Wheels */
        const wGeo = new THREE.TorusGeometry(0.44, 0.16, 6, 18);
        const wMat = new THREE.MeshLambertMaterial({ color: 0x1A1A2E });
        [[-0.8, -1.9], [0.8, -1.9], [-0.8, 1.9], [0.8, 1.9]].forEach(([x, z]) => {
            const w = new THREE.Mesh(wGeo, wMat);
            w.rotation.y = Math.PI / 2;
            w.position.set(x, 0.44, z);
            pod.add(w);
        });

        /* ── Floating side screens (no center screen) ──────────────────────
           Two independent flat panels, same size as the original centre screen
           (1.1 × 0.7), floating to the left and right of the passenger's view
           and angled ~35° inward so they face the seat.
           No front/back screen — avoids visual clutter behind Sarah.
        ─────────────────────────────────────────────────────────────────── */
        const scrGeo = new THREE.PlaneGeometry(1.1, 0.7); // centre
        const sideGeo = new THREE.PlaneGeometry(0.72, 0.7); // side screens — narrower
        const scrMat = new THREE.MeshBasicMaterial({ color: 0x1A3AFF, side: THREE.DoubleSide });

        /* Centre screen — straight ahead, between the two side panels */
        const centreScreen = new THREE.Mesh(scrGeo, scrMat.clone());
        centreScreen.position.set(0, 1.6, -1.3);
        centreScreen.rotation.y = Math.PI; // faces passenger straight-on
        centreScreen.name = 'avScreen';
        pod.add(centreScreen);
        this._avScreenFront = centreScreen;

        /* Left screen — shifted out to ±1.15 to leave room for centre */
        const leftScreen = new THREE.Mesh(sideGeo, scrMat.clone());
        leftScreen.position.set(-1.15, 1.6, -0.9);
        leftScreen.rotation.y = Math.PI + Math.PI * 0.19; // angled ~35° inward
        leftScreen.name = 'avScreenLeft';
        pod.add(leftScreen);
        this._avScreenLeft = leftScreen;

        /* Right screen — mirror */
        const rightScreen = new THREE.Mesh(sideGeo, scrMat.clone());
        rightScreen.position.set(1.15, 1.6, -0.9);
        rightScreen.rotation.y = Math.PI - Math.PI * 0.19; // angled ~35° inward
        rightScreen.name = 'avScreenRight';
        pod.add(rightScreen);
        this._avScreenRight = rightScreen;

        /* Seats */
        const seatMat = new THREE.MeshLambertMaterial({ color: 0x16192E });
        const cushionMat = new THREE.MeshLambertMaterial({ color: 0x1E2244 });
        [[-0.52], [0.52]].forEach(([sx]) => {
            const base = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.10, 0.54), seatMat);
            base.position.set(sx, 0.60, 0.35);
            pod.add(base);
            const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.46), cushionMat);
            cushion.position.set(sx, 0.68, 0.30);
            pod.add(cushion);
            const back = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.50, 0.09), seatMat);
            back.position.set(sx, 0.95, 0.58);
            pod.add(back);
        });

        /* Interior glow */
        const glow = new THREE.PointLight(0x5457E5, 0.5, 8);
        glow.position.set(0, 1.5, 0);
        pod.add(glow);

        /* ── CSS3D centre screen — HTML overlay positioned at the screen mesh ──
           1100 × 700 CSS-px div, scaled × 0.001 = 1.1 × 0.7 Three.js units.
           World position is updated after the city loads (real avPos known).
           Hidden by default; shown only for interior sections 2–3.
        ───────────────────────────────────────────────────── */
        if (this._css3dScene) {
            const el = document.createElement('div');
            el.style.width = '1100px';
            el.style.height = '700px';
            el.style.background = 'rgba(8, 14, 44, 0.92)';
            el.style.borderRadius = '14px';
            el.style.overflow = 'hidden';
            el.style.display = 'none';        // starts hidden
            el.style.pointerEvents = 'auto';       // clicks work inside
            el.style.boxSizing = 'border-box';
            this._css3dScreenEl = el;

            const obj = new CSS3DObject(el);
            /* Initial position: use the placeholder avPos (corrected post-city-load) */
            obj.position.set(pos.x, pos.y + 1.6, pos.z - 1.3);
            obj.rotation.y = 0; // faces +Z toward the passenger camera
            obj.scale.setScalar(0.001);
            this._css3dScene.add(obj);
            this._css3dScreenObj = obj;
        }

        pod.position.copy(pos);
        this.scene.add(pod);
        this._avPod = pod;
    }

    _buildMinimalCity() {
        /* Procedural fallback — simple coloured boxes */
        const mat = new THREE.MeshLambertMaterial({ color: 0x3355aa });
        for (let i = 0; i < 20; i++) {
            const h = 8 + Math.random() * 20;
            const box = new THREE.Mesh(new THREE.BoxGeometry(8, h, 8), mat);
            box.position.set(
                (Math.random() - 0.5) * 240,
                h / 2,
                (Math.random() - 0.5) * 240,
            );
            this._cityRoot.add(box);
        }
    }

    _startLoop() {
        const tick = () => {
            this._raf = requestAnimationFrame(tick);
            const delta = this._clock.getDelta();
            this.camCtrl?.update(delta);
            this.charCtrl?.update(delta);
            this._avCtrl?.update(delta);

            /* Smooth AV body opacity lerp toward target */
            if (this._avBodyMesh) {
                const diff = this._avFadeTarget - this._avFadeCurrent;
                if (Math.abs(diff) > 0.002) {
                    this._avFadeCurrent += diff * Math.min(delta * 1.2, 1);
                    const m = this._avBodyMesh.material;
                    m.opacity = this._avFadeCurrent;
                    m.transparent = this._avFadeCurrent < 0.99;
                    if (this._avFadeCurrent >= 0.99) m.side = THREE.FrontSide;
                    m.needsUpdate = true;
                }
            }

            this.renderer.render(this.scene, this.camera);

            /* CSS3D pass — same camera, separate scene */
            if (this._css3dRenderer && this._css3dScene) {
                this._css3dRenderer.render(this._css3dScene, this.camera);
            }
        };
        tick();
    }
}
