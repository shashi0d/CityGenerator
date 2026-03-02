import * as THREE from 'three';

/**
 * DrivingController — Player-controlled vehicle with Asphalt-style chase camera.
 *
 * WASD/Arrow controls for steering and acceleration.
 * Third-person camera follows behind and above the vehicle.
 * ESC exits driving mode back to orbit camera.
 */
export class DrivingController {
    /**
     * @param {THREE.Camera} camera
     * @param {THREE.Scene} scene
     */
    constructor(camera, scene) {
        this.camera = camera;
        this.scene = scene;

        // Vehicle state
        this.active = false;
        this.vehicleMesh = null;
        this.vehicleIndex = -1;

        // Physics-lite
        this.velocity = 0;          // Current speed (units/s)
        this.maxSpeed = 42;         // Max forward speed (~150 km/h)
        this.maxReverse = -20;      // Max reverse speed
        this.acceleration = 35;     // Acceleration rate
        this.brakeForce = 50;       // Braking deceleration
        this.friction = 12;         // Passive deceleration
        this.steerAngle = 0;        // Current steering angle
        this.steerSpeed = 2.5;      // Steering rate (rad/s)
        this.maxSteer = 0.04;       // Max steering per frame at max speed
        this.heading = 0;           // Current heading (radians)

        // Chase camera settings
        this.camDistance = 20;      // Distance behind vehicle
        this.camHeight = 10;        // Height above vehicle
        this.camLookAhead = 12;     // Look-at point ahead of vehicle
        this.camSmooth = 4;         // Camera follow smoothing factor
        this.camCurrentPos = new THREE.Vector3();
        this.camCurrentLookAt = new THREE.Vector3();
        this.camInitialized = false;

        // Saved orbit camera state (for restoring on exit)
        this.savedCamPos = new THREE.Vector3();
        this.savedCamTarget = new THREE.Vector3();

        // Input state
        this.keys = {
            forward: false,
            backward: false,
            left: false,
            right: false
        };

        // Callbacks
        this.onEnter = null;
        this.onExit = null;

        // Bind event handlers
        this._onKeyDown = this._handleKeyDown.bind(this);
        this._onKeyUp = this._handleKeyUp.bind(this);
    }

    /**
     * Enter driving mode — take control of a vehicle mesh.
     * @param {THREE.Object3D} vehicleMesh - The vehicle group to control
     * @param {number} vehicleIndex - Index in VehicleAnimator pool
     * @param {object} orbitControls - OrbitControls to disable
     */
    enter(vehicleMesh, vehicleIndex, orbitControls) {
        if (this.active) return;

        this.active = true;
        this.vehicleMesh = vehicleMesh;
        this.vehicleIndex = vehicleIndex;

        // Reset physics
        this.velocity = 0;
        this.steerAngle = 0;
        this.heading = vehicleMesh.rotation.y - Math.PI / 2; // Adjust for FBX model facing (X-axis)

        // Save and disable orbit camera
        this.savedCamPos.copy(this.camera.position);
        if (orbitControls.target) {
            this.savedCamTarget.copy(orbitControls.target);
        }
        orbitControls.enabled = false;
        this.orbitControls = orbitControls;

        // Init chase camera behind vehicle
        this.camInitialized = false;

        // Listen for input
        window.addEventListener('keydown', this._onKeyDown);
        window.addEventListener('keyup', this._onKeyUp);

        console.log('🚗 Driving mode entered');
        if (this.onEnter) this.onEnter();
    }

    /**
     * Exit driving mode — restore orbit camera.
     */
    exit() {
        if (!this.active) return;

        this.active = false;

        // Restore orbit camera
        this.camera.position.copy(this.savedCamPos);
        if (this.orbitControls) {
            this.orbitControls.target.copy(this.savedCamTarget);
            this.orbitControls.enabled = true;
        }

        // Stop listening
        window.removeEventListener('keydown', this._onKeyDown);
        window.removeEventListener('keyup', this._onKeyUp);

        // Reset keys
        for (const k in this.keys) this.keys[k] = false;

        const exitIndex = this.vehicleIndex;
        const exitPos = this.vehicleMesh ? this.vehicleMesh.position.clone() : null;
        this.vehicleMesh = null;
        this.vehicleIndex = -1;

        console.log('🚗 Driving mode exited');
        if (this.onExit) this.onExit(exitIndex, exitPos);
    }

    /**
     * Update vehicle physics and chase camera. Call each frame.
     * @param {number} dt - Delta time in seconds
     */
    update(dt) {
        if (!this.active || !this.vehicleMesh) return;

        // Clamp dt to avoid physics explosion on tab switch
        dt = Math.min(dt, 0.1);

        // ── Acceleration / Braking ──
        if (this.keys.forward) {
            this.velocity += this.acceleration * dt;
        } else if (this.keys.backward) {
            if (this.velocity > 0) {
                // Braking
                this.velocity -= this.brakeForce * dt;
            } else {
                // Reversing
                this.velocity -= this.acceleration * 0.5 * dt;
            }
        } else {
            // Friction — slow down naturally
            if (this.velocity > 0) {
                this.velocity = Math.max(0, this.velocity - this.friction * dt);
            } else if (this.velocity < 0) {
                this.velocity = Math.min(0, this.velocity + this.friction * dt);
            }
        }

        // Clamp speed
        this.velocity = Math.max(this.maxReverse, Math.min(this.maxSpeed, this.velocity));

        // ── Steering ──
        // Turn rate decreases at higher speed (more realistic)
        const speedFactor = 1 - Math.abs(this.velocity) / (this.maxSpeed * 1.5);
        const turnRate = this.steerSpeed * (0.3 + speedFactor * 0.7);

        if (this.keys.left) {
            this.heading += turnRate * dt * Math.sign(Math.max(0.5, Math.abs(this.velocity)));
        }
        if (this.keys.right) {
            this.heading -= turnRate * dt * Math.sign(Math.max(0.5, Math.abs(this.velocity)));
        }

        // ── Move vehicle ──
        const moveX = Math.sin(this.heading) * this.velocity * dt;
        const moveZ = Math.cos(this.heading) * this.velocity * dt;

        this.vehicleMesh.position.x += moveX;
        this.vehicleMesh.position.z += moveZ;
        this.vehicleMesh.position.y = 0; // Keep on ground
        this.vehicleMesh.rotation.y = this.heading + Math.PI / 2; // +90° for FBX model facing

        // ── Chase Camera ──
        this._updateChaseCamera(dt);
    }

    /**
     * Asphalt-style chase camera — smooth follow behind vehicle.
     */
    _updateChaseCamera(dt) {
        const vPos = this.vehicleMesh.position;

        // Ideal camera position: behind and above vehicle
        const idealX = vPos.x - Math.sin(this.heading) * this.camDistance;
        const idealZ = vPos.z - Math.cos(this.heading) * this.camDistance;
        const idealY = vPos.y + this.camHeight;

        // Ideal look-at: slightly ahead of vehicle
        const lookX = vPos.x + Math.sin(this.heading) * this.camLookAhead;
        const lookZ = vPos.z + Math.cos(this.heading) * this.camLookAhead;
        const lookY = vPos.y + 3;

        if (!this.camInitialized) {
            // Snap camera to position on first frame
            this.camCurrentPos.set(idealX, idealY, idealZ);
            this.camCurrentLookAt.set(lookX, lookY, lookZ);
            this.camInitialized = true;
        } else {
            // Smooth follow (lerp)
            const f = 1 - Math.exp(-this.camSmooth * dt);
            this.camCurrentPos.lerp(new THREE.Vector3(idealX, idealY, idealZ), f);
            this.camCurrentLookAt.lerp(new THREE.Vector3(lookX, lookY, lookZ), f);
        }

        this.camera.position.copy(this.camCurrentPos);
        this.camera.lookAt(this.camCurrentLookAt);
    }

    // ── Input Handlers ──

    _handleKeyDown(e) {
        switch (e.code) {
            case 'KeyW': case 'ArrowUp':
                this.keys.forward = true; e.preventDefault(); break;
            case 'KeyS': case 'ArrowDown':
                this.keys.backward = true; e.preventDefault(); break;
            case 'KeyA': case 'ArrowLeft':
                this.keys.left = true; e.preventDefault(); break;
            case 'KeyD': case 'ArrowRight':
                this.keys.right = true; e.preventDefault(); break;
            case 'Escape':
                this.exit(); break;
        }
    }

    _handleKeyUp(e) {
        switch (e.code) {
            case 'KeyW': case 'ArrowUp':
                this.keys.forward = false; break;
            case 'KeyS': case 'ArrowDown':
                this.keys.backward = false; break;
            case 'KeyA': case 'ArrowLeft':
                this.keys.left = false; break;
            case 'KeyD': case 'ArrowRight':
                this.keys.right = false; break;
        }
    }
}
