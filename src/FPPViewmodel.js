// FPPViewmodel.js — Articulated low-poly FPP hands + optional Rifle & Sniper viewmodels
// Lightweight MeshLambertMaterial (zero PBR / zero shadow overhead) for locked 60 FPS.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const LOADOUT_ORDER = ['hands', 'rifle', 'sniper', 'm200', 'm82a1', 'melee', 'grenade'];

export const WEAPON_CONFIGS = {
  hands: {
    id: 'hands',
    label: 'Hands',
    magSize: 0,
    fireRate: 0.34,
    reloadTime: 0,
    holsterTime: 0.14,
    equipTime: 0.24,
    adsFov: 64,
    recoilPitch: 0,
    recoilKickZ: 0,
    usesScopeOverlay: false,
  },
  rifle: {
    id: 'rifle',
    label: 'AK-47',
    magSize: 30,
    fireRate: 0.11,
    reloadTime: 1.85,
    holsterTime: 0.20,
    equipTime: 0.48,
    adsFov: 48,
    recoilPitch: 0.018,
    recoilKickZ: 0.055,
    usesScopeOverlay: false,
  },
  sniper: {
    id: 'sniper',
    label: 'AWMP',
    magSize: 5,
    fireRate: 1.05,
    reloadTime: 2.15,
    holsterTime: 0.24,
    equipTime: 0.68,
    adsFov: 18,
    recoilPitch: 0.055,
    recoilKickZ: 0.11,
    usesScopeOverlay: true,
  },
  m200: {
    id: 'm200',
    label: 'M200',
    magSize: 7,
    fireRate: 1.38,
    reloadTime: 2.55,
    holsterTime: 0.28,
    equipTime: 0.84,
    adsFov: 15.5,
    adsFov10x: 8.0,
    recoilPitch: 0.088,
    recoilKickZ: 0.21,
    usesScopeOverlay: true,
    suppressed: true,
  },
  m82a1: {
    id: 'm82a1',
    label: 'M82A1',
    magSize: 10,
    fireRate: 1.48,
    reloadTime: 2.95,
    holsterTime: 0.28,
    equipTime: 0.78,
    adsFov: 22,
    adsFov8x: 11,
    recoilPitch: 0.068,
    recoilKickZ: 0.135,
    usesScopeOverlay: true,
  },
  melee: {
    id: 'melee',
    label: 'Kukri',
    magSize: 0,
    fireRate: 0.36,
    reloadTime: 0,
    holsterTime: 0.15,
    equipTime: 0.34,
    adsFov: 72,
    recoilPitch: 0,
    recoilKickZ: 0,
    usesScopeOverlay: false,
  },
  grenade: {
    id: 'grenade',
    label: 'Grenade',
    magSize: 3,
    fireRate: 0.85,
    reloadTime: 0.9,
    holsterTime: 0.16,
    equipTime: 0.42,
    adsFov: 72,
    recoilPitch: 0,
    recoilKickZ: 0,
    usesScopeOverlay: false,
  },
};

export class FPPViewmodel {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'FPPViewmodelRoot';
    this.root.visible = false;

    // Track disposable geometries & materials
    this._geos = [];
    this._mats = [];

    // Shared materials (low-poly faceted look matching campus mannequins)
    this._matSkin = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xdca88a }));
    this._matSleeve = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x243038 }));
    this._matCuff = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x37474f }));
    this._matGunDark = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x23272b }));
    this._matGunMid = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x3b4248 }));
    this._matGunAccent = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x5c666e }));
    this._matOpticGlass = this._trackMat(
      new THREE.MeshBasicMaterial({ color: 0x4cc9f0, transparent: true, opacity: 0.45 })
    );
    this._matFlash = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );

    // Base resting poses for unarmed hands (framed cleanly inside 48° vmCamera lower corners)
    this._baseLeftHand = new THREE.Vector3(-0.24, -0.175, -0.46);
    this._baseRightHand = new THREE.Vector3(0.24, -0.175, -0.46);

    // Build articulated hands
    this.leftHand = this._buildLowPolyHand(false);
    this.rightHand = this._buildLowPolyHand(true);
    this.leftHand.position.copy(this._baseLeftHand);
    this.rightHand.position.copy(this._baseRightHand);

    // Unarmed container
    this.unarmedGroup = new THREE.Group();
    this.unarmedGroup.add(this.leftHand, this.rightHand);
    this.root.add(this.unarmedGroup);

    // Weapon pivot (moves smoothly between hipfire & ADS center)
    this.weaponPivot = new THREE.Group();
    this.root.add(this.weaponPivot);

    this._matBlade = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xcbd5e1 }));
    this._matBladeEdge = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xf1f5f9 }));
    this._matGrenadeOlive = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x4b5d3b }));
    this._matGrenadeRing = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xd4a348 }));

    this.rifleRig = this._buildRifleRig();
    this.sniperRig = this._buildSniperRig();
    this.m200Rig = this._buildSniperRig();
    this.m82a1Rig = this._buildSniperRig();
    this.meleeRig = this._buildMeleeRig();
    this.grenadeRig = this._buildGrenadeRig();
    this.rifleRig.group.visible = false;
    this.sniperRig.group.visible = false;
    this.m200Rig.group.visible = false;
    this.m82a1Rig.group.visible = false;
    this.meleeRig.group.visible = false;
    this.grenadeRig.group.visible = false;
    this.weaponPivot.add(
      this.rifleRig.group,
      this.sniperRig.group,
      this.m200Rig.group,
      this.m82a1Rig.group,
      this.meleeRig.group,
      this.grenadeRig.group
    );

    // Load custom Blender weapon models (AK.glb, AWMP.glb, M200.glb, M82A1.glb, Kukri.glb) and auto-bind sockets
    this._loadCustomAK('./models/AK.glb');
    this._loadCustomSniper('./models/AWMP.glb', 'sniperRig', 'sniper', 'CustomAWMP');
    this._loadCustomSniper('./models/M200.glb', 'm200Rig', 'm200', 'CustomM200');
    this._loadCustomSniper('./models/M82A1.glb', 'm82a1Rig', 'm82a1', 'CustomM82A1');
    this._loadCustomMelee('./models/Kukri.glb');

    // Weapon & animation state
    this.mode = 'hands';
    this.owned = {
      hands: true,
      rifle: true,
      sniper: true,
      m200: true,
      m82a1: true,
      melee: true,
      grenade: true,
    };
    this.isHoldingGrenade = false;
    this.m82a1Zoom = 4; // 4x or 8x variable zoom (M82A1)
    this.m200Zoom = 5;  // 5x or 10x variable zoom (M200)
    this._tuningStorageKey = 'sunn_fpp_weapon_tuning_v1';
    this._weaponTuning = this._loadWeaponTuning();
    this.ammo = {
      rifle: WEAPON_CONFIGS.rifle.magSize,
      sniper: WEAPON_CONFIGS.sniper.magSize,
      m200: WEAPON_CONFIGS.m200.magSize,
      m82a1: WEAPON_CONFIGS.m82a1.magSize,
      grenade: WEAPON_CONFIGS.grenade.magSize,
    };
    this.isAiming = false;
    this.aimProgress = 0;
    this.isReloading = false;
    this._reloadElapsed = 0;
    this._fireCooldown = 0;
    this._flashTimer = 0;
    this._boltCycleElapsed = -1;
    this._boltCycleDelay = 0;
    this._boltCycleDuration = 0.80;

    // Melee & Grenade animation timers
    this._meleeSwingTimer = 0;
    this._meleeSwingDuration = 0.34;
    this._meleeSwingHeavy = false;
    this._grenadeThrowTimer = 0;
    this._grenadeThrowDuration = 0.72;
    this._grenadeUnderhand = false;

    // Two-phase weapon switch animation state ('idle' | 'holster' | 'draw')
    this._switchPhase = 'idle';
    this._switchElapsed = 0;
    this._switchDuration = 0;
    this._pendingMode = null;
    this._pendingAudio = null;
    this._switchDropFactor = 0;

    // Recoil, sway, hand interaction, and landing dip state
    this._recoilZ = 0;
    this._recoilRotX = 0;
    this._swayX = 0;
    this._swayY = 0;
    this._leftActionTimer = 0;
    this._rightActionTimer = 0;
    this._idleTimer = 0;
  }

  _buildMeleeRig() {
    const group = new THREE.Group();

    // Right forearm & hand gripping the tactical combat knife
    const hand = new THREE.Group();
    hand.add(this._box(0.088, 0.084, 0.42, this._matSleeve, 0.02, -0.05, 0.27, 0.16, -0.08, 0.08));
    hand.add(this._box(0.095, 0.09, 0.036, this._matCuff, 0.01, -0.02, 0.06, 0.12, -0.06, 0.06));
    hand.add(this._box(0.075, 0.068, 0.085, this._matSkin, 0, -0.012, 0.0));
    hand.add(this._box(0.026, 0.052, 0.058, this._matSkin, -0.036, 0.012, -0.022, 0.2, 0.3, -0.2));
    group.add(hand);

    // Combat knife: ergonomic grip, steel guard, bevelled tanto blade
    const knife = new THREE.Group();
    knife.position.set(-0.005, 0.015, -0.025);
    knife.rotation.set(-0.22, 0.18, 0.16);
    knife.add(this._box(0.026, 0.115, 0.032, this._matGunDark, 0, -0.01, 0));
    knife.add(this._box(0.034, 0.014, 0.068, this._matGunAccent, 0, 0.052, 0.004));
    knife.add(this._box(0.01, 0.21, 0.034, this._matBlade, 0, 0.16, 0.002));
    knife.add(this._box(0.006, 0.20, 0.01, this._matBladeEdge, 0, 0.162, -0.016));
    // Tapered tanto point
    knife.add(this._box(0.008, 0.052, 0.024, this._matBladeEdge, 0, 0.275, 0.006, -0.42, 0, 0));
    group.add(knife);

    const flash = this._box(0.01, 0.01, 0.01, this._matFlash, 0, 0, 0);
    flash.visible = false;
    group.add(flash);

    return {
      group,
      flash,
      knife,
      hipPos: new THREE.Vector3(0.26, -0.25, -0.44),
      adsPos: new THREE.Vector3(0.26, -0.25, -0.44),
      hipRot: new THREE.Euler(0, 0.05, 0),
    };
  }

  _loadCustomMelee(url) {
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;
        model.name = 'CustomKukri';
        model.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = false;
            child.receiveShadow = false;
            child.frustumCulled = false;
            if (child.geometry) this._trackGeo(child.geometry);
            if (child.material) {
              const mats = Array.isArray(child.material) ? child.material : [child.material];
              for (const m of mats) {
                if (m.isMeshStandardMaterial) {
                  m.envMapIntensity = 1.5;
                  if (m.metalness > 0.65) m.metalness = 0.65;
                  if (m.roughness < 0.2) m.roughness = 0.24;
                  if (m.color) {
                    const lum = m.color.r * 0.2126 + m.color.g * 0.7152 + m.color.b * 0.0722;
                    if (lum < 0.06) m.color.multiplyScalar(2.2);
                    else if (lum < 0.14) m.color.multiplyScalar(1.4);
                  }
                }
                this._trackMat(m);
              }
            }
          }
        });

        // Center the handle origin cleanly inside the right fist while keeping its upright +Y / forward -Z orientation
        if (model.children.length === 1) {
          model.children[0].position.set(0, 0, 0);
        }

        if (this.meleeRig?.knife) {
          this.meleeRig.knife.clear();
          this.meleeRig.knife.position.set(-0.004, 0.005, -0.02);
          this.meleeRig.knife.rotation.set(-0.18, 0.16, 0.14);
          this.meleeRig.knife.add(model);
          this.meleeRig.isCustom = true;
        }
      },
      undefined,
      (err) => {
        console.warn('[FPPViewmodel] Failed to load custom melee model:', url, err);
      }
    );
  }

  _buildGrenadeRig() {
    const group = new THREE.Group();

    // Right hand & forearm holding the M67 frag grenade
    const rightArm = new THREE.Group();
    rightArm.add(this._box(0.088, 0.084, 0.42, this._matSleeve, 0.03, -0.06, 0.28, 0.18, -0.1, 0.06));
    rightArm.add(this._box(0.095, 0.09, 0.036, this._matCuff, 0.015, -0.025, 0.07, 0.12, -0.08, 0.04));
    rightArm.add(this._box(0.082, 0.068, 0.085, this._matSkin, 0.01, -0.02, 0.0));
    group.add(rightArm);

    // Low-poly M67 Frag Grenade
    const grenadeMesh = new THREE.Group();
    grenadeMesh.position.set(-0.015, 0.03, -0.035);
    const body = new THREE.Mesh(
      this._trackGeo(new THREE.DodecahedronGeometry(0.058, 0)),
      this._matGrenadeOlive
    );
    body.scale.set(0.9, 1.15, 0.9);
    body.frustumCulled = false;
    grenadeMesh.add(body);
    grenadeMesh.add(this._cyl(0.02, 0.024, 0.034, 6, this._matGunMid, 0, 0.07, 0));
    // Safety spoon lever
    grenadeMesh.add(this._box(0.014, 0.075, 0.012, this._matGunAccent, 0.034, 0.032, 0, 0, 0, -0.35));
    // Brass pull-pin ring
    const pinRing = this._box(0.03, 0.03, 0.008, this._matGrenadeRing, -0.028, 0.078, 0, 0, 0.4, 0);
    grenadeMesh.add(pinRing);
    group.add(grenadeMesh);

    // Left hand poised on the left side ready to pull the pin
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.36, -0.06, 0.06);
    leftArm.rotation.set(0.18, 0.28, -0.12);
    leftArm.add(this._box(0.084, 0.08, 0.40, this._matSleeve, -0.02, -0.04, 0.24));
    leftArm.add(this._box(0.09, 0.086, 0.034, this._matCuff, -0.01, -0.018, 0.04));
    leftArm.add(this._box(0.072, 0.056, 0.08, this._matSkin, 0, -0.008, -0.02));
    group.add(leftArm);

    const flash = this._box(0.01, 0.01, 0.01, this._matFlash, 0, 0, 0);
    flash.visible = false;
    group.add(flash);

    return {
      group,
      flash,
      grenadeMesh,
      pinRing,
      leftArm,
      leftArmBasePos: leftArm.position.clone(),
      hipPos: new THREE.Vector3(0.24, -0.24, -0.44),
      adsPos: new THREE.Vector3(0.24, -0.24, -0.44),
      hipRot: new THREE.Euler(0, 0, 0),
    };
  }

  _trackGeo(g) {
    this._geos.push(g);
    return g;
  }

  _trackMat(m) {
    this._mats.push(m);
    return m;
  }

  _box(w, h, d, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const mesh = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    return mesh;
  }

  _cyl(rt, rb, h, segs, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const mesh = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(rt, rb, h, segs)), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    return mesh;
  }

  /**
   * Articulated low-poly hand: forearm sleeve, wrist cuff, palm, thumb, and 4 individual fingers.
   */
  _buildLowPolyHand(isRight) {
    const sign = isRight ? 1 : -1;
    const arm = new THREE.Group();
    arm.rotation.set(0.16, -0.14 * sign, 0.08 * sign);

    // Forearm sleeve & cuff
    arm.add(this._box(0.095, 0.09, 0.28, this._matSleeve, 0, -0.01, 0.16));
    arm.add(this._box(0.102, 0.096, 0.036, this._matCuff, 0, -0.008, 0.01));

    // Wrist & palm
    arm.add(this._box(0.078, 0.068, 0.055, this._matSkin, 0, -0.006, -0.03));
    const palm = this._box(0.088, 0.042, 0.092, this._matSkin, 0, -0.004, -0.095);
    arm.add(palm);

    // Thumb (angled inward toward screen center)
    const thumbPivot = new THREE.Group();
    thumbPivot.position.set(-0.044 * sign, -0.002, -0.072);
    thumbPivot.rotation.set(0.18, 0.42 * sign, -0.25 * sign);
    thumbPivot.add(this._box(0.024, 0.022, 0.055, this._matSkin, 0, 0, -0.024));
    arm.add(thumbPivot);

    // 4 low-poly fingers with slight natural curl
    const fingerOffsets = [-0.031, -0.011, 0.010, 0.030];
    const fingerLengths = [0.058, 0.064, 0.060, 0.048];
    const fingersGroup = new THREE.Group();
    fingersGroup.position.set(0, -0.002, -0.14);
    for (let i = 0; i < 4; i++) {
      const fx = fingerOffsets[i] * sign;
      const fl = fingerLengths[i];
      const fBase = this._box(0.017, 0.018, fl * 0.6, this._matSkin, fx, -0.004, -fl * 0.28, 0.25);
      const fTip = this._box(0.015, 0.016, fl * 0.45, this._matSkin, fx, -0.017, -fl * 0.72, 0.58);
      fingersGroup.add(fBase, fTip);
    }
    arm.add(fingersGroup);
    arm.userData.fingersGroup = fingersGroup;
    return arm;
  }

  /**
   * Dedicated right-hand pistol-grip rig: palm hugs the right side of the grip,
   * 3 fingers curl across the front, index rests near trigger, thumb wraps over backstrap,
   * and forearm angles smoothly back-right toward the right shoulder.
   */
  _buildWeaponGripHand() {
    const hand = new THREE.Group();

    // Palm on right side of pistol grip
    hand.add(this._box(0.026, 0.066, 0.064, this._matSkin, 0.024, -0.004, 0.008));

    // 3 curled fingers wrapping across front of pistol grip
    const fingerYs = [-0.006, -0.022, -0.038];
    for (let i = 0; i < 3; i++) {
      const fy = fingerYs[i];
      // Front knuckle wrap
      hand.add(this._box(0.052, 0.014, 0.018, this._matSkin, 0.002, fy, -0.026));
      // Finger tip tucking onto left side of grip
      hand.add(this._box(0.014, 0.013, 0.024, this._matSkin, -0.021, fy, -0.014));
    }

    // Index finger extended forward toward trigger guard
    hand.add(this._box(0.015, 0.015, 0.048, this._matSkin, 0.021, 0.016, -0.036, 0.08));

    // Thumb wrapping over top-left backstrap
    hand.add(this._box(0.042, 0.017, 0.022, this._matSkin, -0.004, 0.022, 0.022, 0, -0.25, 0.18));

    // Wrist, cuff & extended forearm sleeve (never cuts off at bottom of screen during reload/bolt crank)
    const forearm = new THREE.Group();
    forearm.position.set(0.028, -0.012, 0.042);
    forearm.rotation.set(0.22, 0.24, -0.1);
    forearm.add(this._box(0.064, 0.058, 0.05, this._matSkin, 0, 0, 0.022));
    forearm.add(this._box(0.084, 0.078, 0.034, this._matCuff, 0, 0, 0.062));
    forearm.add(this._box(0.08, 0.074, 0.64, this._matSleeve, 0, 0, 0.395));
    hand.add(forearm);

    return hand;
  }

  /**
   * Dedicated left-hand cradle/support rig: palm sits underneath the handguard facing up,
   * 4 curled fingers wrap up the right side, thumb steadies the left side,
   * and forearm angles smoothly back-left toward the left shoulder.
   */
  _buildSupportHand() {
    const hand = new THREE.Group();

    // Palm cradling underneath the handguard
    hand.add(this._box(0.064, 0.024, 0.074, this._matSkin, -0.003, -0.016, 0));

    // 4 curled fingers wrapping upward along the right side of the handguard
    const fingerZs = [-0.025, -0.008, 0.009, 0.026];
    for (let i = 0; i < 4; i++) {
      const fz = fingerZs[i];
      hand.add(this._box(0.017, 0.042, 0.015, this._matSkin, 0.028, 0.004, fz, 0, 0, 0.14));
      hand.add(this._box(0.022, 0.014, 0.014, this._matSkin, 0.018, 0.024, fz, 0, 0, -0.2));
    }

    // Thumb resting along the left side of the handguard
    hand.add(this._box(0.018, 0.02, 0.052, this._matSkin, -0.031, 0.008, -0.012, 0.2, 0.12, -0.15));

    // Wrist, cuff & extended forearm sleeve (stays anchored past bottom edge during mag swap)
    const forearm = new THREE.Group();
    forearm.position.set(-0.018, -0.022, 0.042);
    forearm.rotation.set(0.28, -0.55, 0.22);
    forearm.add(this._box(0.064, 0.058, 0.052, this._matSkin, 0, 0, 0.022));
    forearm.add(this._box(0.084, 0.078, 0.034, this._matCuff, 0, 0, 0.062));
    forearm.add(this._box(0.08, 0.074, 0.68, this._matSleeve, 0, 0, 0.415));
    hand.add(forearm);

    return hand;
  }

  _buildRifleRig() {
    const group = new THREE.Group();

    // Receiver, barrel, handguard, stock, rail, optic, pistol grip
    group.add(this._box(0.052, 0.072, 0.30, this._matGunDark, 0, 0, -0.02));
    group.add(this._box(0.044, 0.052, 0.22, this._matGunMid, 0, 0.004, -0.27));
    group.add(this._cyl(0.013, 0.013, 0.22, 6, this._matGunAccent, 0, 0.01, -0.46, Math.PI / 2));
    group.add(this._box(0.046, 0.068, 0.22, this._matGunMid, 0, -0.012, 0.22));
    group.add(this._box(0.034, 0.095, 0.044, this._matGunDark, 0, -0.072, 0.05, 0.26));

    // Red-dot holo frame + tinted glass
    group.add(this._box(0.042, 0.012, 0.075, this._matGunAccent, 0, 0.044, -0.03));
    group.add(this._box(0.006, 0.034, 0.055, this._matGunDark, -0.019, 0.064, -0.03));
    group.add(this._box(0.006, 0.034, 0.055, this._matGunDark, 0.019, 0.064, -0.03));
    group.add(this._box(0.044, 0.006, 0.055, this._matGunDark, 0, 0.082, -0.03));
    group.add(this._box(0.032, 0.028, 0.004, this._matOpticGlass, 0, 0.064, -0.03));
    // Red dot pip
    const dotMat = this._trackMat(new THREE.MeshBasicMaterial({ color: 0xff4d6d }));
    group.add(this._box(0.004, 0.004, 0.004, dotMat, 0, 0.064, -0.028));

    // Detachable magazine (animated on reload)
    const mag = this._box(0.034, 0.13, 0.055, this._matGunMid, 0, -0.092, -0.09, -0.14);
    group.add(mag);

    // Muzzle flash star
    const flash = new THREE.Group();
    flash.position.set(0, 0.01, -0.59);
    flash.add(this._box(0.09, 0.022, 0.022, this._matFlash));
    flash.add(this._box(0.022, 0.09, 0.022, this._matFlash));
    flash.visible = false;
    group.add(flash);

    // Dedicated gripping hands wrapped around pistol grip & cradling handguard
    const gripHand = this._buildWeaponGripHand();
    gripHand.position.set(0, -0.072, 0.052);
    gripHand.rotation.set(0.24, 0, 0);

    const foreHand = this._buildSupportHand();
    foreHand.position.set(0, -0.024, -0.255);
    group.add(gripHand, foreHand);

    return {
      group,
      mag,
      magBaseY: mag.position.y,
      flash,
      hipPos: new THREE.Vector3(0.24, -0.24, -0.50),
      adsPos: new THREE.Vector3(0.0, -0.064, -0.40),
    };
  }

  _buildSniperRig() {
    const group = new THREE.Group();

    // Long chassis, fluted barrel, muzzle brake, heavy stock, cheek rest
    group.add(this._box(0.054, 0.068, 0.38, this._matGunDark, 0, 0, -0.04));
    group.add(this._cyl(0.014, 0.016, 0.48, 6, this._matGunAccent, 0, 0.012, -0.46, Math.PI / 2));
    group.add(this._box(0.036, 0.032, 0.065, this._matGunDark, 0, 0.012, -0.71));
    group.add(this._box(0.048, 0.072, 0.28, this._matGunMid, 0, -0.015, 0.26));
    group.add(this._box(0.052, 0.025, 0.12, this._matGunDark, 0, 0.03, 0.23));
    group.add(this._box(0.034, 0.095, 0.042, this._matGunDark, 0, -0.074, 0.08, 0.28));

    // Top cylindrical sniper scope
    group.add(this._cyl(0.024, 0.022, 0.26, 8, this._matGunDark, 0, 0.068, -0.06, Math.PI / 2));
    group.add(this._cyl(0.032, 0.024, 0.06, 8, this._matGunMid, 0, 0.068, -0.20, Math.PI / 2));
    group.add(this._cyl(0.027, 0.022, 0.05, 8, this._matGunMid, 0, 0.068, 0.08, Math.PI / 2));
    group.add(this._cyl(0.022, 0.022, 0.008, 8, this._matOpticGlass, 0, 0.068, 0.105, Math.PI / 2));

    // Detachable sniper mag
    const mag = this._box(0.036, 0.095, 0.072, this._matGunMid, 0, -0.072, -0.07);
    group.add(mag);

    // Muzzle flash
    const flash = new THREE.Group();
    flash.position.set(0, 0.012, -0.76);
    flash.add(this._box(0.14, 0.03, 0.03, this._matFlash));
    flash.add(this._box(0.03, 0.14, 0.03, this._matFlash));
    flash.visible = false;
    group.add(flash);

    // Dedicated gripping hands wrapped around sniper grip & cradling forend
    const gripHand = this._buildWeaponGripHand();
    gripHand.position.set(0, -0.074, 0.082);
    gripHand.rotation.set(0.26, 0, 0);

    const foreHand = this._buildSupportHand();
    foreHand.position.set(0, -0.034, -0.195);
    group.add(gripHand, foreHand);

    return {
      group,
      mag,
      magBaseY: mag.position.y,
      flash,
      hipPos: new THREE.Vector3(0.25, -0.25, -0.52),
      adsPos: new THREE.Vector3(0.0, -0.068, -0.36),
    };
  }

  _findSocket(model, baseName) {
    const exact = model.getObjectByName(baseName);
    if (exact) return exact;
    let found = null;
    const dotPrefix = `${baseName}.`;
    const numRegex = new RegExp(`^${baseName}\\d+$`);
    model.traverse((obj) => {
      if (found || !obj.name) return;
      if (obj.name.startsWith(dotPrefix) || numRegex.test(obj.name)) {
        found = obj;
      }
    });
    return found;
  }

  _loadCustomSniper(url, rigProp = 'sniperRig', modeKey = 'sniper', modelName = 'CustomAWMP') {
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;
        model.name = modelName;

        // Disable shadows and frustum culling on close-up viewmodel meshes
        model.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = false;
            child.receiveShadow = false;
            child.frustumCulled = false;
            if (child.geometry) this._trackGeo(child.geometry);
            if (child.material) {
              const mats = Array.isArray(child.material) ? child.material : [child.material];
              for (const m of mats) {
                if (m.isMeshStandardMaterial) {
                  m.envMapIntensity = 1.45;
                  // Prevent ultra-dark metals from crushing to pure black in shade
                  if (m.metalness > 0.6) m.metalness = 0.6;
                  if (m.roughness < 0.22 && m.name !== 'glass') m.roughness = 0.28;
                  if (m.color) {
                    const lum = m.color.r * 0.2126 + m.color.g * 0.7152 + m.color.b * 0.0722;
                    if (lum < 0.06) m.color.multiplyScalar(2.4);
                    else if (lum < 0.14) m.color.multiplyScalar(1.45);
                  }
                }
                this._trackMat(m);
              }
            }
          }
        });

        const group = new THREE.Group();
        group.add(model);

        // Auto-bind named Blender parts & Empty socket markers (handles .001 and GLTFLoader-sanitized suffixes)
        const mag = this._findSocket(model, 'Weapon_Mag');
        let bolt = this._findSocket(model, 'Weapon_Bolt');
        if (!bolt && modeKey === 'm82a1') {
          bolt = model.getObjectByName('Cube.005') || model.getObjectByName('Cube005') || this._findSocket(model, 'Cube005');
        }
        const muzzle = this._findSocket(model, 'Muzzle_Point');
        const sight = this._findSocket(model, 'Sight_ADS');
        const rightGrip = this._findSocket(model, 'Hand_Right_Grip');
        const leftFore = this._findSocket(model, 'Hand_Left_Fore');

        // Muzzle flash bound to Muzzle_Point Empty (tiny suppressed puff for M200, heavy for M82A1)
        const flashSize = modeKey === 'm82a1' ? 0.20 : modeKey === 'm200' ? 0.055 : 0.14;
        const flashThick = modeKey === 'm200' ? 0.016 : 0.036;
        const flash = new THREE.Group();
        flash.add(this._box(flashSize, flashThick, flashThick, this._matFlash));
        flash.add(this._box(flashThick, flashSize, flashThick, this._matFlash));
        flash.visible = false;
        if (muzzle) {
          flash.position.copy(muzzle.position);
        } else {
          flash.position.set(0, 0, -0.60);
        }
        group.add(flash);

        // Attach curled low-poly hands to Blender hand socket Empties
        const gripHand = this._buildWeaponGripHand();
        if (rightGrip) {
          gripHand.position.copy(rightGrip.position);
        } else {
          gripHand.position.set(0, -0.08, 0.28);
        }
        gripHand.rotation.set(0.26, 0, 0);

        const foreHand = this._buildSupportHand();
        if (leftFore) {
          foreHand.position.copy(leftFore.position);
        } else {
          foreHand.position.set(0, -0.05, 0.04);
        }
        group.add(gripHand, foreHand);

        // Derive ADS alignment directly from Sight_ADS Empty
        const adsPos = sight
          ? new THREE.Vector3(-sight.position.x, -sight.position.y, -sight.position.z - 0.24)
          : new THREE.Vector3(0.0, -0.043, -0.49);

        const prevRig = this[rigProp];
        const prevVisible = prevRig ? prevRig.group.visible : false;
        if (prevRig) this.weaponPivot.remove(prevRig.group);
        group.visible = prevVisible;
        this.weaponPivot.add(group);

        const nextRig = {
          group,
          mag,
          magBasePos: mag ? mag.position.clone() : new THREE.Vector3(),
          magBaseY: mag ? mag.position.y : 0,
          bolt,
          boltBaseZ: bolt ? bolt.position.z : 0,
          boltBaseRotZ: bolt ? bolt.rotation.z : 0,
          boltIsM82: modeKey === 'm82a1',
          gripHand,
          gripHandBasePos: gripHand.position.clone(),
          gripHandBaseRot: gripHand.rotation.clone(),
          foreHand,
          foreHandBasePos: foreHand.position.clone(),
          foreHandBaseRot: foreHand.rotation.clone(),
          flash,
          hipPos: modeKey === 'm82a1'
            ? new THREE.Vector3(0.24, -0.21, -0.76)
            : new THREE.Vector3(0.20, -0.17, -0.68),
          hipRot: new THREE.Vector3(0, 0.015, 0),
          adsPos,
          isCustom: true,
        };
        this[rigProp] = nextRig;

        if (this.mode === modeKey) {
          this.weaponPivot.position.copy(nextRig.hipPos);
          this.weaponPivot.rotation.set(nextRig.hipRot.x, nextRig.hipRot.y, nextRig.hipRot.z);
        }
      },
      undefined,
      (err) => {
        console.warn(`[FPPViewmodel] Could not load ${url}; using procedural fallback.`, err);
      }
    );
  }

  _loadCustomAK(url) {
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;
        model.name = 'CustomAK';

        // AK.glb contains leftover M82A1 nodes (Cube, Cube.005, *.001); keep only AK parts (Cube.001..009 ex 005 & *.002)
        const excludedNames = new Set([
          'Cube',
          'Cube.005',
          'Cube005',
          'Weapon_Mag.001',
          'Weapon_Mag001',
          'Hand_Left_Fore.001',
          'Hand_Left_Fore001',
          'Hand_Right_Grip.001',
          'Hand_Right_Grip001',
          'Muzzle_Point.001',
          'Muzzle_Point001',
          'Sight_ADS.001',
          'Sight_ADS001',
        ]);

        model.traverse((child) => {
          if (excludedNames.has(child.name)) {
            child.visible = false;
            return;
          }
          if (child.isMesh) {
            child.castShadow = false;
            child.receiveShadow = false;
            child.frustumCulled = false;
            if (child.geometry) this._trackGeo(child.geometry);
            if (child.material) {
              const mats = Array.isArray(child.material) ? child.material : [child.material];
              for (const m of mats) {
                if (m.isMeshStandardMaterial) {
                  m.envMapIntensity = 1.45;
                  if (m.metalness > 0.6) m.metalness = 0.6;
                  if (m.roughness < 0.22) m.roughness = 0.3;
                  if (m.color) {
                    const lum = m.color.r * 0.2126 + m.color.g * 0.7152 + m.color.b * 0.0722;
                    if (lum < 0.06) m.color.multiplyScalar(2.4);
                    else if (lum < 0.14) m.color.multiplyScalar(1.45);
                  }
                }
                this._trackMat(m);
              }
            }
          }
        });

        const group = new THREE.Group();
        group.add(model);

        const mag = model.getObjectByName('Cube.006') || model.getObjectByName('Cube006');
        const muzzle = model.getObjectByName('Muzzle_Point.002') || model.getObjectByName('Muzzle_Point002');
        const sight = model.getObjectByName('Sight_ADS.002') || model.getObjectByName('Sight_ADS002');
        const rightGrip = model.getObjectByName('Hand_Right_Grip.002') || model.getObjectByName('Hand_Right_Grip002');
        const leftFore = model.getObjectByName('Hand_Left_Fore.002') || model.getObjectByName('Hand_Left_Fore002');

        const flash = new THREE.Group();
        flash.add(this._box(0.068, 0.012, 0.012, this._matFlash));
        flash.add(this._box(0.012, 0.068, 0.012, this._matFlash));
        flash.add(this._box(0.016, 0.016, 0.048, this._matFlash));
        flash.visible = false;
        if (muzzle) {
          flash.position.copy(muzzle.position);
          flash.position.z -= 0.028;
        } else {
          flash.position.set(0, 0, -0.608);
        }
        group.add(flash);

        const gripHand = this._buildWeaponGripHand();
        if (rightGrip) {
          gripHand.position.copy(rightGrip.position);
        } else {
          gripHand.position.set(0, -0.08, 0.20);
        }
        gripHand.rotation.set(0.24, 0, 0);

        const foreHand = this._buildSupportHand();
        if (leftFore) {
          foreHand.position.copy(leftFore.position);
        } else {
          foreHand.position.set(0, -0.03, -0.22);
        }
        group.add(gripHand, foreHand);

        // Sight_ADS.002 sits at the exact top of the front sight post (y=0.066, z=-0.56);
        // align X/Y to (0, 0) and push Z to -0.68 so the wooden stock (z=+0.58) stays in front of the camera
        const adsPos = sight
          ? new THREE.Vector3(-sight.position.x, -sight.position.y, -0.68)
          : new THREE.Vector3(0, -0.066, -0.68);

        const prevRig = this.rifleRig;
        const prevVisible = prevRig ? prevRig.group.visible : false;
        if (prevRig) this.weaponPivot.remove(prevRig.group);
        group.visible = prevVisible;
        this.weaponPivot.add(group);

        const nextRig = {
          group,
          mag,
          magBasePos: mag ? mag.position.clone() : new THREE.Vector3(),
          magBaseY: mag ? mag.position.y : 0,
          bolt: null,
          boltBaseZ: 0,
          boltBaseRotZ: 0,
          boltIsM82: false,
          gripHand,
          gripHandBasePos: gripHand.position.clone(),
          gripHandBaseRot: gripHand.rotation.clone(),
          foreHand,
          foreHandBasePos: foreHand.position.clone(),
          foreHandBaseRot: foreHand.rotation.clone(),
          flash,
          hipPos: new THREE.Vector3(0.20, -0.17, -0.52),
          hipRot: new THREE.Vector3(0, 0.015, 0),
          adsPos,
          isCustom: true,
        };
        this.rifleRig = nextRig;

        if (this.mode === 'rifle') {
          this.weaponPivot.position.copy(nextRig.hipPos);
          this.weaponPivot.rotation.set(nextRig.hipRot.x, nextRig.hipRot.y, nextRig.hipRot.z);
        }
      },
      undefined,
      (err) => {
        console.warn(`[FPPViewmodel] Could not load ${url}; using procedural rifle fallback.`, err);
      }
    );
  }

  setVisible(v) {
    this.root.visible = Boolean(v);
  }

  getConfig() {
    return WEAPON_CONFIGS[this.mode] || WEAPON_CONFIGS.hands;
  }

  getDefaultWeaponTuning(mode = this.mode) {
    if (mode === 'rifle') {
      return { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 0.94, distortion: 0.82, vmFov: 48, adsVmFov: 34 };
    }
    if (mode === 'm82a1') {
      return { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 0.88, distortion: 0.86, vmFov: 46, adsVmFov: 36 };
    }
    if (mode === 'melee') {
      return {
        posX: 0,
        posY: 0,
        posZ: 0,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        scale: 1.0,
        distortion: 1.0,
        vmFov: 48,
        adsVmFov: 38,
        lmbPosX: -0.34,
        lmbPosY: -0.08,
        lmbPosZ: -0.16,
        lmbRotX: -0.35,
        lmbRotY: 0.85,
        lmbRotZ: 0.95,
        lmbDuration: 0.34,
        rmbWindPosX: -0.62,
        rmbWindPosY: 0.08,
        rmbWindPosZ: 0.1,
        rmbWindRotX: -0.32,
        rmbWindRotY: 1.15,
        rmbWindRotZ: 1.35,
        rmbChopPosX: 0.38,
        rmbChopPosY: -0.1,
        rmbChopPosZ: -0.18,
        rmbChopRotX: -0.55,
        rmbChopRotY: -1.25,
        rmbChopRotZ: -1.3,
        rmbDuration: 0.78,
        meleeSnapRot: false,
      };
    }
    return { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1.0, distortion: 1.0, vmFov: 48, adsVmFov: 38 };
  }

  getActiveVmFov() {
    const tune = this.getWeaponTuning(this.mode);
    const hipFov = tune?.vmFov ?? 48;
    const adsFov = tune?.adsVmFov ?? 36;
    return THREE.MathUtils.lerp(hipFov, adsFov, this.aimProgress);
  }

  _loadWeaponTuning() {
    const map = {};
    for (const key of LOADOUT_ORDER) {
      map[key] = this.getDefaultWeaponTuning(key);
    }
    try {
      const raw = window.localStorage?.getItem(this._tuningStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        for (const key of LOADOUT_ORDER) {
          if (parsed[key] && typeof parsed[key] === 'object') {
            map[key] = { ...map[key], ...parsed[key] };
          }
        }
      }
    } catch {
      // ignore storage errors
    }
    return map;
  }

  _saveWeaponTuning() {
    try {
      window.localStorage?.setItem(this._tuningStorageKey, JSON.stringify(this._weaponTuning));
    } catch {
      // ignore storage errors
    }
  }

  getWeaponTuning(mode = this.mode) {
    return this._weaponTuning[mode] || this.getDefaultWeaponTuning(mode);
  }

  setWeaponTuning(mode, patch) {
    if (!WEAPON_CONFIGS[mode]) return;
    this._weaponTuning[mode] = { ...this.getWeaponTuning(mode), ...patch };
    this._saveWeaponTuning();
  }

  resetWeaponTuning(mode = this.mode) {
    if (!WEAPON_CONFIGS[mode]) return this.getDefaultWeaponTuning(mode);
    this._weaponTuning[mode] = this.getDefaultWeaponTuning(mode);
    this._saveWeaponTuning();
    return this._weaponTuning[mode];
  }

  toggleM82Zoom() {
    this.m82a1Zoom = this.m82a1Zoom === 4 ? 8 : 4;
    return this.m82a1Zoom;
  }

  toggleM200Zoom() {
    this.m200Zoom = this.m200Zoom === 5 ? 10 : 5;
    return this.m200Zoom;
  }

  getActiveAdsFov() {
    const cfg = this.getConfig();
    if (this.mode === 'm82a1') {
      return this.m82a1Zoom === 8 ? cfg.adsFov8x : cfg.adsFov;
    }
    if (this.mode === 'm200') {
      return this.m200Zoom === 10 ? cfg.adsFov10x : cfg.adsFov;
    }
    return cfg.adsFov;
  }

  isSwitching() {
    return this._switchPhase !== 'idle';
  }

  getDisplayMode() {
    return this._pendingMode || this.mode;
  }

  getAmmoState() {
    const displayMode = this.getDisplayMode();
    const cfg = WEAPON_CONFIGS[displayMode] || WEAPON_CONFIGS.hands;
    const hasAmmo =
      displayMode === 'rifle' ||
      displayMode === 'sniper' ||
      displayMode === 'm200' ||
      displayMode === 'm82a1' ||
      displayMode === 'grenade';
    return {
      mode: displayMode,
      label: cfg.label,
      current: hasAmmo ? this.ammo[displayMode] : 0,
      max: cfg.magSize,
      isReloading: this.isReloading,
      isSwitching: this.isSwitching(),
      isScoped: this.isScopedFully(),
    };
  }

  isScopedFully() {
    return (
      (this.mode === 'sniper' || this.mode === 'm200' || this.mode === 'm82a1') &&
      this.isAiming &&
      this.aimProgress > 0.72 &&
      !this.isReloading &&
      !this.isSwitching()
    );
  }

  setMode(nextMode, audio = null) {
    if (!WEAPON_CONFIGS[nextMode]) return false;
    if (nextMode !== 'hands' && !this.owned[nextMode]) return false;
    const currentTarget = this._pendingMode || this.mode;
    if (nextMode === currentTarget) return false;

    // Cancel any active aim/reload/action immediately on switch
    this.isAiming = false;
    this.isHoldingGrenade = false;
    this.isReloading = false;
    this._reloadElapsed = 0;
    this._boltCycleElapsed = -1;
    this._boltCycleDelay = 0;
    this._meleeSwingTimer = 0;
    this._grenadeThrowTimer = 0;
    this._pendingAudio = audio;
    audio?.stopBoltCycle?.();

    if (this._switchPhase === 'holster') {
      // Already lowering current weapon: just redirect destination smoothly
      this._pendingMode = nextMode;
      return true;
    }

    if (this._switchPhase === 'draw') {
      if (nextMode === this.mode) {
        this._pendingMode = null;
        return true;
      }
      // Reverse smoothly from current draw drop height back into holster
      const curCfg = this.getConfig();
      const holsterDur = curCfg.holsterTime || 0.18;
      this._pendingMode = nextMode;
      this._switchPhase = 'holster';
      this._switchDuration = holsterDur;
      this._switchElapsed = THREE.MathUtils.clamp(this._switchDropFactor, 0, 0.95) * holsterDur;
      return true;
    }

    // Start holster phase from idle
    const curCfg = this.getConfig();
    this._pendingMode = nextMode;
    this._switchPhase = 'holster';
    this._switchElapsed = 0;
    this._switchDuration = curCfg.holsterTime || 0.18;
    return true;
  }

  _applyModeImmediate(nextMode) {
    this.mode = nextMode;
    this.isAiming = false;
    this.aimProgress = 0;
    this.isReloading = false;
    this._reloadElapsed = 0;
    this._boltCycleElapsed = -1;
    this._boltCycleDelay = 0;
    this._meleeSwingTimer = 0;
    this._grenadeThrowTimer = 0;
    this._recoilZ = 0;
    this._recoilRotX = 0;
    this._fireCooldown = 0;

    this.unarmedGroup.visible = nextMode === 'hands';
    this.rifleRig.group.visible = nextMode === 'rifle';
    this.sniperRig.group.visible = nextMode === 'sniper';
    this.m200Rig.group.visible = nextMode === 'm200';
    this.m82a1Rig.group.visible = nextMode === 'm82a1';
    this.meleeRig.group.visible = nextMode === 'melee';
    this.grenadeRig.group.visible = nextMode === 'grenade';
    if (this.grenadeRig.grenadeMesh) {
      this.grenadeRig.grenadeMesh.visible = this.ammo.grenade > 0;
    }

    const rig = this._activeRig();
    if (rig) {
      // Start tucked below screen so draw rises smoothly without popping
      this.weaponPivot.position.set(rig.hipPos.x, rig.hipPos.y - 0.34, rig.hipPos.z + 0.10);
      this.weaponPivot.rotation.set(-0.68, rig.hipRot ? rig.hipRot.y : 0, 0.42);
      if (rig.mag) {
        if (rig.magBasePos) rig.mag.position.copy(rig.magBasePos);
        else rig.mag.position.y = rig.magBaseY;
        rig.mag.rotation.z = 0;
      }
      if (rig.bolt) {
        rig.bolt.position.z = rig.boltBaseZ;
        rig.bolt.rotation.z = rig.boltBaseRotZ;
      }
      if (rig.foreHand && rig.foreHandBasePos) {
        rig.foreHand.position.copy(rig.foreHandBasePos);
        rig.foreHand.rotation.copy(rig.foreHandBaseRot);
      }
      if (rig.gripHand && rig.gripHandBasePos) {
        rig.gripHand.position.copy(rig.gripHandBasePos);
        rig.gripHand.rotation.copy(rig.gripHandBaseRot);
      }
      if (rig.leftArm && rig.leftArmBasePos) {
        rig.leftArm.position.copy(rig.leftArmBasePos);
      }
      rig.flash.visible = false;
    }
  }

  _activeRig() {
    if (this.mode === 'rifle') return this.rifleRig;
    if (this.mode === 'sniper') return this.sniperRig;
    if (this.mode === 'm200') return this.m200Rig;
    if (this.mode === 'm82a1') return this.m82a1Rig;
    if (this.mode === 'melee') return this.meleeRig;
    if (this.mode === 'grenade') return this.grenadeRig;
    return null;
  }

  addMouseSway(dx, dy) {
    const factor = this.isAiming ? 0.00018 : 0.00055;
    this._swayX = THREE.MathUtils.clamp(this._swayX - dx * factor, -0.045, 0.045);
    this._swayY = THREE.MathUtils.clamp(this._swayY + dy * factor, -0.035, 0.035);
  }

  triggerPrimary(audio) {
    if (this.isSwitching()) return { fired: false };
    if (this.mode === 'hands') {
      if (this._leftActionTimer > 0.12) return { fired: false };
      this._leftActionTimer = 0.32;
      audio?.playHandWhoosh?.(true);
      return { fired: false, handInteract: true };
    }

    if (this.mode === 'melee') {
      if (this._fireCooldown > 0) return { fired: false };
      const meleeTune = this.getWeaponTuning('melee');
      const lmbDur = THREE.MathUtils.clamp(meleeTune.lmbDuration ?? 0.34, 0.12, 1.2);
      this._fireCooldown = Math.max(0.14, lmbDur + 0.02);
      this._meleeSwingHeavy = false;
      this._meleeSwingDuration = lmbDur;
      this._meleeSwingTimer = this._meleeSwingDuration;
      audio?.playMeleeSwing?.(false);
      return { fired: false, meleeSwing: true, heavy: false, weapon: 'melee' };
    }

    if (this.mode === 'grenade') {
      // Handled by startGrenadeHold / releaseGrenadeThrow for trajectory preview
      return { fired: false };
    }

    if (this.isReloading || this._fireCooldown > 0 || this._boltCycleElapsed >= 0) return { fired: false };
    const cfg = this.getConfig();
    if (this.ammo[this.mode] <= 0) {
      audio?.playEmptyClick?.();
      this.triggerReload(audio);
      return { fired: false, empty: true };
    }

    this.ammo[this.mode] -= 1;
    this._fireCooldown = cfg.fireRate;
    const aimFactor = this.aimProgress;
    const isM200 = this.mode === 'm200';
    const zKickScale = THREE.MathUtils.lerp(1.0, isM200 ? 0.55 : 0.38, aimFactor);
    const zCap = THREE.MathUtils.lerp(isM200 ? 0.24 : 0.16, isM200 ? 0.07 : 0.042, aimFactor);
    this._recoilZ = Math.min(zCap, this._recoilZ + cfg.recoilKickZ * zKickScale);
    const baseKickRot =
      isM200 ? 0.42 : this.mode === 'm82a1' ? 0.26 : this.mode === 'sniper' ? 0.22 : 0.085;
    const rotKickScale = THREE.MathUtils.lerp(1.0, isM200 ? 0.24 : 0.14, aimFactor);
    const rotCap = THREE.MathUtils.lerp(isM200 ? 0.52 : 0.36, isM200 ? 0.055 : 0.028, aimFactor);
    this._recoilRotX = Math.min(rotCap, this._recoilRotX + baseKickRot * rotKickScale);
    this._flashTimer = this.mode === 'm200' ? 0.018 : this.mode === 'rifle' ? 0.026 : 0.04;

    const rig = this._activeRig();
    if (rig) {
      rig.flash.visible = !this.isScopedFully();
      rig.flash.rotation.z = Math.random() * Math.PI;
      const fScale = this.mode === 'm200' ? 0.55 : this.aimProgress > 0.5 ? 0.52 : 0.92;
      rig.flash.scale.setScalar(fScale);
    }

    audio?.playShot?.(this.mode);
    // Crank bolt automatically after sniper shots (M200 has a longer deliberate shot-to-bolt-crack interval)
    if ((this.mode === 'sniper' || this.mode === 'm200' || this.mode === 'm82a1') && this.ammo[this.mode] > 0) {
      const boltDelay = this.mode === 'm200' ? 0.42 : 0.16;
      this._boltCycleDelay = boltDelay;
      this._boltCycleDuration = this.mode === 'm200' ? 0.88 : 0.80;
      this._boltCycleElapsed = 0;
      audio?.playBoltCycle?.(boltDelay, this.mode);
    }
    return { fired: true, recoilPitch: cfg.recoilPitch, weapon: this.mode };
  }

  cloneDroppedModel(mode = this.mode) {
    let rig = null;
    if (mode === 'rifle') rig = this.rifleRig;
    else if (mode === 'sniper') rig = this.sniperRig;
    else if (mode === 'm200') rig = this.m200Rig;
    else if (mode === 'm82a1') rig = this.m82a1Rig;
    else if (mode === 'melee') rig = this.meleeRig;
    else if (mode === 'grenade') rig = this.grenadeRig;
    if (!rig) return null;

    // Reset live mag & bolt before cloning so dropped weapon is intact even if dropped mid-reload
    if (rig.mag) {
      if (rig.magBasePos) rig.mag.position.copy(rig.magBasePos);
      else if (rig.magBaseY !== undefined) rig.mag.position.y = rig.magBaseY;
      rig.mag.rotation.set(0, 0, 0);
    }
    if (rig.bolt) {
      rig.bolt.position.z = rig.boltBaseZ;
      rig.bolt.rotation.z = rig.boltBaseRotZ;
    }

    const inner = new THREE.Group();
    if (mode === 'melee' && rig.knife) {
      const k = rig.knife.clone(true);
      k.position.set(0, 0, 0);
      k.rotation.set(Math.PI * 0.5, 0, 0);
      inner.add(k);
    } else if (mode === 'grenade' && rig.grenadeMesh) {
      const g = rig.grenadeMesh.clone(true);
      g.visible = true;
      g.position.set(0, 0, 0);
      g.rotation.set(0, 0, 0);
      g.scale.setScalar(1.35);
      inner.add(g);
    } else if (rig.isCustom && rig.group.children[0]) {
      const glbClone = rig.group.children[0].clone(true);
      glbClone.visible = true;
      inner.add(glbClone);
    } else {
      // Fallback: clone gun meshes while excluding attached hands/sleeves and muzzle flash
      for (const child of rig.group.children) {
        if (child === rig.flash || child === rig.gripHand || child === rig.foreHand) continue;
        inner.add(child.clone(true));
      }
    }

    inner.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        obj.frustumCulled = true;
      }
    });

    // Center the cloned model around its bounding box center so it tumbles cleanly
    inner.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inner);
    if (!box.isEmpty()) {
      const center = new THREE.Vector3();
      box.getCenter(center);
      inner.position.sub(center);
    }

    const wrapper = new THREE.Group();
    wrapper.add(inner);
    return wrapper;
  }

  dropMode(mode = this.mode, audio = null) {
    if (!mode || mode === 'hands' || !this.owned[mode]) return null;
    const cfg = WEAPON_CONFIGS[mode] || WEAPON_CONFIGS.hands;
    const hasAmmo = mode === 'rifle' || mode === 'sniper' || mode === 'm200' || mode === 'm82a1' || mode === 'grenade';
    const dropped = {
      mode,
      label: cfg.label,
      ammo: hasAmmo ? this.ammo[mode] : 0,
    };
    this.owned[mode] = false;
    this.isHoldingGrenade = false;
    this.isAiming = false;
    this.isReloading = false;
    this._reloadElapsed = 0;
    this._boltCycleElapsed = -1;
    this._pendingMode = null;
    this._switchPhase = 'idle';

    // Switch immediately to Hands or next owned weapon
    this._applyModeImmediate('hands');
    audio?.playHolster?.();
    return dropped;
  }

  pickupMode(mode, ammo = null, audio = null) {
    if (!mode || !WEAPON_CONFIGS[mode] || mode === 'hands') return false;
    this.owned[mode] = true;
    const cfg = WEAPON_CONFIGS[mode];
    const hasAmmo = mode === 'rifle' || mode === 'sniper' || mode === 'm200' || mode === 'm82a1' || mode === 'grenade';
    if (hasAmmo && ammo !== null && ammo !== undefined) {
      this.ammo[mode] = Math.min(cfg.magSize, Math.max(0, ammo));
    }
    this.setMode(mode, audio);
    audio?.playEquip?.(mode);
    return true;
  }

  startGrenadeHold(audio = null) {
    if (this.mode !== 'grenade' || this.isSwitching() || this.isReloading || this._fireCooldown > 0) {
      return false;
    }
    if (this.ammo.grenade <= 0) {
      this.triggerReload(audio);
      return false;
    }
    if (!this.isHoldingGrenade) {
      this.isHoldingGrenade = true;
      audio?.playGrenadePin?.();
    }
    return true;
  }

  releaseGrenadeThrow(audio = null, underhand = false) {
    if (!this.isHoldingGrenade) return { fired: false };
    this.isHoldingGrenade = false;
    if (this.mode !== 'grenade') return { fired: false };
    return this._triggerGrenadeThrow(audio, underhand);
  }

  _triggerGrenadeThrow(audio, underhand = false) {
    if (this.isReloading || this._fireCooldown > 0) return { fired: false };
    if (this.ammo.grenade <= 0) {
      this.triggerReload(audio);
      return { fired: false, empty: true };
    }
    this.ammo.grenade -= 1;
    this._fireCooldown = WEAPON_CONFIGS.grenade.fireRate;
    this._grenadeUnderhand = underhand;
    this._grenadeThrowDuration = 0.68;
    this._grenadeThrowTimer = this._grenadeThrowDuration;
    audio?.playGrenadePin?.();
    audio?.playGrenadeThrow?.();
    return { fired: false, grenadeThrown: true, underhand, weapon: 'grenade' };
  }

  triggerSecondaryDown(audio) {
    if (this.isSwitching()) return { fired: false };
    if (this.mode === 'hands') {
      if (this._rightActionTimer <= 0.1) {
        this._rightActionTimer = 0.42;
        audio?.playHandWhoosh?.(false);
      }
      return { fired: false };
    }
    if (this.mode === 'melee') {
      if (this._fireCooldown > 0) return { fired: false };
      const meleeTune = this.getWeaponTuning('melee');
      const rmbDur = THREE.MathUtils.clamp(meleeTune.rmbDuration ?? 0.78, 0.25, 1.8);
      this._fireCooldown = Math.max(0.28, rmbDur + 0.04);
      this._meleeSwingHeavy = true;
      this._meleeSwingDuration = rmbDur;
      this._meleeSwingTimer = this._meleeSwingDuration;
      audio?.playHandWhoosh?.(false);
      return { fired: false, meleeSwing: true, heavy: true, weapon: 'melee_heavy' };
    }
    if (this.mode === 'grenade') {
      return this._triggerGrenadeThrow(audio, true);
    }
    if (this.isReloading) return { fired: false };
    // M200 cycles 3-step zoom on right-click: Off -> 5x -> 10x -> Off
    if (this.mode === 'm200') {
      if (!this.isAiming) {
        this.isAiming = true;
        this.m200Zoom = 5;
        audio?.playScopeToggle?.(true);
      } else if (this.m200Zoom === 5) {
        this.m200Zoom = 10;
        audio?.playScopeToggle?.(true);
      } else {
        this.isAiming = false;
        this.m200Zoom = 5;
        audio?.playScopeToggle?.(false);
      }
      return { fired: false };
    }
    // M82A1 cycles 3-step zoom on right-click: Off -> 4x -> 8x -> Off
    if (this.mode === 'm82a1') {
      if (!this.isAiming) {
        this.isAiming = true;
        this.m82a1Zoom = 4;
        audio?.playScopeToggle?.(true);
      } else if (this.m82a1Zoom === 4) {
        this.m82a1Zoom = 8;
        audio?.playScopeToggle?.(true);
      } else {
        this.isAiming = false;
        this.m82a1Zoom = 4;
        audio?.playScopeToggle?.(false);
      }
      return { fired: false };
    }
    // Toggle ADS / sniper scope on click
    this.isAiming = !this.isAiming;
    audio?.playScopeToggle?.(this.isAiming);
    return { fired: false };
  }

  triggerSecondaryUp(audio) {
    // Scope/ADS is click-to-toggle; releasing RMB does not cancel ADS.
    // Pass audio only when explicitly clearing aim (e.g. window blur).
    if (audio === null && this.isAiming) {
      this.isAiming = false;
    }
  }

  clearAim() {
    this.isAiming = false;
  }

  triggerReload(audio) {
    if (this.isSwitching() || this.mode === 'hands' || this.mode === 'melee' || this.isReloading) return false;
    const cfg = this.getConfig();
    if (this.ammo[this.mode] >= cfg.magSize) return false;

    this.isReloading = true;
    this._reloadElapsed = 0;
    this.isAiming = false;
    if (this.mode === 'grenade') {
      audio?.playGrenadePin?.();
    } else {
      audio?.playReload?.(this.mode);
    }
    return true;
  }

  update(dt, { isWalking, isSprinting, bobTimer, landDipY = 0, jumpVelY = 0 }) {
    const smooth = 1 - Math.exp(-10 * dt);
    const fast = 1 - Math.exp(-16 * dt);

    // Two-phase weapon switch progression (holster down -> swap rig -> draw up)
    let switchDrop = 0;
    let switchFlourishZ = 0;
    if (this._switchPhase === 'holster') {
      this._switchElapsed += dt;
      const p = Math.min(1, this._switchElapsed / Math.max(0.01, this._switchDuration));
      switchDrop = p * p;
      this._switchDropFactor = switchDrop;
      if (p >= 1) {
        const target = this._pendingMode || this.mode;
        this._pendingMode = null;
        this._applyModeImmediate(target);
        const drawAudio = this._pendingAudio;
        this._pendingAudio = null;
        drawAudio?.playEquip?.(target);
        const nextCfg = this.getConfig();
        this._switchPhase = 'draw';
        this._switchElapsed = 0;
        this._switchDuration = nextCfg.equipTime || 0.42;
        switchDrop = 1;
        this._switchDropFactor = 1;

        // Rack/crack the bolt together with the sniper draw-in animation
        if (target === 'sniper' || target === 'm200' || target === 'm82a1') {
          const boltDelay = 0.10;
          const boltDur = target === 'm200' ? 0.78 : 0.70;
          this._boltCycleDelay = boltDelay;
          this._boltCycleDuration = boltDur;
          this._boltCycleElapsed = 0;
          this._fireCooldown = Math.max(this._fireCooldown, boltDelay + boltDur);
          drawAudio?.playBoltCycle?.(boltDelay, target);
        }
      }
    } else if (this._switchPhase === 'draw') {
      this._switchElapsed += dt;
      const p = Math.min(1, this._switchElapsed / Math.max(0.01, this._switchDuration));
      // Smooth cubic ease-out with subtle crisp tactical settle at end
      const inv = 1 - p;
      switchDrop = inv * inv * inv;
      this._switchDropFactor = switchDrop;
      if (this.mode === 'melee') {
        // Snappy wrist-twist blade flourish on knife draw
        switchFlourishZ = Math.sin(p * Math.PI) * 0.65;
      } else if (this.mode === 'm200') {
        // Exaggerated heavy .408 sniper heave & shoulder-lock flourish
        switchFlourishZ = -Math.sin(p * Math.PI) * 0.36 + Math.sin(Math.max(0, p - 0.65) / 0.35 * Math.PI) * 0.11;
      } else if (this.mode === 'sniper' || this.mode === 'm82a1') {
        // Slight heavy shoulder settle near the top of sniper draw
        switchFlourishZ = -Math.sin(p * Math.PI) * (this.mode === 'm82a1' ? 0.18 : 0.14);
      }
      if (p >= 1) {
        this._switchPhase = 'idle';
        this._switchElapsed = 0;
        this._switchDuration = 0;
        switchDrop = 0;
        this._switchDropFactor = 0;
      }
    } else {
      this._switchDropFactor = 0;
    }

    // Decay cooldowns, flash, recoil, and mouse sway
    if (this._fireCooldown > 0) this._fireCooldown = Math.max(0, this._fireCooldown - dt);
    if (this._flashTimer > 0) {
      this._flashTimer -= dt;
      if (this._flashTimer <= 0) {
        this.rifleRig.flash.visible = false;
        this.sniperRig.flash.visible = false;
        this.m200Rig.flash.visible = false;
        this.m82a1Rig.flash.visible = false;
      }
    }
    const recZRate = this.aimProgress > 0.5 ? 24 : 14;
    const recRotRate = this.aimProgress > 0.5 ? 24 : 12;
    this._recoilZ = THREE.MathUtils.lerp(this._recoilZ, 0, 1 - Math.exp(-recZRate * dt));
    this._recoilRotX = THREE.MathUtils.lerp(this._recoilRotX, 0, 1 - Math.exp(-recRotRate * dt));
    this._swayX = THREE.MathUtils.lerp(this._swayX, 0, smooth);
    this._swayY = THREE.MathUtils.lerp(this._swayY, 0, smooth);

    // Subtle airborne hand inertia (hands trail slightly behind vertical jump velocity)
    const airDip = THREE.MathUtils.clamp(-jumpVelY * 0.006, -0.05, 0.05);
    const totalDipY = landDipY + airDip;

    // Reload progression (CODM-style lifted view with animated hands, mag swap, and bolt crank)
    let reloadPosX = 0;
    let reloadPosY = 0;
    let reloadPosZ = 0;
    let reloadRotX = 0;
    let reloadRotY = 0;
    let reloadRotZ = 0;
    const ease = (v) => {
      const c = Math.max(0, Math.min(1, v));
      return c * c * (3 - 2 * c);
    };
    const rig = this._activeRig();
    if (this.isReloading && rig) {
      const cfg = this.getConfig();
      this._reloadElapsed += dt;
      const p = Math.min(1, this._reloadElapsed / cfg.reloadTime);

      if (rig.isCustom && rig.foreHand && rig.gripHand) {
        // Phase A (0.00–0.66): Present magwell up & slightly left so left hand grab/swap is clearly visible
        // Phase B (0.66–1.00): Level rifle heavily for right-hand charging handle rack (M82A1) or bolt lift (AWMP)
        if (p < 0.66) {
          const wIn = ease(p / (rig.boltIsM82 ? 0.16 : 0.14));
          const wOut = p > 0.56 ? ease((0.66 - p) / 0.10) : 1;
          const w = Math.min(wIn, wOut);
          if (rig.boltIsM82) {
            reloadPosX = -0.055 * w;
            reloadPosY = 0.045 * w;
            reloadPosZ = 0.04 * w;
            reloadRotX = 0.095 * w;
            reloadRotY = 0.15 * w;
            reloadRotZ = 0.19 * w;
          } else if (this.mode === 'm200') {
            // Exaggerated heavy mag-well cant for M200 reload
            reloadPosX = -0.155 * w;
            reloadPosY = 0.115 * w;
            reloadPosZ = 0.085 * w;
            reloadRotX = 0.22 * w;
            reloadRotY = 0.34 * w;
            reloadRotZ = 0.44 * w;
          } else {
            reloadPosX = -0.10 * w;
            reloadPosY = 0.08 * w;
            reloadPosZ = 0.05 * w;
            reloadRotX = 0.14 * w;
            reloadRotY = 0.22 * w;
            reloadRotZ = 0.28 * w;
          }
        } else {
          const bp = (p - 0.66) / 0.34;
          const bw = Math.sin(bp * Math.PI);
          if (rig.boltIsM82) {
            reloadPosX = -0.04 * bw;
            reloadPosY = 0.025 * bw;
            reloadPosZ = 0.055 * bw;
            reloadRotX = 0.04 * bw;
            reloadRotY = -0.13 * bw;
            reloadRotZ = -0.13 * bw;
          } else if (this.mode === 'm200') {
            // Keep M200 body inline (no rotation) during the reload bolt rack
            reloadPosX = 0;
            reloadPosY = 0;
            reloadPosZ = 0.025 * bw;
            reloadRotX = 0;
            reloadRotY = 0;
            reloadRotZ = 0;
          } else {
            reloadPosX = -0.09 * bw;
            reloadPosY = 0.065 * bw;
            reloadPosZ = 0.08 * bw;
            reloadRotX = 0.08 * bw;
            reloadRotY = -0.26 * bw;
            reloadRotZ = -0.28 * bw;
          }
        }

        // Left hand reaches for mag -> pulls out & discards -> brings fresh mag up & slaps it home -> returns
        const isM200Reload = this.mode === 'm200';
        const magTargetX = rig.magBasePos.x - (rig.boltIsM82 ? 0.022 : 0.02);
        const magTargetY = rig.magBasePos.y - (rig.boltIsM82 ? 0.055 : isM200Reload ? 0.11 : 0.095);
        const magTargetZ = rig.magBasePos.z;
        const discardX = magTargetX - (rig.boltIsM82 ? 0.06 : isM200Reload ? 0.12 : 0.08);
        const discardY = magTargetY - (rig.boltIsM82 ? 0.24 : isM200Reload ? 0.38 : 0.28);
        const discardZ = magTargetZ + (rig.boltIsM82 ? 0.04 : isM200Reload ? 0.09 : 0.06);

        let handMagT = 0;
        let magDropT = 0;
        if (p < 0.16) {
          // Reach from chassis to bottom of mag
          handMagT = ease(p / 0.16);
          rig.foreHand.position.lerpVectors(
            rig.foreHandBasePos,
            new THREE.Vector3(magTargetX, magTargetY, magTargetZ),
            handMagT
          );
          rig.foreHand.rotation.set(
            THREE.MathUtils.lerp(rig.foreHandBaseRot.x, 0.08, handMagT),
            THREE.MathUtils.lerp(rig.foreHandBaseRot.y, 0.18, handMagT),
            THREE.MathUtils.lerp(rig.foreHandBaseRot.z, -0.18, handMagT)
          );
        } else if (p < 0.38) {
          // Pull old mag down-left out of view with left hand (heavy rock-and-pull for M82A1/M200)
          magDropT = ease((p - 0.16) / 0.22);
          rig.foreHand.position.set(
            THREE.MathUtils.lerp(magTargetX, discardX, magDropT),
            THREE.MathUtils.lerp(magTargetY, discardY, magDropT),
            THREE.MathUtils.lerp(magTargetZ, discardZ, magDropT)
          );
          if (rig.mag) {
            rig.mag.position.set(
              rig.magBasePos.x - magDropT * (rig.boltIsM82 ? 0.045 : isM200Reload ? 0.095 : 0.06),
              rig.magBasePos.y - magDropT * (rig.boltIsM82 ? 0.24 : isM200Reload ? 0.38 : 0.27),
              rig.magBasePos.z + magDropT * (rig.boltIsM82 ? 0.04 : isM200Reload ? 0.08 : 0.05)
            );
            rig.mag.rotation.z = magDropT * (rig.boltIsM82 ? 0.14 : isM200Reload ? 0.36 : 0.22);
            if (rig.boltIsM82 || isM200Reload) rig.mag.rotation.x = magDropT * (isM200Reload ? 0.24 : 0.16);
          }
        } else if (p < 0.60) {
          // Bring fresh mag up and seat it into the receiver
          const insertT = ease((p - 0.38) / 0.22);
          rig.foreHand.position.set(
            THREE.MathUtils.lerp(discardX, magTargetX, insertT),
            THREE.MathUtils.lerp(discardY, magTargetY, insertT),
            THREE.MathUtils.lerp(discardZ, magTargetZ, insertT)
          );
          if (rig.mag) {
            rig.mag.position.set(
              THREE.MathUtils.lerp(rig.magBasePos.x - (rig.boltIsM82 ? 0.045 : isM200Reload ? 0.095 : 0.06), rig.magBasePos.x, insertT),
              THREE.MathUtils.lerp(rig.magBasePos.y - (rig.boltIsM82 ? 0.24 : isM200Reload ? 0.38 : 0.27), rig.magBasePos.y, insertT),
              THREE.MathUtils.lerp(rig.magBasePos.z + (rig.boltIsM82 ? 0.04 : isM200Reload ? 0.08 : 0.05), rig.magBasePos.z, insertT)
            );
            rig.mag.rotation.z = THREE.MathUtils.lerp(rig.boltIsM82 ? 0.14 : isM200Reload ? 0.36 : 0.22, 0, insertT);
            if (rig.boltIsM82 || isM200Reload) rig.mag.rotation.x = THREE.MathUtils.lerp(isM200Reload ? 0.24 : 0.16, 0, insertT);
          }
          // Heavy upward slap/lock bump right as the mag clicks home
          if (insertT > 0.80) {
            const seat = Math.sin(((insertT - 0.80) / 0.20) * Math.PI);
            reloadPosY += seat * (isM200Reload ? 0.048 : rig.boltIsM82 ? 0.026 : 0.018);
            if (isM200Reload) {
              reloadRotX -= seat * 0.068;
              reloadRotZ += seat * 0.045;
            } else if (rig.boltIsM82) {
              reloadRotX -= seat * 0.035;
            }
          }
        } else if (p < 0.70) {
          // Return left hand smoothly back to the front chassis
          const retT = ease((p - 0.60) / 0.10);
          rig.foreHand.position.lerpVectors(
            new THREE.Vector3(magTargetX, magTargetY, magTargetZ),
            rig.foreHandBasePos,
            retT
          );
          rig.foreHand.rotation.set(
            THREE.MathUtils.lerp(0.08, rig.foreHandBaseRot.x, retT),
            THREE.MathUtils.lerp(0.18, rig.foreHandBaseRot.y, retT),
            THREE.MathUtils.lerp(-0.18, rig.foreHandBaseRot.z, retT)
          );
          if (rig.mag) {
            rig.mag.position.copy(rig.magBasePos);
            rig.mag.rotation.z = 0;
          }
        } else {
          rig.foreHand.position.copy(rig.foreHandBasePos);
          rig.foreHand.rotation.copy(rig.foreHandBaseRot);
          if (rig.mag) {
            rig.mag.position.copy(rig.magBasePos);
            rig.mag.rotation.z = 0;
          }
        }

        // Right hand racks M82A1 straight-line charging handle (no Z-tilt clipping) or cranks AWMP/M200 bolt
        if ((rig.bolt || this.mode === 'm200') && p >= 0.66 && p < 0.99) {
          const bp = (p - 0.66) / 0.33;
          if (rig.boltIsM82 && rig.bolt) {
            let handOnBolt = 0;
            let pull = 0;
            let slam = 0;
            if (bp < 0.22) {
              handOnBolt = ease(bp / 0.22);
            } else if (bp < 0.54) {
              handOnBolt = 1;
              pull = ease((bp - 0.22) / 0.32);
            } else if (bp < 0.66) {
              // Brief pause at rear stop against heavy recoil spring
              handOnBolt = 1;
              pull = 1;
            } else if (bp < 0.82) {
              // Release handle — heavy bolt slams forward into battery
              handOnBolt = 1 - ease((bp - 0.66) / 0.16) * 0.45;
              const ft = (bp - 0.66) / 0.16;
              pull = Math.max(0, 1 - ft * ft);
              if (ft > 0.72) slam = Math.sin(((ft - 0.72) / 0.28) * Math.PI);
            } else {
              handOnBolt = Math.max(0, 0.55 * (1 - ease((bp - 0.82) / 0.17)));
            }

            const boltPullZ = pull * 0.095;
            rig.bolt.position.z = rig.boltBaseZ + boltPullZ;
            rig.bolt.rotation.z = rig.boltBaseRotZ;
            reloadPosZ -= slam * 0.024;
            reloadRotX -= slam * 0.028;

            const boltKnobPos = new THREE.Vector3(0.036, 0.004, 0.21 + boltPullZ);
            rig.gripHand.position.lerpVectors(rig.gripHandBasePos, boltKnobPos, handOnBolt);
            rig.gripHand.rotation.set(
              THREE.MathUtils.lerp(rig.gripHandBaseRot.x, 0.05, handOnBolt),
              THREE.MathUtils.lerp(rig.gripHandBaseRot.y, -0.14, handOnBolt),
              THREE.MathUtils.lerp(rig.gripHandBaseRot.z, -0.10, handOnBolt)
            );
          } else {
            let lift = 0;
            let pull = 0;
            let handOnBolt = 0;
            if (bp < 0.20) {
              handOnBolt = ease(bp / 0.20);
            } else if (bp < 0.36) {
              handOnBolt = 1;
              lift = ease((bp - 0.20) / 0.16);
            } else if (bp < 0.56) {
              handOnBolt = 1;
              lift = 1;
              pull = ease((bp - 0.36) / 0.20);
            } else if (bp < 0.74) {
              handOnBolt = 1;
              lift = 1;
              pull = 1 - ease((bp - 0.56) / 0.18);
            } else if (bp < 0.88) {
              handOnBolt = 1;
              lift = 1 - ease((bp - 0.74) / 0.14);
            } else {
              handOnBolt = 1 - ease((bp - 0.88) / 0.12);
            }
            const boltPullZ = pull * 0.08;
            if (rig.bolt) {
              rig.bolt.position.z = rig.boltBaseZ + boltPullZ;
              rig.bolt.rotation.z = rig.boltBaseRotZ - lift * 0.85;
            }

            const boltBaseZ = rig.bolt ? rig.boltBaseZ : (rig.gripHandBasePos.z - 0.06);
            const boltKnobPos = new THREE.Vector3(0.055, 0.015 + lift * 0.025, boltBaseZ + 0.015 + boltPullZ);
            rig.gripHand.position.lerpVectors(rig.gripHandBasePos, boltKnobPos, handOnBolt);
            rig.gripHand.rotation.set(
              THREE.MathUtils.lerp(rig.gripHandBaseRot.x, 0.08, handOnBolt),
              THREE.MathUtils.lerp(rig.gripHandBaseRot.y, -0.22, handOnBolt),
              THREE.MathUtils.lerp(rig.gripHandBaseRot.z, -0.18, handOnBolt)
            );
          }
        } else {
          rig.gripHand.position.copy(rig.gripHandBasePos);
          rig.gripHand.rotation.copy(rig.gripHandBaseRot);
          if (rig.bolt) {
            rig.bolt.position.z = rig.boltBaseZ;
            rig.bolt.rotation.z = rig.boltBaseRotZ;
          }
        }
      } else {
        // Procedural rifle fallback reload
        const tiltEnv = Math.sin(p * Math.PI);
        reloadRotZ = tiltEnv * 0.36;
        reloadPosY = tiltEnv * 0.04;
        if (rig.mag) {
          if (p > 0.16 && p < 0.68) {
            const magPhase = Math.sin(((p - 0.16) / 0.52) * Math.PI);
            rig.mag.position.y = rig.magBaseY - magPhase * 0.18;
          } else {
            rig.mag.position.y = rig.magBaseY;
          }
        }
      }

      if (p >= 1) {
        this.isReloading = false;
        this.ammo[this.mode] = cfg.magSize;
        if (rig.mag) {
          if (rig.magBasePos) rig.mag.position.copy(rig.magBasePos);
          else rig.mag.position.y = rig.magBaseY;
          rig.mag.rotation.z = 0;
        }
        if (rig.bolt) {
          rig.bolt.position.z = rig.boltBaseZ;
          rig.bolt.rotation.z = rig.boltBaseRotZ;
        }
        if (rig.foreHand && rig.foreHandBasePos) {
          rig.foreHand.position.copy(rig.foreHandBasePos);
          rig.foreHand.rotation.copy(rig.foreHandBaseRot);
        }
        if (rig.gripHand && rig.gripHandBasePos) {
          rig.gripHand.position.copy(rig.gripHandBasePos);
          rig.gripHand.rotation.copy(rig.gripHandBaseRot);
        }
      }
    } else if (this._boltCycleElapsed >= 0 && rig?.isCustom && (rig.bolt || this.mode === 'm200') && rig.gripHand) {
      // Automatic post-shot bolt crank (runs after every sniper shot)
      if (this._boltCycleDelay > 0) {
        this._boltCycleDelay = Math.max(0, this._boltCycleDelay - dt);
      } else {
        this._boltCycleElapsed += dt;
        const bp = Math.min(1, this._boltCycleElapsed / this._boltCycleDuration);
        const bw = Math.sin(bp * Math.PI) * (1 - this.aimProgress * 0.75);

        if (rig.boltIsM82 && rig.bolt) {
          // Heavy steady shoulder hold while racking straight-line .50 BMG charging handle
          reloadPosX = -0.032 * bw;
          reloadPosY = 0.022 * bw;
          reloadPosZ = 0.042 * bw;
          reloadRotX = 0.032 * bw;
          reloadRotY = -0.10 * bw;
          reloadRotZ = -0.11 * bw;

          let handOnBolt = 0;
          let pull = 0;
          let slam = 0;
          if (bp < 0.22) {
            handOnBolt = ease(bp / 0.22);
          } else if (bp < 0.54) {
            handOnBolt = 1;
            pull = ease((bp - 0.22) / 0.32);
          } else if (bp < 0.66) {
            handOnBolt = 1;
            pull = 1;
          } else if (bp < 0.82) {
            handOnBolt = 1 - ease((bp - 0.66) / 0.16) * 0.45;
            const ft = (bp - 0.66) / 0.16;
            pull = Math.max(0, 1 - ft * ft);
            if (ft > 0.72) slam = Math.sin(((ft - 0.72) / 0.28) * Math.PI);
          } else {
            handOnBolt = Math.max(0, 0.55 * (1 - ease((bp - 0.82) / 0.18)));
          }

          const boltPullZ = pull * 0.095;
          rig.bolt.position.z = rig.boltBaseZ + boltPullZ;
          rig.bolt.rotation.z = rig.boltBaseRotZ;
          reloadPosZ -= slam * 0.024;
          reloadRotX -= slam * 0.028;

          const boltKnobPos = new THREE.Vector3(0.036, 0.004, 0.21 + boltPullZ);
          rig.gripHand.position.lerpVectors(rig.gripHandBasePos, boltKnobPos, handOnBolt);
          rig.gripHand.rotation.set(
            THREE.MathUtils.lerp(rig.gripHandBaseRot.x, 0.05, handOnBolt),
            THREE.MathUtils.lerp(rig.gripHandBaseRot.y, -0.14, handOnBolt),
            THREE.MathUtils.lerp(rig.gripHandBaseRot.z, -0.10, handOnBolt)
          );
        } else if (this.mode === 'm200') {
          // Exaggerated inline bolt cycle: keep M200 rifle body straight & level (no body rotation),
          // while the bolt & right hand yank hard straight back inline and slam forward into battery
          let lift = 0;
          let pull = 0;
          let slam = 0;
          let handOnBolt = 0;
          if (bp < 0.16) {
            handOnBolt = ease(bp / 0.16);
          } else if (bp < 0.30) {
            handOnBolt = 1;
            lift = ease((bp - 0.16) / 0.14);
          } else if (bp < 0.52) {
            handOnBolt = 1;
            lift = 1;
            pull = ease((bp - 0.30) / 0.22);
          } else if (bp < 0.72) {
            handOnBolt = 1;
            lift = 1;
            const ft = (bp - 0.52) / 0.20;
            pull = Math.max(0, 1 - ft * ft);
            if (ft > 0.70) slam = Math.sin(((ft - 0.70) / 0.30) * Math.PI);
          } else if (bp < 0.86) {
            handOnBolt = 1;
            lift = 1 - ease((bp - 0.72) / 0.14);
          } else {
            handOnBolt = 1 - ease((bp - 0.86) / 0.14);
          }

          const inlineScale = 1 - this.aimProgress * 0.75;
          reloadPosX = 0;
          reloadPosY = 0;
          reloadPosZ = (pull * 0.052 - slam * 0.040) * inlineScale;
          reloadRotX = 0;
          reloadRotY = 0;
          reloadRotZ = 0;

          const boltPullZ = pull * 0.145;
          if (rig.bolt) {
            rig.bolt.position.z = rig.boltBaseZ + boltPullZ;
            rig.bolt.rotation.z = rig.boltBaseRotZ - lift * 1.15;
          }

          const boltBaseZ = rig.bolt ? rig.boltBaseZ : (rig.gripHandBasePos.z - 0.06);
          const boltKnobPos = new THREE.Vector3(0.068, 0.022 + lift * 0.042, boltBaseZ + 0.02 + boltPullZ);
          rig.gripHand.position.lerpVectors(rig.gripHandBasePos, boltKnobPos, handOnBolt);
          rig.gripHand.rotation.set(
            THREE.MathUtils.lerp(rig.gripHandBaseRot.x, 0.14, handOnBolt),
            THREE.MathUtils.lerp(rig.gripHandBaseRot.y, -0.32, handOnBolt),
            THREE.MathUtils.lerp(rig.gripHandBaseRot.z, -0.26, handOnBolt)
          );
        } else {
          reloadPosX = -0.07 * bw;
          reloadPosY = 0.055 * bw;
          reloadPosZ = 0.06 * bw;
          reloadRotX = 0.06 * bw;
          reloadRotY = -0.22 * bw;
          reloadRotZ = -0.24 * bw;

          let lift = 0;
          let pull = 0;
          let handOnBolt = 0;
          if (bp < 0.18) {
            handOnBolt = ease(bp / 0.18);
          } else if (bp < 0.34) {
            handOnBolt = 1;
            lift = ease((bp - 0.18) / 0.16);
          } else if (bp < 0.54) {
            handOnBolt = 1;
            lift = 1;
            pull = ease((bp - 0.34) / 0.20);
          } else if (bp < 0.74) {
            handOnBolt = 1;
            lift = 1;
            pull = 1 - ease((bp - 0.54) / 0.20);
          } else if (bp < 0.88) {
            handOnBolt = 1;
            lift = 1 - ease((bp - 0.74) / 0.14);
          } else {
            handOnBolt = 1 - ease((bp - 0.88) / 0.12);
          }

          const boltPullZ = pull * 0.08;
          if (rig.bolt) {
            rig.bolt.position.z = rig.boltBaseZ + boltPullZ;
            rig.bolt.rotation.z = rig.boltBaseRotZ - lift * 0.85;
          }

          const boltBaseZ = rig.bolt ? rig.boltBaseZ : (rig.gripHandBasePos.z - 0.06);
          const boltKnobPos = new THREE.Vector3(0.055, 0.015 + lift * 0.025, boltBaseZ + 0.015 + boltPullZ);
          rig.gripHand.position.lerpVectors(rig.gripHandBasePos, boltKnobPos, handOnBolt);
          rig.gripHand.rotation.set(
            THREE.MathUtils.lerp(rig.gripHandBaseRot.x, 0.08, handOnBolt),
            THREE.MathUtils.lerp(rig.gripHandBaseRot.y, -0.22, handOnBolt),
            THREE.MathUtils.lerp(rig.gripHandBaseRot.z, -0.18, handOnBolt)
          );
        }

        if (bp >= 1) {
          this._boltCycleElapsed = -1;
          if (rig.bolt) {
            rig.bolt.position.z = rig.boltBaseZ;
            rig.bolt.rotation.z = rig.boltBaseRotZ;
          }
          rig.gripHand.position.copy(rig.gripHandBasePos);
          rig.gripHand.rotation.copy(rig.gripHandBaseRot);
        }
      }
    }

    // Smooth ADS progress (only for rifle, AWMP, M200 & M82A1 when not reloading or switching)
    const canAim = (this.mode === 'rifle' || this.mode === 'sniper' || this.mode === 'm200' || this.mode === 'm82a1') && !this.isSwitching();
    const targetAim = this.isAiming && !this.isReloading && canAim ? 1 : 0;
    this.aimProgress = THREE.MathUtils.lerp(this.aimProgress, targetAim, 1 - Math.exp(-13 * dt));

    // Hide 3D sniper mesh while full-screen scope reticle is active
    if (this.mode === 'sniper') {
      this.sniperRig.group.visible = !this.isScopedFully();
    } else if (this.mode === 'm200') {
      this.m200Rig.group.visible = !this.isScopedFully();
    } else if (this.mode === 'm82a1') {
      this.m82a1Rig.group.visible = !this.isScopedFully();
    }

    // Update Unarmed Hands vs Weapon Pivot
    if (this.mode === 'hands') {
      // Dip unarmed hands smoothly during holster / draw
      this.unarmedGroup.position.set(0, -0.28 * switchDrop, 0.10 * switchDrop);
      this.unarmedGroup.rotation.set(-0.45 * switchDrop, 0, 0);

      if (this._leftActionTimer > 0) this._leftActionTimer = Math.max(0, this._leftActionTimer - dt);
      if (this._rightActionTimer > 0) this._rightActionTimer = Math.max(0, this._rightActionTimer - dt);

      const rightPunch = this._leftActionTimer > 0 ? Math.sin((this._leftActionTimer / 0.32) * Math.PI) : 0;
      const leftInspect = this._rightActionTimer > 0 ? Math.sin((this._rightActionTimer / 0.42) * Math.PI) : 0;

      if (isWalking) {
        const swingAmpZ = isSprinting ? 0.11 : 0.075;
        const swingAmpY = isSprinting ? 0.032 : 0.022;
        const swingZ = Math.sin(bobTimer) * swingAmpZ;
        const swingY = Math.abs(Math.cos(bobTimer)) * swingAmpY;

        this.rightHand.position.x = THREE.MathUtils.lerp(
          this.rightHand.position.x,
          this._baseRightHand.x + this._swayX - rightPunch * 0.08,
          fast
        );
        this.rightHand.position.y = THREE.MathUtils.lerp(
          this.rightHand.position.y,
          this._baseRightHand.y + swingY + totalDipY + this._swayY + rightPunch * 0.06,
          fast
        );
        this.rightHand.position.z = THREE.MathUtils.lerp(
          this.rightHand.position.z,
          this._baseRightHand.z + swingZ - rightPunch * 0.22,
          fast
        );
        this.rightHand.rotation.x = THREE.MathUtils.lerp(
          this.rightHand.rotation.x,
          0.16 - swingZ * 2.2 - rightPunch * 0.35,
          fast
        );

        this.leftHand.position.x = THREE.MathUtils.lerp(
          this.leftHand.position.x,
          this._baseLeftHand.x + this._swayX + leftInspect * 0.14,
          fast
        );
        this.leftHand.position.y = THREE.MathUtils.lerp(
          this.leftHand.position.y,
          this._baseLeftHand.y + swingY + totalDipY + this._swayY + leftInspect * 0.11,
          fast
        );
        this.leftHand.position.z = THREE.MathUtils.lerp(
          this.leftHand.position.z,
          this._baseLeftHand.z - swingZ - leftInspect * 0.09,
          fast
        );
        this.leftHand.rotation.x = THREE.MathUtils.lerp(
          this.leftHand.rotation.x,
          0.16 + swingZ * 2.2 + leftInspect * 0.4,
          fast
        );
      } else {
        this._idleTimer += dt * 1.8;
        const breatheY = Math.sin(this._idleTimer) * 0.004;

        this.rightHand.position.x = THREE.MathUtils.lerp(
          this.rightHand.position.x,
          this._baseRightHand.x + this._swayX - rightPunch * 0.08,
          smooth
        );
        this.rightHand.position.y = THREE.MathUtils.lerp(
          this.rightHand.position.y,
          this._baseRightHand.y + breatheY + totalDipY + this._swayY + rightPunch * 0.06,
          smooth
        );
        this.rightHand.position.z = THREE.MathUtils.lerp(
          this.rightHand.position.z,
          this._baseRightHand.z - rightPunch * 0.22,
          smooth
        );
        this.rightHand.rotation.x = THREE.MathUtils.lerp(
          this.rightHand.rotation.x,
          0.16 - rightPunch * 0.35,
          smooth
        );

        this.leftHand.position.x = THREE.MathUtils.lerp(
          this.leftHand.position.x,
          this._baseLeftHand.x + this._swayX + leftInspect * 0.14,
          smooth
        );
        this.leftHand.position.y = THREE.MathUtils.lerp(
          this.leftHand.position.y,
          this._baseLeftHand.y + breatheY + totalDipY + this._swayY + leftInspect * 0.11,
          smooth
        );
        this.leftHand.position.z = THREE.MathUtils.lerp(
          this.leftHand.position.z,
          this._baseLeftHand.z - leftInspect * 0.09,
          smooth
        );
        this.leftHand.rotation.x = THREE.MathUtils.lerp(
          this.leftHand.rotation.x,
          0.16 + leftInspect * 0.4,
          smooth
        );
      }
    } else if (rig) {
      // Melee slash / stab and Grenade throw pose offsets
      let actionPosX = 0;
      let actionPosY = 0;
      let actionPosZ = 0;
      let actionRotX = 0;
      let actionRotY = 0;
      let actionRotZ = 0;

      if (this.mode === 'melee' && this._meleeSwingTimer > 0) {
        const meleeTune = this.getWeaponTuning('melee');
        this._meleeSwingTimer = Math.max(0, this._meleeSwingTimer - dt);
        const p = 1 - this._meleeSwingTimer / Math.max(0.01, this._meleeSwingDuration);
        if (this._meleeSwingHeavy) {
          // CrossFire-style Kukri heavy RMB cleave (tree-chopping motion):
          // 1) Pull back across to the LEFT side horizontally -> 2) Heavy horizontal chop LEFT -> RIGHT
          // 3) Follow-through on the RIGHT -> 4) Smooth return to upright ready stance
          const wx = meleeTune.rmbWindPosX ?? -0.62;
          const wy = meleeTune.rmbWindPosY ?? 0.08;
          const wz = meleeTune.rmbWindPosZ ?? 0.1;
          const wrx = meleeTune.rmbWindRotX ?? -0.32;
          const wry = meleeTune.rmbWindRotY ?? 1.15;
          const wrz = meleeTune.rmbWindRotZ ?? 1.35;
          const cx = meleeTune.rmbChopPosX ?? 0.38;
          const cy = meleeTune.rmbChopPosY ?? -0.1;
          const cz = meleeTune.rmbChopPosZ ?? -0.18;
          const crx = meleeTune.rmbChopRotX ?? -0.55;
          const cry = meleeTune.rmbChopRotY ?? -1.25;
          const crz = meleeTune.rmbChopRotZ ?? -1.3;
          if (p < 0.34) {
            const w = ease(p / 0.34);
            actionPosX = wx * w;
            actionPosY = wy * w;
            actionPosZ = wz * w;
            actionRotX = wrx * w;
            actionRotY = wry * w;
            actionRotZ = wrz * w;
          } else if (p < 0.56) {
            const raw = (p - 0.34) / 0.22;
            const c = 1 - Math.pow(1 - raw, 3);
            const arcFwd = Math.sin(raw * Math.PI);
            actionPosX = THREE.MathUtils.lerp(wx, cx * 0.895, c);
            actionPosY = THREE.MathUtils.lerp(wy, cy * 0.6, c);
            actionPosZ = THREE.MathUtils.lerp(wz, cz, c) - arcFwd * 0.16;
            actionRotX = THREE.MathUtils.lerp(wrx, crx, c);
            actionRotY = THREE.MathUtils.lerp(wry, cry, c);
            actionRotZ = THREE.MathUtils.lerp(wrz, crz, c);
          } else if (p < 0.68) {
            const f = ease((p - 0.56) / 0.12);
            actionPosX = THREE.MathUtils.lerp(cx * 0.895, cx, f);
            actionPosY = THREE.MathUtils.lerp(cy * 0.6, cy, f);
            actionPosZ = THREE.MathUtils.lerp(cz, cz * 0.555, f);
            actionRotX = THREE.MathUtils.lerp(crx, crx * 1.055, f);
            actionRotY = THREE.MathUtils.lerp(cry, cry * 1.08, f);
            actionRotZ = THREE.MathUtils.lerp(crz, crz * 1.062, f);
          } else {
            const r = ease((p - 0.68) / 0.32);
            actionPosX = THREE.MathUtils.lerp(cx, 0, r);
            actionPosY = THREE.MathUtils.lerp(cy, 0, r);
            actionPosZ = THREE.MathUtils.lerp(cz * 0.555, 0, r);
            actionRotX = THREE.MathUtils.lerp(crx * 1.055, 0, r);
            actionRotY = THREE.MathUtils.lerp(cry * 1.08, 0, r);
            actionRotZ = THREE.MathUtils.lerp(crz * 1.062, 0, r);
          }
        } else {
          // Crisp diagonal right-to-left slash (customizable via Weapon Tuner)
          const slash = Math.sin(p * Math.PI);
          const sweep = Math.sin((p - 0.15) * Math.PI * 1.15);
          actionPosX = (meleeTune.lmbPosX ?? -0.34) * slash;
          actionPosY = (meleeTune.lmbPosY ?? -0.08) * sweep;
          actionPosZ = (meleeTune.lmbPosZ ?? -0.16) * slash;
          actionRotX = (meleeTune.lmbRotX ?? -0.35) * slash;
          actionRotY = (meleeTune.lmbRotY ?? 0.85) * slash;
          actionRotZ = (meleeTune.lmbRotZ ?? 0.95) * slash;
        }
      }

      if (this.mode === 'grenade') {
        if (this._grenadeThrowTimer > 0) {
          this._grenadeThrowTimer = Math.max(0, this._grenadeThrowTimer - dt);
          const p = 1 - this._grenadeThrowTimer / Math.max(0.01, this._grenadeThrowDuration);
          if (p < 0.28) {
            // Wind back & pull pin
            const w = ease(p / 0.28);
            actionPosX = 0.08 * w;
            actionPosY = (this._grenadeUnderhand ? -0.12 : 0.14) * w;
            actionPosZ = 0.14 * w;
            actionRotX = (this._grenadeUnderhand ? -0.35 : 0.45) * w;
            if (rig.leftArm && rig.leftArmBasePos) {
              rig.leftArm.position.set(
                rig.leftArmBasePos.x + 0.24 * w,
                rig.leftArmBasePos.y + 0.08 * w,
                rig.leftArmBasePos.z - 0.06 * w
              );
            }
            if (rig.grenadeMesh) rig.grenadeMesh.visible = true;
          } else if (p < 0.56) {
            // Snap forward release
            const t = ease((p - 0.28) / 0.28);
            actionPosX = 0.08 * (1 - t) - 0.12 * t;
            actionPosY = (this._grenadeUnderhand ? 0.08 : -0.12) * t;
            actionPosZ = -0.24 * t;
            actionRotX = (this._grenadeUnderhand ? 0.5 : -0.65) * t;
            if (rig.grenadeMesh) rig.grenadeMesh.visible = false;
            if (rig.leftArm && rig.leftArmBasePos) {
              rig.leftArm.position.copy(rig.leftArmBasePos);
            }
          } else {
            // Pull next grenade up from bag
            const pull = ease((p - 0.56) / 0.44);
            actionPosY = -0.22 * (1 - pull);
            if (rig.grenadeMesh) rig.grenadeMesh.visible = this.ammo.grenade > 0;
          }
        } else if (this.isHoldingGrenade) {
          // Hold grenade cocked back with pin pulled while previewing trajectory arc
          actionPosX = 0.08;
          actionPosY = 0.14;
          actionPosZ = 0.14;
          actionRotX = 0.45;
          if (rig.leftArm && rig.leftArmBasePos) {
            rig.leftArm.position.set(
              rig.leftArmBasePos.x + 0.24,
              rig.leftArmBasePos.y + 0.08,
              rig.leftArmBasePos.z - 0.06
            );
          }
          if (rig.grenadeMesh) rig.grenadeMesh.visible = true;
        } else {
          if (rig.grenadeMesh) rig.grenadeMesh.visible = this.ammo.grenade > 0 && !this.isReloading;
          if (rig.leftArm && rig.leftArmBasePos) {
            rig.leftArm.position.copy(rig.leftArmBasePos);
          }
        }
      }

      const aimDamp = 1 - this.aimProgress * 0.82;
      const walkBobX = isWalking ? Math.cos(bobTimer * 0.5) * 0.014 * aimDamp : 0;
      const walkBobY = isWalking ? Math.abs(Math.sin(bobTimer)) * 0.012 * aimDamp : 0;

      const tune = this.getWeaponTuning(this.mode);
      const hipWeight = 1 - this.aimProgress;
      const degToRad = Math.PI / 180;

      // Scale ADS X/Y offsets by tune.scale so Sight_ADS stays locked on screen center (0, 0) at any weapon size
      const baseX = THREE.MathUtils.lerp(rig.hipPos.x + tune.posX, rig.adsPos.x * tune.scale, this.aimProgress);
      const baseY = THREE.MathUtils.lerp(rig.hipPos.y + tune.posY, rig.adsPos.y * tune.scale, this.aimProgress);
      const baseZ = THREE.MathUtils.lerp(rig.hipPos.z + tune.posZ, rig.adsPos.z, this.aimProgress);

      const switchAmp = this.mode === 'm200' ? 1.48 : 1.0;
      const switchPosY = -0.34 * switchAmp * switchDrop;
      const switchPosZ = 0.10 * switchAmp * switchDrop;
      const switchRotX = -0.68 * switchAmp * switchDrop;
      const switchRotY = 0.22 * switchAmp * switchDrop;
      const switchRotZ = 0.42 * switchAmp * switchDrop + switchFlourishZ;

      this.weaponPivot.position.set(
        baseX + walkBobX + this._swayX * aimDamp + reloadPosX + actionPosX,
        baseY + walkBobY + totalDipY * aimDamp + this._swayY * aimDamp + reloadPosY + actionPosY + switchPosY,
        baseZ + this._recoilZ + reloadPosZ + actionPosZ + switchPosZ
      );

      // Apply user-customized size & Z-depth distortion (cancels wide-FOV perspective stretch)
      this.weaponPivot.scale.set(tune.scale, tune.scale, tune.scale * tune.distortion);

      // Slight sprint cant when running from the hip
      const sprintCantY = isSprinting && !this.isAiming && !this.isReloading && !this.isSwitching() ? 0.32 : 0;
      const sprintCantX = isSprinting && !this.isAiming && !this.isReloading && !this.isSwitching() ? -0.14 : 0;
      const hipRotY = rig.hipRot ? rig.hipRot.y * hipWeight : 0;
      const targetRotX = tune.rotX * degToRad * hipWeight + sprintCantX + this._recoilRotX + reloadRotX + actionRotX + switchRotX;
      const targetRotY = hipRotY + tune.rotY * degToRad * hipWeight + sprintCantY - this._swayX * 1.4 * aimDamp + reloadRotY + actionRotY + switchRotY;
      const targetRotZ = tune.rotZ * degToRad * hipWeight + reloadRotZ + actionRotZ + switchRotZ;

      const snapMeleeRot = this.mode === 'melee' && this._meleeSwingTimer > 0 && Boolean(tune.meleeSnapRot);
      if (this.isSwitching() || snapMeleeRot) {
        // Follow holster/draw or melee swing curve directly so there is zero sluggish lag
        this.weaponPivot.rotation.set(targetRotX, targetRotY, targetRotZ);
      } else {
        this.weaponPivot.rotation.set(
          THREE.MathUtils.lerp(this.weaponPivot.rotation.x, targetRotX, fast),
          THREE.MathUtils.lerp(this.weaponPivot.rotation.y, targetRotY, fast),
          THREE.MathUtils.lerp(this.weaponPivot.rotation.z, targetRotZ, fast)
        );
      }
    }

    // Compute dynamic motion/focus blur intensity (0 .. 1)
    const sprintBlur = isSprinting && !this.isAiming ? 0.35 : 0;
    const adsBlur = this.aimProgress * (this.mode === 'sniper' || this.mode === 'm200' || this.mode === 'm82a1' ? 0.75 : 0.4);
    const recoilBlur = Math.min(0.55, this._recoilZ * 6.0);
    const landBlur = Math.min(0.45, Math.abs(landDipY) * 5.0);
    return Math.min(1, Math.max(sprintBlur, adsBlur) + recoilBlur + landBlur);
  }

  dispose() {
    for (const g of this._geos) g.dispose();
    for (const m of this._mats) m.dispose();
    this._geos.length = 0;
    this._mats.length = 0;
  }
}
