import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AssetManager } from './core/AssetManager.js';
import { CityRenderer } from './core/CityRenderer.js';
import { CityGenerator } from './logic/CityGenerator.js';

// ─── Scene ────────────────────────────────────────────────────────────
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87CEEB); // Sky blue
scene.fog = new THREE.FogExp2(0x87CEEB, 0.0008);

// ─── Camera ───────────────────────────────────────────────────────────
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 1, 8000);
camera.position.set(400, 500, 700);
camera.lookAt(0, 0, 0);

// ─── Renderer ─────────────────────────────────────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

// ─── Lighting (improved for FBX models) ───────────────────────────────
// Ambient - soft fill from all directions
const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
scene.add(ambientLight);

// Hemisphere - sky/ground color
const hemiLight = new THREE.HemisphereLight(0x87CEEB, 0x556633, 0.6);
hemiLight.position.set(0, 200, 0);
scene.add(hemiLight);

// Main Directional (sun)
const sunLight = new THREE.DirectionalLight(0xFFF4E0, 2.0);
sunLight.position.set(300, 500, 200);
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 4096;
sunLight.shadow.mapSize.height = 4096;
const shadowSize = 1200;
sunLight.shadow.camera.left = -shadowSize;
sunLight.shadow.camera.right = shadowSize;
sunLight.shadow.camera.top = shadowSize;
sunLight.shadow.camera.bottom = -shadowSize;
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 2000;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);

// Fill light from opposite side
const fillLight = new THREE.DirectionalLight(0x8899BB, 0.5);
fillLight.position.set(-200, 200, -200);
scene.add(fillLight);

// ─── Controls ─────────────────────────────────────────────────────────
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI / 2 - 0.05;
controls.minDistance = 50;
controls.maxDistance = 4000;

// ─── Ground Plane ─────────────────────────────────────────────────────
const groundGeo = new THREE.PlaneGeometry(8000, 8000);
const groundMat = new THREE.MeshStandardMaterial({
    color: 0x5a7a4a, // Muted green (grass)
    roughness: 0.95,
    metalness: 0.0
});
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.15;
ground.receiveShadow = true;
scene.add(ground);

// ─── UI ───────────────────────────────────────────────────────────────
const statusEl = document.getElementById('status');

// ─── App Logic ────────────────────────────────────────────────────────
async function init() {
    try {
        const assetManager = new AssetManager();
        await assetManager.loadManifest();
        statusEl.textContent = `Manifest loaded. ${assetManager.assets.length} assets. Loading models...`;

        await assetManager.loadAllModels();
        statusEl.textContent = 'Models loaded. Generating city...';

        const cityRenderer = new CityRenderer(scene, assetManager);

        // Generate city — 5×5 blocks with significant size variation
        const generator = new CityGenerator(assetManager, {
            gridX: 5,
            gridZ: 5,
            minSegments: 5,
            maxSegments: 14
        });
        const items = generator.generate();

        // Render
        cityRenderer.renderItems(items);
        statusEl.textContent = `City Generated! ${items.length} objects placed. Use mouse to navigate.`;

    } catch (err) {
        console.error(err);
        statusEl.textContent = 'Error: ' + err.message;
    }
}

// ─── Animation Loop ──────────────────────────────────────────────────
function animate() {
    requestAnimationFrame(animate);
    controls.update();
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
