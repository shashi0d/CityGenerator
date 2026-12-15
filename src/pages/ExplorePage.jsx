import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AssetManager } from '../core/AssetManager.js';
import { CityRenderer } from '../core/CityRenderer.js';
import { CityGenerator } from '../logic/CityGenerator.js';
import { RoadGraph } from '../logic/RoadGraph.js';
import { SidewalkGraph } from '../logic/SidewalkGraph.js';
import { VehicleAnimator } from '../logic/VehicleAnimator.js';
import { PedestrianSystem } from '../logic/PedestrianSystem.js';
import { DrivingController } from '../logic/DrivingController.js';
import styles from './ExplorePage.module.css';

/**
 * ExplorePage — free-roam city sandbox (/explore)
 *
 * The original standalone city view (formerly src/main.js): generated city,
 * AI traffic, pedestrians, orbit camera, and "Drive" to take over a car
 * (WASD / arrows, Esc to exit).
 */
export function ExplorePage() {
    const mountRef = useRef(null);
    const driveRef = useRef(null);       // () => void, set once the city is ready
    const speedRef = useRef(null);

    const [status,  setStatus]  = useState('Loading manifest...');
    const [ready,   setReady]   = useState(false);
    const [driving, setDriving] = useState(false);

    useEffect(() => {
        const mount = mountRef.current;
        let cancelled = false;
        let rafId = 0;

        // ─── Scene ────────────────────────────────────────────────────
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0xa0a0a0);
        scene.fog = new THREE.Fog(0xa0a0a0, 10, 500);

        const camera = new THREE.PerspectiveCamera(75, mount.clientWidth / mount.clientHeight, 1, 1000);
        camera.position.set(0, 50, 50);

        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(window.devicePixelRatio);
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        renderer.shadowMap.enabled = true;
        renderer.domElement.className = styles.canvas;
        mount.appendChild(renderer.domElement);

        // ─── Lights ───────────────────────────────────────────────────
        const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444);
        hemiLight.position.set(0, 200, 0);
        scene.add(hemiLight);

        const dirLight = new THREE.DirectionalLight(0xffffff);
        dirLight.position.set(0, 200, 100);
        dirLight.castShadow = true;
        dirLight.shadow.camera.top = 180;
        dirLight.shadow.camera.bottom = -100;
        dirLight.shadow.camera.left = -120;
        dirLight.shadow.camera.right = 120;
        scene.add(dirLight);

        // ─── Ground ───────────────────────────────────────────────────
        const ground = new THREE.Mesh(
            new THREE.PlaneGeometry(2000, 2000),
            new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.8, metalness: 0.2 }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.1; // slightly below roads to avoid z-fighting
        ground.receiveShadow = true;
        scene.add(ground);

        // ─── Controls ─────────────────────────────────────────────────
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.target.set(0, 0, 0);

        // ─── Systems ──────────────────────────────────────────────────
        let vehicleAnimator = null;
        let pedestrianSystem = null;
        let drivingController = null;
        const clock = new THREE.Clock();

        async function init() {
            try {
                const assetManager = new AssetManager();
                await assetManager.loadManifest();
                if (cancelled) return;
                setStatus(`Manifest loaded. ${assetManager.assets.length} assets. Loading models...`);

                await assetManager.loadAllModels();
                if (cancelled) return;
                setStatus('Models loaded. Generating city...');

                const cityRenderer = new CityRenderer(scene, assetManager);
                const generator = new CityGenerator(assetManager);
                const items = generator.generate();
                cityRenderer.renderItems(items);

                setStatus('Building graphs...');
                const roadGraph = new RoadGraph();
                roadGraph.buildFromGenerator(generator);
                const sidewalkGraph = new SidewalkGraph();
                sidewalkGraph.buildFromGenerator(generator);

                vehicleAnimator = new VehicleAnimator(scene, assetManager, roadGraph, {
                    poolSize: 30,
                    speed: 25,
                    pathLength: 8,
                });
                vehicleAnimator.init();

                pedestrianSystem = new PedestrianSystem(scene, assetManager, sidewalkGraph, {
                    count: 40,
                    speed: 8,
                });
                pedestrianSystem.init();

                drivingController = new DrivingController(camera, scene);
                drivingController.onEnter = () => setDriving(true);
                drivingController.onExit = (vehicleIdx, exitPos) => {
                    setDriving(false);
                    // Hand the released vehicle back to the AI
                    if (vehicleAnimator && vehicleIdx >= 0 && exitPos) {
                        vehicleAnimator.enableVehicle(vehicleIdx, exitPos);
                    }
                };

                // Take over a random AI vehicle
                driveRef.current = () => {
                    if (!vehicleAnimator || !drivingController || drivingController.active) return;
                    const idx = Math.floor(Math.random() * vehicleAnimator.vehicles.length);
                    const mesh = vehicleAnimator.getVehicleMesh(idx);
                    if (!mesh) return;
                    vehicleAnimator.disableVehicle(idx);
                    drivingController.enter(mesh, idx, controls);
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
            const dt = clock.getDelta();

            vehicleAnimator?.update(dt);
            pedestrianSystem?.update(dt);

            if (drivingController?.active) {
                drivingController.update(dt);
                if (speedRef.current) {
                    speedRef.current.textContent = Math.abs(Math.round(drivingController.velocity * 3.6));
                }
            } else {
                controls.update();
            }

            renderer.render(scene, camera);
        }

        // ─── Resize ───────────────────────────────────────────────────
        const onResize = () => {
            const w = mount.clientWidth, h = mount.clientHeight;
            if (!w || !h) return;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
        };
        window.addEventListener('resize', onResize);

        init();
        animate();

        return () => {
            cancelled = true;
            cancelAnimationFrame(rafId);
            window.removeEventListener('resize', onResize);
            driveRef.current = null;
            if (drivingController) {
                drivingController.onExit = null;
                drivingController.exit(); // removes its key listeners
            }
            controls.dispose();
            scene.traverse(obj => {
                obj.geometry?.dispose();
                const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
                mats.forEach(m => m.dispose());
            });
            renderer.dispose();
            renderer.domElement.remove();
        };
    }, []);

    return (
        <div className={styles.page}>
            <div ref={mountRef} className={styles.mount} />

            {status && <div className={styles.status}>{status}</div>}

            {ready && !driving && (
                <button className={styles.driveBtn} onClick={() => driveRef.current?.()}>
                    🚗 Drive
                </button>
            )}

            {driving && (
                <div className={styles.hud}>
                    <div className={styles.speed}>
                        <span ref={speedRef}>0</span>
                        <span className={styles.unit}>km/h</span>
                    </div>
                    <div className={styles.keys}>
                        WASD / Arrows to drive · Esc to exit
                    </div>
                </div>
            )}
        </div>
    );
}
