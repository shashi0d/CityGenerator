import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AssetManager } from '../core/AssetManager.js';
import { WorldLayout } from '../world/WorldLayout.js';
import { BlockBuilder } from '../world/BlockBuilder.js';
import { InstancedWorld } from '../world/InstancedWorld.js';
import { GroundLayer } from '../world/GroundLayer.js';
import { Colliders } from '../world/Colliders.js';
import { ChunkStreamer } from '../world/ChunkStreamer.js';
import { TrafficSystem } from '../world/TrafficSystem.js';
import { PedestrianSystem } from '../world/PedestrianSystem.js';
import { DrivingController } from '../world/DrivingController.js';
import { measureRoadKit } from '../world/measureRoadKit.js';
import { auditCity } from '../world/auditCity.js';
import styles from './ExplorePage.module.css';

/**
 * ExplorePage — endless free-roam city (/explore).
 *
 * The city is generated around you as you move: blocks within the focus
 * radius (info.json → generation.world.focusRadiusMeters) are built, blocks
 * behind you are dropped. Traffic and pedestrians live inside the same
 * radius. Orbit the camera, or press Drive to take a car
 * (WASD/arrows, Space handbrake, C camera, Esc to get out).
 */
const SKY = 0xc9dbe8;      // horizon / fog colour
const ZENITH = 0x6f9fd0;   // top of the sky dome

export function ExplorePage() {
    const mountRef = useRef(null);
    const driveRef = useRef(null);
    const speedRef = useRef(null);
    const statsRef = useRef(null);

    const [status, setStatus] = useState('Loading city kit…');
    const [progress, setProgress] = useState(0);
    const [ready, setReady] = useState(false);
    const [driving, setDriving] = useState(false);
    const [showStats, setShowStats] = useState(false);

    useEffect(() => {
        const mount = mountRef.current;
        let cancelled = false;
        let rafId = 0;

        // ─── Renderer / scene ─────────────────────────────────────────
        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        // Filmic tone mapping: brighter skies and sunlit walls compress
        // gently instead of clipping, and colours look less "default three.js"
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.15;
        renderer.domElement.className = styles.canvas;
        mount.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(SKY);

        const camera = new THREE.PerspectiveCamera(60, mount.clientWidth / mount.clientHeight, 0.5, 1500);
        camera.position.set(0, 140, 190);

        // Sky dome: zenith blue fading to the fog colour at the horizon, so
        // the city dissolves into haze instead of hitting a flat backdrop
        const sky = new THREE.Mesh(
            new THREE.SphereGeometry(1, 32, 16),
            new THREE.ShaderMaterial({
                side: THREE.BackSide,
                depthWrite: false,
                fog: false,
                uniforms: { top: { value: new THREE.Color(ZENITH) }, bottom: { value: new THREE.Color(SKY) } },
                vertexShader: `varying vec3 vDir;
                    void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `uniform vec3 top; uniform vec3 bottom; varying vec3 vDir;
                    void main() { float h = clamp(vDir.y, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, pow(h, 0.55)), 1.0); }`,
            }),
        );
        sky.renderOrder = -1;
        sky.frustumCulled = false;
        scene.add(sky);

        // Sky-coloured fill from above, warm bounce from the ground
        const hemi = new THREE.HemisphereLight(0xdfeeff, 0x8a7d66, 1.5);
        scene.add(hemi);
        const sun = new THREE.DirectionalLight(0xffe8c8, 2.6);
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        sun.shadow.camera.left = -110;
        sun.shadow.camera.right = 110;
        sun.shadow.camera.top = 110;
        sun.shadow.camera.bottom = -110;
        sun.shadow.camera.near = 1;
        sun.shadow.camera.far = 500;
        sun.shadow.bias = -0.0005;
        sun.shadow.normalBias = 0.4;
        scene.add(sun, sun.target);
        // Mid-afternoon sun: low enough for long, readable shadows
        const SUN_OFFSET = new THREE.Vector3(150, 160, 95);

        // Ground follows the focus, so it never ends
        const ground = new THREE.Mesh(
            new THREE.PlaneGeometry(4000, 4000),
            new THREE.MeshLambertMaterial({ color: 0x8c9078 }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.05;
        ground.receiveShadow = true;
        scene.add(ground);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.maxPolarAngle = Math.PI * 0.47;
        controls.minDistance = 15;
        controls.maxDistance = 450;
        controls.screenSpacePanning = false;

        // ─── World systems (created after assets load) ────────────────
        const am = new AssetManager();
        const statics = new InstancedWorld(scene, am);
        const dynamics = new InstancedWorld(scene, am);
        const groundLayer = new GroundLayer(scene);
        const colliders = new Colliders(16);
        let layout, streamer, traffic, peds, drive;
        let fogNear = 150, fogFar = 300, baseFar = 450;
        const clock = new THREE.Clock();
        let fpsAcc = 0, fpsFrames = 0, fps = 0;

        const focus = () =>
            drive?.active ? { x: drive.x, z: drive.z } : { x: controls.target.x, z: controls.target.z };

        async function init() {
            try {
                await am.loadManifest();
                if (cancelled) return;
                // Real-world character height for this page's scale
                const wcfg = am.getConfig().world || {};
                am.characterHeight = (wcfg.pedestrians?.heightMeters ?? 1.75) / (wcfg.metersPerUnit ?? 0.65);
                await am.loadAllModels((done, total) => {
                    if (!cancelled) setProgress(done / total);
                });
                if (cancelled) return;

                const gen = am.getConfig();
                const w = gen.world || {};
                const mpu = w.metersPerUnit ?? 0.65;
                const focusR = (w.focusRadiusMeters ?? 200) / mpu;
                const unloadR = focusR + (w.unloadMarginMeters ?? 50) / mpu;

                // Street dimensions come from the road models themselves
                const tiles = w.roadTiles || {};
                const { kit, measured } = measureRoadKit(
                    am,
                    tiles.arterial?.[0] || am.getIdsByRole('road_straight')[0],
                    w.junctionTiles?.signal || am.getIdsByRole('road_crossing')[0],
                );
                if (measured.length < 10) console.warn('[explore] road kit partly measured:', measured);
                layout = new WorldLayout(gen, kit);
                const builder = new BlockBuilder(layout, am);
                streamer = new ChunkStreamer(layout, builder, statics, colliders, {
                    loadRadius: focusR,
                    unloadRadius: unloadR,
                    maxBuildsPerFrame: w.maxBlocksPerFrame ?? 2,
                    ground: groundLayer,
                });

                // Start in the middle of block (0,0)'s first intersection
                const start = layout.nodePos(0, 0);
                controls.target.set(start.x, 0, start.z);
                camera.position.set(start.x + 60, 110, start.z + 150);

                setStatus('Building streets…');
                streamer.fill(start.x, start.z);

                // Fog hides blocks popping in at the edge of the radius
                fogNear = focusR * 0.45;
                fogFar = focusR * 0.95;
                baseFar = focusR * 1.4;
                scene.fog = new THREE.Fog(SKY, fogNear, fogFar);
                camera.far = baseFar;
                camera.updateProjectionMatrix();

                traffic = new TrafficSystem(layout, streamer, dynamics, am, {
                    count: w.traffic?.count ?? 36,
                    radius: focusR * 0.9,
                    yawOffset: w.vehicleYawOffset ?? -Math.PI / 2,
                });
                traffic.init(start.x, start.z);

                peds = new PedestrianSystem(scene, layout, streamer, am, {
                    count: w.pedestrians?.count ?? 40,
                    speed: (w.pedestrians?.speedKmh ?? 5) / 3.6 / mpu,
                    radius: Math.min(focusR * 0.6, 180),
                });
                peds.init(start.x, start.z);
                traffic.pedestrians = peds.positions;
                peds.traffic = traffic;

                drive = new DrivingController(camera, colliders, {
                    metersPerUnit: mpu,
                    maxSpeedKmh: w.player?.maxSpeedKmh ?? 120,
                });
                drive.onExit = v => {
                    traffic.release(v);
                    controls.enabled = true;
                    controls.target.set(drive.x, 0, drive.z);
                    const back = 30;
                    camera.position.set(drive.x - Math.sin(drive.h) * back, 22, drive.z - Math.cos(drive.h) * back);
                    setDriving(false);
                };

                driveRef.current = () => {
                    if (drive.active) return;
                    const f = focus();
                    const v = traffic.nearest(f.x, f.z);
                    if (!v) return;
                    traffic.takeControl(v);
                    controls.enabled = false;
                    drive.enter(v);
                    setDriving(true);
                };

                // Handy for debugging in the browser console (dev server only)
                if (import.meta.env.DEV) window.__explore = {
                    scene, camera, controls, layout, builder, streamer, traffic, peds, drive, colliders, statics, am,
                    audit: opts => auditCity(layout, builder, am, opts),
                    // Snapshot of measured asset sizes + road kit for the headless tests
                    fixture: () => ({
                        _doc: 'Measured by /explore at load (AssetManager + measureRoadKit). Regenerate in dev: __explore.saveFixture()',
                        roadKit: layout.kit,
                        assets: am.assets.filter(a => a.dimensions).map(a => ({
                            id: a.id, role: a.role,
                            dimensions: { x: a.dimensions.x, y: a.dimensions.y, z: a.dimensions.z },
                            centerOffset: { x: a.centerOffset.x, y: a.centerOffset.y, z: a.centerOffset.z },
                        })),
                    }),
                    // Rebuild public/character.glb from character.fbx (see src/dev/bakeCharacter.js)
                    bakeCharacter: () => import('../dev/bakeCharacter.js').then(m => m.bakeCharacter()),
                    saveFixture: () => fetch('/__dev/fixture', {
                        method: 'POST', body: JSON.stringify(window.__explore.fixture()),
                    }).then(r => r.text()),
                };

                setReady(true);
                setStatus('');
            } catch (err) {
                console.error(err);
                if (!cancelled) setStatus('Error: ' + err.message);
            }
        }

        // ─── Loop ─────────────────────────────────────────────────────
        function animate() {
            rafId = requestAnimationFrame(animate);
            const dt = Math.min(clock.getDelta(), 0.1);

            if (streamer) {
                if (drive.active) {
                    traffic.obstacles = [{ x: drive.x, z: drive.z, r: drive.vehicle.length / 2 }];
                    drive.update(dt, traffic);
                } else {
                    traffic.obstacles = [];
                    controls.update();
                }

                const f = focus();
                // Fog is measured from the camera; push it out by the camera's
                // distance to the focus so the loaded area stays visible when
                // zoomed out (top-down views) and only the edge fades
                const camDist = Math.hypot(camera.position.x - f.x, camera.position.y, camera.position.z - f.z);
                scene.fog.near = fogNear + camDist;
                scene.fog.far = fogFar + camDist;
                camera.far = Math.max(baseFar, fogFar + camDist + 50);
                camera.updateProjectionMatrix();
                streamer.update(f.x, f.z);
                traffic.update(dt, f.x, f.z);
                peds.update(dt, f.x, f.z, drive.active ? drive.box : null, camera.position);

                ground.position.set(Math.round(f.x / 50) * 50, -0.05, Math.round(f.z / 50) * 50);
                sun.target.position.set(f.x, 0, f.z);
                sun.position.copy(sun.target.position).add(SUN_OFFSET);

                statics.flush();
                dynamics.flush();
                groundLayer.flush();

                if (drive.active && speedRef.current) {
                    speedRef.current.textContent = Math.round(drive.speedKmh);
                }
            } else {
                controls.update();
            }

            sky.position.copy(camera.position);
            sky.scale.setScalar(camera.far * 0.9);
            renderer.render(scene, camera);

            fpsAcc += dt; fpsFrames++;
            if (fpsAcc >= 0.5) {
                fps = Math.round(fpsFrames / fpsAcc);
                fpsAcc = 0; fpsFrames = 0;
                if (statsRef.current && streamer) {
                    const info = renderer.info.render;
                    const inst = statics.stats();
                    statsRef.current.textContent =
                        `${fps} fps · ${info.calls} draws · ${(info.triangles / 1000).toFixed(0)}k tris\n` +
                        `${streamer.loaded.size} blocks (${streamer.pending} queued) · ${inst.instances} objects\n` +
                        `${traffic.activeCount} cars · ${peds.activeCount} people`;
                }
            }
        }

        const onResize = () => {
            const w = mount.clientWidth, h = mount.clientHeight;
            if (!w || !h) return;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
        };
        window.addEventListener('resize', onResize);
        const onKey = e => {
            if (e.code === 'F3' || (e.code === 'KeyI' && !drive?.active)) {
                e.preventDefault();
                setShowStats(s => !s);
            }
        };
        window.addEventListener('keydown', onKey);

        init();
        animate();

        return () => {
            cancelled = true;
            cancelAnimationFrame(rafId);
            if (import.meta.env.DEV) delete window.__explore;
            window.removeEventListener('resize', onResize);
            window.removeEventListener('keydown', onKey);
            driveRef.current = null;
            drive?.dispose();
            peds?.dispose();
            streamer?.dispose();
            statics.dispose();
            groundLayer.dispose();
            sky.geometry.dispose();
            sky.material.dispose();
            dynamics.dispose();
            colliders.clear();
            am.dispose();
            controls.dispose();
            ground.geometry.dispose();
            ground.material.dispose();
            renderer.dispose();
            renderer.domElement.remove();
        };
    }, []);

    return (
        <div className={styles.page}>
            <div ref={mountRef} className={styles.mount} />

            {!ready && (
                <div className={styles.loading}>
                    <div>{status}</div>
                    <div className={styles.bar}><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>
                </div>
            )}
            {ready && status && <div className={styles.status}>{status}</div>}

            <pre ref={statsRef} className={styles.stats} hidden={!showStats} />

            {ready && !driving && (
                <div className={styles.bottom}>
                    <button className={styles.driveBtn} onClick={() => driveRef.current?.()}>
                        🚗 Drive
                    </button>
                    <div className={styles.keys}>Drag to orbit · right-drag to pan · I for stats</div>
                </div>
            )}

            {driving && (
                <div className={styles.hud}>
                    <div className={styles.speed}>
                        <span ref={speedRef}>0</span>
                        <span className={styles.unit}>km/h</span>
                    </div>
                    <div className={styles.keys}>
                        WASD / arrows · Space handbrake · C camera · Esc get out
                    </div>
                </div>
            )}
        </div>
    );
}
