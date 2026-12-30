// CampusCitizens.js — Interactive-mode Teachers & Students walking around campus
// with expressive animations when meeting each other, clicked, or nudged.
// Strictly hidden and paused during FPP mode.
import * as THREE from 'three';

const SKIN_TONES = [0xf2c6a0, 0xe6b18a, 0xd49a6a, 0xc68652, 0xf6d3b3, 0xb87644];
const HAIR_COLORS = [0x1c1816, 0x2c221e, 0x3d2b1f, 0x16161a, 0x4b3621];
const TEACHER_BLAZERS = [0x1e3a5f, 0x1b4332, 0x3b2f4a, 0x4a3728, 0x263849, 0x2d4a3e];
const TEACHER_PANTS = [0x1f242c, 0x2c3038, 0x2b2623, 0x1c2530];
const STUDENT_BACKPACKS = [0x2563eb, 0xdc2626, 0x059669, 0xd97706, 0x7c3aed, 0x0891b2, 0xbe185d, 0x334155];
const STUDENT_BOOKS = [0x10b981, 0x3b82f6, 0xf59e0b, 0xef4444, 0x8b5cf6];

const TEACHER_NAMES = [
  'Prof. Santos · Faculty',
  "Ma'am Reyes · Faculty",
  'Sir Dela Cruz · Faculty',
  'Prof. Mendoza · Faculty',
  "Ma'am Villanueva · Faculty",
  'Sir Bautista · Faculty',
];

const STUDENT_NAMES = [
  'Student · BSIT',
  'Student · BSCS',
  'Student · BSED',
  'Student · BSBA',
  'Student · BSHM',
  'Student · BEED',
  'Student · BSA',
  'Student · BSIT',
  'Student · BSED',
  'Student · BSCS',
  'Student · BSHM',
  'Student · BSBA',
  'Student · BSIT',
  'Student · BEED',
  'Student · BSCS',
  'Student · BSIT',
];

const CLICK_LINES_TEACHER = [
  'Welcome to SUNN! 👋',
  'Good day! Need directions?',
  'Classes are in session! 📚',
  'Glad you visited campus!',
  'Keep up the good work! ✨',
];

const CLICK_LINES_STUDENT = [
  'Hi there! 👋',
  'Exploring the campus? 😊',
  'Capstone grind! 💻',
  'Welcome to SUNN!',
  'See you around campus! ✨',
  'Nice day for a walk!',
];

const NUDGE_LINES_TEACHER = [
  'Whoa! Careful there! 😲',
  'Excuse me! Watch your step!',
  'Oh! Almost dropped my notes!',
  'Easy now! 😅',
];

const NUDGE_LINES_STUDENT = [
  'Whoa! Hey! 😲',
  'Excuse me! 😅',
  'Watch out! My bag!',
  'Oops! Easy there!',
  'Haha, hey! Stop poking! 😆',
];

const MEET_PAIRS = {
  student_teacher: [
    ["Good morning, Ma'am!", 'Good morning! Study well!'],
    ['Good day, Sir! 👋', 'Hello! Heading to class?'],
    ['Excuse me, Prof!', 'Yes, have a great day!'],
  ],
  student_student: [
    ['Hey! Next class? 👋', 'Yeah, see you there!'],
    ['Tara canteen! 🍜', 'Wait, let me grab my notes!'],
    ['Done with capstone? 💻', 'Almost! Testing 3D map!'],
    ['Hi! 👋', 'Hey! How are you? 😊'],
  ],
  teacher_teacher: [
    ['Good day, colleague!', 'Busy semester ahead! 📚'],
    ['Faculty meeting later?', 'Yes, right after class!'],
    ['Nice weather today!', 'Indeed, great day on campus!'],
  ],
};

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(current, target, t) {
  const diff = wrapAngle(target - current);
  return current + diff * Math.min(1, t);
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Create a soft radial shadow texture for grounding characters.
 */
function createShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(10, 14, 20, 0.42)');
  grad.addColorStop(0.6, 'rgba(10, 14, 20, 0.18)');
  grad.addColorStop(1, 'rgba(10, 14, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Render a clean floating speech/emote bubble onto a canvas texture.
 */
function drawBubbleCanvas(canvas, text, accentColor = '#10b981') {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.font = '700 28px "Segoe UI", system-ui, -apple-system, sans-serif';
  const metrics = ctx.measureText(text);
  const padX = 28;
  const boxW = Math.min(w - 24, Math.max(120, Math.ceil(metrics.width + padX * 2)));
  const boxH = 62;
  const x = Math.round((w - boxW) * 0.5);
  const y = 14;
  const r = 20;

  // Drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 5;

  // Pill body
  ctx.fillStyle = 'rgba(15, 23, 34, 0.92)';
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + boxW - r, y);
  ctx.quadraticCurveTo(x + boxW, y, x + boxW, y + r);
  ctx.lineTo(x + boxW, y + boxH - r);
  ctx.quadraticCurveTo(x + boxW, y + boxH, x + boxW - r, y + boxH);
  // Pointer tail
  const cx = Math.round(w * 0.5);
  ctx.lineTo(cx + 12, y + boxH);
  ctx.lineTo(cx, y + boxH + 14);
  ctx.lineTo(cx - 12, y + boxH);
  ctx.lineTo(x + r, y + boxH);
  ctx.quadraticCurveTo(x, y + boxH, x, y + boxH - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Accent border
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Text
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w * 0.5, y + boxH * 0.5 + 1, boxW - 24);
}

export class CampusCitizens {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'CampusCitizens';
    this.group.visible = true;

    this._citizens = [];
    this._pickMeshes = [];
    this._geos = [];
    this._mats = [];
    this._textures = [];
    this._floorGrid = null;
    this._wallGrid = null;
    this._avoidZones = [];
    this._bounds = { minX: -55, maxX: 125, minZ: -10, maxZ: 165 };

    this._raycaster = new THREE.Raycaster();
    this._pointerNDC = new THREE.Vector2();
    this._tmpVec = new THREE.Vector3();

    this._initSharedAssets();
  }

  _trackGeo(g) {
    this._geos.push(g);
    return g;
  }

  _trackMat(m) {
    this._mats.push(m);
    return m;
  }

  _trackTex(t) {
    this._textures.push(t);
    return t;
  }

  _initSharedAssets() {
    // Articulated low-poly human proportions (total height ~1.72m)
    this._geoHead = this._trackGeo(new THREE.BoxGeometry(0.27, 0.28, 0.26));
    this._geoNeck = this._trackGeo(new THREE.CylinderGeometry(0.06, 0.07, 0.09, 6));
    this._geoEye = this._trackGeo(new THREE.BoxGeometry(0.042, 0.036, 0.02));
    this._geoBrow = this._trackGeo(new THREE.BoxGeometry(0.056, 0.016, 0.02));
    this._geoHairCap = this._trackGeo(new THREE.BoxGeometry(0.295, 0.11, 0.285));
    this._geoHairBack = this._trackGeo(new THREE.BoxGeometry(0.285, 0.22, 0.10));
    this._geoHairBun = this._trackGeo(new THREE.SphereGeometry(0.09, 7, 6));
    this._geoPonytail = this._trackGeo(new THREE.BoxGeometry(0.09, 0.24, 0.09));
    this._geoGlassesFrame = this._trackGeo(new THREE.BoxGeometry(0.095, 0.055, 0.025));
    this._geoGlassesBridge = this._trackGeo(new THREE.BoxGeometry(0.04, 0.016, 0.02));

    // Torso, collar, lanyard, blazer lapels
    this._geoTorso = this._trackGeo(new THREE.BoxGeometry(0.38, 0.48, 0.22));
    this._geoCollar = this._trackGeo(new THREE.BoxGeometry(0.22, 0.07, 0.235));
    this._geoLapel = this._trackGeo(new THREE.BoxGeometry(0.08, 0.30, 0.03));
    this._geoTie = this._trackGeo(new THREE.BoxGeometry(0.045, 0.28, 0.025));
    this._geoIdCard = this._trackGeo(new THREE.BoxGeometry(0.065, 0.095, 0.018));
    this._geoPelvis = this._trackGeo(new THREE.BoxGeometry(0.35, 0.15, 0.21));
    this._geoSkirt = this._trackGeo(new THREE.CylinderGeometry(0.18, 0.25, 0.42, 8));

    // Limbs & shoes
    this._geoUpperArm = this._trackGeo(new THREE.BoxGeometry(0.115, 0.28, 0.115));
    this._geoForearm = this._trackGeo(new THREE.BoxGeometry(0.10, 0.26, 0.10));
    this._geoHand = this._trackGeo(new THREE.BoxGeometry(0.09, 0.09, 0.09));
    this._geoLeg = this._trackGeo(new THREE.BoxGeometry(0.135, 0.66, 0.14));
    this._geoShoe = this._trackGeo(new THREE.BoxGeometry(0.145, 0.10, 0.22));
    this._geoShoeSole = this._trackGeo(new THREE.BoxGeometry(0.15, 0.03, 0.23));

    // Accessories
    this._geoBackpack = this._trackGeo(new THREE.BoxGeometry(0.28, 0.36, 0.14));
    this._geoBackpackPocket = this._trackGeo(new THREE.BoxGeometry(0.22, 0.15, 0.05));
    this._geoClipboard = this._trackGeo(new THREE.BoxGeometry(0.22, 0.28, 0.025));
    this._geoClipboardPaper = this._trackGeo(new THREE.BoxGeometry(0.18, 0.23, 0.012));
    this._geoBook = this._trackGeo(new THREE.BoxGeometry(0.19, 0.25, 0.05));

    // Ground shadow disc
    this._geoShadow = this._trackGeo(new THREE.PlaneGeometry(0.92, 0.92));
    this._shadowTex = this._trackTex(createShadowTexture());
    this._matShadow = this._trackMat(
      new THREE.MeshBasicMaterial({
        map: this._shadowTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      })
    );

    // Common reusable materials
    this._matEye = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x111827 }));
    this._matGlasses = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x1e293b }));
    this._matWhiteShirt = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xf1f5f9 }));
    this._matSunnGreen = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x15803d }));
    this._matSunnGold = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xeab308 }));
    this._matDarkPants = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x1e293b }));
    this._matDarkSkirt = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x14532d }));
    this._matShoeDark = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x18181b }));
    this._matShoeWhite = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xe2e8f0 }));
    this._matClipboard = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x854d0e }));
    this._matPaper = this._trackMat(new THREE.MeshLambertMaterial({ color: 0xf8fafc }));
    this._matIdBadge = this._trackMat(new THREE.MeshLambertMaterial({ color: 0x38bdf8 }));

    this._skinMats = SKIN_TONES.map((c) => this._trackMat(new THREE.MeshLambertMaterial({ color: c })));
    this._hairMats = HAIR_COLORS.map((c) => this._trackMat(new THREE.MeshLambertMaterial({ color: c })));
    this._blazerMats = TEACHER_BLAZERS.map((c) => this._trackMat(new THREE.MeshLambertMaterial({ color: c })));
    this._teacherPantsMats = TEACHER_PANTS.map((c) => this._trackMat(new THREE.MeshLambertMaterial({ color: c })));
    this._backpackMats = STUDENT_BACKPACKS.map((c) => this._trackMat(new THREE.MeshLambertMaterial({ color: c })));
    this._bookMats = STUDENT_BOOKS.map((c) => this._trackMat(new THREE.MeshLambertMaterial({ color: c })));
  }

  _isInAvoidZone(x, z) {
    for (let i = 0; i < this._avoidZones.length; i++) {
      const zObj = this._avoidZones[i];
      const dx = x - zObj.x;
      const dz = z - zObj.z;
      if (dx * dx + dz * dz < zObj.rSq) return true;
    }
    return false;
  }

  _isForbiddenSurface(matName) {
    if (!matName) return false;
    return /roof|fence|gate|post|rail|grill|tree|leaf|foliage|glass|window|sign|pillar|column/i.test(matName);
  }

  /**
   * Ensure a candidate spot sits on a real walkable surface (road, hallway, room, stair)
   * rather than a narrow fence post cap, wall top, or ledge.
   */
  _hasWideFootprint(x, y, z, radius = 0.65, maxDeltaY = 0.28) {
    if (!this._floorGrid?.sampleSurface) return true;
    const offsets = [
      [radius, 0],
      [-radius, 0],
      [0, radius],
      [0, -radius],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const s = this._floorGrid.sampleSurface(x + offsets[i][0], z + offsets[i][1], y + maxDeltaY + 0.25);
      if (!s || s.isGround || this._isForbiddenSurface(s.matName)) return false;
      if (Math.abs(s.y - y) > maxDeltaY) return false;
    }
    return true;
  }

  /**
   * Scan actual REMODELv3.glb geometry levels once at startup to categorize real:
   * - _roadSpots: paved cement roads, sidewalks & walkways (zero empty dirt/grass land)
   * - _groundFloorSpots: interior ground-floor hallways, lobbies & rooms (covered by a floor/roof)
   * - _upperFloorSpots: 2nd/3rd floor hallways & rooms (strictly below the rooftop)
   * - _stairSpots: interior sloped stair/ramp segments connecting floors (never exposed roofs)
   */
  _buildCampusWaypointPools() {
    this._roadSpots = [];
    this._groundFloorSpots = [];
    this._upperFloorSpots = [];
    this._stairSpots = [];

    if (!this._floorGrid?.getLevels) return;

    const b = this._bounds;
    const step = 2.6;
    const wallPad = 0.65;

    for (let x = b.minX; x <= b.maxX; x += step) {
      for (let z = b.minZ; z <= b.maxZ; z += step) {
        if (this._isInAvoidZone(x, z)) continue;
        const levels = this._floorGrid.getLevels(x, z);
        if (!levels || levels.length === 0) continue;

        for (let li = 0; li < levels.length; li++) {
          const lv = levels[li];
          // Strictly forbid empty dirt/grass land, roofs, fence posts, and trim
          if (lv.isGround || this._isForbiddenSurface(lv.matName)) continue;
          if (lv.y < -0.6 || lv.y > 18) continue;

          if (this._wallGrid?.isBlocked && this._wallGrid.isBlocked(x, lv.y, z, wallPad)) {
            continue;
          }

          const hasLevelAbove = li < levels.length - 1 && (levels[li + 1].y - lv.y) > 2.0;
          const isSlope = lv.nyAbs < 0.94;

          if (isSlope) {
            // Require a ceiling/roof above so exterior pitched roofs are never treated as stairs
            if (hasLevelAbove && this._hasWideFootprint(x, lv.y, z, 0.55, 0.72)) {
              this._stairSpots.push({ x, y: lv.y, z, zone: 'stair' });
            }
          } else if (lv.y <= 1.85) {
            if (hasLevelAbove) {
              if (this._hasWideFootprint(x, lv.y, z, 0.65, 0.30)) {
                this._groundFloorSpots.push({ x, y: lv.y, z, zone: 'building' });
              }
            } else if (lv.isCement) {
              if (this._hasWideFootprint(x, lv.y, z, 0.72, 0.25)) {
                this._roadSpots.push({ x, y: lv.y, z, zone: 'road' });
              }
            }
          } else if (hasLevelAbove) {
            if (this._hasWideFootprint(x, lv.y, z, 0.65, 0.30)) {
              this._upperFloorSpots.push({ x, y: lv.y, z, zone: 'upper' });
            }
          }
        }
      }
    }
  }

  _pickSpotFromPool(pool, x, y, z, { minDist = 3, maxDist = 24, sameFloor = false } = {}) {
    if (!pool || pool.length === 0) return null;
    const candidates = [];
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (sameFloor && Math.abs(p.y - y) > 1.4) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d >= minDist && d <= maxDist) {
        candidates.push(p);
      }
    }
    if (candidates.length > 0) {
      return candidates[Math.floor(Math.random() * candidates.length)];
    }
    return null;
  }

  _pickNextWaypoint(citizen) {
    const x = citizen.root.position.x;
    const y = citizen.root.position.y;
    const z = citizen.root.position.z;
    const r = Math.random();

    if (y > 2.2) {
      if (r < 0.72) {
        const room = this._pickSpotFromPool(this._upperFloorSpots, x, y, z, {
          minDist: 4,
          maxDist: 22,
          sameFloor: true,
        });
        if (room) return { ...room };
      }
      if (this._stairSpots.length > 0) {
        const stair = this._pickSpotFromPool(this._stairSpots, x, y, z, { minDist: 2, maxDist: 26 });
        if (stair) return { ...stair };
      }
      const down = this._pickSpotFromPool(this._groundFloorSpots, x, y, z, { minDist: 3, maxDist: 28 });
      if (down) return { ...down };
      const road = this._pickSpotFromPool(this._roadSpots, x, y, z, { minDist: 4, maxDist: 32 });
      if (road) return { ...road };
      return null;
    }

    if (citizen.zone === 'building' || citizen.zone === 'stair') {
      if (r < 0.52) {
        const inner = this._pickSpotFromPool(this._groundFloorSpots, x, y, z, {
          minDist: 3,
          maxDist: 20,
          sameFloor: true,
        });
        if (inner) return { ...inner };
      } else if (r < 0.78 && this._upperFloorSpots.length > 0) {
        const stair = this._pickSpotFromPool(this._stairSpots, x, y, z, { minDist: 2, maxDist: 24 });
        if (stair) return { ...stair };
        const up = this._pickSpotFromPool(this._upperFloorSpots, x, y, z, { minDist: 3, maxDist: 24 });
        if (up) return { ...up };
      }
      const out = this._pickSpotFromPool(this._roadSpots, x, y, z, { minDist: 4, maxDist: 28 });
      if (out) return { ...out };
    }

    if (r < 0.28 && this._groundFloorSpots.length > 0) {
      const enter = this._pickSpotFromPool(this._groundFloorSpots, x, y, z, { minDist: 4, maxDist: 26 });
      if (enter) return { ...enter };
    }
    const alongRoad = this._pickSpotFromPool(this._roadSpots, x, y, z, { minDist: 6, maxDist: 32 });
    if (alongRoad) return { ...alongRoad };

    const fallback =
      this._pickSpotFromPool(this._groundFloorSpots, x, y, z, { minDist: 3, maxDist: 36 }) ||
      this._pickSpotFromPool(this._roadSpots, x, y, z, { minDist: 3, maxDist: 36 });
    return fallback ? { ...fallback } : null;
  }

  _findWaypointNear(x, z, minDist = 6, maxDist = 30) {
    return (
      this._pickSpotFromPool(this._roadSpots, x, 0, z, { minDist, maxDist }) ||
      this._pickSpotFromPool(this._groundFloorSpots, x, 0, z, { minDist, maxDist })
    );
  }

  _createBubbleSprite() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 112;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    this._trackTex(tex);

    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      opacity: 0,
    });
    this._trackMat(mat);

    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.55, 0.56, 1);
    sprite.position.set(0, 2.28, 0);
    sprite.renderOrder = 30;
    sprite.visible = false;

    return { sprite, canvas, tex, mat };
  }

  _setCitizenBubble(citizen, text, duration = 2.8) {
    const accent = citizen.role === 'teacher' ? '#f59e0b' : '#22c55e';
    drawBubbleCanvas(citizen.bubble.canvas, text, accent);
    citizen.bubble.tex.needsUpdate = true;
    citizen.bubble.sprite.visible = true;
    citizen.bubbleTimer = duration;
    citizen.bubbleDuration = duration;
  }

  _buildCitizenMesh(id, role, name, x, y, z) {
    const isTeacher = role === 'teacher';
    const isFemale = (id % 2) === 1;
    const skinMat = this._skinMats[id % this._skinMats.length];
    const hairMat = this._hairMats[(id * 3) % this._hairMats.length];
    const torsoMat = isTeacher
      ? this._blazerMats[id % this._blazerMats.length]
      : this._matWhiteShirt;
    const legMat = isTeacher
      ? this._teacherPantsMats[id % this._teacherPantsMats.length]
      : this._matDarkPants;
    const backpackMat = this._backpackMats[id % this._backpackMats.length];
    const bookMat = this._bookMats[id % this._bookMats.length];

    const root = new THREE.Group();
    root.position.set(x, y, z);
    root.rotation.y = Math.random() * Math.PI * 2;

    const scale = isTeacher
      ? 1.02 + (id % 3) * 0.03
      : 0.92 + (id % 4) * 0.025;
    root.scale.setScalar(scale);

    // Grounded soft shadow disc
    const shadow = new THREE.Mesh(this._geoShadow, this._matShadow);
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.03;
    root.add(shadow);

    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const citizen = {
      id,
      role,
      name,
      isFemale,
      root,
      bodyPivot,
      headPivot: null,
      leftArmPivot: null,
      rightArmPivot: null,
      leftLegPivot: null,
      rightLegPivot: null,
      bubble: null,
      bubbleTimer: 0,
      bubbleDuration: 2.8,
      // Movement & AI state
      state: 'walk', // 'walk' | 'idle' | 'meet' | 'clicked' | 'nudged'
      stateTimer: 0,
      stateDuration: 0,
      walkCycle: Math.random() * Math.PI * 2,
      speed: isTeacher ? 1.12 + Math.random() * 0.22 : 1.28 + Math.random() * 0.34,
      targetYaw: root.rotation.y,
      waypoint: null,
      meetPartner: null,
      meetCooldown: 2 + Math.random() * 6,
      nudgeCount: 0,
      nudgeDecay: 0,
      nudgeDirX: 0,
      nudgeDirZ: 0,
      clickAnimType: 0, // 0: wave, 1: excited hop-wave, 2: polite bow/nod
      stuckTimer: 0,
    };

    const addPart = (geo, mat, px, py, pz, parent = bodyPivot) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.castShadow = false;
      m.receiveShadow = true;
      m.userData.citizen = citizen;
      parent.add(m);
      this._pickMeshes.push(m);
      return m;
    };

    // Legs (hip pivot at y = 0.72)
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.095, 0.72, 0);
    bodyPivot.add(leftLegPivot);
    addPart(this._geoLeg, legMat, 0, -0.33, 0, leftLegPivot);
    addPart(this._geoShoe, this._matShoeDark, 0, -0.67, 0.035, leftLegPivot);
    if (!isTeacher) {
      addPart(this._geoShoeSole, this._matShoeWhite, 0, -0.71, 0.035, leftLegPivot);
    }

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.095, 0.72, 0);
    bodyPivot.add(rightLegPivot);
    addPart(this._geoLeg, legMat, 0, -0.33, 0, rightLegPivot);
    addPart(this._geoShoe, this._matShoeDark, 0, -0.67, 0.035, rightLegPivot);
    if (!isTeacher) {
      addPart(this._geoShoeSole, this._matShoeWhite, 0, -0.71, 0.035, rightLegPivot);
    }

    // Pelvis / Skirt
    if (isFemale) {
      addPart(this._geoSkirt, isTeacher ? legMat : this._matDarkSkirt, 0, 0.68, 0);
    } else {
      addPart(this._geoPelvis, legMat, 0, 0.76, 0);
    }

    // Torso
    addPart(this._geoTorso, torsoMat, 0, 1.07, 0);

    // Shirt collar + Teacher blazer details OR Student uniform trim
    if (isTeacher) {
      addPart(this._geoCollar, this._matWhiteShirt, 0, 1.30, 0.01);
      addPart(this._geoLapel, this._matWhiteShirt, -0.055, 1.13, 0.112);
      addPart(this._geoLapel, this._matWhiteShirt, 0.055, 1.13, 0.112);
      addPart(this._geoTie, this._matSunnGreen, 0, 1.11, 0.122);
      addPart(this._geoIdCard, this._matIdBadge, 0.11, 1.07, 0.12);
    } else {
      addPart(this._geoCollar, this._matSunnGreen, 0, 1.30, 0.01);
      addPart(this._geoTie, this._matSunnGreen, 0, 1.16, 0.118);
      addPart(this._geoIdCard, this._matSunnGold, 0.095, 1.09, 0.118);
      // Backpack
      addPart(this._geoBackpack, backpackMat, 0, 1.08, -0.175);
      addPart(this._geoBackpackPocket, this._matDarkPants, 0, 0.99, -0.255);
    }

    // Arms (shoulder pivots at y = 1.26)
    const sleeveMat = isTeacher ? torsoMat : this._matWhiteShirt;
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.25, 1.26, 0);
    bodyPivot.add(leftArmPivot);
    addPart(this._geoUpperArm, sleeveMat, 0, -0.14, 0, leftArmPivot);
    addPart(this._geoForearm, isTeacher ? torsoMat : skinMat, 0, -0.37, 0, leftArmPivot);
    addPart(this._geoHand, skinMat, 0, -0.52, 0, leftArmPivot);

    // Held prop in left hand (Teacher: clipboard; half of Students: textbook)
    if (isTeacher) {
      const clip = addPart(this._geoClipboard, this._matClipboard, 0, -0.52, 0.09, leftArmPivot);
      clip.rotation.x = -0.35;
      const paper = addPart(this._geoClipboardPaper, this._matPaper, 0, -0.52, 0.108, leftArmPivot);
      paper.rotation.x = -0.35;
    } else if (id % 2 === 0) {
      const book = addPart(this._geoBook, bookMat, 0.02, -0.49, 0.08, leftArmPivot);
      book.rotation.x = -0.25;
    }

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.25, 1.26, 0);
    bodyPivot.add(rightArmPivot);
    addPart(this._geoUpperArm, sleeveMat, 0, -0.14, 0, rightArmPivot);
    addPart(this._geoForearm, isTeacher ? torsoMat : skinMat, 0, -0.37, 0, rightArmPivot);
    addPart(this._geoHand, skinMat, 0, -0.52, 0, rightArmPivot);

    // Head & facial details (pivot at y = 1.35)
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 1.35, 0);
    bodyPivot.add(headPivot);

    addPart(this._geoNeck, skinMat, 0, 0.03, 0, headPivot);
    addPart(this._geoHead, skinMat, 0, 0.19, 0, headPivot);
    // Eyes & eyebrows
    addPart(this._geoEye, this._matEye, -0.058, 0.20, 0.132, headPivot);
    addPart(this._geoEye, this._matEye, 0.058, 0.20, 0.132, headPivot);
    addPart(this._geoBrow, hairMat, -0.058, 0.242, 0.134, headPivot);
    addPart(this._geoBrow, hairMat, 0.058, 0.242, 0.134, headPivot);

    // Hair style
    addPart(this._geoHairCap, hairMat, 0, 0.31, -0.005, headPivot);
    if (isFemale) {
      addPart(this._geoHairBack, hairMat, 0, 0.18, -0.11, headPivot);
      if (isTeacher) {
        addPart(this._geoHairBun, hairMat, 0, 0.27, -0.18, headPivot);
      } else {
        addPart(this._geoPonytail, hairMat, 0, 0.14, -0.17, headPivot);
      }
    } else {
      addPart(this._geoHairBack, hairMat, 0, 0.23, -0.105, headPivot);
    }

    // Glasses on most teachers & a few students
    if ((isTeacher && id % 3 !== 2) || (!isTeacher && id % 5 === 0)) {
      addPart(this._geoGlassesFrame, this._matGlasses, -0.06, 0.20, 0.142, headPivot);
      addPart(this._geoGlassesFrame, this._matGlasses, 0.06, 0.20, 0.142, headPivot);
      addPart(this._geoGlassesBridge, this._matGlasses, 0, 0.205, 0.144, headPivot);
    }

    // Floating emote/speech bubble
    const bubble = this._createBubbleSprite();
    root.add(bubble.sprite);

    citizen.headPivot = headPivot;
    citizen.leftArmPivot = leftArmPivot;
    citizen.rightArmPivot = rightArmPivot;
    citizen.leftLegPivot = leftLegPivot;
    citizen.rightLegPivot = rightLegPivot;
    citizen.bubble = bubble;

    this.group.add(root);
    return citizen;
  }

  /**
   * Spawn teachers and students across real campus roads, building ground floors,
   * upper-floor corridors/rooms, and stairs (strictly avoiding empty GROUND land).
   */
  spawnAll({
    floorGrid = null,
    wallGrid = null,
    groundMeshes = [],
    avoidPoints = [],
    teacherCount = 12,
    studentCount = 44,
  } = {}) {
    if (this._citizens.length > 0) return;

    this._floorGrid = floorGrid;
    this._wallGrid = wallGrid;
    this._avoidZones = avoidPoints.map((p) => ({ x: p.x, z: p.z, rSq: 4.5 * 4.5 }));

    if (groundMeshes.length > 0) {
      const box = new THREE.Box3();
      for (const m of groundMeshes) box.expandByObject(m);
      if (!box.isEmpty()) {
        this._bounds = {
          minX: box.min.x + 2,
          maxX: box.max.x - 2,
          minZ: box.min.z + 2,
          maxZ: box.max.z - 2,
        };
      }
    }

    this._buildCampusWaypointPools();

    const total = teacherCount + studentCount;
    const spots = [];

    const tryPick = (pool, targetCount, minSep = 2.6) => {
      if (!pool || pool.length === 0) return;
      const shuffled = pool.slice().sort(() => Math.random() - 0.5);
      let added = 0;
      for (let i = 0; i < shuffled.length && added < targetCount && spots.length < total; i++) {
        const p = shuffled[i];
        let tooClose = false;
        for (let j = 0; j < spots.length; j++) {
          if (Math.abs(p.y - spots[j].y) < 1.5 && Math.hypot(p.x - spots[j].x, p.z - spots[j].z) < minSep) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
        spots.push(p);
        added++;
      }
    };

    const roadTarget = Math.round(total * 0.45);
    const groundTarget = Math.round(total * 0.30);
    const upperTarget = Math.round(total * 0.18);
    const stairTarget = Math.max(0, total - roadTarget - groundTarget - upperTarget);

    tryPick(this._roadSpots, roadTarget, 3.0);
    tryPick(this._groundFloorSpots, groundTarget, 2.5);
    tryPick(this._upperFloorSpots, upperTarget, 2.5);
    tryPick(this._stairSpots, stairTarget, 1.8);

    if (spots.length < total) tryPick(this._roadSpots, total - spots.length, 2.2);
    if (spots.length < total) tryPick(this._groundFloorSpots, total - spots.length, 2.0);
    if (spots.length < total) tryPick(this._upperFloorSpots, total - spots.length, 2.0);

    for (let i = 0; i < spots.length; i++) {
      const isTeacher = i < teacherCount;
      const role = isTeacher ? 'teacher' : 'student';
      const name = isTeacher
        ? TEACHER_NAMES[i % TEACHER_NAMES.length]
        : STUDENT_NAMES[(i - teacherCount) % STUDENT_NAMES.length];
      const sp = spots[i];
      const c = this._buildCitizenMesh(i, role, name, sp.x, sp.y, sp.z);
      c.zone = sp.zone || 'road';
      c.waypoint = this._pickNextWaypoint(c);
      this._citizens.push(c);
    }
  }

  setVisible(visible) {
    this.group.visible = Boolean(visible);
  }

  get count() {
    return this._citizens.length;
  }

  /**
   * Raycast a screen pointer click/double-click against campus citizens.
   * Returns `{ citizen, point, action }` or `null` if no citizen was hit.
   */
  handlePointerInteract(clientX, clientY, domElement, camera, { isNudge = false } = {}) {
    if (!this.group.visible || this._pickMeshes.length === 0 || !domElement) return null;

    const rect = domElement.getBoundingClientRect();
    this._pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this._raycaster.setFromCamera(this._pointerNDC, camera);
    const hits = this._raycaster.intersectObjects(this._pickMeshes, false);
    if (!hits || hits.length === 0) return null;

    const hit = hits[0];
    const citizen = hit.object?.userData?.citizen;
    if (!citizen) return null;

    // If already in a reaction (or explicit double-click), trigger a playful NUDGE!
    const shouldNudge =
      isNudge ||
      citizen.state === 'clicked' ||
      citizen.state === 'nudged';

    if (shouldNudge) {
      this._triggerNudge(citizen, camera.position);
      return { citizen, point: hit.point, action: 'nudged' };
    }

    this._triggerClick(citizen, camera.position);
    return { citizen, point: hit.point, action: 'clicked' };
  }

  /**
   * First-person center-screen interaction: greet (LMB) or nudge (RMB / repeat click)
   * whichever teacher or student the player is looking at within maxDist.
   */
  interactFromFpp(camera, { isNudge = false, maxDist = 7.5 } = {}) {
    if (!this.group.visible || this._pickMeshes.length === 0 || !camera) return null;
    this._pointerNDC.set(0, 0);
    this._raycaster.setFromCamera(this._pointerNDC, camera);
    this._raycaster.near = 0.2;
    this._raycaster.far = maxDist;

    const hits = this._raycaster.intersectObjects(this._pickMeshes, false);
    if (!hits || hits.length === 0) return null;

    const hit = hits[0];
    const citizen = hit.object?.userData?.citizen;
    if (!citizen) return null;

    const shouldNudge =
      isNudge ||
      citizen.state === 'clicked' ||
      citizen.state === 'nudged';

    if (shouldNudge) {
      this._triggerNudge(citizen, camera.position);
      return { citizen, point: hit.point, distance: hit.distance, action: 'nudged' };
    }

    this._triggerClick(citizen, camera.position);
    return { citizen, point: hit.point, distance: hit.distance, action: 'clicked' };
  }

  _triggerClick(citizen, cameraPos) {
    // Release any meeting partner cleanly
    if (citizen.meetPartner && citizen.meetPartner.meetPartner === citizen) {
      citizen.meetPartner.meetPartner = null;
      citizen.meetPartner.state = 'walk';
    }
    citizen.meetPartner = null;

    citizen.state = 'clicked';
    citizen.stateTimer = 0;
    citizen.stateDuration = 2.9;
    citizen.clickAnimType = (citizen.clickAnimType + 1) % 3;

    // Turn to face camera
    const dx = cameraPos.x - citizen.root.position.x;
    const dz = cameraPos.z - citizen.root.position.z;
    citizen.targetYaw = Math.atan2(dx, dz);

    const line =
      citizen.role === 'teacher'
        ? pickRandom(CLICK_LINES_TEACHER)
        : pickRandom(CLICK_LINES_STUDENT);
    this._setCitizenBubble(citizen, line, 2.9);
  }

  _triggerNudge(citizen, sourcePos) {
    if (citizen.meetPartner && citizen.meetPartner.meetPartner === citizen) {
      citizen.meetPartner.meetPartner = null;
      citizen.meetPartner.state = 'walk';
    }
    citizen.meetPartner = null;

    citizen.state = 'nudged';
    citizen.stateTimer = 0;
    citizen.stateDuration = 1.65;
    citizen.nudgeCount += 1;
    citizen.nudgeDecay = 5.0;

    // Push slightly away from camera / nudger
    const dx = citizen.root.position.x - sourcePos.x;
    const dz = citizen.root.position.z - sourcePos.z;
    const len = Math.hypot(dx, dz) || 1;
    citizen.nudgeDirX = dx / len;
    citizen.nudgeDirZ = dz / len;
    // Face back toward whoever nudged them
    citizen.targetYaw = Math.atan2(-dx, -dz);

    const lines = citizen.role === 'teacher' ? NUDGE_LINES_TEACHER : NUDGE_LINES_STUDENT;
    const line = citizen.nudgeCount >= 3 ? 'Whoa, dizzy! 😵‍💫' : pickRandom(lines);
    this._setCitizenBubble(citizen, line, 2.2);
  }

  _startMeeting(a, b) {
    a.state = 'meet';
    b.state = 'meet';
    a.meetPartner = b;
    b.meetPartner = a;
    const dur = 3.4 + Math.random() * 1.4;
    a.stateTimer = 0;
    b.stateTimer = 0;
    a.stateDuration = dur;
    b.stateDuration = dur;
    a.meetCooldown = 14 + Math.random() * 10;
    b.meetCooldown = 14 + Math.random() * 10;

    const dx = b.root.position.x - a.root.position.x;
    const dz = b.root.position.z - a.root.position.z;
    a.targetYaw = Math.atan2(dx, dz);
    b.targetYaw = Math.atan2(-dx, -dz);

    // Choose contextual dialogue pair
    let pair;
    if (a.role === 'teacher' && b.role === 'teacher') {
      pair = pickRandom(MEET_PAIRS.teacher_teacher);
      this._setCitizenBubble(a, pair[0], dur * 0.72);
      this._setCitizenBubble(b, pair[1], dur * 0.92);
    } else if (a.role === 'student' && b.role === 'teacher') {
      pair = pickRandom(MEET_PAIRS.student_teacher);
      this._setCitizenBubble(a, pair[0], dur * 0.72);
      this._setCitizenBubble(b, pair[1], dur * 0.92);
    } else if (a.role === 'teacher' && b.role === 'student') {
      pair = pickRandom(MEET_PAIRS.student_teacher);
      this._setCitizenBubble(b, pair[0], dur * 0.72);
      this._setCitizenBubble(a, pair[1], dur * 0.92);
    } else {
      pair = pickRandom(MEET_PAIRS.student_student);
      this._setCitizenBubble(a, pair[0], dur * 0.72);
      this._setCitizenBubble(b, pair[1], dur * 0.92);
    }
  }

  update(dt, elapsed, camera, { playerPos = null } = {}) {
    if (!this.group.visible || this._citizens.length === 0) return;

    const list = this._citizens;
    const count = list.length;

    // 1. Pairwise proximity check for meetings, accidental bumps & FPP player bumps
    for (let i = 0; i < count; i++) {
      const a = list[i];
      if (a.meetCooldown > 0) a.meetCooldown = Math.max(0, a.meetCooldown - dt);
      if (a.nudgeDecay > 0) {
        a.nudgeDecay -= dt;
        if (a.nudgeDecay <= 0) a.nudgeCount = 0;
      }

      // FPP player walks right into a citizen -> playful nudge reaction!
      if (playerPos && a.state !== 'nudged') {
        const pyDiff = Math.abs((playerPos.y - 1.55) - a.root.position.y);
        if (pyDiff < 1.35) {
          const pdx = a.root.position.x - playerPos.x;
          const pdz = a.root.position.z - playerPos.z;
          if (pdx * pdx + pdz * pdz < 1.05 * 1.05) {
            this._triggerNudge(a, playerPos);
            continue;
          }
        }
      }

      if (a.state !== 'walk') continue;

      for (let j = i + 1; j < count; j++) {
        const b = list[j];
        if (b.state !== 'walk') continue;
        // Same-floor check so upper-floor NPCs don't greet people through the floor
        if (Math.abs(b.root.position.y - a.root.position.y) > 1.25) continue;

        const dx = b.root.position.x - a.root.position.x;
        const dz = b.root.position.z - a.root.position.z;
        const distSq = dx * dx + dz * dz;

        // Close accidental bump when on cooldown -> quick nudge reaction!
        if (distSq < 0.72 * 0.72) {
          this._triggerNudge(a, b.root.position);
          this._triggerNudge(b, a.root.position);
          break;
        }

        // Friendly campus greeting when two citizens pass within ~2.3m
        if (distSq < 2.35 * 2.35 && a.meetCooldown <= 0 && b.meetCooldown <= 0) {
          if (Math.random() < 0.65) {
            this._startMeeting(a, b);
            break;
          } else {
            a.meetCooldown = 5.0;
            b.meetCooldown = 5.0;
          }
        }
      }
    }

    // 2. Per-citizen state machine + expressive skeletal animation
    for (let i = 0; i < count; i++) {
      const c = list[i];
      c.stateTimer += dt;

      // Bubble visibility & pop-in spring
      if (c.bubbleTimer > 0) {
        c.bubbleTimer -= dt;
        const age = c.bubbleDuration - c.bubbleTimer;
        const fadeIn = Math.min(1, age * 6.5);
        const fadeOut = Math.min(1, c.bubbleTimer * 3.0);
        const alpha = Math.max(0, Math.min(fadeIn, fadeOut));
        c.bubble.mat.opacity = alpha;
        // Scale slightly with camera distance so text stays readable from orbit
        const camDist = camera ? camera.position.distanceTo(c.root.position) : 35;
        const distScale = THREE.MathUtils.clamp(camDist / 28, 0.85, 2.3);
        const pop = 0.85 + 0.15 * Math.sin(Math.min(1, age * 5) * Math.PI * 0.5);
        c.bubble.sprite.scale.set(2.55 * distScale * pop, 0.56 * distScale * pop, 1);
        c.bubble.sprite.position.y = 2.25 + (distScale - 1) * 0.28 + Math.sin(elapsed * 3.2 + c.id) * 0.04;
        if (c.bubbleTimer <= 0) {
          c.bubble.sprite.visible = false;
          c.bubble.mat.opacity = 0;
        }
      }

      // Reset pose targets smoothly
      let bodyY = 0;
      let bodyPitch = 0;
      let bodyRoll = 0;
      let headYaw = 0;
      let headPitch = 0;
      let headRoll = 0;
      let lArmX = 0;
      let lArmZ = 0.08;
      let rArmX = 0;
      let rArmZ = -0.08;
      let lLegX = 0;
      let rLegX = 0;

      if (c.state === 'walk') {
        if (!c.waypoint) {
          c.waypoint = this._pickNextWaypoint(c);
        }

        if (c.waypoint) {
          const dx = c.waypoint.x - c.root.position.x;
          const dz = c.waypoint.z - c.root.position.z;
          const dist = Math.hypot(dx, dz);

          if (dist < 1.15) {
            c.zone = c.waypoint.zone || c.zone;
            c.waypoint = null;
            c.state = 'idle';
            c.stateTimer = 0;
            c.stateDuration = (c.zone === 'building' || c.zone === 'upper')
              ? 2.2 + Math.random() * 2.8
              : 1.0 + Math.random() * 1.8;
            if ((c.zone === 'building' || c.zone === 'upper') && Math.random() < 0.18 && c.bubbleTimer <= 0) {
              const roomLines = c.role === 'teacher'
                ? ['Checking attendance...', 'Preparing lecture! 📚', 'Office hours!']
                : ['Class starts soon!', 'Heading to next room!', 'Great lab session!'];
              this._setCitizenBubble(c, pickRandom(roomLines), 2.1);
            }
          } else {
            const dirX = dx / dist;
            const dirZ = dz / dist;
            c.targetYaw = Math.atan2(dirX, dirZ);

            const step = c.speed * dt;
            const nx = c.root.position.x + dirX * step;
            const nz = c.root.position.z + dirZ * step;

            const blocked =
              this._wallGrid?.isBlocked &&
              this._wallGrid.isBlocked(nx, c.root.position.y, nz, 0.58);
            const surf = !blocked
              ? this._floorGrid?.sampleSurface?.(nx, nz, c.root.position.y + 0.75)
              : null;

            // Strictly stay OFF empty dirt/grass land, fence posts, ledges & exposed roofs!
            const validStep =
              !blocked &&
              surf !== null &&
              !surf.isGround &&
              !this._isForbiddenSurface(surf.matName) &&
              Math.abs(surf.y - c.root.position.y) <= 0.65;

            if (validStep) {
              c.root.position.x = nx;
              c.root.position.z = nz;
              c.root.position.y = THREE.MathUtils.lerp(c.root.position.y, surf.y, Math.min(1, dt * 10));
              c.stuckTimer = 0;
            } else {
              c.stuckTimer += dt;
              if (c.stuckTimer > 0.25) {
                c.waypoint = this._pickNextWaypoint(c);
                c.stuckTimer = 0;
              }
            }
          }
        }

        // Natural stride animation
        c.walkCycle += dt * (c.speed * 4.9);
        const s = Math.sin(c.walkCycle);
        lLegX = s * 0.56;
        rLegX = -s * 0.56;
        lArmX = c.role === 'teacher' ? -0.35 + s * 0.12 : -s * 0.46;
        rArmX = s * 0.48;
        bodyY = Math.abs(Math.cos(c.walkCycle)) * 0.045;
        bodyRoll = Math.sin(c.walkCycle) * 0.03;
        headYaw = Math.sin(elapsed * 0.7 + c.id * 1.9) * 0.16;
      } else if (c.state === 'idle') {
        // Subtle breathing & looking around
        bodyY = Math.sin(elapsed * 2.2 + c.id) * 0.012;
        headYaw = Math.sin(elapsed * 1.15 + c.id * 2.3) * 0.36;
        headPitch = Math.sin(elapsed * 0.9 + c.id) * 0.07;
        lArmX = c.role === 'teacher' ? -0.52 : -0.06;
        if (c.stateTimer >= c.stateDuration) {
          c.state = 'walk';
          c.stateTimer = 0;
          c.waypoint = this._pickNextWaypoint(c);
        }
      } else if (c.state === 'meet') {
        const t = c.stateTimer;
        // First 1.2s: enthusiastic wave / polite nod; then animated chatting gestures
        if (t < 1.25) {
          if (c.role === 'student' && c.meetPartner?.role === 'teacher') {
            // Polite slight bow + gentle wave
            bodyPitch = Math.sin((t / 1.25) * Math.PI) * 0.22;
            headPitch = Math.sin((t / 1.25) * Math.PI) * 0.2;
            rArmX = -2.25;
            rArmZ = -0.35 + Math.sin(t * 14) * 0.25;
          } else {
            // Warm greeting wave
            rArmX = -2.45;
            rArmZ = -0.35 + Math.sin(t * 13) * 0.32;
            headRoll = Math.sin(t * 6.5) * 0.12;
            bodyY = Math.abs(Math.sin(t * 6.5)) * 0.04;
          }
        } else {
          // Conversational hand gestures & nodding
          rArmX = -0.75 + Math.sin(t * 6.5 + c.id) * 0.28;
          rArmZ = -0.22 + Math.cos(t * 5.2) * 0.15;
          lArmX = -0.55 + Math.cos(t * 5.8 + c.id) * 0.2;
          headPitch = Math.sin(t * 5.2 + c.id) * 0.14;
          bodyY = Math.abs(Math.sin(t * 3.1)) * 0.02;
        }

        if (c.stateTimer >= c.stateDuration || !c.meetPartner) {
          c.meetPartner = null;
          c.state = 'walk';
          c.stateTimer = 0;
          c.waypoint = this._findWaypointNear(c.root.position.x, c.root.position.z, 12, 32);
        }
      } else if (c.state === 'clicked') {
        const t = c.stateTimer;
        if (c.clickAnimType === 0) {
          // Cheerful high wave + happy bounce
          rArmX = -2.65;
          rArmZ = -0.35 + Math.sin(t * 14) * 0.38;
          lArmZ = 0.22;
          bodyY = Math.abs(Math.sin(t * 7.5)) * 0.09;
          headRoll = Math.sin(t * 7.5) * 0.15;
        } else if (c.clickAnimType === 1) {
          // Excited double-hand wave + little hop
          const hop = t < 0.55 ? Math.sin((t / 0.55) * Math.PI) * 0.28 : 0;
          bodyY = hop + Math.abs(Math.sin(t * 8)) * 0.04;
          rArmX = -2.55;
          rArmZ = -0.4 + Math.sin(t * 15) * 0.32;
          lArmX = -2.55;
          lArmZ = 0.4 - Math.sin(t * 15) * 0.32;
          headPitch = -0.1;
        } else {
          // Warm bow / friendly nod + salute wave
          const bow = t < 0.9 ? Math.sin((t / 0.9) * Math.PI) * 0.28 : 0;
          bodyPitch = bow;
          headPitch = bow * 0.6;
          rArmX = -2.2;
          rArmZ = -0.3 + Math.sin(t * 11) * 0.24;
        }

        if (c.stateTimer >= c.stateDuration) {
          c.state = 'walk';
          c.stateTimer = 0;
        }
      } else if (c.state === 'nudged') {
        const t = c.stateTimer;
        const p = Math.min(1, t / c.stateDuration);

        // Surprised startle hop & slight stumble-back during first 0.38s
        if (t < 0.38) {
          const hopPhase = t / 0.38;
          bodyY = Math.sin(hopPhase * Math.PI) * 0.34;
          const pushStep = (1 - hopPhase) * 2.1 * dt;
          const nx = c.root.position.x + c.nudgeDirX * pushStep;
          const nz = c.root.position.z + c.nudgeDirZ * pushStep;
          const blocked =
            this._wallGrid?.isBlocked &&
            this._wallGrid.isBlocked(nx, c.root.position.y, nz, 0.72);
          if (!blocked) {
            c.root.position.x = nx;
            c.root.position.z = nz;
          }
        }

        // Lean back, fling arms out in surprise, shake head
        const shock = Math.sin(Math.min(1, p * 1.4) * Math.PI);
        bodyPitch = -0.26 * shock;
        rArmX = -1.65 * shock;
        rArmZ = -0.95 * shock;
        lArmX = -1.65 * shock;
        lArmZ = 0.95 * shock;
        headYaw = Math.sin(t * 20) * 0.38 * (1 - p);
        headRoll = Math.sin(t * 16) * 0.16 * (1 - p);
        lLegX = -0.22 * shock;
        rLegX = 0.26 * shock;

        if (c.stateTimer >= c.stateDuration) {
          c.state = 'walk';
          c.stateTimer = 0;
          c.waypoint = this._findWaypointNear(c.root.position.x, c.root.position.z, 10, 28);
        }
      }

      // Smoothly interpolate transforms for fluid, expressive motion
      const k = Math.min(1, dt * 13);
      c.root.rotation.y = lerpAngle(c.root.rotation.y, c.targetYaw, dt * 7.5);
      c.bodyPivot.position.y = THREE.MathUtils.lerp(c.bodyPivot.position.y, bodyY, k);
      c.bodyPivot.rotation.x = THREE.MathUtils.lerp(c.bodyPivot.rotation.x, bodyPitch, k);
      c.bodyPivot.rotation.z = THREE.MathUtils.lerp(c.bodyPivot.rotation.z, bodyRoll, k);

      c.headPivot.rotation.y = THREE.MathUtils.lerp(c.headPivot.rotation.y, headYaw, k);
      c.headPivot.rotation.x = THREE.MathUtils.lerp(c.headPivot.rotation.x, headPitch, k);
      c.headPivot.rotation.z = THREE.MathUtils.lerp(c.headPivot.rotation.z, headRoll, k);

      c.leftArmPivot.rotation.x = THREE.MathUtils.lerp(c.leftArmPivot.rotation.x, lArmX, k);
      c.leftArmPivot.rotation.z = THREE.MathUtils.lerp(c.leftArmPivot.rotation.z, lArmZ, k);
      c.rightArmPivot.rotation.x = THREE.MathUtils.lerp(c.rightArmPivot.rotation.x, rArmX, k);
      c.rightArmPivot.rotation.z = THREE.MathUtils.lerp(c.rightArmPivot.rotation.z, rArmZ, k);

      c.leftLegPivot.rotation.x = THREE.MathUtils.lerp(c.leftLegPivot.rotation.x, lLegX, k);
      c.rightLegPivot.rotation.x = THREE.MathUtils.lerp(c.rightLegPivot.rotation.x, rLegX, k);
    }
  }

  dispose() {
    for (const g of this._geos) g.dispose();
    for (const m of this._mats) m.dispose();
    for (const t of this._textures) t.dispose();
    this._geos.length = 0;
    this._mats.length = 0;
    this._textures.length = 0;
    this._citizens.length = 0;
    this._pickMeshes.length = 0;
  }
}
