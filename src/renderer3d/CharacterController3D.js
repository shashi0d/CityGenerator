/**
 * CharacterController3D — manages character meshes in the 3D scene.
 *
 * Supports two modes:
 *  1. FBX character — cloned from AssetManager's 'character' model with AnimationMixer
 *  2. Procedural fallback — simple capsule + sphere if no AssetManager / model unavailable
 *
 * The mesh exposes `userData.direction` so the chase camera can follow.
 *
 * Usage:
 *   const charCtrl = new CharacterController3D(scene);
 *   const mesh = charCtrl.getOrCreate('sarah', { x, y, z }, assetManager);
 *   charCtrl.walkPath('sarah', waypoints);
 *   // call charCtrl.update(delta) every frame
 */

import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export class CharacterController3D {

    /** @param {THREE.Scene} scene */
    constructor(scene) {
        this.scene = scene;
        /** @type {Map<string, THREE.Group>} */
        this.characters = new Map();
        /** @type {Map<string, THREE.AnimationMixer>} */
        this._mixers = new Map();
        /** @type {Map<string, { idle: THREE.AnimationAction|null, walk: THREE.AnimationAction|null }>} */
        this._actions = new Map();
    }

    /* ─────────────────────────────────────────────────────────────────────
       Public API
    ───────────────────────────────────────────────────────────────────── */

    /**
     * Get existing mesh or create a new one for the given character ID.
     * @param {string} id
     * @param {{ x: number, y: number, z: number }} [startPos]
     * @param {import('../core/AssetManager.js').AssetManager} [assetManager]
     * @returns {THREE.Group}
     */
    getOrCreate(id, startPos = { x: 0, y: 0, z: 0 }, assetManager = null) {
        if (this.characters.has(id)) return this.characters.get(id);

        let group;

        const original = assetManager?.getModel('character');
        if (original) {
            group = this._buildFbxCharacter(id, original);
        } else {
            group = this._buildProceduralCharacter(id);
        }

        group.position.set(startPos.x, startPos.y ?? 0, startPos.z);
        this.scene.add(group);
        this.characters.set(id, group);
        return group;
    }

    /**
     * Start walking along a list of path waypoints.
     * Cross-fades from idle to walk animation.
     * @param {string} id
     * @param {Array<{x:number, z:number}>} waypoints
     * @param {number} [speed]
     * @param {Function|null} [onComplete]  called once when the path is finished
     */
    walkPath(id, waypoints, speed = 4.5, onComplete = null) {
        const mesh = this.getOrCreate(id);
        if (!waypoints?.length) return;

        const pts = waypoints.map(p =>
            new THREE.Vector3(p.x ?? 0, 0, p.z ?? 0)
        );

        /* Teleport to first waypoint */
        mesh.position.set(pts[0].x, 0, pts[0].z);

        mesh.userData.path = pts;
        mesh.userData.pathIndex = 0;
        mesh.userData.walkProgress = 0;
        mesh.userData.walkSpeed = speed;
        mesh.userData.isWalking = pts.length > 1;
        mesh.userData.onWalkComplete = onComplete;

        /* Crossfade: idle → walk */
        if (pts.length > 1) this._crossFadeTo(id, 'walk', 0.25);
    }

    /** Make the character idle (stop walking, crossfade to idle animation). */
    idle(id) {
        const mesh = this.characters.get(id);
        if (!mesh) return;
        mesh.userData.isWalking = false;
        this._crossFadeTo(id, 'idle', 0.35);
    }

    /**
     * Pose the character in a seated position using bone manipulation.
     * Freezes the animation mixer and rotates leg bones to create a sit pose.
     * Works best with Mixamo-rigged FBX; falls back gracefully for procedural meshes.
     * @param {string} id
     */
    sit(id) {
        const mesh = this.characters.get(id);
        if (!mesh) return;

        /* Stop walking + freeze animation */
        mesh.userData.isWalking = false;
        const actions = this._actions.get(id);
        if (actions?.idle) {
            actions.idle.setEffectiveTimeScale(0);
            actions.idle.setEffectiveWeight(1);
        }
        if (actions?.walk && actions.walk !== actions.idle) {
            actions.walk.setEffectiveWeight(0);
        }

        if (mesh.userData.hasFbx) {
            this._applySeatedPose(mesh);
        } else {
            /* Procedural fallback — squat the body down */
            const body = mesh.children.find(c => c.isMesh);
            if (body) body.position.y = 0.55;
        }
    }

    /** @returns {THREE.Group | null} */
    get(id) { return this.characters.get(id) ?? null; }

    /* ─────────────────────────────────────────────────────────────────────
       update(delta) — call every frame
    ───────────────────────────────────────────────────────────────────── */

    update(delta) {
        /* Tick all AnimationMixers */
        this._mixers.forEach(mixer => mixer.update(delta));

        /* Move each character along its path */
        this.characters.forEach((mesh, id) => {
            if (!mesh.userData.isWalking) return;

            /* Override arm bones after mixer so T-posed arms hang naturally */
            if (mesh.userData.hasFbx) this._applyNaturalArmPose(mesh);

            const { path, pathIndex, walkSpeed } = mesh.userData;
            if (pathIndex >= path.length - 1) {
                mesh.userData.isWalking = false;
                this._crossFadeTo(id, 'idle', 0.35);
                const cb = mesh.userData.onWalkComplete;
                mesh.userData.onWalkComplete = null;
                if (cb) cb();
                return;
            }

            const from = path[pathIndex];
            const to = path[pathIndex + 1];
            const segLen = from.distanceTo(to);
            if (segLen < 0.001) { mesh.userData.pathIndex++; return; }

            mesh.userData.walkProgress += (walkSpeed * delta) / segLen;

            if (mesh.userData.walkProgress >= 1) {
                mesh.userData.pathIndex++;
                mesh.userData.walkProgress = 0;
                return;
            }

            /* Interpolate position */
            mesh.position.lerpVectors(from, to, mesh.userData.walkProgress);
            /* Procedural bob only for non-FBX meshes */
            if (!mesh.userData.hasFbx) {
                mesh.position.y = Math.abs(
                    Math.sin(mesh.userData.walkProgress * Math.PI * 8)
                ) * 0.05;
            }

            /* Face direction of travel */
            const dir = to.clone().sub(from).normalize();
            if (dir.lengthSq() > 0.001) {
                mesh.userData.direction = dir;
                mesh.rotation.y = Math.atan2(dir.x, dir.z);
            }
        });
    }

    dispose() {
        this._mixers.forEach(mixer => mixer.stopAllAction());
        this._mixers.clear();
        this._actions.clear();
        this.characters.forEach(mesh => this.scene.remove(mesh));
        this.characters.clear();
    }

    /* ─────────────────────────────────────────────────────────────────────
       Private helpers
    ───────────────────────────────────────────────────────────────────── */

    /**
     * Override arm bones to a natural hanging-at-sides pose.
     * Called every frame while walking to counteract T-pose from the animation clip.
     * Uses the same bone-name matching convention as _applySeatedPose.
     * @param {THREE.Group} mesh
     */
    _applyNaturalArmPose(mesh) {
        mesh.traverse(obj => {
            if (!obj.isBone && obj.type !== 'Bone') return;
            const name = obj.name.toLowerCase();

            const isLeft = name.includes('left') || name.endsWith('.l');
            const isRight = name.includes('right') || name.endsWith('.r');

            /* Upper arms — bring down from T-pose (z ≈ ±90°) to natural hang (z ≈ 0) */
            if (
                name.includes('arm') &&
                !name.includes('forearm') &&
                !name.includes('shoulder') &&
                (isLeft || isRight)
            ) {
                /* Small residual outward angle looks natural while walking */
                obj.rotation.z = isLeft ? Math.PI * 0.08 : -Math.PI * 0.08;
                obj.rotation.x = 0;
            }

            /* Forearms — neutral (no elbow bend) */
            if (name.includes('forearm') || name.includes('lowerarm')) {
                obj.rotation.x = 0;
                obj.rotation.z = 0;
            }
        });
    }

    /**
     * Apply a seated bone pose to a Mixamo-style FBX character.
     * Rotates upper-leg and lower-leg bones to simulate sitting.
     * Bone names are matched case-insensitively against common Mixamo/Unity patterns.
     * @param {THREE.Group} mesh
     */
    _applySeatedPose(mesh) {
        /* Bone-name fragments to match (case-insensitive) */
        const UPPER_LEG = ['upleg', 'upperleg', 'thigh'];
        const LOWER_LEG = ['lowerleg', 'calf', 'shin', 'knee'];

        const upperBones = [];
        const lowerBones = [];
        const upperArms = []; // { bone, isLeft }
        const forearmBones = [];

        mesh.traverse(obj => {
            if (!obj.isBone && obj.type !== 'Bone') return;
            const name = obj.name.toLowerCase();
            if (name.includes('foot') || name.includes('toe')) return;

            const isLeft = name.includes('left') || name.endsWith('.l');
            const isRight = name.includes('right') || name.endsWith('.r');

            if (UPPER_LEG.some(k => name.includes(k))) {
                upperBones.push(obj);
            } else if (
                LOWER_LEG.some(k => name.includes(k)) ||
                (/\bleg\b/.test(name) && !name.includes('upleg'))
            ) {
                lowerBones.push(obj);
            } else if (name.includes('forearm') || name.includes('lowerarm')) {
                forearmBones.push(obj);
            } else if (
                name.includes('arm') &&
                !name.includes('forearm') &&
                !name.includes('shoulder') &&
                (isLeft || isRight)
            ) {
                upperArms.push({ bone: obj, isLeft });
            }
        });

        /* Upper legs: rotate forward ~85° (thighs become horizontal) */
        upperBones.forEach(bone => { bone.rotation.x = -Math.PI * 0.47; });

        /* Lower legs: bend knees back ~80° to keep shins vertical */
        lowerBones.forEach(bone => { bone.rotation.x = Math.PI * 0.44; });

        /* Upper arms: drop from T-pose down toward lap.
           Left arm: +Z brings it down; right arm: -Z (mirrored). */
        upperArms.forEach(({ bone, isLeft }) => {
            bone.rotation.z = isLeft ? Math.PI * 0.52 : -Math.PI * 0.52;
            bone.rotation.x = Math.PI * 0.12; // slight forward lean over thighs
        });

        /* Forearms: slight elbow bend so hands rest on thighs */
        forearmBones.forEach(bone => {
            bone.rotation.x = Math.PI * 0.20;
        });
    }

    /**
     * Build a character from the loaded FBX original using SkeletonUtils.clone.
     * @param {string} id
     * @param {THREE.Group} original
     */
    _buildFbxCharacter(id, original) {
        const clone = SkeletonUtils.clone(original);
        clone.name = `character-${id}`;

        /* Shadows */
        clone.traverse(child => {
            if (child.isMesh) {
                child.castShadow = true;
                child.receiveShadow = true;
            }
        });

        /* AnimationMixer — bound to the clone, not the original */
        const mixer = new THREE.AnimationMixer(clone);
        this._mixers.set(id, mixer);

        const anims = original.animations ?? [];

        /* Heuristic: animation[0] = walk (the only anim in character.fbx).
           We create a synthetic idle action that simply holds the first frame. */
        let walkAction = null;
        let idleAction = null;

        if (anims.length >= 2) {
            /* If two animations exist assume [0]=idle [1]=walk */
            idleAction = mixer.clipAction(anims[0]);
            walkAction = mixer.clipAction(anims[1]);
        } else if (anims.length === 1) {
            /* Single animation — use it for both. Idle will play at 0 speed. */
            walkAction = mixer.clipAction(anims[0]);
            idleAction = mixer.clipAction(anims[0]);
        }

        if (idleAction) {
            idleAction.play();
            idleAction.setEffectiveTimeScale(0.0); // frozen = idle pose
        }
        if (walkAction && walkAction !== idleAction) {
            walkAction.play();
            walkAction.weight = 0;
        }

        this._actions.set(id, { idle: idleAction, walk: walkAction });

        /* userData for the movement system */
        clone.userData = {
            characterId: id,
            hasFbx: true,
            direction: new THREE.Vector3(0, 0, -1),
            isWalking: false,
            path: [],
            pathIndex: 0,
            walkProgress: 0,
            walkSpeed: 4.5,
            onWalkComplete: null,
        };

        return clone;
    }

    /** Procedural capsule + sphere (fallback when no FBX available). */
    _buildProceduralCharacter(id) {
        const group = new THREE.Group();
        group.name = `character-${id}`;

        const bodyGeo = new THREE.CapsuleGeometry(0.35, 1.3, 4, 12);
        const bodyMat = new THREE.MeshLambertMaterial({ color: 0xE07878 });
        const body = new THREE.Mesh(bodyGeo, bodyMat);
        body.position.y = 1.0;
        body.castShadow = true;
        group.add(body);

        const headGeo = new THREE.SphereGeometry(0.3, 10, 10);
        const headMat = new THREE.MeshLambertMaterial({ color: 0xF0C090 });
        const head = new THREE.Mesh(headGeo, headMat);
        head.position.y = 2.0;
        head.castShadow = true;
        group.add(head);

        group.userData = {
            characterId: id,
            hasFbx: false,
            direction: new THREE.Vector3(0, 0, -1),
            isWalking: false,
            path: [],
            pathIndex: 0,
            walkProgress: 0,
            walkSpeed: 4.5,
            onWalkComplete: null,
        };

        return group;
    }

    /**
     * Crossfade between 'idle' and 'walk' AnimationActions.
     * @param {string} id
     * @param {'idle'|'walk'} target
     * @param {number} duration  crossfade duration in seconds
     */
    _crossFadeTo(id, target, duration = 0.3) {
        const actions = this._actions.get(id);
        if (!actions) return;

        const { idle, walk } = actions;

        if (target === 'walk') {
            if (!walk) return;
            if (walk === idle) {
                /* Single-animation character — ensure action is enabled and running */
                walk.enabled = true;
                walk.setEffectiveTimeScale(1.0);
                walk.setEffectiveWeight(1.0);
                if (!walk.isRunning()) walk.play();
                return;
            }
            /* Crossfade idle → walk */
            if (idle) idle.crossFadeTo(walk, duration, true);
        } else {
            /* target === 'idle' */
            if (!idle) return;
            if (walk === idle) {
                /* Single-animation: freeze at first frame */
                idle.setEffectiveTimeScale(0.0);
                return;
            }
            if (walk) walk.crossFadeTo(idle, duration, true);
        }
    }
}
