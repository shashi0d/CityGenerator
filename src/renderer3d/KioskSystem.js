/**
 * KioskSystem — interactive display kiosks placed in the city.
 *
 * Each kiosk is a glowing pillar with an emissive screen panel.
 * KioskSystem.checkProximity(avPos) returns the nearest kiosk within
 * trigger range (so the ThreeDPage can show a notification).
 */

import * as THREE from 'three';

const TRIGGER_RADIUS = 25; // units — how close AV needs to be to trigger

export class KioskSystem {
    /**
     * @param {THREE.Scene} scene
     * @param {import('../city/CityMap.js').CityMap} cityMap
     */
    constructor(scene, cityMap) {
        this.scene   = scene;
        this.cityMap = cityMap;

        /** @type {Map<string, { kiosk: object, mesh: THREE.Group, triggered: boolean }>} */
        this._kiosks = new Map();
    }

    /* ─────────────────────────────────────────────────────────────────
       Build kiosk meshes in scene
    ───────────────────────────────────────────────────────────────── */

    build() {
        const kioskDefs = this.cityMap.kiosks;

        kioskDefs.forEach(k => {
            const group = this._buildMesh(k.label);
            group.position.set(k.x, 0, k.z);
            group.name = `kiosk-${k.id}`;
            this.scene.add(group);

            this._kiosks.set(k.id, {
                kiosk:     k,
                mesh:      group,
                triggered: false,
            });
        });
    }

    /* ─────────────────────────────────────────────────────────────────
       Proximity check — call every frame with AV position
    ───────────────────────────────────────────────────────────────── */

    /**
     * @param {THREE.Vector3} avPosition
     * @returns {{ kiosk: object, mesh: THREE.Group } | null}
     */
    checkProximity(avPosition) {
        let nearest     = null;
        let nearestDist = TRIGGER_RADIUS;

        this._kiosks.forEach(entry => {
            if (entry.triggered) return; // already triggered this run
            const { mesh, kiosk } = entry;
            const dist = new THREE.Vector3(kiosk.x, 0, kiosk.z)
                .distanceTo(new THREE.Vector3(avPosition.x, 0, avPosition.z));

            if (dist < nearestDist) {
                nearestDist = dist;
                nearest     = entry;
            }
        });

        return nearest ? { kiosk: nearest.kiosk, mesh: nearest.mesh } : null;
    }

    /**
     * Mark a kiosk as triggered (won't fire again this ride).
     * @param {string} kioskId
     */
    markTriggered(kioskId) {
        const entry = this._kiosks.get(kioskId);
        if (entry) entry.triggered = true;
    }

    /** Reset all triggered flags (call at start of each new ride). */
    resetTriggers() {
        this._kiosks.forEach(entry => { entry.triggered = false; });
    }

    /**
     * Get world position of a kiosk screen (for camera zoom-to-target).
     * @param {string} kioskId
     * @returns {THREE.Vector3 | null}
     */
    screenWorldPosition(kioskId) {
        const entry = this._kiosks.get(kioskId);
        if (!entry) return null;
        const screen = entry.mesh.getObjectByName('kioskScreen');
        if (!screen) return entry.mesh.position.clone().add(new THREE.Vector3(0, 2, 0));
        return screen.getWorldPosition(new THREE.Vector3());
    }

    /* ─────────────────────────────────────────────────────────────────
       Animate — pulse the screen emissive colour
    ───────────────────────────────────────────────────────────────── */

    update(delta, elapsedTime) {
        this._kiosks.forEach(({ mesh }) => {
            const screen = mesh.getObjectByName('kioskScreen');
            if (screen?.material) {
                const pulse = 0.7 + 0.3 * Math.sin(elapsedTime * 2.5);
                screen.material.emissiveIntensity = pulse;
            }
        });
    }

    /* ─────────────────────────────────────────────────────────────────
       Private: build a single kiosk mesh
    ───────────────────────────────────────────────────────────────── */

    _buildMesh(label) {
        const group = new THREE.Group();

        /* Base */
        const baseGeo = new THREE.CylinderGeometry(0.8, 1.0, 0.3, 8);
        const baseMat = new THREE.MeshLambertMaterial({ color: 0x2A2A3E });
        group.add(new THREE.Mesh(baseGeo, baseMat));

        /* Pillar */
        const pillarGeo = new THREE.CylinderGeometry(0.22, 0.25, 2.8, 8);
        const pillarMat = new THREE.MeshPhysicalMaterial({ color: 0x3A3A5E, metalness: 0.6, roughness: 0.3 });
        const pillar    = new THREE.Mesh(pillarGeo, pillarMat);
        pillar.position.y = 1.55;
        pillar.castShadow = true;
        group.add(pillar);

        /* Screen panel */
        const screenGeo = new THREE.PlaneGeometry(1.1, 0.75);
        const screenMat = new THREE.MeshStandardMaterial({
            color:            0x1A3AFF,
            emissive:         new THREE.Color(0x1A3AFF),
            emissiveIntensity: 0.9,
            side:             THREE.DoubleSide,
        });
        const screen    = new THREE.Mesh(screenGeo, screenMat);
        screen.position.set(0, 2.7, 0.26);
        screen.name = 'kioskScreen';
        group.add(screen);

        /* Accent ring */
        const ringGeo = new THREE.TorusGeometry(0.65, 0.06, 6, 20);
        const ringMat = new THREE.MeshBasicMaterial({ color: 0x5457E5 });
        const ring    = new THREE.Mesh(ringGeo, ringMat);
        ring.position.y = 2.9;
        ring.rotation.x = Math.PI / 2;
        group.add(ring);

        /* Text label (canvas texture) */
        const labelMesh = this._makeLabel(label);
        if (labelMesh) {
            labelMesh.position.set(0, 3.5, 0.27);
            group.add(labelMesh);
        }

        return group;
    }

    _makeLabel(text) {
        try {
            const canvas  = document.createElement('canvas');
            canvas.width  = 256;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = 'transparent';
            ctx.clearRect(0, 0, 256, 64);
            ctx.fillStyle = '#FFFFFF';
            ctx.font = 'bold 22px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, 128, 32);

            const tex  = new THREE.CanvasTexture(canvas);
            const geo  = new THREE.PlaneGeometry(1.1, 0.28);
            const mat  = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide });
            return new THREE.Mesh(geo, mat);
        } catch {
            return null;
        }
    }
}
