// NarraForest.js
import * as THREE from 'three';

// Your exact saved settings
export const NARRA_PRESET = {
  trunkHeight: 4.3,
  canopySpread: 0.88,
  gnarliness: 0.15,
  foliageDensity: 0.65,
  windStrength: 0.85,
  gustTurbulence: 0.60,
  seed: 4217,
  // Game-ready LOD budget (minimal close-up overdraw, lush silhouette)
  maxDepth: 3,
  trunkSegs: 6,
  branchSegs: 4,
  twigSegs: 3,
  baseTuftsPerTip: 3,
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- 1. Procedural Bark Texture ---
function createBarkTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const rng = mulberry32(901);

  ctx.fillStyle = '#8c6d53';
  ctx.fillRect(0, 0, 256, 512);

  for (let i = 0; i < 420; i++) {
    const x = rng() * 256;
    const y = rng() * 512;
    const w = 2 + rng() * 8;
    const h = 30 + rng() * 110;
    const shade = Math.floor(115 + rng() * 65);
    ctx.fillStyle = `rgb(${shade + 26}, ${shade + 8}, ${shade - 14})`;
    ctx.fillRect(x, y, w, h);
  }
  for (let i = 0; i < 160; i++) {
    ctx.strokeStyle = `rgba(48, 34, 22, ${0.22 + rng() * 0.30})`;
    ctx.lineWidth = 1 + rng() * 2.5;
    ctx.beginPath();
    const x = rng() * 256;
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (rng() - 0.5) * 14, 170, x + (rng() - 0.5) * 14, 340, x, 512);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// --- 2. Procedural 256x256 Pinnate Narra Leaf Texture (game-ready cache footprint) ---
function createNarraLeafTexture() {
  const size = 512;
  const outSize = 256;
  const canvas = document.createElement('canvas');
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext('2d');
  ctx.scale(outSize / size, outSize / size);
  const rng = mulberry32(31415);

  ctx.clearRect(0, 0, size, size);

  const drawLeaflet = (x, y, angle, len, wid, hueShift, lightShift) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    const grad = ctx.createLinearGradient(0, 0, len, 0);
    const h = 98 + hueShift;
    const lBase = 26 + lightShift;
    grad.addColorStop(0, `hsl(${h}, 42%, ${lBase}%)`);
    grad.addColorStop(0.55, `hsl(${h + 3}, 45%, ${lBase + 7}%)`);
    grad.addColorStop(1, `hsl(${h + 6}, 40%, ${lBase + 11}%)`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len * 0.42, -wid, len, 0);
    ctx.quadraticCurveTo(len * 0.42, wid, 0, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle midrib vein
    ctx.strokeStyle = `hsla(${h + 8}, 36%, ${lBase + 16}%, 0.45)`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(2, 0);
    ctx.lineTo(len * 0.85, 0);
    ctx.stroke();

    ctx.restore();
  };

  // Draw 7 radiating pinnate compound stems (tighter framing, less transparent padding)
  const stems = 7;
  for (let s = 0; s < stems; s++) {
    const baseAngle = -Math.PI * 0.88 + (s / (stems - 1)) * Math.PI * 0.76 + (rng() - 0.5) * 0.14;
    const stemLen = 168 + rng() * 72;
    const sx = size * 0.5 + (rng() - 0.5) * 24;
    const sy = size * 0.60 + (rng() - 0.5) * 22;

    // Woody rachis stem
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(baseAngle);
    ctx.strokeStyle = '#5c4d35';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(stemLen * 0.5, (rng() - 0.5) * 14, stemLen, 0);
    ctx.stroke();

    // Paired glossy leaflets along stem
    const pairs = 5;
    for (let p = 1; p <= pairs; p++) {
      const t = p / (pairs + 0.5);
      const px = stemLen * t;
      const lLen = (38 + rng() * 14) * (1.0 - Math.abs(t - 0.5) * 0.32);
      const lWid = lLen * 0.38;
      const hue = (rng() - 0.5) * 10;
      const lit = (rng() - 0.5) * 7;

      drawLeaflet(px, 0, -0.78 + (rng() - 0.5) * 0.18, lLen, lWid, hue, lit);
      drawLeaflet(px, 0, 0.78 + (rng() - 0.5) * 0.18, lLen, lWid, hue, lit);
    }
    // Terminal leaflet
    drawLeaflet(stemLen, 0, (rng() - 0.5) * 0.15, 40, 14, (rng() - 0.5) * 8, 3);
    ctx.restore();
  }

  // Interior fill leaflets for lush density
  for (let i = 0; i < 28; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = rng() * 105;
    drawLeaflet(
      size * 0.5 + Math.cos(ang) * rad,
      size * 0.5 + Math.sin(ang) * rad,
      rng() * Math.PI * 2,
      30 + rng() * 16,
      12 + rng() * 5,
      (rng() - 0.5) * 12,
      -4 + rng() * 8
    );
  }

  // Edge dilation: fill transparent pixel RGB with leafy green so mipmaps never get dark halos
  const imgData = ctx.getImageData(0, 0, outSize, outSize);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 8) {
      d[i] = 62;
      d[i + 1] = 94;
      d[i + 2] = 44;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 1;
  return tex;
}

// --- 3. 3-Card Volumetric Leaf Cluster (full silhouette from side AND straight above) ---
function createLeafTuftGeometry() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const cards = [
    { rotY: 0, tiltX: 0.34, offsetY: 0.0 },
    { rotY: Math.PI / 2, tiltX: -0.32, offsetY: 0.04 },
    { rotY: Math.PI / 4, tiltX: -Math.PI * 0.44, offsetY: 0.14 }, // Horizontal crown cap for dense top-down canopy
  ];

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  let vertOffset = 0;
  for (const c of cards) {
    e.set(c.tiltX, c.rotY, 0, 'YXZ');
    q.setFromEuler(e);
    m.makeRotationFromQuaternion(q);

    // 1x1 quad per card (4 verts, 2 tris -> 6 tris/tuft instead of 24) for high FPS
    for (let iy = 0; iy <= 1; iy++) {
      for (let ix = 0; ix <= 1; ix++) {
        const ux = ix;
        const uy = iy;
        const px = (ux - 0.5) * 1.98;
        const py = (uy - 0.5) * 1.98;
        const pz = -(px * px + py * py) * 0.14;

        v.set(px, py + c.offsetY, pz).applyMatrix4(m);
        n.set(0, 0.35, 1).normalize().applyQuaternion(q);

        positions.push(v.x, v.y, v.z);
        normals.push(n.x, n.y, n.z);
        uvs.push(ux, uy);
      }
    }

    indices.push(
      vertOffset + 0, vertOffset + 1, vertOffset + 3,
      vertOffset + 0, vertOffset + 3, vertOffset + 2
    );
    vertOffset += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// --- 4. Procedural Narra Wood + Foliage Point Data ---
function buildNarraBaseData(cfg) {
  const rng = mulberry32(cfg.seed);
  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  const leafPoints = [];

  const tmpDir = new THREE.Vector3();
  const tmpAxis = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpP = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  function addBranch(origin, dir, length, radiusStart, radiusEnd, depth) {
    const radialSegs = depth === 0 ? cfg.trunkSegs : depth === 1 ? cfg.branchSegs : cfg.twigSegs;
    const heightSegs = depth === 0 ? 7 : depth === 1 ? 5 : 3;

    // Parallel Transport (Bishop) frame — zero gimbal twisting
    const T = dir.clone().normalize();
    const ref = Math.abs(T.x) < 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const B1 = new THREE.Vector3().crossVectors(T, ref).normalize();
    const B2 = new THREE.Vector3().crossVectors(T, B1).normalize();

    const baseIndex = positions.length / 3;
    const curPos = origin.clone();
    const prevT = T.clone();
    const ringCenters = [];

    for (let s = 0; s <= heightSegs; s++) {
      const t = s / heightSegs;
      if (s > 0) {
        // Organic bend + Narra arching droop on outer limbs
        const twist = cfg.gnarliness * (depth === 0 ? 0.35 : 0.75);
        T.x += (rng() - 0.5) * twist;
        T.z += (rng() - 0.5) * twist;
        if (depth >= 2) T.y -= 0.08 * t; // subtle Narra canopy arch
        T.normalize();

        tmpQuat.setFromUnitVectors(prevT, T);
        B1.applyQuaternion(tmpQuat).normalize();
        B2.crossVectors(T, B1).normalize();
        prevT.copy(T);

        curPos.addScaledVector(T, length / heightSegs);
      }

      ringCenters.push({ pos: curPos.clone(), dir: T.clone(), radius: THREE.MathUtils.lerp(radiusStart, radiusEnd, t) });

      const rBase = THREE.MathUtils.lerp(radiusStart, radiusEnd, t);
      const ao = THREE.MathUtils.lerp(depth === 0 ? 0.68 : 0.78, 1.0, t);

      for (let i = 0; i <= radialSegs; i++) {
        const u = i / radialSegs;
        const theta = u * Math.PI * 2;
        const cs = Math.cos(theta);
        const sn = Math.sin(theta);

        let r = rBase;
        // Flared tropical buttress roots at trunk base
        if (depth === 0 && t < 0.30) {
          const flare = Math.pow(1.0 - t / 0.30, 2.2);
          r *= 1.0 + flare * (0.45 + 0.28 * Math.cos(theta * 5.0));
        }

        tmpN.set(0, 0, 0).addScaledVector(B1, cs).addScaledVector(B2, sn).normalize();
        tmpP.copy(curPos).addScaledVector(tmpN, r);

        positions.push(tmpP.x, tmpP.y, tmpP.z);
        normals.push(tmpN.x, tmpN.y, tmpN.z);
        uvs.push(u * 2.0, t * (length * 0.8));
        colors.push(ao, ao * 0.96, ao * 0.92);
      }
    }

    // Outward CCW winding (fixes backface clipping)
    const stride = radialSegs + 1;
    for (let s = 0; s < heightSegs; s++) {
      for (let i = 0; i < radialSegs; i++) {
        const a = baseIndex + s * stride + i;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }

    // Spawn child branches
    if (depth < cfg.maxDepth) {
      const childCount = depth === 0 ? 5 : depth === 1 ? 4 : 3;
      for (let k = 0; k < childCount; k++) {
        const spawnT = depth === 0 ? 0.58 + (k / childCount) * 0.42 : 0.45 + (k / childCount) * 0.55;
        const ringIdx = Math.min(heightSegs, Math.max(1, Math.round(spawnT * heightSegs)));
        const anchor = ringCenters[ringIdx];

        const azim = (k / childCount) * Math.PI * 2 + rng() * 0.9;
        const spreadAngle = (0.48 + rng() * 0.38) * cfg.canopySpread;

        tmpAxis.set(Math.cos(azim), 0, Math.sin(azim)).normalize();
        tmpDir.copy(anchor.dir).lerp(tmpAxis, Math.min(0.85, spreadAngle)).normalize();
        tmpDir.y = Math.max(tmpDir.y, depth >= 2 ? 0.08 : 0.32);
        tmpDir.normalize();

        // Seat collar slightly inside parent & clamp radius <= 82% of parent
        const childOrigin = anchor.pos.clone().addScaledVector(tmpDir, -anchor.radius * 0.25);
        const childRadStart = Math.min(anchor.radius * 0.78, radiusEnd * 1.15);
        const childRadEnd = Math.max(0.025, childRadStart * 0.52);
        const childLen = length * (depth === 0 ? 0.68 : 0.72) * (0.85 + rng() * 0.3);

        addBranch(childOrigin, tmpDir, childLen, childRadStart, childRadEnd, depth + 1);
      }
    }

    // Add foliage tufts near terminal & sub-terminal twigs
    if (depth >= cfg.maxDepth - 1) {
      const tuftCount = Math.max(2, Math.round(cfg.baseTuftsPerTip * cfg.foliageDensity * (depth === cfg.maxDepth ? 1.0 : 0.55)));
      const tip = ringCenters[ringCenters.length - 1].pos;

      for (let i = 0; i < tuftCount; i++) {
        const jitter = depth === cfg.maxDepth ? 1.15 : 0.85;
        const lp = tip.clone().add(
          new THREE.Vector3(
            (rng() - 0.5) * jitter * 1.8 * cfg.canopySpread,
            (rng() - 0.35) * jitter * 1.1,
            (rng() - 0.5) * jitter * 1.8 * cfg.canopySpread
          )
        );
        const q = new THREE.Quaternion().setFromEuler(
          new THREE.Euler((rng() - 0.5) * 1.1, rng() * Math.PI * 2, (rng() - 0.5) * 1.1)
        );
        const scale = (0.78 + rng() * 0.60) * (depth === cfg.maxDepth ? 1.05 : 1.20);
        leafPoints.push({ pos: lp, quat: q, scale });
      }
    }
  }

  // Sink trunk base -0.22m so sloped terrain never exposes floating roots
  const trunkOrigin = new THREE.Vector3(0, -0.22, 0);
  const trunkDir = new THREE.Vector3((rng() - 0.5) * 0.05, 1, (rng() - 0.5) * 0.05).normalize();
  addBranch(trunkOrigin, trunkDir, cfg.trunkHeight + 0.22, 0.36, 0.20, 0);

  const woodGeo = new THREE.BufferGeometry();
  woodGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  woodGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  woodGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  woodGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  woodGeo.setIndex(indices);

  // Compute canopy centroid for soft volumetric canopy-wide normals & 3D AO
  const centroid = new THREE.Vector3();
  for (const lp of leafPoints) centroid.add(lp.pos);
  if (leafPoints.length > 0) centroid.divideScalar(leafPoints.length);
  centroid.y -= 0.55; // push centroid slightly lower for sunny top / shaded underside

  let maxDist = 1.0;
  for (const lp of leafPoints) {
    maxDist = Math.max(maxDist, lp.pos.distanceTo(centroid));
  }

  for (const lp of leafPoints) {
    const out = lp.pos.clone().sub(centroid);
    const distNorm = Math.min(1.0, out.length() / maxDist);
    lp.canopyNormal = out.normalize();

    // Soft natural canopy AO: deep shaded core, warm sunlit outer crown
    const heightBias = THREE.MathUtils.clamp((lp.pos.y - centroid.y) / maxDist, -0.5, 1.0);
    const ao = THREE.MathUtils.clamp(0.46 + distNorm * 0.42 + heightBias * 0.24, 0.38, 1.08);
    const warm = 0.96 + rng() * 0.12;
    lp.color = new THREE.Color(ao * warm, ao * (1.02 + rng() * 0.06), ao * 0.88);
  }

  return { woodGeo, leafPoints };
}

// --- 5. GPU Wind & Backlit Foliage Shader Patch ---
function patchTreeMaterial(material, windUniforms, isFoliage) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.uniforms.uTurbulence = windUniforms.uTurbulence;
    shader.uniforms.uAmbientTint = windUniforms.uAmbientTint;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `
      #include <common>
      uniform float uTime;
      uniform float uWindStrength;
      uniform float uTurbulence;
      ${isFoliage ? `
        attribute vec3 aCanopyNormal;
        attribute vec3 aTreeBase;
        attribute float aFlutterPhase;
        varying float vCanopyUp;
      ` : ''}
      `
    );

    if (isFoliage) {
      // Blend card normal toward outward canopy normal to eliminate plastic/cardboard seams
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `
        #include <beginnormal_vertex>
        objectNormal = normalize(mix(objectNormal, aCanopyNormal, 0.70));
        vCanopyUp = clamp(aCanopyNormal.y * 0.5 + 0.5, 0.0, 1.0);
        `
      );
    }

    // Shared world-space wind displacement + camera-proximity shrink (eliminates close-up overdraw)
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      vec3 localPos = transformed;
      ${isFoliage ? 'float camScale = 1.0;' : ''}
      #ifdef USE_INSTANCING
        ${isFoliage ? `
          vec3 tuftCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float camDist = distance(tuftCenter, cameraPosition);
          // Smoothly shrink leaf clusters as the camera zooms close or flies through them.
          // Below 2.8m cards collapse to zero-area triangles (0 pixel overdraw on GPU).
          camScale = smoothstep(2.8, 9.5, camDist);
          localPos *= camScale;
        ` : ''}
        vec4 mvPosition = instanceMatrix * vec4(localPos, 1.0);
        vec3 treeBase = ${isFoliage ? 'aTreeBase' : 'instanceMatrix[3].xyz'};
      #else
        vec4 mvPosition = vec4(localPos, 1.0);
        vec3 treeBase = vec3(0.0);
      #endif

      float hNorm = clamp(max(mvPosition.y - treeBase.y, 0.0) / 6.0, 0.0, 1.8);
      float swayWeight = pow(hNorm, 1.55) * uWindStrength;
      float treePhase = treeBase.x * 0.37 + treeBase.z * 0.29;
      float gust = 0.65 + 0.35 * sin(uTime * (0.7 + uTurbulence) + treePhase * 0.5);

      mvPosition.x += sin(uTime * 1.45 + treePhase) * 0.28 * swayWeight * gust;
      mvPosition.z += cos(uTime * 1.15 + treePhase * 1.3) * 0.18 * swayWeight * gust;

      ${isFoliage ? `
        float flutter = sin(uTime * (3.6 + uTurbulence * 2.5) + aFlutterPhase) * 0.045 * uWindStrength * (0.4 + hNorm);
        mvPosition.x += flutter * camScale;
        mvPosition.y += cos(uTime * 4.2 + aFlutterPhase) * 0.025 * uWindStrength * camScale;
      ` : ''}

      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;
      `
    );

    if (isFoliage) {
      // Soft backlit warm subsurface translucency + smooth screen-door dither fade
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `
        #include <common>
        varying float vCamDist;
        `
      );
      shader.vertexShader = shader.vertexShader.replace(
        'camScale = smoothstep(2.8, 9.5, camDist);',
        `
        vCamDist = camDist;
        camScale = smoothstep(1.8, 5.5, camDist);
        `
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `
        #include <common>
        uniform float uAmbientTint;
        varying float vCanopyUp;
        varying float vCamDist;

        // Fast Interleaved Gradient Noise (screen-door dither, no sin() needed)
        float ignDither(vec2 pos) {
          return fract(52.9829189 * fract(dot(pos, vec2(0.06711056, 0.00583715))));
        }
        `
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphatest_fragment>',
        `
        #include <alphatest_fragment>
        // Smooth dither fade when walking right under/through leaf cards (< 3.8m)
        if (vCamDist < 3.8) {
          float nearFade = smoothstep(1.6, 3.8, vCamDist);
          if (ignDither(gl_FragCoord.xy) > nearFade) discard;
        }
        `
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `
        vec3 sssTint = vec3(0.18, 0.24, 0.05) * (0.35 + 0.65 * vCanopyUp);
        gl_FragColor.rgb += sssTint * 0.28 * uAmbientTint;
        #include <dithering_fragment>
        `
      );
    }
  };
}

// --- 6. Main Spawner: Reads Blender Markers from Your GLB ---
export function spawnNarraTreesFromGLB(glbScene, options = {}) {
  const cfg = { ...NARRA_PRESET, ...options };
  const prefix = options.prefix || 'Tree_Narra';
  const removePlaceholders = options.removePlaceholders !== false;

  // IMPORTANT: Update world matrices so nested objects in Blender Collections return true world positions
  glbScene.updateMatrixWorld(true);

  const placements = [];
  const toHide = [];
  const wPos = new THREE.Vector3();
  const wQuat = new THREE.Quaternion();
  const wScale = new THREE.Vector3();
  const wEuler = new THREE.Euler();

  let matchIdx = 0;
  glbScene.traverse((obj) => {
    if (!obj.name) return;
    obj.getWorldPosition(wPos);
    obj.getWorldScale(wScale);
    obj.getWorldQuaternion(wQuat);

    const isNamedTree = obj.name.startsWith(prefix) || obj.name.startsWith('Tree_Narra');
    const isValidEmpty =
      /^Empty\.?\d+$/.test(obj.name) &&
      obj.name !== 'Empty.001' &&
      obj.name !== 'Empty001' &&
      obj.name !== 'Empty.002' &&
      obj.name !== 'Empty002' &&
      Math.abs(wPos.y) < 5.0 &&
      Math.max(wScale.x, wScale.y, wScale.z) < 3.0;

    if (isNamedTree || isValidEmpty) {
      // Keep trees vertically upright on slopes, preserving only Y rotation from Blender
      wEuler.setFromQuaternion(wQuat, 'YXZ');
      let yaw = wEuler.y;
      if (Math.abs(yaw) < 1e-3) {
        yaw = mulberry32((cfg.seed + matchIdx * 1337) >>> 0)() * Math.PI * 2;
      }
      const uprightQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
      const uniformScale = THREE.MathUtils.clamp(wScale.y, 0.5, 2.0);

      placements.push({
        position: wPos.clone(),
        quaternion: uprightQuat,
        scale: uniformScale,
      });

      matchIdx++;
      if (removePlaceholders) toHide.push(obj);
    }
  });

  // Hide Blender placeholder proxies
  for (const obj of toHide) obj.visible = false;

  const group = new THREE.Group();
  group.name = 'NarraForest_Instanced';

    if (placements.length === 0) {
    console.warn(`[NarraForest] No matching Tree_Narra or valid Empty.* markers found in GLB.`);
    return {
      group,
      count: 0,
      treeCount: 0,
      update: () => {},
      setWind: () => {},
      setAmbientTint: () => {},
      setFoliageAmount: () => {},
      getFoliageAmount: () => 1.0,
      dispose: () => {},
    };
  }

  const { woodGeo, leafPoints } = buildNarraBaseData(cfg);
  const baseTuftGeo = createLeafTuftGeometry();
  woodGeo.computeBoundingBox();
  woodGeo.computeBoundingSphere();
  baseTuftGeo.computeBoundingBox();
  baseTuftGeo.computeBoundingSphere();

  const barkTex = createBarkTexture();
  const leafTex = createNarraLeafTexture();

  const windUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: cfg.windStrength },
    uTurbulence: { value: cfg.gustTurbulence },
    uAmbientTint: { value: 1.0 },
  };

  // PBR wood shader receives scene.environment PMREM sky bounce so shaded bark stays warm brown
  const woodMat = new THREE.MeshStandardMaterial({
    map: barkTex,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 1.35,
  });
  patchTreeMaterial(woodMat, windUniforms, false);

  // Game-ready Lambert foliage shader (no heavy PBR/PMREM lookups during close-up overdraw)
  const leafMat = new THREE.MeshLambertMaterial({
    map: leafTex,
    alphaTest: 0.48,
    side: THREE.DoubleSide,
  });
  patchTreeMaterial(leafMat, windUniforms, true);

  // Group placements spatially into a 4x4 XZ sector grid for accurate frustum & shadow culling
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < placements.length; i++) {
    const pos = placements[i].position;
    if (pos.x < minX) minX = pos.x;
    if (pos.x > maxX) maxX = pos.x;
    if (pos.z < minZ) minZ = pos.z;
    if (pos.z > maxZ) maxZ = pos.z;
  }

  const gridCols = 6;
  const gridRows = 6;
  const spanX = Math.max(1e-3, maxX - minX);
  const spanZ = Math.max(1e-3, maxZ - minZ);
  const sectorBuckets = Array.from({ length: gridCols * gridRows }, () => []);

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const cx = Math.min(gridCols - 1, Math.max(0, Math.floor(((p.position.x - minX) / spanX) * gridCols)));
    const cz = Math.min(gridRows - 1, Math.max(0, Math.floor(((p.position.z - minZ) / spanZ) * gridRows)));
    sectorBuckets[cz * gridCols + cx].push({ placement: p, globalIdx: i });
  }

  const treeMat = new THREE.Matrix4();
  const leafLocalMats = new Array(leafPoints.length);
  const localCanopyNormals = new Array(leafPoints.length);
  const scaleVec = new THREE.Vector3();
  const invLeafQuat = new THREE.Quaternion();

  for (let l = 0; l < leafPoints.length; l++) {
    const lp = leafPoints[l];
    const m = new THREE.Matrix4();
    scaleVec.setScalar(lp.scale);
    m.compose(lp.pos, lp.quat, scaleVec);
    leafLocalMats[l] = m;

    invLeafQuat.copy(lp.quat).invert();
    localCanopyNormals[l] = lp.canopyNormal.clone().applyQuaternion(invLeafQuat).normalize();
  }

  const combinedMat = new THREE.Matrix4();
  const sectors = [];

  for (let s = 0; s < sectorBuckets.length; s++) {
    const bucket = sectorBuckets[s];
    if (bucket.length === 0) continue;

    const sectorTreeCount = bucket.length;
    const sectorTotalTufts = sectorTreeCount * leafPoints.length;

    // Sector wood geometry (shares woodGeo vertex/index buffers, holds own world-space bounds)
    const sectorWoodGeo = new THREE.BufferGeometry();
    sectorWoodGeo.setAttribute('position', woodGeo.getAttribute('position'));
    sectorWoodGeo.setAttribute('normal', woodGeo.getAttribute('normal'));
    sectorWoodGeo.setAttribute('uv', woodGeo.getAttribute('uv'));
    sectorWoodGeo.setAttribute('color', woodGeo.getAttribute('color'));
    sectorWoodGeo.setIndex(woodGeo.getIndex());
    sectorWoodGeo.boundingBox = woodGeo.boundingBox.clone();
    sectorWoodGeo.boundingSphere = woodGeo.boundingSphere.clone();

    const woodMesh = new THREE.InstancedMesh(sectorWoodGeo, woodMat, sectorTreeCount);
    woodMesh.name = 'Narra Tree';
    woodMesh.castShadow = true;
    woodMesh.receiveShadow = true;
    woodMesh.frustumCulled = true;

    // Sector foliage geometry (shares baseTuftGeo buffers, holds per-sector instanced attributes)
    const sectorTuftGeo = new THREE.BufferGeometry();
    sectorTuftGeo.setAttribute('position', baseTuftGeo.getAttribute('position'));
    sectorTuftGeo.setAttribute('normal', baseTuftGeo.getAttribute('normal'));
    sectorTuftGeo.setAttribute('uv', baseTuftGeo.getAttribute('uv'));
    sectorTuftGeo.setIndex(baseTuftGeo.getIndex());
    sectorTuftGeo.boundingBox = baseTuftGeo.boundingBox.clone();
    sectorTuftGeo.boundingSphere = baseTuftGeo.boundingSphere.clone();

    const foliageMesh = new THREE.InstancedMesh(sectorTuftGeo, leafMat, sectorTotalTufts);
    foliageMesh.name = 'Narra Tree Canopy';
    // Static shadow map (shadowMap.autoUpdate = false) bakes crisp dappled canopy shadows once at 0 ms/frame!
    foliageMesh.castShadow = true;
    foliageMesh.receiveShadow = false;
    foliageMesh.frustumCulled = true;

    const canopyNormals = new Float32Array(sectorTotalTufts * 3);
    const treeBases = new Float32Array(sectorTotalTufts * 3);
    const flutterPhases = new Float32Array(sectorTotalTufts);

    const sectorBox = new THREE.Box3();
    for (let t = 0; t < sectorTreeCount; t++) {
      const { placement: p } = bucket[t];
      scaleVec.setScalar(p.scale);
      treeMat.compose(p.position, p.quaternion, scaleVec);
      woodMesh.setMatrixAt(t, treeMat);

      sectorBox.expandByPoint(p.position);
    }

    // Expand world-space sector bounds by 7.5m horizontally and 14m vertically for scaled canopy + wind sway
    sectorBox.min.x -= 7.5;
    sectorBox.max.x += 7.5;
    sectorBox.min.z -= 7.5;
    sectorBox.max.z += 7.5;
    sectorBox.min.y -= 1.0;
    sectorBox.max.y += 14.0;

    const sectorSphere = new THREE.Sphere();
    sectorBox.getBoundingSphere(sectorSphere);

    // Interleave tufts across sector trees so setFoliageAmount thins every tree evenly in O(sectors)
    let tuftIdx = 0;
    for (let l = 0; l < leafPoints.length; l++) {
      const lp = leafPoints[l];
      const leafLocalMat = leafLocalMats[l];
      const localCanopyN = localCanopyNormals[l];

      for (let t = 0; t < sectorTreeCount; t++) {
        const { placement: p, globalIdx } = bucket[t];
        scaleVec.setScalar(p.scale);
        treeMat.compose(p.position, p.quaternion, scaleVec);
        combinedMat.multiplyMatrices(treeMat, leafLocalMat);

        foliageMesh.setMatrixAt(tuftIdx, combinedMat);
        foliageMesh.setColorAt(tuftIdx, lp.color);

        canopyNormals[tuftIdx * 3] = localCanopyN.x;
        canopyNormals[tuftIdx * 3 + 1] = localCanopyN.y;
        canopyNormals[tuftIdx * 3 + 2] = localCanopyN.z;

        treeBases[tuftIdx * 3] = p.position.x;
        treeBases[tuftIdx * 3 + 1] = p.position.y;
        treeBases[tuftIdx * 3 + 2] = p.position.z;

        flutterPhases[tuftIdx] = (globalIdx * 7.13 + l * 1.91) % (Math.PI * 2);
        tuftIdx++;
      }
    }

    sectorTuftGeo.setAttribute('aCanopyNormal', new THREE.InstancedBufferAttribute(canopyNormals, 3));
    sectorTuftGeo.setAttribute('aTreeBase', new THREE.InstancedBufferAttribute(treeBases, 3));
    sectorTuftGeo.setAttribute('aFlutterPhase', new THREE.InstancedBufferAttribute(flutterPhases, 1));

    // Assign world-space sector bounds to both sector geometries and InstancedMeshes
    sectorWoodGeo.boundingBox.copy(sectorBox);
    sectorWoodGeo.boundingSphere.copy(sectorSphere);
    woodMesh.boundingBox = sectorBox.clone();
    woodMesh.boundingSphere = sectorSphere.clone();

    sectorTuftGeo.boundingBox.copy(sectorBox);
    sectorTuftGeo.boundingSphere.copy(sectorSphere);
    foliageMesh.boundingBox = sectorBox.clone();
    foliageMesh.boundingSphere = sectorSphere.clone();

    woodMesh.instanceMatrix.needsUpdate = true;
    foliageMesh.instanceMatrix.needsUpdate = true;
    if (foliageMesh.instanceColor) foliageMesh.instanceColor.needsUpdate = true;

    group.add(woodMesh, foliageMesh);
    sectors.push({
      woodMesh,
      foliageMesh,
      sectorWoodGeo,
      sectorTuftGeo,
      sectorCenter: sectorSphere.center.clone(),
      totalTufts: sectorTotalTufts,
      lodFactor: 1.0,
    });
  }

  let foliageAmount = 1.0;

  const syncSectorFoliageCounts = () => {
    for (let i = 0; i < sectors.length; i++) {
      const sec = sectors[i];
      const activeCount = Math.round(sec.totalTufts * foliageAmount * sec.lodFactor);
      sec.foliageMesh.count = activeCount;
      sec.foliageMesh.visible = activeCount > 0;
    }
  };

  return {
    group,
    count: placements.length,
    treeCount: placements.length,
    update(deltaSeconds) {
      windUniforms.uTime.value += deltaSeconds;
    },
    setWind(strength, turbulence) {
      if (strength !== undefined) windUniforms.uWindStrength.value = strength;
      if (turbulence !== undefined) windUniforms.uTurbulence.value = turbulence;
    },
    setAmbientTint(intensity) {
      if (intensity !== undefined) windUniforms.uAmbientTint.value = intensity;
    },
    setFoliageAmount(amount) {
      foliageAmount = THREE.MathUtils.clamp(Number(amount), 0, 1);
      syncSectorFoliageCounts();
    },
    getFoliageAmount() {
      return foliageAmount;
    },
    dispose() {
      for (let i = 0; i < sectors.length; i++) {
        sectors[i].sectorWoodGeo.dispose();
        sectors[i].sectorTuftGeo.dispose();
        sectors[i].woodMesh.dispose();
        sectors[i].foliageMesh.dispose();
      }
      woodGeo.dispose();
      baseTuftGeo.dispose();
      woodMat.dispose();
      leafMat.dispose();
      barkTex.dispose();
      leafTex.dispose();
    },
  };
}