import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AssetManager } from './core/AssetManager.js';
import { CityRenderer } from './core/CityRenderer.js';
import { CityGenerator } from './logic/CityGenerator.js';
import { RoadGraph } from './logic/RoadGraph.js';
import { SidewalkGraph } from './logic/SidewalkGraph.js';
import { VehicleAnimator } from './logic/VehicleAnimator.js';
import { PedestrianSystem } from './logic/PedestrianSystem.js';
import { DrivingController } from './logic/DrivingController.js';

// ─── Setup Scene ──────────────────────────────────────────────────────
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa0a0a0);
scene.fog = new THREE.Fog(0xa0a0a0, 10, 500);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 1, 1000);
camera.position.set(0, 50, 50);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

// ─── Lights ───────────────────────────────────────────────────────────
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
// ─── Ground Plane ─────────────────────────────────────────────────────
const groundGeo = new THREE.PlaneGeometry(2000, 2000);
const groundMat = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.8, metalness: 0.2 });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.1; // Slightly below roads to avoid z-fighting
ground.receiveShadow = true;
scene.add(ground);

scene.add(dirLight);

// ─── Controls ─────────────────────────────────────────────────────────
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0, 0);

// ─── UI References ────────────────────────────────────────────────────
const statusEl = document.getElementById('status');
const driveBtn = document.getElementById('drive-btn');
const drivingHud = document.getElementById('driving-hud');

// ─── Animation System References ──────────────────────────────────────
let vehicleAnimator = null;
let pedestrianSystem = null;
let drivingController = null;
const clock = new THREE.Clock();

// ─── App Logic ────────────────────────────────────────────────────────
async function init() {
    try {
        const assetManager = new AssetManager();
        await assetManager.loadManifest();
        statusEl.textContent = `Manifest loaded. ${assetManager.assets.length} assets. Loading models...`;

        await assetManager.loadAllModels();
        statusEl.textContent = 'Models loaded. Generating city...';

        const cityRenderer = new CityRenderer(scene, assetManager);

        // Generate city — config comes from info.json
        const generator = new CityGenerator(assetManager);
        const items = generator.generate();

        // Render static city
        cityRenderer.renderItems(items);

        // ── Phase 5: Build road graph and animate vehicles ──
        statusEl.textContent = 'Building graphs...';

        const roadGraph = new RoadGraph();
        roadGraph.buildFromGenerator(generator);

        const sidewalkGraph = new SidewalkGraph();
        sidewalkGraph.buildFromGenerator(generator);

        // Init AI vehicle animator
        vehicleAnimator = new VehicleAnimator(scene, assetManager, roadGraph, {
            poolSize: 30,
            speed: 25,
            pathLength: 8
        });
        vehicleAnimator.init();

        // Init Pedestrian System
        pedestrianSystem = new PedestrianSystem(scene, assetManager, sidewalkGraph, {
            count: 40,
            speed: 8 // Walking speed
        });
        pedestrianSystem.init();

        // Init driving controller
        drivingController = new DrivingController(camera, scene);
        drivingController.onEnter = () => {
            driveBtn.style.display = 'none';
            drivingHud.style.display = 'block';
        };
        drivingController.onExit = (vehicleIdx, exitPos) => {
            driveBtn.style.display = 'block';
            drivingHud.style.display = 'none';
            // Re-enable AI for the released vehicle
            if (vehicleAnimator && vehicleIdx >= 0 && exitPos) {
                vehicleAnimator.enableVehicle(vehicleIdx, exitPos);
            }
        };

        // Drive button click — take over a random AI vehicle
        driveBtn.addEventListener('click', () => {
            if (!vehicleAnimator || !drivingController) return;

            // Pick a random AI vehicle
            const idx = Math.floor(Math.random() * vehicleAnimator.vehicles.length);
            const mesh = vehicleAnimator.getVehicleMesh(idx);
            if (!mesh) return;

            // Disable AI for this vehicle
            vehicleAnimator.disableVehicle(idx);

            // Enter driving mode
            drivingController.enter(mesh, idx, controls);
        });

        // Show drive button
        driveBtn.style.display = 'block';

        statusEl.textContent = `City Generated! ${items.length} objects + ${vehicleAnimator.vehicles.length} AI vehicles. Click 🚗 Drive to take control!`;
        statusEl.style.display = 'none';
    } catch (err) {
        console.error(err);
        statusEl.textContent = 'Error: ' + err.message;
    }
}

// ─── Animation Loop ──────────────────────────────────────────────────
function animate() {
    requestAnimationFrame(animate);

    const dt = clock.getDelta();

    // Update AI vehicles
    if (vehicleAnimator) {
        vehicleAnimator.update(dt);
    }

    // Update Pedestrians
    if (pedestrianSystem) {
        pedestrianSystem.update(dt);
    }

    // Update driving controller (if active, overrides camera)
    if (drivingController && drivingController.active) {
        drivingController.update(dt);

        // Update speed display
        const speedEl = document.getElementById('speed-display');
        if (speedEl) {
            const kmh = Math.abs(Math.round(drivingController.velocity * 3.6));
            speedEl.textContent = kmh;
        }
    } else {
        controls.update();
    }

    renderer.render(scene, camera);
}

// ─── Resize ──────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

init();
animate();
