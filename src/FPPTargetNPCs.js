// FPPTargetNPCs.js — Low-poly FPP NPCs supporting Practice, Zombie Survival, and Armed Free-For-All modes.
// Zero per-frame Three.js mesh raycasts: hitboxes are raycast on shot fired; AI LOS uses fast wallGrid marching.
import * as THREE from 'three';
import { isShootThroughObject } from './CampusOptimizer.js';

const WEAPON_BASE_DAMAGE = {
  rifle: 28,
  sniper: 100,
  m200: 118,
  m82a1: 135,
  melee: 55,
  melee_heavy: 125,
};

const HITZONE_META = {
  head: { mult: 2.5, label: 'HEADSHOT' },
  chest: { mult: 1.0, label: 'CHEST' },
  stomach: { mult: 0.85, label: 'ABDOMEN' },
  arm: { mult: 0.7, label: 'ARM' },
  leg: { mult: 0.6, label: 'LEG' },
};

const NPC_WEAPON_LOADOUTS = {
  rifle: {
    id: 'rifle',
    label: 'RIFLE',
    range: 54,
    preferredDist: 22,
    fireRate: 0.44,
    damage: 11,
    spread: 0.11,
    tracerMode: 'rifle',
  },
  sniper: {
    id: 'sniper',
    label: 'SNIPER',
    range: 86,
    preferredDist: 42,
    fireRate: 1.55,
    damage: 34,
    spread: 0.045,
    tracerMode: 'sniper',
  },
  shotgun: {
    id: 'shotgun',
    label: 'SHOTGUN',
    range: 24,
    preferredDist: 9,
    fireRate: 0.92,
    damage: 22,
    spread: 0.17,
    tracerMode: 'rifle',
  },
  m200: {
    id: 'm200',
    label: 'M200 SILENCED',
    range: 108,
    preferredDist: 46,
    fireRate: 1.65,
    damage: 42,
    spread: 0.035,
    tracerMode: 'sniper',
  },
  m82a1: {
    id: 'm82a1',
    label: 'M82A1 .50',
    range: 115,
    preferredDist: 48,
    fireRate: 1.35,
    damage: 54,
    spread: 0.032,
    tracerMode: 'm82a1',
  },
  unarmed: {
    id: 'unarmed',
    label: 'MELEE',
    range: 2.4,
    preferredDist: 1.4,
    fireRate: 0.9,
    damage: 16,
    spread: 0.1,
    tracerMode: null,
  },
};

const NPC_WEAPON_KEYS = ['rifle', 'rifle', 'sniper', 'shotgun'];
const FFA_CHEST_COLORS = [0xc0392b, 0xd97706, 0x2563eb, 0x7c3aed, 0x059669, 0xdb2777];

const BR_SKILL_TIERS = [
  { id: 'rookie', label: 'Rookie', accMult: 0.62, fireRateMult: 1.32, speedMult: 0.88, turnSpeed: 6.5 },
  { id: 'tactical', label: 'Tactical', accMult: 0.88, fireRateMult: 1.05, speedMult: 1.0, turnSpeed: 9.2 },
  { id: 'veteran', label: 'Veteran', accMult: 1.14, fireRateMult: 0.86, speedMult: 1.1, turnSpeed: 12.0 },
  { id: 'ace', label: 'Ace', accMult: 1.38, fireRateMult: 0.72, speedMult: 1.2, turnSpeed: 14.5 },
];

const BR_STRATEGIES = [
  { id: 'rusher', label: 'Rusher', distMult: 0.52, strafeBias: 0.35, aggroRange: 1.35, preferDrop: false },
  { id: 'flanker', label: 'Flanker', distMult: 0.85, strafeBias: 0.92, aggroRange: 1.25, preferDrop: false },
  { id: 'marksman', label: 'Marksman', distMult: 1.42, strafeBias: 0.45, aggroRange: 1.55, preferDrop: false },
  { id: 'scavenger', label: 'Scavenger', distMult: 1.0, strafeBias: 0.55, aggroRange: 1.15, preferDrop: true },
];

const DEFAULT_FPP_SPAWN_X = 95;
const DEFAULT_FPP_SPAWN_Z = 138;
const DEFAULT_NPC_COUNT = 14;

export class FPPTargetNPCs {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'FPPTargetNPCs';
    this.group.visible = false;

    this._npcs = [];
    this._hitMeshes = [];
    this._geos = [];
    this._mats = [];
    this._floorGrid = null;
    this._wallGrid = null;
    this._groundMeshes = [];
    this._bounds = { minX: -55, maxX: 125, minZ: -10, maxZ: 165 };
    this._raycaster = new THREE.Raycaster();
    this._ndcCenter = new THREE.Vector2(0, 0);

    // Game mode state ('practice' | 'zombie' | 'ffa')
    this.gameMode = 'practice';
    this.wave = 1;
    this.playerKills = 0;
    this._waveIntermission = 0;
    this._lastStateSig = '';
    this.onGameStateChange = null;
    this.onNpcDeath = null;

    // Reusable scratch vectors
    this._tmpStart = new THREE.Vector3();
    this._tmpEnd = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    this._tmpMuzzle = new THREE.Vector3();

    // Shared geometries (low-poly faceted)
    this._geoHead = this._trackGeo(new THREE.BoxGeometry(0.28, 0.28, 0.28));
    this._geoVisor = this._trackGeo(new THREE.BoxGeometry(0.22, 0.09, 0.05));
    this._geoChest = this._trackGeo(new THREE.BoxGeometry(0.46, 0.42, 0.24));
    this._geoStomach = this._trackGeo(new THREE.BoxGeometry(0.40, 0.26, 0.22));
    this._geoArm = this._trackGeo(new THREE.BoxGeometry(0.15, 0.62, 0.15));
    this._geoLeg = this._trackGeo(new THREE.BoxGeometry(0.18, 0.78, 0.18));
    this._geoBarBg = this._trackGeo(new THREE.PlaneGeometry(0.68, 0.085));
    this._geoBarFill = this._trackGeo(new THREE.PlaneGeometry(0.64, 0.055));

    // Shared low-poly NPC weapon geometries
    this._geoGunBody = this._trackGeo(new THREE.BoxGeometry(0.08, 0.11, 0.44));
    this._geoGunBarrel = this._trackGeo(new THREE.BoxGeometry(0.045, 0.045, 0.34));
    this._geoSniperBarrel = this._trackGeo(new THREE.BoxGeometry(0.04, 0.04, 0.62));
    this._geoSniperScope = this._trackGeo(new THREE.BoxGeometry(0.05, 0.055, 0.24));
    this._geoShotgunBody = this._trackGeo(new THREE.BoxGeometry(0.09, 0.10, 0.56));
    this._geoMuzzleFlash = this._trackGeo(new THREE.BoxGeometry(0.16, 0.16, 0.16));

    // Practice materials
    this._matHead = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xf4a261 }));
    this._matVisor = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x1d3557 }));
    this._matChest = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x2a9d8f }));
    this._matStomach = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x264653 }));
    this._matLimb = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x455a64 }));

    // Zombie materials
    this._matZombieSkin = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x6f9454 }));
    this._matZombieEye = this._trackMat(new THREE.MeshBasicMaterial({ color: 0xff2e2e }));
    this._matZombieChest = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x353c2f }));
    this._matZombiePants = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x242822 }));

    // FFA combatant materials
    this._matFfaSkin = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xe6b89c }));
    this._matFfaVisor = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x111827 }));
    this._matFfaGear = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x1f2937 }));
    this._matFfaChests = FFA_CHEST_COLORS.map((c) =>
      this._trackMat(new THREE.MeshLambertMaterial({ color: c }))
    );

    // Weapon & FX materials
    this._matGunDark = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x1f2428 }));
    this._matGunWood = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x6b4423 }));
    this._matGunAccent = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x525d66 }));
    this._matFlash = this._trackMat(
      new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.92 })
    );
    this._matHitFlash = this._trackMat(new THREE.MeshBasicMaterial({ color: 0xff4d6d }));
    this._matBarBg = this._trackMat(
      new THREE.MeshBasicMaterial({ color: 0x0b121a, side: THREE.DoubleSide })
    );
  }

  _trackGeo(g) {
    this._geos.push(g);
    return g;
  }

  _trackMat(m) {
    this._mats.push(m);
    return m;
  }

  _computeGroundBounds(groundMeshes) {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    if (Array.isArray(groundMeshes)) {
      for (let i = 0; i < groundMeshes.length; i++) {
        const m = groundMeshes[i];
        if (!m || !m.geometry) continue;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        if (!m.geometry.boundingBox) continue;
        m.updateMatrixWorld(true);
        tmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
        if (Number.isFinite(tmp.min.x) && Number.isFinite(tmp.max.x)) {
          box.union(tmp);
        }
      }
    }

    if (box.isEmpty()) {
      return { minX: -55, maxX: 125, minZ: -10, maxZ: 165 };
    }

    const spanX = box.max.x - box.min.x;
    const spanZ = box.max.z - box.min.z;
    const marginX = Math.min(12, Math.max(4, spanX * 0.07));
    const marginZ = Math.min(12, Math.max(4, spanZ * 0.07));

    return {
      minX: box.min.x + marginX,
      maxX: box.max.x - marginX,
      minZ: box.min.z + marginZ,
      maxZ: box.max.z - marginZ,
    };
  }

  _sampleOpenGroundY(x, z, floorGrid, wallGrid, wallClearance = 1.8) {
    if (!floorGrid?.sampleY) return null;

    const groundY = floorGrid.sampleY(x, z, 2.0);
    if (groundY === null || groundY === undefined) return null;
    if (groundY < -0.8 || groundY > 1.6) return null;

    const offsets = [
      [0, 0],
      [1.35, 0],
      [-1.35, 0],
      [0, 1.35],
      [0, -1.35],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const px = x + offsets[i][0];
      const pz = z + offsets[i][1];
      const topY = floorGrid.sampleY(px, pz, 45);
      if (topY === null || topY === undefined) return null;
      if (topY > groundY + 1.35) return null;
      if (Math.abs(topY - groundY) > 0.5) return null;
    }

    if (wallGrid?.isBlocked && wallGrid.isBlocked(x, groundY, z, wallClearance)) {
      return null;
    }

    return groundY;
  }

  _findSafePatrol(x, z, groundY, floorGrid, wallGrid) {
    if (Math.random() > 0.45) {
      return { patrol: 0, speed: 0, dirX: 1, dirZ: 0 };
    }

    const desiredDist = 2.0 + Math.random() * 2.2;
    const speed = 1.1 + Math.random() * 0.7;

    for (let attempt = 0; attempt < 5; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dirX = Math.cos(angle);
      const dirZ = Math.sin(angle);
      let clear = true;

      for (const frac of [-1, -0.5, 0.5, 1]) {
        const sx = x + dirX * desiredDist * frac;
        const sz = z + dirZ * desiredDist * frac;
        const sy = this._sampleOpenGroundY(sx, sz, floorGrid, wallGrid, 1.5);
        if (sy === null || Math.abs(sy - groundY) > 0.35) {
          clear = false;
          break;
        }
      }

      if (clear) {
        return { patrol: desiredDist, speed, dirX, dirZ };
      }
    }

    return { patrol: 0, speed: 0, dirX: 1, dirZ: 0 };
  }

  findRandomOpenPoints(count, minSep = 8.0, avoidPos = null, minAvoidDist = 0) {
    const b = this._bounds;
    const pts = [];
    const maxAttempts = Math.max(240, count * 60);
    for (let attempt = 0; attempt < maxAttempts && pts.length < count; attempt++) {
      const x = b.minX + Math.random() * Math.max(10, b.maxX - b.minX);
      const z = b.minZ + Math.random() * Math.max(10, b.maxZ - b.minZ);
      if (avoidPos && minAvoidDist > 0) {
        if (Math.hypot(x - avoidPos.x, z - avoidPos.z) < minAvoidDist) continue;
      }
      let tooClose = false;
      for (let j = 0; j < pts.length; j++) {
        if (Math.hypot(x - pts[j].x, z - pts[j].z) < minSep) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      const y = this._sampleOpenGroundY(x, z, this._floorGrid, this._wallGrid, 1.5);
      if (y !== null) {
        pts.push({ x, y, z });
      }
    }
    return pts;
  }

  findSafeRespawnPoint(avoidPos = null, minDist = 18, maxDist = 55) {
    const b = this._bounds;
    // Try ring around avoidPos first for active action, then full campus fallback
    if (avoidPos) {
      for (let i = 0; i < 80; i++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = minDist + Math.random() * Math.max(8, maxDist - minDist);
        const x = avoidPos.x + Math.cos(ang) * dist;
        const z = avoidPos.z + Math.sin(ang) * dist;
        if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
        const y = this._sampleOpenGroundY(x, z, this._floorGrid, this._wallGrid, 1.6);
        if (y !== null) return { x, y, z };
      }
    }
    for (let i = 0; i < 120; i++) {
      const x = b.minX + Math.random() * (b.maxX - b.minX);
      const z = b.minZ + Math.random() * (b.maxZ - b.minZ);
      if (avoidPos) {
        const d = Math.hypot(x - avoidPos.x, z - avoidPos.z);
        if (d < minDist * 0.65) continue;
      }
      const y = this._sampleOpenGroundY(x, z, this._floorGrid, this._wallGrid, 1.6);
      if (y !== null) return { x, y, z };
    }
    const fy = this._floorGrid?.sampleY?.(DEFAULT_FPP_SPAWN_X, DEFAULT_FPP_SPAWN_Z, 20) ?? 0;
    return { x: DEFAULT_FPP_SPAWN_X, y: fy, z: DEFAULT_FPP_SPAWN_Z };
  }

  spawnAll(options = {}) {
    if (this._npcs.length > 0) return;

    const floorGrid = typeof options === 'function' ? null : options.floorGrid || null;
    const wallGrid = typeof options === 'function' ? null : options.wallGrid || null;
    const groundMeshes = typeof options === 'function' ? [] : options.groundMeshes || [];
    const targetCount = typeof options === 'function' ? DEFAULT_NPC_COUNT : options.count || DEFAULT_NPC_COUNT;

    this._floorGrid = floorGrid;
    this._wallGrid = wallGrid;
    this._groundMeshes = groundMeshes;

    const bounds = this._computeGroundBounds(groundMeshes);
    this._bounds = bounds;
    const placed = [];

    const isFarEnough = (x, z, minSpacing) => {
      const dxSpawn = x - DEFAULT_FPP_SPAWN_X;
      const dzSpawn = z - DEFAULT_FPP_SPAWN_Z;
      if (dxSpawn * dxSpawn + dzSpawn * dzSpawn < 12 * 12) return false;

      const minSq = minSpacing * minSpacing;
      for (let i = 0; i < placed.length; i++) {
        const dx = x - placed[i].x;
        const dz = z - placed[i].z;
        if (dx * dx + dz * dz < minSq) return false;
      }
      return true;
    };

    const tryPlace = (x, z, minSpacing) => {
      if (!isFarEnough(x, z, minSpacing)) return false;
      const groundY = this._sampleOpenGroundY(x, z, floorGrid, wallGrid, 1.8);
      if (groundY === null) return false;

      const patrolSpec = this._findSafePatrol(x, z, groundY, floorGrid, wallGrid);
      const yaw = Math.random() * Math.PI * 2;
      placed.push({
        x,
        z,
        y: groundY,
        yaw,
        patrol: patrolSpec.patrol,
        speed: patrolSpec.speed,
        dirX: patrolSpec.dirX,
        dirZ: patrolSpec.dirZ,
      });
      return true;
    };

    const nearTargetGoal = Math.min(3, targetCount);
    for (let attempt = 0; attempt < 240 && placed.length < nearTargetGoal; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 16 + Math.random() * 39;
      const x = DEFAULT_FPP_SPAWN_X + Math.cos(angle) * dist;
      const z = DEFAULT_FPP_SPAWN_Z + Math.sin(angle) * dist;
      if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
      tryPlace(x, z, 11);
    }

    for (let attempt = 0; attempt < 1200 && placed.length < targetCount; attempt++) {
      const x = bounds.minX + Math.random() * (bounds.maxX - bounds.minX);
      const z = bounds.minZ + Math.random() * (bounds.maxZ - bounds.minZ);
      const spacing = attempt < 700 ? 13 : 8;
      tryPlace(x, z, spacing);
    }

    for (let i = 0; i < placed.length; i++) {
      const spec = placed[i];
      const npc = this._createNPC(i, spec, spec.y);
      this._npcs.push(npc);
      this.group.add(npc.root);
    }

    this._applyModeVisuals();
    this._emitGameState(true);
  }

  _buildNpcWeapons() {
    const holder = new THREE.Group();
    // Anchored at the bottom of the right arm so when arm pitches forward (-PI/2), barrel points along +Z
    holder.position.set(0, -0.52, 0.08);
    holder.rotation.set(Math.PI * 0.5, 0, 0);

    // 1) Rifle
    const rifle = new THREE.Group();
    const rBody = new THREE.Mesh(this._geoGunBody, this._matGunDark);
    rBody.position.set(0, 0, 0.14);
    const rBarrel = new THREE.Mesh(this._geoGunBarrel, this._matGunAccent);
    rBarrel.position.set(0, 0.02, 0.48);
    rifle.add(rBody, rBarrel);
    rifle.visible = false;

    // 2) Sniper
    const sniper = new THREE.Group();
    const sBody = new THREE.Mesh(this._geoGunBody, this._matGunDark);
    sBody.position.set(0, 0, 0.14);
    const sBarrel = new THREE.Mesh(this._geoSniperBarrel, this._matGunAccent);
    sBarrel.position.set(0, 0.02, 0.62);
    const sScope = new THREE.Mesh(this._geoSniperScope, this._matGunDark);
    sScope.position.set(0, 0.09, 0.18);
    sniper.add(sBody, sBarrel, sScope);
    sniper.visible = false;

    // 3) Shotgun
    const shotgun = new THREE.Group();
    const shBody = new THREE.Mesh(this._geoShotgunBody, this._matGunWood);
    shBody.position.set(0, 0, 0.22);
    const shBarrel = new THREE.Mesh(this._geoGunBarrel, this._matGunDark);
    shBarrel.position.set(0, 0.04, 0.42);
    shotgun.add(shBody, shBarrel);
    shotgun.visible = false;

    // Shared muzzle flash at barrel tip
    const flash = new THREE.Mesh(this._geoMuzzleFlash, this._matFlash);
    flash.position.set(0, 0.02, 0.78);
    flash.visible = false;

    holder.add(rifle, sniper, shotgun, flash);
    return { holder, rifle, sniper, shotgun, flash };
  }

  _createNPC(id, spec, groundY) {
    const root = new THREE.Group();
    root.position.set(spec.x, groundY, spec.z);
    root.rotation.y = spec.yaw ?? Math.atan2(DEFAULT_FPP_SPAWN_X - spec.x, DEFAULT_FPP_SPAWN_Z - spec.z);

    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const weaponType = NPC_WEAPON_KEYS[id % NPC_WEAPON_KEYS.length];

    const npc = {
      id,
      spec,
      root,
      bodyPivot,
      baseX: spec.x,
      baseZ: spec.z,
      baseY: groundY,
      patrolPhase: Math.random() * Math.PI * 2,
      walkCycle: Math.random() * Math.PI * 2,
      maxHp: 100,
      hp: 100,
      dead: false,
      respawnTimer: 0,
      fallProgress: 0,
      hitFlashTimer: 0,
      hitFlashMesh: null,
      hitFlashOrigMat: null,
      recoilKick: 0,
      hpBarGroup: null,
      hpBarFill: null,
      hpBarMat: null,
      // Combat & AI fields
      weaponType,
      weapons: null,
      fireCooldown: 0.4 + Math.random() * 0.9,
      attackCooldown: 0.4 + Math.random() * 0.5,
      lungeTimer: 0,
      muzzleFlashTimer: 0,
      strafeDir: Math.random() > 0.5 ? 1 : -1,
      strafeTimer: 1.5 + Math.random() * 2.0,
      parts: {},
      leftArmPivot: null,
      rightArmPivot: null,
      leftLegPivot: null,
      rightLegPivot: null,
    };

    const addPart = (geo, mat, x, y, z, hitZone, parent = bodyPivot) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = false;
      m.receiveShadow = true;
      m.userData = { npc, hitZone, baseMat: mat };
      parent.add(m);
      this._hitMeshes.push(m);
      return m;
    };

    // Articulated legs (pivoted at hips y = 0.78)
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.12, 0.78, 0);
    bodyPivot.add(leftLegPivot);
    const leftLeg = addPart(this._geoLeg, this._matLimb, 0, -0.39, 0, 'leg', leftLegPivot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.12, 0.78, 0);
    bodyPivot.add(rightLegPivot);
    const rightLeg = addPart(this._geoLeg, this._matLimb, 0, -0.39, 0, 'leg', rightLegPivot);

    const stomach = addPart(this._geoStomach, this._matStomach, 0, 0.90, 0, 'stomach');
    const chest = addPart(this._geoChest, this._matChest, 0, 1.24, 0, 'chest');

    // Articulated arms (pivoted at shoulders y = 1.40)
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.32, 1.40, 0);
    bodyPivot.add(leftArmPivot);
    const leftArm = addPart(this._geoArm, this._matLimb, 0, -0.28, 0, 'arm', leftArmPivot);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.32, 1.40, 0);
    bodyPivot.add(rightArmPivot);
    const rightArm = addPart(this._geoArm, this._matLimb, 0, -0.28, 0, 'arm', rightArmPivot);

    // Mount NPC weapons to right arm
    const weapons = this._buildNpcWeapons();
    rightArmPivot.add(weapons.holder);
    npc.weapons = weapons;

    const headMesh = addPart(this._geoHead, this._matHead, 0, 1.60, 0, 'head');
    const visor = new THREE.Mesh(this._geoVisor, this._matVisor);
    visor.position.set(0, 0.02, 0.13);
    visor.userData = { npc, hitZone: 'head', baseMat: this._matVisor };
    headMesh.add(visor);
    this._hitMeshes.push(visor);

    npc.leftArmPivot = leftArmPivot;
    npc.rightArmPivot = rightArmPivot;
    npc.leftLegPivot = leftLegPivot;
    npc.rightLegPivot = rightLegPivot;
    npc.parts = { leftLeg, rightLeg, stomach, chest, leftArm, rightArm, head: headMesh, visor };

    // Floating 3D HP bar above head
    const hpBarGroup = new THREE.Group();
    hpBarGroup.position.set(0, 1.96, 0);
    const bg = new THREE.Mesh(this._geoBarBg, this._matBarBg);
    const hpBarMat = this._trackMat(
      new THREE.MeshBasicMaterial({ color: 0x2ecc71, side: THREE.DoubleSide })
    );
    const fill = new THREE.Mesh(this._geoBarFill, hpBarMat);
    fill.position.set(0, 0, 0.004);
    hpBarGroup.add(bg, fill);
    root.add(hpBarGroup);

    npc.hpBarGroup = hpBarGroup;
    npc.hpBarFill = fill;
    npc.hpBarMat = hpBarMat;
    return npc;
  }

  _setPartMat(mesh, mat) {
    if (!mesh) return;
    mesh.userData.baseMat = mat;
    mesh.material = mat;
  }

  _applyModeVisuals() {
    const mode = this.gameMode;
    for (let i = 0; i < this._npcs.length; i++) {
      const npc = this._npcs[i];
      const p = npc.parts;
      npc.hitFlashTimer = 0;
      npc.hitFlashMesh = null;

      if (mode === 'zombie') {
        this._setPartMat(p.head, this._matZombieSkin);
        this._setPartMat(p.visor, this._matZombieEye);
        this._setPartMat(p.chest, this._matZombieChest);
        this._setPartMat(p.stomach, this._matZombiePants);
        this._setPartMat(p.leftArm, this._matZombieSkin);
        this._setPartMat(p.rightArm, this._matZombieSkin);
        this._setPartMat(p.leftLeg, this._matZombiePants);
        this._setPartMat(p.rightLeg, this._matZombiePants);
        npc.weapons.holder.visible = false;
      } else if (mode === 'ffa' || mode === 'br') {
        const chestMat = this._matFfaChests[npc.id % this._matFfaChests.length];
        this._setPartMat(p.head, this._matFfaSkin);
        this._setPartMat(p.visor, this._matFfaVisor);
        this._setPartMat(p.chest, chestMat);
        this._setPartMat(p.stomach, this._matFfaGear);
        this._setPartMat(p.leftArm, chestMat);
        this._setPartMat(p.rightArm, chestMat);
        this._setPartMat(p.leftLeg, this._matFfaGear);
        this._setPartMat(p.rightLeg, this._matFfaGear);

        this._equipNpcWeapon(npc, npc.weaponType);
      } else {
        this._setPartMat(p.head, this._matHead);
        this._setPartMat(p.visor, this._matVisor);
        this._setPartMat(p.chest, this._matChest);
        this._setPartMat(p.stomach, this._matStomach);
        this._setPartMat(p.leftArm, this._matLimb);
        this._setPartMat(p.rightArm, this._matLimb);
        this._setPartMat(p.leftLeg, this._matLimb);
        this._setPartMat(p.rightLeg, this._matLimb);
        npc.weapons.holder.visible = false;
      }
    }
  }

  _equipNpcWeapon(npc, weaponMode) {
    npc.weaponType = weaponMode || 'unarmed';
    if (!npc.weapons) return;
    const isArmed = npc.weaponType !== 'unarmed';
    npc.weapons.holder.visible = isArmed;
    npc.weapons.rifle.visible = npc.weaponType === 'rifle';
    npc.weapons.sniper.visible =
      npc.weaponType === 'sniper' || npc.weaponType === 'm200' || npc.weaponType === 'm82a1';
    if (npc.weaponType === 'm82a1') {
      npc.weapons.sniper.scale.set(1.22, 1.22, 1.28);
    } else if (npc.weaponType === 'm200') {
      npc.weapons.sniper.scale.set(1.06, 1.06, 1.18);
    } else {
      npc.weapons.sniper.scale.set(1, 1, 1);
    }
    npc.weapons.shotgun.visible = npc.weaponType === 'shotgun';
    npc.weapons.flash.visible = false;
  }

  _resetNpcToPos(npc, x, y, z, maxHp = 100) {
    npc.dead = false;
    npc.maxHp = maxHp;
    npc.hp = maxHp;
    npc.fallProgress = 0;
    npc.recoilKick = 0;
    npc.lungeTimer = 0;
    npc.muzzleFlashTimer = 0;
    npc.fireCooldown = 0.5 + Math.random() * 1.1;
    npc.attackCooldown = 0.4 + Math.random() * 0.5;
    npc.root.position.set(x, y, z);
    npc.ragdoll = null;
    npc.bodyPivot.rotation.set(0, 0, 0);
    npc.bodyPivot.position.set(0, 0, 0);
    npc.leftArmPivot.rotation.set(0, 0, 0);
    npc.rightArmPivot.rotation.set(0, 0, 0);
    npc.leftLegPivot.rotation.set(0, 0, 0);
    npc.rightLegPivot.rotation.set(0, 0, 0);
    if (npc.parts?.head) npc.parts.head.rotation.set(0, 0, 0);
    if (npc.weapons?.flash) npc.weapons.flash.visible = false;
    npc.hpBarGroup.visible = true;
    this._updateHpBar(npc);
  }

  setGameMode(mode, playerPos = null, brOptions = null) {
    if (mode !== 'practice' && mode !== 'zombie' && mode !== 'ffa' && mode !== 'br') return;
    this.gameMode = mode;
    this.wave = 1;
    this.playerKills = 0;
    this._waveIntermission = 0;
    this._brVictorySent = false;

    const brCount = mode === 'br'
      ? Math.max(1, Math.min(this._npcs.length, Math.round(brOptions?.npcCount ?? this._npcs.length)))
      : this._npcs.length;
    const brSkillMix = brOptions?.skillMix || 'random';
    const brStrategyMix = brOptions?.strategyMix || 'random';
    const brNpcHp = Math.max(30, Math.min(300, Math.round(brOptions?.npcHp ?? 100)));

    if (mode === 'br') {
      const fixedSkill = brSkillMix !== 'random'
        ? BR_SKILL_TIERS.find((t) => t.id === brSkillMix) || null
        : null;
      const fixedStrat = brStrategyMix !== 'random'
        ? BR_STRATEGIES.find((s) => s.id === brStrategyMix) || null
        : null;
      // Assign skill tier & strategy archetype; every BR NPC starts unarmed and must loot a weapon first
      for (let i = 0; i < this._npcs.length; i++) {
        const npc = this._npcs[i];
        npc.brInactive = i >= brCount;
        npc.brSkill = fixedSkill || BR_SKILL_TIERS[Math.floor(Math.random() * BR_SKILL_TIERS.length)];
        npc.brStrategy = fixedStrat || BR_STRATEGIES[Math.floor(Math.random() * BR_STRATEGIES.length)];
        npc.weaponType = 'unarmed';
        npc.brStormAccum = 0;
      }
    } else {
      for (let i = 0; i < this._npcs.length; i++) {
        const npc = this._npcs[i];
        npc.brInactive = false;
        if (mode === 'ffa' && (npc.weaponType === 'unarmed' || npc.weaponType === 'm82a1')) {
          npc.weaponType = NPC_WEAPON_KEYS[Math.floor(Math.random() * NPC_WEAPON_KEYS.length)];
        }
      }
    }

    this._applyModeVisuals();

    const brPoints = mode === 'br'
      ? this.findRandomOpenPoints(brCount, 10, playerPos, 20)
      : [];

    for (let i = 0; i < this._npcs.length; i++) {
      const npc = this._npcs[i];
      if (mode === 'br' && npc.brInactive) {
        npc.dead = true;
        npc.hp = 0;
        npc.respawnTimer = 999999;
        npc.root.visible = false;
        continue;
      }
      npc.root.visible = true;
      if (mode === 'practice') {
        this._resetNpcToPos(npc, npc.baseX, npc.baseY, npc.baseZ, 100);
      } else if (mode === 'zombie') {
        const pt = this.findSafeRespawnPoint(playerPos, 20, 56);
        this._resetNpcToPos(npc, pt.x, pt.y, pt.z, 90);
      } else if (mode === 'br') {
        const pt = brPoints[i] || this.findSafeRespawnPoint(playerPos, 22, 95);
        this._resetNpcToPos(npc, pt.x, pt.y, pt.z, brNpcHp);
      } else {
        const pt = this.findSafeRespawnPoint(playerPos, 18, 68);
        this._resetNpcToPos(npc, pt.x, pt.y, pt.z, 100);
      }
    }

    this._emitGameState(true);
  }

  getGameState() {
    let aliveCount = 0;
    for (let i = 0; i < this._npcs.length; i++) {
      if (!this._npcs[i].dead) aliveCount++;
    }
    return {
      gameMode: this.gameMode,
      wave: this.wave,
      aliveCount,
      totalCount: this._npcs.length,
      playerKills: this.playerKills,
      intermission: this._waveIntermission > 0 ? Math.ceil(this._waveIntermission) : 0,
    };
  }

  _emitGameState(force = false) {
    const st = this.getGameState();
    const sig = `${st.gameMode}|${st.wave}|${st.aliveCount}|${st.playerKills}|${st.intermission}`;
    if (!force && sig === this._lastStateSig) return;
    this._lastStateSig = sig;
    this.onGameStateChange?.(st);
  }

  _updateHpBar(npc) {
    const ratio = Math.max(0, npc.hp / npc.maxHp);
    npc.hpBarFill.scale.x = Math.max(0.001, ratio);
    npc.hpBarFill.position.x = -0.32 * (1 - ratio);
    npc.hpBarFill.visible = ratio > 0;
    if (ratio > 0.55) npc.hpBarMat.color.setHex(0x2ecc71);
    else if (ratio > 0.25) npc.hpBarMat.color.setHex(0xfbbf24);
    else npc.hpBarMat.color.setHex(0xef4444);
  }

  setVisible(v) {
    this.group.visible = Boolean(v);
  }

  _computeLocalDir(npc, dirX, dirZ) {
    const yaw = npc.root.rotation.y || 0;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    // World -> NPC local space (local +Z is NPC front/visor, local +X is NPC right/left side)
    return {
      lx: dirX * cosY - dirZ * sinY,
      lz: dirX * sinY + dirZ * cosY,
    };
  }

  _applyRagdollImpulse(npc, hitZone, impulseDir, impulseStrength, isInitialKill = false) {
    let dx = -Math.sin(npc.root.rotation.y || 0);
    let dz = -Math.cos(npc.root.rotation.y || 0);
    if (impulseDir) {
      const len = Math.hypot(impulseDir.x, impulseDir.z);
      if (len > 1e-4) {
        dx = impulseDir.x / len;
        dz = impulseDir.z / len;
      }
    }
    const { lx, lz } = this._computeLocalDir(npc, dx, dz);
    const pwr = Math.min(2.8, Math.max(0.55, impulseStrength));
    const isHead = hitZone === 'head';
    const isLeg = hitZone === 'leg';
    const isArm = hitZone === 'arm';
    const isBlast = hitZone === 'explosion';

    // Pitch follows bullet direction: bullet from front (lz < 0) pitches backward (-rotX);
    // bullet from back (lz > 0) pitches forward (+rotX).
    const pitchDir = Math.abs(lz) > 0.15 ? Math.sign(lz) : -1;
    const sideDir = Math.abs(lx) > 0.15 ? Math.sign(lx) : 0;

    if (!npc.ragdoll) {
      npc.ragdoll = {
        vx: 0,
        vy: 0,
        vz: 0,
        rotXVel: 0,
        rotYVel: 0,
        rotZVel: 0,
        laX: 0,
        laZ: 0,
        raX: 0,
        raZ: 0,
        llX: 0,
        llZ: 0,
        rlX: 0,
        rlZ: 0,
        headX: 0,
        headZ: 0,
        targetPitch: pitchDir * Math.PI * 0.48,
        settled: false,
        bounces: 0,
      };
    }

    const rg = npc.ragdoll;
    rg.settled = false;
    if (isInitialKill) {
      rg.bounces = 0;
      rg.targetPitch = pitchDir * Math.PI * 0.48;
    }

    // Add real ballistic launch + air time so the body visibly flies, tumbles, and slides like a ragdoll
    const forceScale = isInitialKill ? 1.0 : 0.72;
    const speedAdd = (isBlast ? 7.8 : isHead ? 6.0 : 5.2) * pwr * forceScale;
    rg.vx += dx * speedAdd;
    rg.vz += dz * speedAdd;
    rg.vy += (isBlast ? 5.4 : isHead ? 3.4 : isLeg ? 3.2 : 2.8) * Math.min(2.0, pwr) * forceScale;

    // Free 3D rotational tumble driven by impact direction and hit zone leverage
    const pitchTorque = (isHead ? 7.5 : isLeg ? -6.2 : 5.6) * (0.75 + pwr * 0.45) * forceScale;
    rg.rotXVel += lz * pitchTorque;
    rg.rotZVel -= lx * (isInitialKill ? 5.2 : 3.4) * pwr * forceScale + (Math.random() - 0.5) * 2.4 * forceScale;
    if (isArm || isLeg) {
      rg.rotYVel += (sideDir || (Math.random() > 0.5 ? 1 : -1)) * 5.8 * pwr * forceScale;
    } else {
      rg.rotYVel += (Math.random() - 0.5) * 4.8 * pwr * forceScale;
    }

    // Asymmetric floppy limb impulses (breaks the stiff T-pose plank look)
    const asym = Math.random() > 0.5 ? 1 : -1;
    if (isHead) {
      rg.headX += lz * 8.5 * forceScale;
      rg.headZ -= lx * 5.5 * forceScale;
      rg.laX += (lz * 5.5 + (Math.random() - 0.3) * 4.0) * forceScale;
      rg.raX += (lz * 2.5 - (Math.random() - 0.3) * 4.0) * forceScale;
      rg.laZ += (-0.6 + asym * 1.4) * forceScale;
      rg.raZ += (0.6 + asym * 1.4) * forceScale;
    } else if (isArm) {
      rg.laX += (lz * 6.5 + (Math.random() - 0.5) * 5.0) * forceScale;
      rg.laZ += (-0.8 + (Math.random() - 0.5) * 1.8) * forceScale;
      rg.raX += (lz * 6.5 + (Math.random() - 0.5) * 5.0) * forceScale;
      rg.raZ += (0.8 + (Math.random() - 0.5) * 1.8) * forceScale;
    } else if (isLeg) {
      rg.llX -= (lz * 6.8 + (Math.random() - 0.5) * 3.5) * forceScale;
      rg.rlX -= (lz * 4.2 + (Math.random() - 0.5) * 3.5) * forceScale;
      rg.laX += (Math.random() - 0.5) * 7.0 * forceScale;
      rg.raX += (Math.random() - 0.5) * 7.0 * forceScale;
      rg.laZ += (Math.random() - 0.5) * 2.2 * forceScale;
      rg.raZ += (Math.random() - 0.5) * 2.2 * forceScale;
    } else {
      rg.laX += (lz * 5.2 + (Math.random() - 0.4) * 6.0) * forceScale;
      rg.laZ += (-0.5 + (Math.random() - 0.5) * 2.4) * forceScale;
      rg.raX += (lz * 4.2 + (Math.random() - 0.6) * 6.0) * forceScale;
      rg.raZ += (0.5 + (Math.random() - 0.5) * 2.4) * forceScale;
      rg.llX += (lz * 3.2 + (Math.random() - 0.5) * 3.6) * forceScale;
      rg.rlX += (-lz * 2.4 + (Math.random() - 0.5) * 3.6) * forceScale;
      rg.llZ += -0.4 * Math.random() * forceScale;
      rg.rlZ += 0.4 * Math.random() * forceScale;
      rg.headX += lz * 4.5 * forceScale;
      rg.headZ += (Math.random() - 0.5) * 3.8 * forceScale;
    }

    // Clamp peak velocities so high-caliber spam never launches bodies to infinity
    const maxHoriz = 16.5;
    const hSpd = Math.hypot(rg.vx, rg.vz);
    if (hSpd > maxHoriz) {
      rg.vx = (rg.vx / hSpd) * maxHoriz;
      rg.vz = (rg.vz / hSpd) * maxHoriz;
    }
    rg.vy = Math.min(9.0, rg.vy);
  }

  _damageNpc(npc, damage, recoilAmount = 0.14, hitMesh = null, isPlayerSource = true, impulseDir = null, impulseStrength = 1.0) {
    if (!npc || npc.dead) return false;
    npc.hp = Math.max(0, npc.hp - damage);
    npc.recoilKick = Math.min(0.42, npc.recoilKick + recoilAmount);

    if (hitMesh) {
      if (npc.hitFlashMesh && npc.hitFlashOrigMat) {
        npc.hitFlashMesh.material = npc.hitFlashOrigMat;
      }
      npc.hitFlashMesh = hitMesh;
      npc.hitFlashOrigMat = hitMesh.userData.baseMat || hitMesh.material;
      hitMesh.material = this._matHitFlash;
      npc.hitFlashTimer = 0.11;
    }

    // Non-lethal bullet stagger push along the bullet direction
    if (npc.hp > 0 && impulseDir) {
      const len = Math.hypot(impulseDir.x, impulseDir.z) || 1;
      const push = 0.14 * Math.min(2.0, impulseStrength);
      const nx = npc.root.position.x + (impulseDir.x / len) * push;
      const nz = npc.root.position.z + (impulseDir.z / len) * push;
      if (!this._wallGrid?.isBlocked || !this._wallGrid.isBlocked(nx, npc.root.position.y + 0.3, nz, 0.35)) {
        npc.root.position.x = nx;
        npc.root.position.z = nz;
      }
    }

    this._updateHpBar(npc);

    const isKill = npc.hp <= 0;
    if (isKill) {
      npc.dead = true;
      npc.respawnTimer = this.gameMode === 'zombie' ? 9999 : this.gameMode === 'ffa' ? 4.2 : 3.5;
      npc.hpBarGroup.visible = false;
      if (npc.weapons?.flash) npc.weapons.flash.visible = false;

      const hitZone = hitMesh?.userData?.hitZone || 'chest';
      this._applyRagdollImpulse(npc, hitZone, impulseDir, impulseStrength, true);

      if (isPlayerSource) {
        this.playerKills += 1;
      }
      this.onNpcDeath?.(npc);
      this._emitGameState(false);
    }
    return isKill;
  }

  raycastShot(camera, weaponMode, maxDistance = 350, ndc = null) {
    if (!this.group.visible || this._hitMeshes.length === 0) return null;
    const baseDamage = WEAPON_BASE_DAMAGE[weaponMode] || 28;
    const impulseStrength =
      weaponMode === 'm82a1'
        ? 2.45
        : weaponMode === 'm200'
          ? 1.9
          : weaponMode === 'sniper'
            ? 1.65
            : weaponMode === 'melee_heavy'
              ? 1.35
              : 0.95;

    this._raycaster.setFromCamera(ndc || this._ndcCenter, camera);
    this._raycaster.near = 0.25;
    this._raycaster.far = maxDistance;

    const hits = this._raycaster.intersectObjects(this._hitMeshes, false);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const { npc, hitZone } = h.object.userData || {};
      if (!npc) continue;

      // Allow bullets to physically kick and roll dead NPC ragdolls
      if (npc.dead) {
        this._applyRagdollImpulse(npc, hitZone || 'chest', this._raycaster.ray.direction, impulseStrength, false);
        const worldNormal = h.face
          ? h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize()
          : null;
        return {
          hit: true,
          damage: 0,
          hitZone,
          zoneLabel: 'RAGDOLL',
          isHeadshot: false,
          isKill: false,
          remainingHp: 0,
          maxHp: npc.maxHp,
          distance: Math.round(h.distance),
          exactDistance: h.distance,
          point: h.point.clone(),
          normal: worldNormal,
          ragdollOnly: true,
        };
      }

      const meta = HITZONE_META[hitZone] || HITZONE_META.chest;
      const damage = Math.round(baseDamage * meta.mult);
      const isKill = this._damageNpc(
        npc,
        damage,
        weaponMode === 'm82a1' ? 0.36 : weaponMode === 'sniper' ? 0.28 : 0.14,
        h.object,
        true,
        this._raycaster.ray.direction,
        impulseStrength
      );

      const worldNormal = h.face
        ? h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize()
        : null;

      return {
        hit: true,
        damage,
        hitZone,
        zoneLabel: meta.label,
        isHeadshot: hitZone === 'head',
        isKill,
        remainingHp: npc.hp,
        maxHp: npc.maxHp,
        distance: Math.round(h.distance),
        exactDistance: h.distance,
        point: h.point.clone(),
        normal: worldNormal,
      };
    }

    return null;
  }

  applyExplosionDamage(origin, radius = 8.5, maxDamage = 160) {
    if (!this.group.visible || this._npcs.length === 0) return null;
    let hitCount = 0;
    let killCount = 0;
    let topDamage = 0;
    let closestDist = Infinity;

    for (let i = 0; i < this._npcs.length; i++) {
      const npc = this._npcs[i];
      const dx = npc.root.position.x - origin.x;
      const dy = npc.root.position.y + 0.9 - origin.y;
      const dz = npc.root.position.z - origin.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius) continue;

      const t = THREE.MathUtils.clamp((dist - 2.2) / Math.max(0.1, radius - 2.2), 0, 1);
      const blastPower = THREE.MathUtils.lerp(2.6, 1.0, t);

      if (npc.dead) {
        this._applyRagdollImpulse(npc, 'explosion', { x: dx, z: dz }, blastPower, false);
        continue;
      }

      const damage = Math.round(THREE.MathUtils.lerp(maxDamage, 25, t * t * 0.4 + t * 0.6));
      const isKill = this._damageNpc(
        npc,
        damage,
        0.35,
        npc.parts.chest,
        true,
        { x: dx, z: dz },
        blastPower
      );

      hitCount++;
      if (damage > topDamage) topDamage = damage;
      if (dist < closestDist) closestDist = dist;
      if (isKill) killCount++;
    }

    if (hitCount === 0) return null;
    return {
      hit: true,
      damage: topDamage,
      hitZone: 'explosion',
      zoneLabel: hitCount > 1 ? `FRAG ×${hitCount}` : 'FRAG BLAST',
      isHeadshot: false,
      isKill: killCount > 0,
      killCount,
      hitCount,
      remainingHp: 0,
      maxHp: 100,
      distance: Math.round(closestDist),
    };
  }

  _hasLineOfSight(ax, ay, az, bx, by, bz, collisionRoot = null) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const dist3d = Math.hypot(dx, dy, dz);
    if (dist3d < 0.4) return true;

    // 1) Fast wallGrid march (pass sy - 1.2 as feetY so bodyMinY..bodyMaxY aligns with actual ray height)
    if (this._wallGrid?.isBlocked) {
      const horizDist = Math.hypot(dx, dz);
      const steps = Math.min(80, Math.max(2, Math.ceil(horizDist / 0.65)));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const sx = ax + dx * t;
        const sy = ay + dy * t;
        const sz = az + dz * t;
        if (this._wallGrid.isBlocked(sx, sy - 1.2, sz, 0.28, true)) {
          return false;
        }
      }
    }

    // 2) Exact 3D mesh raycast against campus geometry so thin walls, pillars, floors & roofs block shots
    //    while PNG/alpha fences & windows allow wallshots
    if (collisionRoot) {
      this._losOrigin = this._losOrigin || new THREE.Vector3();
      this._losDir = this._losDir || new THREE.Vector3();
      this._losOrigin.set(ax, ay, az);
      this._losDir.set(dx / dist3d, dy / dist3d, dz / dist3d);
      this._raycaster.set(this._losOrigin, this._losDir);
      this._raycaster.near = 0.2;
      this._raycaster.far = Math.max(0.25, dist3d - 0.25);
      const hits = this._raycaster.intersectObject(collisionRoot, true);
      for (let i = 0; i < hits.length; i++) {
        const obj = hits[i].object;
        if (obj?.visible && !obj.userData?.isRepairPin && !isShootThroughObject(obj)) {
          return false;
        }
      }
    }

    return true;
  }

  _moveNpc(npc, dirX, dirZ, speed, safeDt) {
    const step = speed * safeDt;
    if (step < 1e-4) return false;

    const tryAngles = [0, 0.65, -0.65, 1.35, -1.35];
    const baseAngle = Math.atan2(dirZ, dirX);
    const curX = npc.root.position.x;
    const curY = npc.root.position.y;
    const curZ = npc.root.position.z;

    for (let a = 0; a < tryAngles.length; a++) {
      const ang = baseAngle + tryAngles[a];
      const nx = curX + Math.cos(ang) * step;
      const nz = curZ + Math.sin(ang) * step;

      if (nx < this._bounds.minX || nx > this._bounds.maxX || nz < this._bounds.minZ || nz > this._bounds.maxZ) {
        continue;
      }
      if (this._wallGrid?.isBlocked && this._wallGrid.isBlocked(nx, curY, nz, 0.65)) {
        continue;
      }

      let ny = curY;
      if (this._floorGrid?.sampleY) {
        const sampled = this._floorGrid.sampleY(nx, nz, curY + 0.85);
        if (sampled === null || Math.abs(sampled - curY) > 0.75 || sampled > 1.8) {
          continue;
        }
        ny = sampled;
      }

      npc.root.position.set(nx, ny, nz);
      return true;
    }
    return false;
  }

  _turnToward(npc, targetX, targetZ, safeDt, turnSpeed = 9) {
    const desired = Math.atan2(targetX - npc.root.position.x, targetZ - npc.root.position.z);
    let diff = desired - npc.root.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    npc.root.rotation.y += diff * (1 - Math.exp(-turnSpeed * safeDt));
  }

  getAliveCount() {
    let alive = 0;
    for (let i = 0; i < this._npcs.length; i++) {
      if (!this._npcs[i].dead) alive++;
    }
    return alive;
  }

  update(dt, camera, context = {}) {
    if (!this.group.visible) return;
    const safeDt = Math.min(dt || 0, 0.05);

    const playerPos = context.playerPos || camera?.position || null;
    const playerAlive = context.playerAlive !== false;
    const collisionRoot = context.collisionRoot || null;
    const ballisticsFX = context.ballisticsFX || null;
    const audio = context.audio || null;
    const onPlayerHit = context.onPlayerHit || null;
    const onWaveClear = context.onWaveClear || null;
    const brZone = context.brZone || null;
    const brDropPos = context.brDropPos || null;
    const onBrVictory = context.onBrVictory || null;
    const onNpcPickupDrop = context.onNpcPickupDrop || null;

    // Check Battle Royale Victory Royale (all NPCs eliminated while player survives)
    if (this.gameMode === 'br' && playerAlive && !this._brVictorySent) {
      let alive = 0;
      for (let i = 0; i < this._npcs.length; i++) {
        if (!this._npcs[i].dead) alive++;
      }
      if (alive === 0 && this._npcs.length > 0) {
        this._brVictorySent = true;
        onBrVictory?.({ kills: this.playerKills });
        this._emitGameState(true);
      }
    }

    // Handle Zombie wave intermission & next-wave spawning
    if (this.gameMode === 'zombie') {
      let alive = 0;
      for (let i = 0; i < this._npcs.length; i++) {
        if (!this._npcs[i].dead) alive++;
      }
      if (alive === 0) {
        if (this._waveIntermission <= 0) {
          this._waveIntermission = 3.2;
          onWaveClear?.(this.wave);
          this._emitGameState(true);
        } else {
          this._waveIntermission -= safeDt;
          if (this._waveIntermission <= 0) {
            this.wave += 1;
            this._waveIntermission = 0;
            const waveHp = 90 + (this.wave - 1) * 20;
            for (let i = 0; i < this._npcs.length; i++) {
              const pt = this.findSafeRespawnPoint(playerPos, 22, 58);
              this._resetNpcToPos(this._npcs[i], pt.x, pt.y, pt.z, waveHp);
            }
            audio?.playWaveStart?.();
            this._emitGameState(true);
          } else {
            this._emitGameState(false);
          }
        }
      }
    }

    for (let i = 0; i < this._npcs.length; i++) {
      const npc = this._npcs[i];

      // Restore hit flash material
      if (npc.hitFlashTimer > 0) {
        npc.hitFlashTimer -= safeDt;
        if (npc.hitFlashTimer <= 0 && npc.hitFlashMesh && npc.hitFlashOrigMat) {
          npc.hitFlashMesh.material = npc.hitFlashOrigMat;
          npc.hitFlashMesh = null;
        }
      }

      if (npc.muzzleFlashTimer > 0) {
        npc.muzzleFlashTimer -= safeDt;
        if (npc.muzzleFlashTimer <= 0 && npc.weapons?.flash) {
          npc.weapons.flash.visible = false;
        }
      }

      if (npc.dead) {
        const rg = npc.ragdoll;
        if (rg && !rg.settled) {
          rg.vy -= 17.0 * safeDt;
          const nextX = npc.root.position.x + rg.vx * safeDt;
          const nextZ = npc.root.position.z + rg.vz * safeDt;
          if (!this._wallGrid?.isBlocked || !this._wallGrid.isBlocked(nextX, npc.root.position.y + 0.3, npc.root.position.z, 0.35)) {
            npc.root.position.x = nextX;
          } else {
            rg.vx *= -0.45;
            rg.rotYVel += (Math.random() - 0.5) * 4.0;
          }
          if (!this._wallGrid?.isBlocked || !this._wallGrid.isBlocked(npc.root.position.x, npc.root.position.y + 0.3, nextZ, 0.35)) {
            npc.root.position.z = nextZ;
          } else {
            rg.vz *= -0.45;
            rg.rotYVel += (Math.random() - 0.5) * 4.0;
          }

          // Free 3D ragdoll tumble (matches dropped weapon physics instead of clamping like a stiff plank)
          npc.bodyPivot.position.y += rg.vy * safeDt;
          npc.bodyPivot.rotation.x += rg.rotXVel * safeDt;
          npc.bodyPivot.rotation.y += rg.rotYVel * safeDt;
          npc.bodyPivot.rotation.z += rg.rotZVel * safeDt;

          // Floppy articulated limbs reacting dynamically without stiff symmetrical T-pose
          npc.leftArmPivot.rotation.x = THREE.MathUtils.clamp(npc.leftArmPivot.rotation.x + rg.laX * safeDt, -2.8, 1.8);
          npc.leftArmPivot.rotation.z = THREE.MathUtils.clamp(npc.leftArmPivot.rotation.z + rg.laZ * safeDt, -1.45, 0.65);
          npc.rightArmPivot.rotation.x = THREE.MathUtils.clamp(npc.rightArmPivot.rotation.x + rg.raX * safeDt, -2.8, 1.8);
          npc.rightArmPivot.rotation.z = THREE.MathUtils.clamp(npc.rightArmPivot.rotation.z + rg.raZ * safeDt, -0.65, 1.45);
          npc.leftLegPivot.rotation.x = THREE.MathUtils.clamp(npc.leftLegPivot.rotation.x + rg.llX * safeDt, -1.1, 1.1);
          npc.leftLegPivot.rotation.z = THREE.MathUtils.clamp(npc.leftLegPivot.rotation.z + rg.llZ * safeDt, -0.65, 0.25);
          npc.rightLegPivot.rotation.x = THREE.MathUtils.clamp(npc.rightLegPivot.rotation.x + rg.rlX * safeDt, -1.1, 1.1);
          npc.rightLegPivot.rotation.z = THREE.MathUtils.clamp(npc.rightLegPivot.rotation.z + rg.rlZ * safeDt, -0.25, 0.65);
          if (npc.parts?.head) {
            npc.parts.head.rotation.x = THREE.MathUtils.clamp(npc.parts.head.rotation.x + rg.headX * safeDt, -0.85, 0.75);
            npc.parts.head.rotation.z = THREE.MathUtils.clamp(npc.parts.head.rotation.z + rg.headZ * safeDt, -0.7, 0.7);
          }

          // Terrain snap during slide
          if (this._floorGrid?.sampleY) {
            const gY = this._floorGrid.sampleY(npc.root.position.x, npc.root.position.z, npc.root.position.y + 0.8);
            if (gY !== null && gY !== undefined && Math.abs(gY - npc.root.position.y) < 1.2) {
              npc.root.position.y = THREE.MathUtils.lerp(npc.root.position.y, gY, 1 - Math.exp(-12 * safeDt));
            }
          }

          // Ground contact, lively multi-bounce whip, sliding friction & nearest-flat settle
          if (npc.bodyPivot.position.y <= 0.14) {
            npc.bodyPivot.position.y = 0.14;
            if (rg.vy < -1.15 && rg.bounces < 3) {
              rg.vy = -rg.vy * 0.38;
              rg.vx *= 0.64;
              rg.vz *= 0.64;
              rg.rotXVel *= 0.58;
              rg.rotYVel *= 0.58;
              rg.rotZVel *= 0.58;
              // Secondary limb whip on ground impact so body feels limp and heavy
              rg.laX = (Math.random() - 0.5) * 6.5;
              rg.raX = (Math.random() - 0.5) * 6.5;
              rg.llX = (Math.random() - 0.5) * 3.8;
              rg.rlX = (Math.random() - 0.5) * 3.8;
              rg.headX = (Math.random() - 0.5) * 4.5;
              rg.bounces += 1;
            } else {
              rg.vy = 0;
              const damp = Math.exp(-3.4 * safeDt);
              const rotDamp = Math.exp(-5.0 * safeDt);
              rg.vx *= damp;
              rg.vz *= damp;
              rg.rotXVel *= rotDamp;
              rg.rotYVel *= rotDamp;
              rg.rotZVel *= rotDamp;
              rg.laX *= rotDamp;
              rg.laZ *= rotDamp;
              rg.raX *= rotDamp;
              rg.raZ *= rotDamp;
              rg.llX *= rotDamp;
              rg.llZ *= rotDamp;
              rg.rlX *= rotDamp;
              rg.rlZ *= rotDamp;
              rg.headX *= rotDamp;
              rg.headZ *= rotDamp;

              // Gently settle onto the nearest flat horizontal angle (back or face) once tumbling slows
              if (Math.abs(rg.rotXVel) < 1.6) {
                const nearestFlatX = Math.round((npc.bodyPivot.rotation.x - Math.PI * 0.5) / Math.PI) * Math.PI + Math.PI * 0.5;
                npc.bodyPivot.rotation.x = THREE.MathUtils.lerp(
                  npc.bodyPivot.rotation.x,
                  nearestFlatX,
                  1 - Math.exp(-5.5 * safeDt)
                );
              }
              if (Math.abs(rg.rotZVel) < 1.4) {
                const nearestFlatZ = Math.round(npc.bodyPivot.rotation.z / Math.PI) * Math.PI;
                npc.bodyPivot.rotation.z = THREE.MathUtils.lerp(
                  npc.bodyPivot.rotation.z,
                  nearestFlatZ,
                  1 - Math.exp(-5.5 * safeDt)
                );
              }
              if (Math.hypot(rg.vx, rg.vz) < 0.05 && Math.abs(rg.rotXVel) < 0.08 && Math.abs(rg.rotZVel) < 0.08) {
                rg.settled = true;
              }
            }
          }
        } else if (!rg) {
          npc.fallProgress = Math.min(1, npc.fallProgress + safeDt * 4.5);
          const eased = npc.fallProgress * npc.fallProgress;
          npc.bodyPivot.rotation.x = -eased * (Math.PI * 0.48);
          npc.bodyPivot.position.y = eased * 0.12;
        }

        if (this.gameMode !== 'zombie' && this.gameMode !== 'br') {
          npc.respawnTimer -= safeDt;
          if (npc.respawnTimer <= 0) {
            if (this.gameMode === 'ffa') {
              const pt = this.findSafeRespawnPoint(playerPos, 18, 68);
              this._resetNpcToPos(npc, pt.x, pt.y, pt.z, 100);
            } else {
              this._resetNpcToPos(npc, npc.baseX, npc.baseY, npc.baseZ, 100);
            }
            this._emitGameState(false);
          }
        }
        continue;
      }

      let moved = false;

      if (this.gameMode === 'practice') {
        // Gentle strafing patrol along verified open-ground axis
        if (npc.spec.patrol > 0) {
          npc.patrolPhase += safeDt * npc.spec.speed;
          const offset = Math.sin(npc.patrolPhase) * npc.spec.patrol;
          const nx = npc.baseX + offset * (npc.spec.dirX ?? 1);
          const nz = npc.baseZ + offset * (npc.spec.dirZ ?? 0);
          npc.root.position.x = nx;
          npc.root.position.z = nz;
          if (this._floorGrid?.sampleY) {
            const ny = this._floorGrid.sampleY(nx, nz, npc.baseY + 0.8);
            if (ny !== null && Math.abs(ny - npc.baseY) <= 0.6) {
              npc.root.position.y = ny;
            }
          }
          moved = true;
        }
        npc.leftArmPivot.rotation.x = 0;
        npc.rightArmPivot.rotation.x = 0;
      } else if (this.gameMode === 'zombie' && playerPos) {
        // Zombie horde AI: chase player, separate from neighbors, lunge & claw up close
        const dx = playerPos.x - npc.root.position.x;
        const dz = playerPos.z - npc.root.position.z;
        const dist = Math.hypot(dx, dz);

        this._turnToward(npc, playerPos.x, playerPos.z, safeDt, 7.5);

        // Soft separation force from other zombies so they fan out naturally
        let sepX = 0;
        let sepZ = 0;
        for (let j = 0; j < this._npcs.length; j++) {
          if (j === i || this._npcs[j].dead) continue;
          const ox = npc.root.position.x - this._npcs[j].root.position.x;
          const oz = npc.root.position.z - this._npcs[j].root.position.z;
          const dSq = ox * ox + oz * oz;
          if (dSq > 0.001 && dSq < 2.25) {
            const inv = (1.5 - Math.sqrt(dSq)) / Math.sqrt(dSq);
            sepX += ox * inv;
            sepZ += oz * inv;
          }
        }

        const zombieSpeed = Math.min(5.6, 3.25 + (this.wave - 1) * 0.25 + (npc.id % 3) * 0.22);
        if (playerAlive && dist > 1.55) {
          const invD = 1 / Math.max(0.01, dist);
          const mx = dx * invD + sepX * 0.75;
          const mz = dz * invD + sepZ * 0.75;
          const mLen = Math.hypot(mx, mz) || 1;
          moved = this._moveNpc(npc, mx / mLen, mz / mLen, zombieSpeed, safeDt);
        }

        // Claw attack at close range
        if (npc.attackCooldown > 0) npc.attackCooldown -= safeDt;
        if (npc.lungeTimer > 0) npc.lungeTimer = Math.max(0, npc.lungeTimer - safeDt);

        if (playerAlive && dist <= 2.05 && npc.attackCooldown <= 0) {
          const canReach = this._hasLineOfSight(
            npc.root.position.x,
            npc.root.position.y + 1.25,
            npc.root.position.z,
            playerPos.x,
            playerPos.y - 0.15,
            playerPos.z,
            collisionRoot
          );
          if (canReach) {
            npc.attackCooldown = 1.05;
            npc.lungeTimer = 0.28;
            const dmg = 14 + Math.min(12, (this.wave - 1) * 2);
            audio?.playZombieAttack?.(dist);
            onPlayerHit?.({
              damage: dmg,
              sourcePos: npc.root.position,
              label: 'ZOMBIE CLAW',
            });
          }
        }

        // Outstretched shambling arms + lunge animation
        const lungeSwing = npc.lungeTimer > 0 ? Math.sin((npc.lungeTimer / 0.28) * Math.PI) * 0.65 : 0;
        const shamble = Math.sin(npc.walkCycle * 1.1) * 0.12;
        npc.leftArmPivot.rotation.x = -1.38 + shamble - lungeSwing;
        npc.rightArmPivot.rotation.x = -1.38 - shamble - lungeSwing;
      } else if (this.gameMode === 'ffa' || this.gameMode === 'br') {
        const isBr = this.gameMode === 'br';
        const skill = isBr && npc.brSkill ? npc.brSkill : { label: '', accMult: 1, fireRateMult: 1, speedMult: 1, turnSpeed: 10.5 };
        const strat = isBr && npc.brStrategy ? npc.brStrategy : { id: 'default', label: '', distMult: 1, strafeBias: 0.5, aggroRange: 1.35, preferDrop: false };
        const wCfg = NPC_WEAPON_LOADOUTS[npc.weaponType] || NPC_WEAPON_LOADOUTS.rifle;

        // Battle Royale Storm Zone check: run inward & take storm tick damage if outside safe radius
        let outsideStorm = false;
        let stormDirX = 0;
        let stormDirZ = 0;
        if (isBr && brZone) {
          const zdx = brZone.centerX - npc.root.position.x;
          const zdz = brZone.centerZ - npc.root.position.z;
          const zDist = Math.hypot(zdx, zdz);
          if (zDist > brZone.radius * 0.92) {
            outsideStorm = true;
            stormDirX = zdx / Math.max(0.01, zDist);
            stormDirZ = zdz / Math.max(0.01, zDist);
          }
          if (zDist > brZone.radius) {
            npc.brStormAccum = (npc.brStormAccum || 0) + safeDt * 4.5;
            if (npc.brStormAccum >= 1) {
              const tick = Math.floor(npc.brStormAccum);
              npc.brStormAccum -= tick;
              this._damageNpc(npc, tick, 0.04, npc.parts.chest, false, { x: stormDirX, z: stormDirZ }, 0.6);
              if (npc.dead) continue;
            }
          }
        }

        // Pick best target (another living NPC or player) within strategy aggro range
        let targetPos = null;
        let targetNpc = null;
        let bestScore = Infinity;

        if (playerAlive && playerPos) {
          const dP = Math.hypot(playerPos.x - npc.root.position.x, playerPos.z - npc.root.position.z);
          if (dP < wCfg.range * strat.aggroRange) {
            bestScore = dP;
            targetPos = playerPos;
            targetNpc = null;
          }
        }

        for (let j = 0; j < this._npcs.length; j++) {
          if (j === i) continue;
          const other = this._npcs[j];
          if (other.dead) continue;
          const dO = Math.hypot(
            other.root.position.x - npc.root.position.x,
            other.root.position.z - npc.root.position.z
          );
          if (dO < bestScore && (!isBr || dO < wCfg.range * strat.aggroRange * 1.15)) {
            bestScore = dO;
            targetPos = other.root.position;
            targetNpc = other;
          }
        }

        const moveSpeed = 3.6 * skill.speedMult;
        const isUnarmed = isBr && npc.weaponType === 'unarmed';

        // Unarmed BR NPCs must scavenge a ground weapon first; armed NPCs still contest M82A1 airdrops
        let lootTargetPos = null;
        if (isUnarmed) {
          const nearGun = ballisticsFX?.findNearestDroppedWeapon?.(
            npc.root.position,
            2.6,
            ['rifle', 'sniper', 'm200', 'm82a1']
          );
          if (nearGun) {
            ballisticsFX.removeDroppedWeapon(nearGun.id);
            this._equipNpcWeapon(npc, nearGun.mode);
            if (nearGun.mode === 'm82a1') {
              npc.hp = Math.min(npc.maxHp, npc.hp + 25);
              this._updateHpBar(npc);
              onNpcPickupDrop?.({
                npc,
                label: `${skill.label} ${strat.label}`,
                dropPos: nearGun.root.position,
              });
            }
          } else {
            const seekGun = ballisticsFX?.findNearestDroppedWeapon?.(
              npc.root.position,
              340,
              ['rifle', 'sniper', 'm200', 'm82a1']
            );
            if (seekGun) {
              lootTargetPos = seekGun.root.position;
            } else if (brDropPos) {
              lootTargetPos = brDropPos;
            }
          }
        } else if (isBr && npc.weaponType !== 'm82a1') {
          const nearestM82 = ballisticsFX?.findNearestDroppedByMode?.('m82a1', npc.root.position, 2.8);
          if (nearestM82) {
            ballisticsFX.removeDroppedWeapon(nearestM82.id);
            this._equipNpcWeapon(npc, 'm82a1');
            npc.hp = Math.min(npc.maxHp, npc.hp + 25);
            this._updateHpBar(npc);
            onNpcPickupDrop?.({
              npc,
              label: `${skill.label} ${strat.label}`,
              dropPos: nearestM82.root.position,
            });
          } else {
            const seekM82 = ballisticsFX?.findNearestDroppedByMode?.(
              'm82a1',
              npc.root.position,
              strat.preferDrop ? 220 : 48
            );
            if (seekM82) {
              lootTargetPos = seekM82.root.position;
            } else if (strat.preferDrop && brDropPos) {
              lootTargetPos = brDropPos;
            }
          }
        }

        const stillUnarmed = isBr && npc.weaponType === 'unarmed';

        if (outsideStorm && (!targetPos || bestScore > 26 || stillUnarmed)) {
          // Prioritize rotating into the safe zone
          this._turnToward(npc, brZone.centerX, brZone.centerZ, safeDt, skill.turnSpeed);
          moved = this._moveNpc(npc, stormDirX, stormDirZ, moveSpeed * 1.12, safeDt);
          npc.rightArmPivot.rotation.x = stillUnarmed ? -0.35 : -1.1;
          npc.leftArmPivot.rotation.x = -0.45;
        } else if (stillUnarmed && lootTargetPos) {
          // Sprint straight for the nearest ground weapon to arm up first
          const ddx = lootTargetPos.x - npc.root.position.x;
          const ddz = lootTargetPos.z - npc.root.position.z;
          const dDist = Math.hypot(ddx, ddz);
          if (dDist > 0.6) {
            this._turnToward(npc, lootTargetPos.x, lootTargetPos.z, safeDt, skill.turnSpeed);
            moved = this._moveNpc(npc, ddx / dDist, ddz / dDist, moveSpeed * 1.16, safeDt);
            npc.rightArmPivot.rotation.x = -0.35;
            npc.leftArmPivot.rotation.x = -0.35;
          }
        } else if (stillUnarmed && targetPos) {
          // Fallback if no guns remain on the ground: close in for melee punch
          const dx = targetPos.x - npc.root.position.x;
          const dz = targetPos.z - npc.root.position.z;
          const dist = Math.hypot(dx, dz) || 1;
          this._turnToward(npc, targetPos.x, targetPos.z, safeDt, skill.turnSpeed);
          moved = this._moveNpc(npc, dx / dist, dz / dist, moveSpeed * 1.1, safeDt);
          npc.rightArmPivot.rotation.x = -0.65;
          npc.leftArmPivot.rotation.x = -0.65;
          npc.attackCooldown -= safeDt;
          if (dist <= 2.4 && npc.attackCooldown <= 0) {
            const meleeY = targetNpc ? targetPos.y + 1.2 : targetPos.y - 0.15;
            const canMelee = this._hasLineOfSight(
              npc.root.position.x,
              npc.root.position.y + 1.25,
              npc.root.position.z,
              targetPos.x,
              meleeY,
              targetPos.z,
              collisionRoot
            );
            if (canMelee) {
              npc.attackCooldown = 0.85;
              if (targetNpc) {
                this._damageNpc(targetNpc, 16, 0.14, targetNpc.parts.chest, false, { x: dx, z: dz }, 0.7);
              } else if (playerAlive) {
                onPlayerHit?.({
                  damage: 16,
                  sourcePos: npc.root.position,
                  label: `${skill.label} ${strat.label} (MELEE)`,
                });
              }
            }
          }
        } else if (!stillUnarmed && lootTargetPos && (!targetPos || bestScore > 20)) {
          // Push toward landed or descending M82A1 Supply Drop to claim it
          const ddx = lootTargetPos.x - npc.root.position.x;
          const ddz = lootTargetPos.z - npc.root.position.z;
          const dDist = Math.hypot(ddx, ddz);
          if (dDist > 1.2) {
            this._turnToward(npc, lootTargetPos.x, lootTargetPos.z, safeDt, skill.turnSpeed);
            moved = this._moveNpc(npc, ddx / dDist, ddz / dDist, moveSpeed * 1.08, safeDt);
            npc.rightArmPivot.rotation.x = -1.2;
            npc.leftArmPivot.rotation.x = -0.5;
          }
        } else if (!stillUnarmed && targetPos) {
          const dx = targetPos.x - npc.root.position.x;
          const dz = targetPos.z - npc.root.position.z;
          const dist = Math.hypot(dx, dz) || 1;
          const invD = 1 / dist;

          this._turnToward(npc, targetPos.x, targetPos.z, safeDt, skill.turnSpeed);

          // Strafe / advance / kite movement shaped by NPC strategy
          npc.strafeTimer -= safeDt;
          if (npc.strafeTimer <= 0) {
            npc.strafeDir = -npc.strafeDir;
            npc.strafeTimer = (strat.id === 'flanker' ? 0.85 : 1.2) + Math.random() * 1.8;
          }

          let moveX = 0;
          let moveZ = 0;
          const perpX = -dz * invD * npc.strafeDir;
          const perpZ = dx * invD * npc.strafeDir;
          const prefDist = wCfg.preferredDist * strat.distMult;

          if (outsideStorm) {
            moveX = stormDirX * 0.75 + perpX * 0.4;
            moveZ = stormDirZ * 0.75 + perpZ * 0.4;
          } else if (dist > prefDist * 1.15) {
            moveX = dx * invD * (1.0 - strat.strafeBias * 0.35) + perpX * strat.strafeBias;
            moveZ = dz * invD * (1.0 - strat.strafeBias * 0.35) + perpZ * strat.strafeBias;
          } else if (dist < prefDist * 0.55) {
            moveX = -dx * invD * 0.65 + perpX * Math.max(0.65, strat.strafeBias);
            moveZ = -dz * invD * 0.65 + perpZ * Math.max(0.65, strat.strafeBias);
          } else {
            moveX = perpX;
            moveZ = perpZ;
          }

          const mLen = Math.hypot(moveX, moveZ) || 1;
          moved = this._moveNpc(npc, moveX / mLen, moveZ / mLen, moveSpeed, safeDt);

          // Raise armed right arm toward target
          npc.rightArmPivot.rotation.x = -1.48;
          npc.leftArmPivot.rotation.x = -0.55;

          // Fire weapon if within range & clear wallGrid line of sight
          npc.fireCooldown -= safeDt;
          if (dist <= wCfg.range && npc.fireCooldown <= 0) {
            const aimY = targetNpc ? targetPos.y + 1.25 : targetPos.y - 0.15;
            const shooterY = npc.root.position.y + 1.35;
            const hasLOS = this._hasLineOfSight(
              npc.root.position.x,
              shooterY,
              npc.root.position.z,
              targetPos.x,
              aimY,
              targetPos.z,
              collisionRoot
            );

            if (hasLOS) {
              npc.fireCooldown = wCfg.fireRate * skill.fireRateMult * (0.82 + Math.random() * 0.42);
              npc.muzzleFlashTimer = 0.055;
              if (npc.weapons?.flash) {
                npc.weapons.flash.visible = true;
                npc.weapons.flash.rotation.z = Math.random() * Math.PI;
              }

              // Compute world muzzle start & slightly scattered target end point
              npc.weapons.flash.getWorldPosition(this._tmpStart);
              const scatter = (wCfg.spread / skill.accMult) * Math.min(dist, 45) * 0.28;
              this._tmpEnd.set(
                targetPos.x + (Math.random() - 0.5) * scatter,
                aimY + (Math.random() - 0.5) * scatter * 0.65,
                targetPos.z + (Math.random() - 0.5) * scatter
              );

              // Hit probability scales with distance, weapon accuracy & NPC skill tier
              const baseAcc = npc.weaponType === 'm82a1' ? 0.68 : npc.weaponType === 'sniper' ? 0.62 : 0.50;
              const hitChance = THREE.MathUtils.clamp(
                (1 - dist / (wCfg.range * 1.25)) * baseAcc * skill.accMult,
                0.08,
                0.85
              );
              const landed = Math.random() < hitChance;

              if (landed) {
                this._tmpEnd.set(targetPos.x, aimY, targetPos.z);
                if (targetNpc) {
                  this._damageNpc(
                    targetNpc,
                    wCfg.damage,
                    0.16,
                    targetNpc.parts.chest,
                    false,
                    { x: dx, z: dz },
                    npc.weaponType === 'm82a1' ? 2.25 : npc.weaponType === 'sniper' ? 1.55 : 1.0
                  );
                } else if (playerAlive) {
                  const killerLabel = isBr
                    ? `${skill.label} ${strat.label} (${wCfg.label})`
                    : `FFA ${wCfg.label}`;
                  onPlayerHit?.({
                    damage: wCfg.damage,
                    sourcePos: npc.root.position,
                    label: killerLabel,
                  });
                }
              }

              // Render visible bullet tracer
              if (ballisticsFX) {
                ballisticsFX.spawnShot({
                  start: this._tmpStart,
                  end: this._tmpEnd,
                  normal: null,
                  hitWorld: false,
                  hitNpc: landed && Boolean(targetNpc),
                  weaponMode: wCfg.tracerMode,
                });
              }

              // Distance-attenuated NPC gunshot audio
              if (playerPos) {
                const dPlayer = Math.hypot(
                  npc.root.position.x - playerPos.x,
                  npc.root.position.z - playerPos.z
                );
                audio?.playNpcShot?.(npc.weaponType, dPlayer);
              }
            } else {
              // Brief retry delay when blocked by building
              npc.fireCooldown = 0.25;
            }
          }
        }
      }

      // Simple leg walk cycle animation
      if (moved) {
        npc.walkCycle += safeDt * (this.gameMode === 'zombie' ? 7.5 : 8.5);
        const legSwing = Math.sin(npc.walkCycle) * 0.55;
        npc.leftLegPivot.rotation.x = legSwing;
        npc.rightLegPivot.rotation.x = -legSwing;
      } else {
        npc.leftLegPivot.rotation.x = THREE.MathUtils.lerp(npc.leftLegPivot.rotation.x, 0, 1 - Math.exp(-10 * safeDt));
        npc.rightLegPivot.rotation.x = THREE.MathUtils.lerp(npc.rightLegPivot.rotation.x, 0, 1 - Math.exp(-10 * safeDt));
      }

      // Hit flinch recovery
      if (npc.recoilKick > 0.001) {
        npc.recoilKick = THREE.MathUtils.lerp(npc.recoilKick, 0, 1 - Math.exp(-12 * safeDt));
        npc.bodyPivot.rotation.x = -npc.recoilKick;
      } else {
        npc.bodyPivot.rotation.x = this.gameMode === 'zombie' ? 0.14 : 0;
      }

      // Billboard HP bar toward camera
      if (camera) {
        npc.hpBarGroup.quaternion.copy(camera.quaternion);
      }
    }
  }

  dispose() {
    for (const g of this._geos) g.dispose();
    for (const m of this._mats) m.dispose();
    this._geos.length = 0;
    this._mats.length = 0;
    this._hitMeshes.length = 0;
    this._npcs.length = 0;
  }
}
