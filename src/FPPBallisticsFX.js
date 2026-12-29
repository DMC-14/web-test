// FPPBallisticsFX.js — Pooled high-velocity bullet trails, lingering sniper vapor trails,
// fading bullet & blast scorch decals, live bouncing frag grenades with fuse timer,
// and multi-stage explosion VFX (zero per-frame allocations).
import * as THREE from 'three';

const MAX_TRACERS = 24;
const MAX_VAPORS = 18;
const MAX_MARKS = 48;
const MAX_SPARKS = 96;
const MAX_GRENADES = 8;
const MAX_EXPLOSIONS = 6;
const SMOKE_PUFFS_PER_BLAST = 7;

const UP_Y = new THREE.Vector3(0, 1, 0);
const UP_Z = new THREE.Vector3(0, 0, 1);

function createBulletMarkTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Soft outer scorch / dust halo
  const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, 56);
  halo.addColorStop(0.0, 'rgba(18, 16, 15, 0.92)');
  halo.addColorStop(0.32, 'rgba(38, 34, 30, 0.55)');
  halo.addColorStop(0.65, 'rgba(65, 60, 54, 0.22)');
  halo.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  // Subtle concrete/surface radial cracks
  ctx.strokeStyle = 'rgba(20, 18, 16, 0.65)';
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + (i % 2 ? 0.22 : -0.14);
    const len = 24 + ((i * 19) % 26);
    ctx.lineWidth = i % 3 === 0 ? 2.2 : 1.3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * 9, cy + Math.sin(ang) * 9);
    const midX = cx + Math.cos(ang + 0.08) * (len * 0.55);
    const midY = cy + Math.sin(ang + 0.08) * (len * 0.55);
    ctx.lineTo(midX, midY);
    ctx.lineTo(cx + Math.cos(ang - 0.05) * len, cy + Math.sin(ang - 0.05) * len);
    ctx.stroke();
  }

  // Light chipped concrete rim around the entry hole
  ctx.beginPath();
  ctx.arc(cx, cy, 17, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(198, 190, 178, 0.42)';
  ctx.lineWidth = 3.2;
  ctx.stroke();

  // Deep dark bullet entry core
  const core = ctx.createRadialGradient(cx, cy, 2, cx, cy, 15);
  core.addColorStop(0.0, 'rgba(5, 5, 6, 1.0)');
  core.addColorStop(0.7, 'rgba(16, 15, 14, 0.95)');
  core.addColorStop(1.0, 'rgba(28, 25, 22, 0.0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, 15, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class FPPBallisticsFX {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'FPPBallisticsFX';

    this._markTex = createBulletMarkTexture();

    // Shared unit geometries (scaled per instance to avoid any runtime allocations)
    this._geoTracer = new THREE.CylinderGeometry(0.008, 0.015, 1, 6, 1, true);
    this._geoVapor = new THREE.CylinderGeometry(0.012, 0.02, 1, 6, 1, true);
    this._geoMark = new THREE.PlaneGeometry(1, 1);
    this._geoSpark = new THREE.BoxGeometry(0.036, 0.036, 0.036);
    this._geoGrenadeBody = new THREE.DodecahedronGeometry(0.068, 0);
    this._geoGrenadeCap = new THREE.CylinderGeometry(0.024, 0.028, 0.042, 6);
    this._geoGrenadeLed = new THREE.SphereGeometry(0.022, 6, 6);
    this._geoFireball = new THREE.IcosahedronGeometry(1, 1);
    this._geoShockRing = new THREE.RingGeometry(0.72, 1.0, 24);
    this._geoSmoke = new THREE.DodecahedronGeometry(1, 0);

    // Shared grenade materials
    this._matGrenadeBody = new THREE.MeshLambertMaterial({ color: 0x4b5d3b });
    this._matGrenadeCap = new THREE.MeshLambertMaterial({ color: 0x3b4248 });

    this._tracers = [];
    this._vapors = [];
    this._marks = [];
    this._sparks = [];
    this._grenades = [];
    this._explosions = [];
    this._tracerCursor = 0;
    this._vaporCursor = 0;
    this._markCursor = 0;
    this._sparkCursor = 0;
    this._grenadeCursor = 0;
    this._explosionCursor = 0;

    // Reusable scratch vectors/quaternions
    this._dir = new THREE.Vector3();
    this._mid = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._spinQuat = new THREE.Quaternion();
    this._tangent = new THREE.Vector3();
    this._bitangent = new THREE.Vector3();

    this._initPools();

    // Battle Royale Supply Drops & Shrinking Safe Zone Ring
    this._supplyDrops = [];
    this._geoCrate = new THREE.BoxGeometry(1.15, 0.9, 1.15);
    this._geoCrateBand = new THREE.BoxGeometry(1.2, 0.16, 1.2);
    this._geoChute = new THREE.ConeGeometry(1.6, 1.0, 10, 1, true);
    this._geoBeacon = new THREE.CylinderGeometry(0.18, 0.42, 46, 8, 1, true);
    this._matCrate = new THREE.MeshLambertMaterial({ color: 0x3a4d39 });
    this._matCrateBand = new THREE.MeshLambertMaterial({ color: 0xd97706 });
    this._matChute = new THREE.MeshLambertMaterial({ color: 0xfef3c7, side: THREE.DoubleSide });
    this._matBeacon = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this._geoStorm = new THREE.CylinderGeometry(1, 1, 34, 48, 1, true);
    this._matStorm = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._stormMesh = new THREE.Mesh(this._geoStorm, this._matStorm);
    this._stormMesh.visible = false;
    this._stormMesh.frustumCulled = false;
    this.group.add(this._stormMesh);
  }

  _initPools() {
    for (let i = 0; i < MAX_TRACERS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffe8a3,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this._geoTracer, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this._tracers.push({
        mesh,
        mat,
        active: false,
        start: new THREE.Vector3(),
        dir: new THREE.Vector3(),
        totalDist: 0,
        traveled: 0,
        speed: 300,
        streakLen: 5,
        thickness: 1,
        fadeTimer: 0,
        fadeDuration: 0.12,
      });
    }

    for (let i = 0; i < MAX_VAPORS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe6edf5,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this._geoVapor, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this._vapors.push({
        mesh,
        mat,
        active: false,
        age: 0,
        lifetime: 1.4,
        baseOpacity: 0.28,
        baseRadius: 1.0,
        length: 1,
      });
    }

    for (let i = 0; i < MAX_MARKS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this._markTex,
        transparent: true,
        opacity: 0,
        alphaTest: 0.015,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this._geoMark, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this._marks.push({
        mesh,
        mat,
        active: false,
        age: 0,
        holdTime: 5.0,
        fadeTime: 2.5,
      });
    }

    for (let i = 0; i < MAX_SPARKS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this._geoSpark, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this._sparks.push({
        mesh,
        mat,
        active: false,
        age: 0,
        lifetime: 0.28,
        vel: new THREE.Vector3(),
      });
    }

    // Live frag grenade pool
    for (let i = 0; i < MAX_GRENADES; i++) {
      const root = new THREE.Group();
      const body = new THREE.Mesh(this._geoGrenadeBody, this._matGrenadeBody);
      body.scale.set(0.88, 1.15, 0.88);
      const cap = new THREE.Mesh(this._geoGrenadeCap, this._matGrenadeCap);
      cap.position.y = 0.075;
      const ledMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
      const led = new THREE.Mesh(this._geoGrenadeLed, ledMat);
      led.position.set(0, 0.105, 0);
      root.add(body, cap, led);
      root.visible = false;
      this.group.add(root);

      this._grenades.push({
        root,
        led,
        ledMat,
        active: false,
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        fuseRemaining: 3.0,
        fuseTotal: 3.0,
        radius: 8.5,
        maxDamage: 160,
        floorGrid: null,
        wallGrid: null,
        onBounce: null,
        onExplode: null,
        bounceCooldown: 0,
      });
    }

    // Live grenade throw trajectory preview arc + ground impact ring
    this._trajMaxPts = 36;
    this._trajPositions = new Float32Array(this._trajMaxPts * 3);
    this._geoTraj = new THREE.BufferGeometry();
    this._geoTraj.setAttribute('position', new THREE.BufferAttribute(this._trajPositions, 3));
    this._matTraj = new THREE.LineDashedMaterial({
      color: 0xfde047,
      dashSize: 0.28,
      gapSize: 0.16,
      transparent: true,
      opacity: 0.9,
      depthTest: true,
    });
    this._trajLine = new THREE.Line(this._geoTraj, this._matTraj);
    this._trajLine.visible = false;
    this._trajLine.frustumCulled = false;
    this.group.add(this._trajLine);

    this._geoTrajRing = new THREE.RingGeometry(0.18, 0.30, 24);
    this._geoTrajRing.rotateX(-Math.PI / 2);
    this._matTrajRing = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this._trajRing = new THREE.Mesh(this._geoTrajRing, this._matTrajRing);
    this._trajRing.visible = false;
    this.group.add(this._trajRing);

    // Discarded / dropped weapon ragdoll physics pool
    this._droppedWeapons = [];
    this._nextDropId = 1;
    this._matDropDark = new THREE.MeshLambertMaterial({ color: 0x262c34 });
    this._matDropWood = new THREE.MeshLambertMaterial({ color: 0x7c4a26 });
    this._matDropSteel = new THREE.MeshLambertMaterial({ color: 0x64748b });
    this._matDropBlade = new THREE.MeshLambertMaterial({ color: 0xdbe4ee });
    this._matDropOlive = new THREE.MeshLambertMaterial({ color: 0x4b5d3b });
    this._matDropGlow = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this._geoDropRing = new THREE.RingGeometry(0.28, 0.36, 20);
    this._geoDropRing.rotateX(-Math.PI / 2);

    // Multi-stage explosion VFX pool (fireball + shockwave ring + rising smoke puffs)
    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      const root = new THREE.Group();
      root.visible = false;

      const fireMat = new THREE.MeshBasicMaterial({
        color: 0xffb703,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const fireball = new THREE.Mesh(this._geoFireball, fireMat);

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xfff8d6,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const core = new THREE.Mesh(this._geoFireball, coreMat);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(this._geoShockRing, ringMat);
      ring.rotation.x = -Math.PI * 0.5;
      ring.position.y = 0.08;

      root.add(fireball, core, ring);

      const smokes = [];
      for (let s = 0; s < SMOKE_PUFFS_PER_BLAST; s++) {
        const sMat = new THREE.MeshLambertMaterial({
          color: 0x2b2d30,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const sMesh = new THREE.Mesh(this._geoSmoke, sMat);
        root.add(sMesh);
        smokes.push({
          mesh: sMesh,
          mat: sMat,
          vel: new THREE.Vector3(),
          baseScale: 0.7,
        });
      }

      this.group.add(root);
      this._explosions.push({
        root,
        fireball,
        fireMat,
        core,
        coreMat,
        ring,
        ringMat,
        smokes,
        active: false,
        age: 0,
        duration: 2.4,
      });
    }
  }

  /**
   * Spawn bullet tracer + vapor trail, optional world bullet mark decal, and impact sparks.
   */
  spawnShot({ start, end, normal = null, hitWorld = false, hitNpc = false, weaponMode = 'rifle' }) {
    if (!start || !end) return;
    const isSniper = weaponMode === 'sniper';

    this._dir.subVectors(end, start);
    const totalDist = this._dir.length();
    if (totalDist < 0.25) return;
    this._dir.divideScalar(totalDist);

    this._quat.setFromUnitVectors(UP_Y, this._dir);

    // 1) High-velocity glowing bullet tracer streak
    const tracer = this._tracers[this._tracerCursor];
    this._tracerCursor = (this._tracerCursor + 1) % MAX_TRACERS;
    tracer.active = true;
    tracer.start.copy(start);
    tracer.dir.copy(this._dir);
    tracer.totalDist = totalDist;
    tracer.traveled = Math.min(totalDist, isSniper ? 1.8 : 1.2);
    tracer.speed = isSniper ? 380 : 255;
    tracer.streakLen = isSniper ? 10.5 : 5.5;
    tracer.thickness = isSniper ? 1.35 : 0.85;
    tracer.fadeTimer = 0;
    tracer.fadeDuration = isSniper ? 0.15 : 0.1;
    tracer.mat.color.setHex(isSniper ? 0xfff3c4 : 0xffd580);
    tracer.mat.opacity = isSniper ? 0.96 : 0.86;
    tracer.mesh.quaternion.copy(this._quat);
    tracer.mesh.visible = true;
    this._positionTracer(tracer);

    // 2) Lingering vapor / smoke trail along the full trajectory (prominent on sniper)
    const vapor = this._vapors[this._vaporCursor];
    this._vaporCursor = (this._vaporCursor + 1) % MAX_VAPORS;
    const vaporStartOffset = Math.min(totalDist * 0.25, 0.9);
    const vaporLen = Math.max(0.2, totalDist - vaporStartOffset);
    vapor.active = true;
    vapor.age = 0;
    vapor.lifetime = isSniper ? 1.75 : 0.48;
    vapor.baseOpacity = isSniper ? 0.34 : 0.16;
    vapor.baseRadius = isSniper ? 1.15 : 0.55;
    vapor.length = vaporLen;
    vapor.mat.opacity = vapor.baseOpacity;
    this._mid.copy(start).addScaledVector(this._dir, vaporStartOffset + vaporLen * 0.5);
    vapor.mesh.position.copy(this._mid);
    vapor.mesh.quaternion.copy(this._quat);
    vapor.mesh.scale.set(vapor.baseRadius, vaporLen, vapor.baseRadius);
    vapor.mesh.visible = true;

    // 3) Persistent bullet hole mark on world surfaces (buildings, walls, ground)
    if (hitWorld && normal) {
      this._spawnMark(end, normal, isSniper ? 0.24 : 0.14, isSniper ? 6.0 : 4.5, 2.5);
      this._spawnImpactSparks(end, normal, isSniper ? 7 : 5, false);
    } else if (hitNpc) {
      const outNormal = normal || this._dir.clone().negate();
      this._spawnImpactSparks(end, outNormal, isSniper ? 6 : 4, true);
    }
  }

  /**
   * Spawn crisp melee slash impact sparks (and subtle scuff mark on world walls).
   */
  spawnMeleeImpact(point, normal, isNpc = false) {
    if (!point || !normal) return;
    if (!isNpc) {
      this._spawnMark(point, normal, 0.12, 3.5, 2.0);
    }
    this._spawnImpactSparks(point, normal, isNpc ? 6 : 5, isNpc);
  }

  /**
   * Launch a live bouncing frag grenade with fuse countdown and explosion callback.
   */
  spawnGrenade({
    origin,
    velocity,
    fuseSeconds = 3.0,
    radius = 8.5,
    maxDamage = 160,
    floorGrid = null,
    wallGrid = null,
    onBounce = null,
    onExplode = null,
  }) {
    const g = this._grenades[this._grenadeCursor];
    this._grenadeCursor = (this._grenadeCursor + 1) % MAX_GRENADES;

    g.active = true;
    g.root.position.copy(origin);
    g.root.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    g.root.visible = true;
    g.vel.copy(velocity);
    g.spin.set(
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 14
    );
    g.fuseRemaining = fuseSeconds;
    g.fuseTotal = fuseSeconds;
    g.radius = radius;
    g.maxDamage = maxDamage;
    g.floorGrid = floorGrid;
    g.wallGrid = wallGrid;
    g.onBounce = onBounce;
    g.onExplode = onExplode;
    g.bounceCooldown = 0;
  }

  _triggerExplosion(origin) {
    const exp = this._explosions[this._explosionCursor];
    this._explosionCursor = (this._explosionCursor + 1) % MAX_EXPLOSIONS;

    exp.active = true;
    exp.age = 0;
    exp.duration = 2.4;
    exp.root.position.copy(origin);
    exp.root.visible = true;

    exp.fireball.scale.setScalar(0.35);
    exp.fireMat.color.setHex(0xffb703);
    exp.fireMat.opacity = 0.95;

    exp.core.scale.setScalar(0.25);
    exp.coreMat.opacity = 1.0;

    exp.ring.scale.setScalar(0.4);
    exp.ringMat.opacity = 0.9;

    for (let s = 0; s < exp.smokes.length; s++) {
      const sm = exp.smokes[s];
      const ang = (s / exp.smokes.length) * Math.PI * 2 + Math.random() * 0.5;
      const rad = 0.35 + Math.random() * 0.7;
      sm.mesh.position.set(Math.cos(ang) * rad, 0.25 + Math.random() * 0.4, Math.sin(ang) * rad);
      sm.vel.set(Math.cos(ang) * (1.2 + Math.random() * 1.6), 2.0 + Math.random() * 2.2, Math.sin(ang) * (1.2 + Math.random() * 1.6));
      sm.baseScale = 0.65 + Math.random() * 0.55;
      sm.mesh.scale.setScalar(sm.baseScale);
      sm.mat.opacity = 0.72;
    }

    // Large fading ground scorch crater decal + fiery flying shrapnel sparks
    this._spawnMark(origin, UP_Y, 2.4 + Math.random() * 0.4, 8.0, 3.0);
    this._spawnImpactSparks(origin, UP_Y, 18, false, 1.85);
  }

  _positionTracer(t) {
    const headDist = Math.min(t.totalDist, t.traveled);
    const tailDist = Math.max(0, headDist - t.streakLen);
    const segLen = Math.max(0.15, headDist - tailDist);
    const midDist = (headDist + tailDist) * 0.5;
    t.mesh.position.copy(t.start).addScaledVector(t.dir, midDist);
    t.mesh.scale.set(t.thickness, segLen, t.thickness);
  }

  _spawnMark(point, normal, baseDiameter = 0.16, holdTime = 5.0, fadeTime = 2.5) {
    const mark = this._marks[this._markCursor];
    this._markCursor = (this._markCursor + 1) % MAX_MARKS;

    mark.active = true;
    mark.age = 0;
    mark.holdTime = holdTime;
    mark.fadeTime = fadeTime;
    mark.mat.opacity = 0.94;

    mark.mesh.position.copy(point).addScaledVector(normal, 0.016);
    this._quat.setFromUnitVectors(UP_Z, normal);
    this._spinQuat.setFromAxisAngle(normal, Math.random() * Math.PI * 2);
    mark.mesh.quaternion.copy(this._spinQuat).multiply(this._quat);

    const diameter = baseDiameter * (0.9 + Math.random() * 0.2);
    mark.mesh.scale.set(diameter, diameter, 1);
    mark.mesh.visible = true;
  }

  _spawnImpactSparks(point, normal, count, isNpc, speedMult = 1.0) {
    if (Math.abs(normal.y) < 0.9) {
      this._tangent.set(0, 1, 0).cross(normal).normalize();
    } else {
      this._tangent.set(1, 0, 0).cross(normal).normalize();
    }
    this._bitangent.crossVectors(normal, this._tangent).normalize();

    for (let i = 0; i < count; i++) {
      const sp = this._sparks[this._sparkCursor];
      this._sparkCursor = (this._sparkCursor + 1) % MAX_SPARKS;

      sp.active = true;
      sp.age = 0;
      sp.lifetime = (0.18 + Math.random() * 0.2) * (speedMult > 1.2 ? 1.8 : 1.0);
      sp.mesh.position.copy(point).addScaledVector(normal, 0.03);

      const speed = (2.4 + Math.random() * 4.8) * speedMult;
      const spreadA = (Math.random() - 0.5) * 1.6;
      const spreadB = (Math.random() - 0.5) * 1.6;
      sp.vel
        .copy(normal)
        .multiplyScalar(0.6 + Math.random() * 0.7)
        .addScaledVector(this._tangent, spreadA)
        .addScaledVector(this._bitangent, spreadB)
        .normalize()
        .multiplyScalar(speed);

      const s = (isNpc ? 0.9 + Math.random() * 0.6 : 0.75 + Math.random() * 0.7) * (speedMult > 1.2 ? 1.6 : 1.0);
      sp.mesh.scale.setScalar(s);
      if (speedMult > 1.2) {
        sp.mat.color.setHex(i % 3 === 0 ? 0xfff3b0 : i % 3 === 1 ? 0xff9f1c : 0xff4d1a);
      } else {
        sp.mat.color.setHex(isNpc ? 0xff6b6b : i % 2 === 0 ? 0xffd166 : 0xd6cfc2);
      }
      sp.mat.opacity = 0.95;
      sp.mesh.visible = true;
    }
  }

  update(dt) {
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.05);

    // 1) Flying bullet tracers
    for (let i = 0; i < MAX_TRACERS; i++) {
      const t = this._tracers[i];
      if (!t.active) continue;

      if (t.traveled < t.totalDist) {
        t.traveled += t.speed * safeDt;
        this._positionTracer(t);
      } else {
        t.fadeTimer += safeDt;
        const p = Math.min(1, t.fadeTimer / t.fadeDuration);
        t.mat.opacity = (1 - p) * 0.9;
        if (p >= 1) {
          t.active = false;
          t.mesh.visible = false;
        }
      }
    }

    // 2) Lingering vapor / smoke trails
    for (let i = 0; i < MAX_VAPORS; i++) {
      const v = this._vapors[i];
      if (!v.active) continue;

      v.age += safeDt;
      const p = v.age / v.lifetime;
      if (p >= 1) {
        v.active = false;
        v.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - p;
      v.mat.opacity = v.baseOpacity * easeOut * easeOut;
      const radius = v.baseRadius * (1 + p * 2.2);
      v.mesh.scale.set(radius, v.length, radius);
    }

    // 3) Fading bullet holes & blast scorch marks
    for (let i = 0; i < MAX_MARKS; i++) {
      const m = this._marks[i];
      if (!m.active) continue;

      m.age += safeDt;
      if (m.age >= m.holdTime + m.fadeTime) {
        m.active = false;
        m.mesh.visible = false;
        continue;
      }
      if (m.age > m.holdTime) {
        const fadeP = (m.age - m.holdTime) / m.fadeTime;
        m.mat.opacity = 0.94 * (1 - fadeP);
      }
    }

    // 4) Impact sparks & blast shrapnel
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = this._sparks[i];
      if (!sp.active) continue;

      sp.age += safeDt;
      const p = sp.age / sp.lifetime;
      if (p >= 1) {
        sp.active = false;
        sp.mesh.visible = false;
        continue;
      }
      sp.vel.y -= 13.5 * safeDt;
      sp.mesh.position.addScaledVector(sp.vel, safeDt);
      sp.mat.opacity = 0.95 * (1 - p);
      sp.mesh.scale.setScalar(Math.max(0.1, 1 - p * 0.65));
    }

    // 5) Live bouncing frag grenades with fuse countdown
    for (let i = 0; i < MAX_GRENADES; i++) {
      const g = this._grenades[i];
      if (!g.active) continue;

      g.fuseRemaining -= safeDt;
      if (g.bounceCooldown > 0) g.bounceCooldown -= safeDt;

      // Blinking fuse indicator speeds up dramatically in the final second
      const blinkFreq = g.fuseRemaining < 0.85 ? 24 : g.fuseRemaining < 1.6 ? 12 : 5;
      const blinkOn = Math.sin((g.fuseTotal - g.fuseRemaining) * blinkFreq * Math.PI) > 0;
      g.led.visible = blinkOn;
      g.ledMat.color.setHex(g.fuseRemaining < 0.85 ? 0xfff3b0 : 0xff3b30);

      // Gravity + horizontal wall bounce (O(1) spatial wallGrid)
      g.vel.y -= 19.5 * safeDt;
      const pos = g.root.position;
      const nextX = pos.x + g.vel.x * safeDt;
      const nextZ = pos.z + g.vel.z * safeDt;

      if (g.wallGrid?.isBlocked) {
        if (g.wallGrid.isBlocked(nextX, pos.y - 0.9, pos.z, 0.22)) {
          g.vel.x = -g.vel.x * 0.55;
          g.vel.z *= 0.78;
          if (g.bounceCooldown <= 0) {
            g.onBounce?.(g.vel.length());
            g.bounceCooldown = 0.1;
          }
        } else {
          pos.x = nextX;
        }
        if (g.wallGrid.isBlocked(pos.x, pos.y - 0.9, nextZ, 0.22)) {
          g.vel.z = -g.vel.z * 0.55;
          g.vel.x *= 0.78;
          if (g.bounceCooldown <= 0) {
            g.onBounce?.(g.vel.length());
            g.bounceCooldown = 0.1;
          }
        } else {
          pos.z = nextZ;
        }
      } else {
        pos.x = nextX;
        pos.z = nextZ;
      }

      pos.y += g.vel.y * safeDt;

      // Ground bounce via spatial floorGrid
      let groundY = 0;
      if (g.floorGrid?.sampleY) {
        const sampled = g.floorGrid.sampleY(pos.x, pos.z, pos.y + 0.6);
        if (sampled !== null && sampled !== undefined) groundY = sampled;
      }

      if (pos.y <= groundY + 0.08) {
        pos.y = groundY + 0.08;
        const impactVy = Math.abs(g.vel.y);
        if (impactVy > 1.35) {
          g.vel.y = impactVy * 0.44;
          g.vel.x *= 0.72;
          g.vel.z *= 0.72;
          g.spin.multiplyScalar(0.7);
          if (g.bounceCooldown <= 0) {
            g.onBounce?.(impactVy);
            g.bounceCooldown = 0.12;
          }
        } else {
          g.vel.y = 0;
          const rollFriction = Math.exp(-4.8 * safeDt);
          g.vel.x *= rollFriction;
          g.vel.z *= rollFriction;
          g.spin.multiplyScalar(rollFriction);
        }
      }

      g.root.rotation.x += g.spin.x * safeDt;
      g.root.rotation.y += g.spin.y * safeDt;
      g.root.rotation.z += g.spin.z * safeDt;

      if (g.fuseRemaining <= 0) {
        const blastOrigin = pos.clone();
        g.active = false;
        g.root.visible = false;
        this._triggerExplosion(blastOrigin);
        g.onExplode?.(blastOrigin, g.radius, g.maxDamage);
      }
    }

    // 6) Multi-stage explosion fireball, shockwave ring, and rising smoke plume
    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      const exp = this._explosions[i];
      if (!exp.active) continue;

      exp.age += safeDt;
      const p = exp.age / exp.duration;
      if (p >= 1) {
        exp.active = false;
        exp.root.visible = false;
        continue;
      }

      // Flash core (0..0.28s)
      const coreP = Math.min(1, exp.age / 0.28);
      exp.core.scale.setScalar(0.35 + coreP * 2.4);
      exp.coreMat.opacity = Math.max(0, (1 - coreP) * (1 - coreP));

      // Expanding fireball (0..0.62s)
      const fireP = Math.min(1, exp.age / 0.62);
      const fireEase = 1 - Math.pow(1 - fireP, 3);
      exp.fireball.scale.setScalar(0.4 + fireEase * 3.1);
      exp.fireball.position.y = fireEase * 0.9;
      exp.fireMat.opacity = Math.max(0, (1 - fireP) * 0.92);
      exp.fireMat.color.setHex(fireP < 0.35 ? 0xffd166 : 0xe85d04);

      // Ground shockwave ring (0..0.48s)
      const ringP = Math.min(1, exp.age / 0.48);
      exp.ring.scale.setScalar(0.5 + (1 - Math.pow(1 - ringP, 2)) * 8.2);
      exp.ringMat.opacity = Math.max(0, (1 - ringP) * 0.85);

      // Rising dark smoke plume (0..2.4s)
      for (let s = 0; s < exp.smokes.length; s++) {
        const sm = exp.smokes[s];
        sm.mesh.position.addScaledVector(sm.vel, safeDt);
        sm.vel.multiplyScalar(Math.exp(-1.5 * safeDt));
        sm.vel.y += 0.45 * safeDt;
        const sc = sm.baseScale * (1 + p * 2.6);
        sm.mesh.scale.setScalar(sc);
        sm.mat.opacity = Math.max(0, 0.72 * Math.pow(1 - p, 1.35));
      }
    }

    // 6) Dropped weapon ragdoll physics tumble & rest-flat settle
    for (let i = 0; i < this._droppedWeapons.length; i++) {
      const d = this._droppedWeapons[i];
      if (d.settled) {
        if (d.ring) d.ring.rotation.z += safeDt * 1.1;
        continue;
      }

      d.vel.y -= 18.5 * safeDt;
      const pos = d.root.position;
      const nextX = pos.x + d.vel.x * safeDt;
      const nextZ = pos.z + d.vel.z * safeDt;
      if (d.wallGrid?.isBlocked) {
        if (d.wallGrid.isBlocked(nextX, pos.y + 0.1, pos.z, 0.25)) {
          d.vel.x *= -0.45;
        } else {
          pos.x = nextX;
        }
        if (d.wallGrid.isBlocked(pos.x, pos.y + 0.1, nextZ, 0.25)) {
          d.vel.z *= -0.45;
        } else {
          pos.z = nextZ;
        }
      } else {
        pos.x = nextX;
        pos.z = nextZ;
      }

      pos.y += d.vel.y * safeDt;
      d.meshGroup.rotation.x += d.spin.x * safeDt;
      d.meshGroup.rotation.y += d.spin.y * safeDt;
      d.meshGroup.rotation.z += d.spin.z * safeDt;

      let groundY = 0;
      if (d.floorGrid?.sampleY) {
        const sampled = d.floorGrid.sampleY(pos.x, pos.z, pos.y + 0.6);
        if (sampled !== null && sampled !== undefined) groundY = sampled;
      }

      if (pos.y <= groundY + 0.08) {
        pos.y = groundY + 0.08;
        const impactVy = Math.abs(d.vel.y);
        if (impactVy > 1.2 && d.bounces < 3) {
          d.vel.y = impactVy * 0.34;
          d.vel.x *= 0.56;
          d.vel.z *= 0.56;
          d.spin.multiplyScalar(0.55);
          d.bounces += 1;
        } else {
          d.vel.y = 0;
          const damp = Math.exp(-6.5 * safeDt);
          d.vel.x *= damp;
          d.vel.z *= damp;
          d.spin.multiplyScalar(damp);
          // Gently lay flat on its side on the ground
          d.meshGroup.rotation.z = THREE.MathUtils.lerp(d.meshGroup.rotation.z, Math.PI * 0.5, 1 - Math.exp(-7 * safeDt));
          d.meshGroup.rotation.x = THREE.MathUtils.lerp(d.meshGroup.rotation.x, 0, 1 - Math.exp(-7 * safeDt));
          if (Math.hypot(d.vel.x, d.vel.z) < 0.04 && d.spin.length() < 0.08) {
            d.settled = true;
            d.meshGroup.rotation.z = Math.PI * 0.5;
            d.meshGroup.rotation.x = 0;
          }
        }
      }
      if (d.ring) {
        d.ring.position.y = groundY - pos.y + 0.03;
      }
    }

    // 7) Battle Royale Supply Drops (parachute descent + pulsing beacon flare)
    for (let i = this._supplyDrops.length - 1; i >= 0; i--) {
      const sd = this._supplyDrops[i];
      sd.age += safeDt;
      if (!sd.landed) {
        sd.root.position.y -= 5.8 * safeDt;
        sd.root.rotation.y += safeDt * 0.45;
        sd.crateGroup.rotation.z = Math.sin(sd.age * 2.4) * 0.08;
        if (sd.root.position.y <= sd.targetY + 0.45) {
          sd.root.position.y = sd.targetY + 0.45;
          sd.crateGroup.rotation.z = 0;
          sd.landed = true;
          sd.landedAge = 0;
          if (sd.chute) sd.chute.visible = false;
          sd.onLand?.(sd.root.position.clone());
        }
      } else {
        sd.landedAge += safeDt;
        if (sd.beacon) {
          const pulse = 0.22 + Math.sin(sd.landedAge * 4.5) * 0.08;
          const fade = sd.landedAge > 35 ? Math.max(0, 1 - (sd.landedAge - 35) / 12) : 1;
          sd.beaconMat.opacity = pulse * fade;
          if (fade <= 0.01) sd.beacon.visible = false;
        }
      }
    }
  }

  setStormRing(centerX, centerZ, radius, visible = true) {
    if (!this._stormMesh) return;
    this._stormMesh.visible = Boolean(visible);
    if (!visible) return;
    this._stormMesh.position.set(centerX, 14, centerZ);
    this._stormMesh.scale.set(Math.max(1, radius), 1, Math.max(1, radius));
  }

  spawnSupplyDrop({ x, y, z, onLand = null }) {
    const root = new THREE.Group();
    root.position.set(x, y + 36, z);

    const crateGroup = new THREE.Group();
    const crate = new THREE.Mesh(this._geoCrate, this._matCrate);
    const band = new THREE.Mesh(this._geoCrateBand, this._matCrateBand);
    crateGroup.add(crate, band);

    const chute = new THREE.Mesh(this._geoChute, this._matChute);
    chute.position.y = 2.6;
    crateGroup.add(chute);

    const beaconMat = this._matBeacon.clone();
    const beacon = new THREE.Mesh(this._geoBeacon, beaconMat);
    beacon.position.y = 23;
    beacon.frustumCulled = false;

    root.add(crateGroup, beacon);
    this.group.add(root);

    const drop = {
      root,
      crateGroup,
      chute,
      beacon,
      beaconMat,
      targetY: y,
      landed: false,
      age: 0,
      landedAge: 0,
      onLand,
    };
    this._supplyDrops.push(drop);
    return drop;
  }

  clearSupplyDrops() {
    for (const sd of this._supplyDrops) {
      this.group.remove(sd.root);
      sd.beaconMat?.dispose?.();
    }
    this._supplyDrops.length = 0;
  }

  updateGrenadePreview(origin, velocity, floorGrid = null, wallGrid = null) {
    if (!origin || !velocity) {
      this.hideGrenadePreview();
      return;
    }
    const dt = 0.065;
    let x = origin.x;
    let y = origin.y;
    let z = origin.z;
    let vx = velocity.x;
    let vy = velocity.y;
    let vz = velocity.z;
    let hitX = x;
    let hitY = y;
    let hitZ = z;
    let count = 0;

    for (let i = 0; i < this._trajMaxPts; i++) {
      this._trajPositions[i * 3] = x;
      this._trajPositions[i * 3 + 1] = y;
      this._trajPositions[i * 3 + 2] = z;
      count++;
      hitX = x;
      hitY = y;
      hitZ = z;

      vy -= 19.5 * dt;
      const nx = x + vx * dt;
      const nz = z + vz * dt;
      if (wallGrid?.isBlocked) {
        if (wallGrid.isBlocked(nx, y - 0.9, z, 0.22)) {
          vx = -vx * 0.55;
          vz *= 0.78;
        } else {
          x = nx;
        }
        if (wallGrid.isBlocked(x, y - 0.9, nz, 0.22)) {
          vz = -vz * 0.55;
          vx *= 0.78;
        } else {
          z = nz;
        }
      } else {
        x = nx;
        z = nz;
      }
      y += vy * dt;

      let groundY = 0;
      if (floorGrid?.sampleY) {
        const sampled = floorGrid.sampleY(x, z, y + 0.6);
        if (sampled !== null && sampled !== undefined) groundY = sampled;
      }
      if (y <= groundY + 0.08) {
        hitX = x;
        hitY = groundY + 0.04;
        hitZ = z;
        if (count < this._trajMaxPts) {
          this._trajPositions[count * 3] = hitX;
          this._trajPositions[count * 3 + 1] = hitY;
          this._trajPositions[count * 3 + 2] = hitZ;
          count++;
        }
        break;
      }
    }

    this._geoTraj.setDrawRange(0, count);
    this._geoTraj.attributes.position.needsUpdate = true;
    this._trajLine.computeLineDistances();
    this._trajLine.visible = true;

    this._trajRing.position.set(hitX, hitY, hitZ);
    this._trajRing.visible = true;
  }

  hideGrenadePreview() {
    if (this._trajLine) this._trajLine.visible = false;
    if (this._trajRing) this._trajRing.visible = false;
  }

  _buildDroppedWeaponMesh(mode) {
    const g = new THREE.Group();
    if (mode === 'rifle') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.085, 0.42), this._matDropDark);
      const stock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.09, 0.24), this._matDropWood);
      stock.position.set(0, -0.015, 0.30);
      const fore = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.07, 0.18), this._matDropWood);
      fore.position.set(0, -0.005, -0.22);
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.26), this._matDropSteel);
      barrel.position.set(0, 0.015, -0.40);
      const mag = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.18, 0.075), this._matDropDark);
      mag.position.set(0, -0.11, -0.05);
      mag.rotation.x = 0.28;
      g.add(body, stock, fore, barrel, mag);
    } else if (mode === 'sniper' || mode === 'm82a1') {
      const isM82 = mode === 'm82a1';
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(isM82 ? 0.068 : 0.052, isM82 ? 0.095 : 0.075, isM82 ? 0.62 : 0.50),
        isM82 ? this._matDropSteel : this._matDropOlive
      );
      const barrel = new THREE.Mesh(
        new THREE.BoxGeometry(0.028, 0.028, isM82 ? 0.56 : 0.46),
        this._matDropDark
      );
      barrel.position.set(0, 0.01, isM82 ? -0.52 : -0.44);
      const scope = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.28), this._matDropDark);
      scope.position.set(0, 0.085, 0.02);
      const mag = new THREE.Mesh(
        new THREE.BoxGeometry(0.042, isM82 ? 0.16 : 0.11, isM82 ? 0.12 : 0.08),
        this._matDropDark
      );
      mag.position.set(0, -0.09, 0.10);
      g.add(body, barrel, scope, mag);
    } else if (mode === 'melee') {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.038, 0.14), this._matDropDark);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.042, 0.22), this._matDropBlade);
      blade.position.set(0, 0.004, -0.17);
      g.add(handle, blade);
    } else if (mode === 'grenade') {
      const body = new THREE.Mesh(this._geoGrenadeBody, this._matDropOlive);
      body.scale.set(0.95, 1.25, 0.95);
      const cap = new THREE.Mesh(this._geoGrenadeCap, this._matDropDark);
      cap.position.y = 0.08;
      g.add(body, cap);
    }
    return g;
  }

  spawnDroppedWeapon({
    mode,
    label,
    ammo,
    origin,
    velocity,
    floorGrid = null,
    wallGrid = null,
    customMesh = null,
    settledOnSpawn = false,
  }) {
    if (!mode || mode === 'hands') return null;
    // Cap active dropped items to keep draw calls low (48 allows full BR campus loot scatter)
    while (this._droppedWeapons.length >= 48) {
      const oldest = this._droppedWeapons.shift();
      this.group.remove(oldest.root);
    }
    const root = new THREE.Group();
    root.position.copy(origin);
    const meshGroup = customMesh || this._buildDroppedWeaponMesh(mode);
    const ring = new THREE.Mesh(this._geoDropRing, this._matDropGlow);
    ring.position.y = -0.04;
    if (settledOnSpawn) {
      meshGroup.rotation.set(0, Math.random() * Math.PI * 2, Math.PI * 0.5);
      ring.position.y = -0.05;
    }
    root.add(meshGroup, ring);
    this.group.add(root);

    const drop = {
      id: this._nextDropId++,
      mode,
      label: label || mode.toUpperCase(),
      ammo: ammo ?? 0,
      root,
      meshGroup,
      ring,
      vel: velocity ? velocity.clone() : new THREE.Vector3(),
      spin: settledOnSpawn
        ? new THREE.Vector3()
        : new THREE.Vector3(
            (Math.random() - 0.5) * 9,
            (Math.random() - 0.5) * 7,
            (Math.random() - 0.5) * 9
          ),
      floorGrid,
      wallGrid,
      settled: Boolean(settledOnSpawn),
      bounces: settledOnSpawn ? 3 : 0,
    };
    this._droppedWeapons.push(drop);
    return drop;
  }

  findNearestPickup(playerPos, camFwd, maxDist = 3.8) {
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < this._droppedWeapons.length; i++) {
      const d = this._droppedWeapons[i];
      const dx = d.root.position.x - playerPos.x;
      const dy = d.root.position.y - playerPos.y;
      const dz = d.root.position.z - playerPos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > maxDist) continue;
      if (camFwd && dist > 0.3) {
        const dot = (dx * camFwd.x + dy * camFwd.y + dz * camFwd.z) / dist;
        if (dot < 0.25 && dist > 1.8) continue;
      }
      if (dist < bestScore) {
        bestScore = dist;
        best = d;
      }
    }
    return best;
  }

  findNearestDroppedByMode(mode, pos, maxDist = Infinity) {
    let best = null;
    let bestDist = maxDist;
    for (let i = 0; i < this._droppedWeapons.length; i++) {
      const d = this._droppedWeapons[i];
      if (d.mode !== mode) continue;
      const dist = Math.hypot(
        d.root.position.x - pos.x,
        d.root.position.z - pos.z
      );
      if (dist <= bestDist) {
        bestDist = dist;
        best = d;
      }
    }
    return best;
  }

  findNearestDroppedWeapon(pos, maxDist = Infinity, allowedModes = null) {
    let best = null;
    let bestDist = maxDist;
    for (let i = 0; i < this._droppedWeapons.length; i++) {
      const d = this._droppedWeapons[i];
      if (allowedModes && !allowedModes.includes(d.mode)) continue;
      const dist = Math.hypot(
        d.root.position.x - pos.x,
        d.root.position.z - pos.z
      );
      if (dist <= bestDist) {
        bestDist = dist;
        best = d;
      }
    }
    return best;
  }

  removeDroppedWeapon(dropId) {
    const idx = this._droppedWeapons.findIndex((d) => d.id === dropId);
    if (idx === -1) return null;
    const [removed] = this._droppedWeapons.splice(idx, 1);
    this.group.remove(removed.root);
    return removed;
  }

  clear() {
    this.hideGrenadePreview();
    this.clearSupplyDrops();
    if (this._stormMesh) this._stormMesh.visible = false;
    for (const d of this._droppedWeapons) {
      this.group.remove(d.root);
    }
    this._droppedWeapons.length = 0;
    for (const t of this._tracers) {
      t.active = false;
      t.mesh.visible = false;
    }
    for (const v of this._vapors) {
      v.active = false;
      v.mesh.visible = false;
    }
    for (const m of this._marks) {
      m.active = false;
      m.mesh.visible = false;
    }
    for (const s of this._sparks) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const g of this._grenades) {
      g.active = false;
      g.root.visible = false;
    }
    for (const e of this._explosions) {
      e.active = false;
      e.root.visible = false;
    }
  }

  dispose() {
    this.clear();
    this._geoTracer.dispose();
    this._geoVapor.dispose();
    this._geoMark.dispose();
    this._geoSpark.dispose();
    this._geoGrenadeBody.dispose();
    this._geoGrenadeCap.dispose();
    this._geoGrenadeLed.dispose();
    this._geoFireball.dispose();
    this._geoShockRing.dispose();
    this._geoSmoke.dispose();
    this._matGrenadeBody.dispose();
    this._matGrenadeCap.dispose();
    this._markTex.dispose();
    for (const t of this._tracers) t.mat.dispose();
    for (const v of this._vapors) v.mat.dispose();
    for (const m of this._marks) m.mat.dispose();
    for (const s of this._sparks) s.mat.dispose();
    for (const g of this._grenades) g.ledMat.dispose();
    for (const e of this._explosions) {
      e.fireMat.dispose();
      e.coreMat.dispose();
      e.ringMat.dispose();
      for (const sm of e.smokes) sm.mat.dispose();
    }
  }
}
