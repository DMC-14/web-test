// GrassField.js — High-performance spatial-chunked procedural campus grass
// Uses a pixel-accurate Top-Down GPU Silhouette Mask so grass never spawns
// inside buildings or on roads, while preserving open courtyards and trees.
import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';

export const GRASS_PRESET = {
  // Low Cost LOD: 2 blades/clump, 2 segments = 6 triangles/clump
  bladesPerClump: 2,
  segments: 2,
  baseClumps: 95000,         // 100% density reference (~570k tris total across campus)
  maxClumps: 285000,         // 300% max allocated buffer across spatial chunks
  defaultDensityRatio: 0.68, // ~65,000 clumps on Balanced (~390k tris across campus)
  chunkGridSize: 8,          // 8x8 spatial chunk grid for frustum & distance culling
  bladeHeight: 0.65,
  bladeWidth: 0.064,
  defaultWidthScale: 1.15,   // Slightly fuller default via uWidthScale uniform (0 extra tris)
  droop: 0.05,
  patchiness: 0.38,          // 38% organic bare clearings
  dryMix: 0.26,              // 26% dry/olive mottling
  rootColor: '#2d4920',
  tipColor: '#6d9440',
  dryColor: '#91804e',
  windStrength: 2.00,
  turbulence: 0.40,
  fadeStart: 86.0,           // 68% of 127m
  fadeEnd: 127.0,            // Full smooth shrink into ground by 127m
  maskResolution: 512,       // Top-down building/road occlusion mask resolution
  maskPaddingPx: 1,          // 1-pixel (~0.6m) wall & curb buffer
  seed: 7310,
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

function hash2D(ix, iz, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x, z, seed) {
  let v = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < 3; i++) {
    v += amp * valueNoise2D(x * freq, z * freq, seed + i * 97);
    freq *= 2.03;
    amp *= 0.5;
  }
  return v;
}

function findTerrainParts(glbScene) {
  let vicinityNode = null;
  glbScene.traverse((obj) => {
    if (!vicinityNode && obj.name === 'VICINITY') {
      vicinityNode = obj;
    }
  });

  const terrainMeshes = [];
  if (vicinityNode) {
    if (vicinityNode.isMesh) {
      terrainMeshes.push(vicinityNode);
    } else {
      vicinityNode.traverse((child) => {
        if (child.isMesh) terrainMeshes.push(child);
      });
    }
  }

  // Fallback: largest horizontal mesh by XZ bounding area
  if (terrainMeshes.length === 0) {
    let best = null;
    let bestArea = -1;
    const box = new THREE.Box3();
    const size = new THREE.Vector3();
    glbScene.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      box.setFromObject(obj);
      box.getSize(size);
      const area = size.x * size.z;
      if (area > bestArea && size.y < Math.max(size.x, size.z) * 0.25) {
        bestArea = area;
        best = obj;
      }
    });
    if (best) terrainMeshes.push(best);
  }

  if (terrainMeshes.length === 0) {
    return { vicinityNode: null, terrainMeshes: [], sampleMesh: null };
  }

  // Prefer the child mesh carrying the GROUND material if VICINITY is multi-material
  let sampleMesh = null;
  let bestGroundArea = -1;
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  for (const m of terrainMeshes) {
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const matName = (mat?.name || '').toLowerCase();
    box.setFromObject(m);
    box.getSize(size);
    const area = size.x * size.z;
    if (matName.includes('ground') && area > bestGroundArea) {
      bestGroundArea = area;
      sampleMesh = m;
    }
  }
  if (!sampleMesh) {
    let bestArea = -1;
    for (const m of terrainMeshes) {
      box.setFromObject(m);
      box.getSize(size);
      const area = size.x * size.z;
      if (area > bestArea) {
        bestArea = area;
        sampleMesh = m;
      }
    }
  }

  return { vicinityNode: vicinityNode || sampleMesh, terrainMeshes, sampleMesh };
}

function isPlaceholderNode(obj) {
  let curr = obj;
  while (curr) {
    if (curr.name && (curr.name.startsWith('Empty') || curr.name.startsWith('Tree_Narra'))) {
      return true;
    }
    curr = curr.parent;
  }
  return false;
}

function buildClumpGeometry(cfg) {
  const { bladesPerClump, segments, bladeHeight, bladeWidth } = cfg;
  const positions = [];
  const uvs = [];
  const normals = [];
  const indices = [];

  const rng = mulberry32(cfg.seed ^ 0x51a7);
  let vertexOffset = 0;

  for (let b = 0; b < bladesPerClump; b++) {
    // Crossed angular spacing with slight jitter so clumps look full from all angles
    const yaw = (b / bladesPerClump) * Math.PI + (rng() - 0.5) * 0.45;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    const h = bladeHeight * (0.9 + rng() * 0.22);
    const wBase = bladeWidth * (0.92 + rng() * 0.16);
    const leanAmount = 0.08 + rng() * 0.14;
    const leanX = -sinY * leanAmount;
    const leanZ = cosY * leanAmount;
    const offsetX = (rng() - 0.5) * 0.06;
    const offsetZ = (rng() - 0.5) * 0.06;

    const nx = leanX * 0.25;
    const ny = 0.94;
    const nz = leanZ * 0.25;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    const unx = nx / nLen;
    const uny = ny / nLen;
    const unz = nz / nLen;

    // Pairs of vertices for segments 0 .. segments-1
    for (let s = 0; s < segments; s++) {
      const t = s / segments;
      const y = t * h;
      const halfW = wBase * 0.5 * (1.0 - t * 0.55);
      const bend = t * t;
      const cx = offsetX + leanX * bend;
      const cz = offsetZ + leanZ * bend;

      // Left vertex
      positions.push(cx - cosY * halfW, y, cz - sinY * halfW);
      uvs.push(0, t);
      normals.push(unx, uny, unz);

      // Right vertex
      positions.push(cx + cosY * halfW, y, cz + sinY * halfW);
      uvs.push(1, t);
      normals.push(unx, uny, unz);
    }

    // Crisp single tip vertex (t = 1.0)
    positions.push(offsetX + leanX, h, offsetZ + leanZ);
    uvs.push(0.5, 1.0);
    normals.push(unx, uny, unz);

    // Lower quad segments
    for (let s = 0; s < segments - 1; s++) {
      const bl = vertexOffset + s * 2;
      const br = bl + 1;
      const tl = bl + 2;
      const tr = bl + 3;
      indices.push(bl, br, tr, bl, tr, tl);
    }

    // Top triangle ending at single tip vertex
    const lastL = vertexOffset + (segments - 1) * 2;
    const lastR = lastL + 1;
    const tip = lastR + 1;
    indices.push(lastL, lastR, tip);

    vertexOffset = tip + 1;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildTopDownBlockerMask(glbScene, renderer, terrainMeshes, terrainBox, cfg) {
  const res = cfg.maskResolution;
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  terrainBox.getCenter(center);
  terrainBox.getSize(size);

  const halfW = size.x * 0.5 + 2;
  const halfD = size.z * 0.5 + 2;

  const orthoCam = new THREE.OrthographicCamera(-halfW, halfW, halfD, -halfD, 1, 300);
  orthoCam.position.set(center.x, terrainBox.max.y + 120, center.z);
  orthoCam.up.set(0, 0, -1);
  orthoCam.lookAt(center.x, 0, center.z);
  orthoCam.updateMatrixWorld(true);
  orthoCam.updateProjectionMatrix();

  const rt = new THREE.WebGLRenderTarget(res, res, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const terrainSet = new Set(terrainMeshes);
  const savedStates = [];
  const tempMaterials = [];

  glbScene.traverse((obj) => {
    if (obj.isMesh) {
      savedStates.push({
        obj,
        visible: obj.visible,
        material: obj.material,
      });
    }
  });

  const prevTarget = renderer.getRenderTarget();
  const prevClearColor = renderer.getClearColor(new THREE.Color());
  const prevClearAlpha = renderer.getClearAlpha();
  const prevShadowAuto = renderer.shadowMap.autoUpdate;

  const structPixels = new Uint8Array(res * res * 4);
  const terrainPixels = new Uint8Array(res * res * 4);
  let hasTerrainPixels = false;

  try {
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 1);

    // --- Pass 1: Structural & Road Mesh Blocker Mask (white = blocked) ---
    const maskMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    tempMaterials.push(maskMat);

    for (const s of savedStates) {
      const m = s.obj;
      if (terrainSet.has(m) || isPlaceholderNode(m)) {
        m.visible = false;
      } else {
        m.visible = s.visible;
        m.material = maskMat;
      }
    }

    renderer.clear();
    renderer.render(glbScene, orthoCam);
    renderer.readRenderTargetPixels(rt, 0, 0, res, res, structPixels);

    // --- Pass 2: Painted Concrete / Road Detection on VICINITY ---
    let anyTexturedTerrain = false;
    for (const s of savedStates) {
      const m = s.obj;
      if (terrainSet.has(m)) {
        m.visible = true;
        const origMat = Array.isArray(s.material) ? s.material[0] : s.material;
        if (origMat && origMat.map) {
          const unlitMat = new THREE.MeshBasicMaterial({
            map: origMat.map,
            color: origMat.color ? origMat.color.clone() : new THREE.Color(0xffffff),
            side: THREE.DoubleSide,
          });
          m.material = unlitMat;
          tempMaterials.push(unlitMat);
          anyTexturedTerrain = true;
        } else {
          // Non-textured VICINITY sub-mesh (e.g., BASE concrete trim) -> paint bright white so blocked
          const solidMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            side: THREE.DoubleSide,
          });
          m.material = solidMat;
          tempMaterials.push(solidMat);
        }
      } else {
        m.visible = false;
      }
    }

    if (anyTexturedTerrain) {
      renderer.clear();
      renderer.render(glbScene, orthoCam);
      renderer.readRenderTargetPixels(rt, 0, 0, res, res, terrainPixels);
      hasTerrainPixels = true;
    }
  } finally {
    // Always restore scene visibility, materials, and renderer state
    for (const s of savedStates) {
      s.obj.visible = s.visible;
      s.obj.material = s.material;
    }
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    renderer.shadowMap.autoUpdate = prevShadowAuto;

    for (const mat of tempMaterials) mat.dispose();
    rt.dispose();
  }

  // Build raw blocked grid
  const rawBlocked = new Uint8Array(res * res);
  for (let i = 0; i < res * res; i++) {
    const p = i * 4;
    if (structPixels[p] > 128) {
      rawBlocked[i] = 1;
      continue;
    }
    if (hasTerrainPixels) {
      const r = terrainPixels[p];
      const g = terrainPixels[p + 1];
      const b = terrainPixels[p + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = (mx - mn) / Math.max(1, mx);
      if (lum > 0.70 && sat < 0.14) {
        rawBlocked[i] = 1;
      }
    }
  }

  // Morphological dilation for wall & curb buffer
  const pad = Math.max(0, cfg.maskPaddingPx | 0);
  const dilatedMask = new Uint8Array(res * res);
  if (pad === 0) {
    dilatedMask.set(rawBlocked);
  } else {
    for (let y = 0; y < res; y++) {
      const y0 = Math.max(0, y - pad);
      const y1 = Math.min(res - 1, y + pad);
      for (let x = 0; x < res; x++) {
        let blocked = 0;
        const x0 = Math.max(0, x - pad);
        const x1 = Math.min(res - 1, x + pad);
        for (let yy = y0; yy <= y1 && !blocked; yy++) {
          const row = yy * res;
          for (let xx = x0; xx <= x1; xx++) {
            if (rawBlocked[row + xx] === 1) {
              blocked = 1;
              break;
            }
          }
        }
        dilatedMask[y * res + x] = blocked;
      }
    }
  }

  let blockedCount = 0;
  for (let i = 0; i < dilatedMask.length; i++) {
    if (dilatedMask[i] === 1) blockedCount++;
  }
  const blockedPct = ((blockedCount / dilatedMask.length) * 100).toFixed(1);
  const openPct = (100 - parseFloat(blockedPct)).toFixed(1);
  console.info(
    `[GrassField] Top-down mask built: ${openPct}% open terrain, ${blockedPct}% buildings/roads blocked`
  );

  return { dilatedMask, orthoCam, res };
}

function createGrassMaterial(cfg, uniforms) {
  // Fast Lambert lighting (eliminates heavy GGX PBR + PMREM IBL per-pixel overdraw)
  const mat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;
    shader.uniforms.uTurbulence = uniforms.uTurbulence;
    shader.uniforms.uBladeDroop = uniforms.uBladeDroop;
    shader.uniforms.uWidthScale = uniforms.uWidthScale;
    shader.uniforms.uFadeStart = uniforms.uFadeStart;
    shader.uniforms.uFadeEnd = uniforms.uFadeEnd;
    shader.uniforms.uRootColor = uniforms.uRootColor;
    shader.uniforms.uTipColor = uniforms.uTipColor;
    shader.uniforms.uDryColor = uniforms.uDryColor;
    shader.uniforms.uDryStrength = uniforms.uDryStrength;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uSunColor = uniforms.uSunColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `
        #include <common>
        attribute vec2 aClumpMeta;
        uniform float uTime;
        uniform float uWindStrength;
        uniform float uTurbulence;
        uniform float uBladeDroop;
        uniform float uWidthScale;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        varying float vBladeH;
        varying float vDryMix;
        varying float vWindCrest;
        `
      )
      .replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float bladeH = clamp(uv.y, 0.0, 1.0);
        vBladeH = bladeH;
        vDryMix = aClumpMeta.x;

        vec3 clumpBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;

        // Aerial LOD shrink into ground
        float camDist = distance(cameraPosition, clumpBase);
        float lodScale = smoothstep(uFadeEnd, uFadeStart, camDist);

        if (lodScale <= 0.001) {
          transformed = vec3(0.0);
          vWindCrest = 0.0;
        } else {
          float phase = aClumpMeta.y;
          transformed.xz *= uWidthScale;
          transformed *= lodScale;

          // Natural droop
          float droopAmt = bladeH * bladeH * uBladeDroop;
          transformed.xz *= (1.0 + droopAmt * 0.85);
          transformed.y *= max(0.58, 1.0 - droopAmt * 0.24);

          // Rolling campus wind waves + localized tip flutter
          float waveA = sin(clumpBase.x * 0.14 + clumpBase.z * 0.09 - uTime * 2.1);
          float waveB = cos(clumpBase.x * 0.07 - clumpBase.z * 0.16 - uTime * 1.45 + 1.3);
          float gust = waveA * 0.6 + waveB * 0.4;
          float flutter = sin(uTime * (4.6 + uTurbulence * 2.2) + phase * 6.2831853) * (0.35 + uTurbulence * 0.65);

          float bendFactor = bladeH * bladeH * 0.24 * lodScale;
          float windMag = uWindStrength * (0.55 + 0.45 * gust + flutter * 0.35);
          vec2 worldWind = vec2(windMag * 0.86, windMag * 0.50);

          // Project world wind into instance local XZ space
          mat3 instBasis = mat3(instanceMatrix);
          vec2 localDirX = instBasis[0].xz;
          vec2 localDirZ = instBasis[2].xz;
          float lenX2 = max(dot(localDirX, localDirX), 1e-4);
          float lenZ2 = max(dot(localDirZ, localDirZ), 1e-4);
          vec2 localWind = vec2(
            dot(worldWind, localDirX) / lenX2,
            dot(worldWind, localDirZ) / lenZ2
          );

          vec2 disp = localWind * bendFactor;
          transformed.xz += disp;
          float bend = length(worldWind) * bendFactor;
          transformed.y -= min(transformed.y * 0.52, bend * bend * 1.1);

          vWindCrest = clamp(gust * 0.5 + 0.5, 0.0, 1.0) * bladeH * lodScale;
        }
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `
        #include <common>
        uniform vec3 uRootColor;
        uniform vec3 uTipColor;
        uniform vec3 uDryColor;
        uniform float uDryStrength;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying float vBladeH;
        varying float vDryMix;
        varying float vWindCrest;
        `
      )
      .replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        vec3 baseGrass = mix(uRootColor, uTipColor, smoothstep(0.05, 0.95, vBladeH));
        float dryWeight = clamp(vDryMix * uDryStrength * 1.35, 0.0, 0.85);
        vec3 grassCol = mix(baseGrass, uDryColor, dryWeight);
        float ao = mix(0.62, 1.08, pow(max(vBladeH, 0.0), 0.65));
        float crestSheen = 1.0 + vWindCrest * 0.14;
        diffuseColor.rgb *= grassCol * ao * crestSheen;
        `
      )
      .replace(
        '#include <normal_fragment_begin>',
        `
        #include <normal_fragment_begin>
        // Keep grass normal oriented upward across both blade faces for smooth turf shading
        normal = normalize( vNormal );
        `
      )
      .replace(
        '#include <lights_fragment_end>',
        `
        #include <lights_fragment_end>
        vec3 sunViewDir = normalize((viewMatrix * vec4(normalize(uSunDir), 0.0)).xyz);
        float backLit = pow(clamp(dot(-vViewPosition, -sunViewDir) / max(length(vViewPosition), 0.001), 0.0, 1.0), 3.0);
        reflectedLight.directDiffuse += diffuseColor.rgb * uSunColor * (backLit * 0.35 + 0.06) * vBladeH;
        `
      );
  };

  mat.customProgramCacheKey = () => 'campus-turflite-lambert-grass-v2';
  return mat;
}

export function createCampusGrass(glbScene, renderer, options = {}) {
  const cfg = { ...GRASS_PRESET, ...options };

  glbScene.updateMatrixWorld(true);

  const { terrainMeshes, sampleMesh } = findTerrainParts(glbScene);
  if (!sampleMesh || terrainMeshes.length === 0) {
    console.warn('[GrassField] Could not locate VICINITY terrain mesh in GLB.');
    return null;
  }

  const terrainBox = new THREE.Box3();
  for (const m of terrainMeshes) {
    terrainBox.expandByObject(m);
  }

  const { dilatedMask, orthoCam, res } = buildTopDownBlockerMask(
    glbScene,
    renderer,
    terrainMeshes,
    terrainBox,
    cfg
  );

  // Sample candidate grass points directly on the preserved terrain surface
  const sampler = new MeshSurfaceSampler(sampleMesh);
  if (sampleMesh.geometry?.attributes?.color) {
    sampler.setWeightAttribute('color');
  }
  sampler.setRandomGenerator(mulberry32(cfg.seed));
  sampler.build();

  const maxClumps = cfg.maxClumps;
  const rng = mulberry32(cfg.seed + 101);

  const dummy = new THREE.Object3D();
  const matrices = new Float32Array(maxClumps * 16);
  const colors = new Float32Array(maxClumps * 3);
  const meta = new Float32Array(maxClumps * 2);
  const clumpPositions = new Float32Array(maxClumps * 3);

  const pos = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const worldPos = new THREE.Vector3();
  const worldNorm = new THREE.Vector3();
  const tmpNDC = new THREE.Vector3();
  const normalMat = new THREE.Matrix3().getNormalMatrix(sampleMesh.matrixWorld);

  const gridSize = Math.max(1, cfg.chunkGridSize | 0);
  const minX = terrainBox.min.x;
  const minZ = terrainBox.min.z;
  const spanX = Math.max(1e-3, terrainBox.max.x - minX);
  const spanZ = Math.max(1e-3, terrainBox.max.z - minZ);
  const cellBuckets = Array.from({ length: gridSize * gridSize }, () => []);

  let placed = 0;
  const maxAttempts = maxClumps * 12;

  for (let i = 0; i < maxAttempts && placed < maxClumps; i++) {
    sampler.sample(pos, norm);

    worldPos.copy(pos).applyMatrix4(sampleMesh.matrixWorld);
    worldNorm.copy(norm).applyMatrix3(normalMat).normalize();

    if (worldNorm.y < 0.85) continue;

    // Project into top-down orthoCam NDC (matches bottom-up WebGL readRenderTargetPixels natively)
    tmpNDC.copy(worldPos).project(orthoCam);
    const px = Math.floor((tmpNDC.x * 0.5 + 0.5) * res);
    const py = Math.floor((tmpNDC.y * 0.5 + 0.5) * res);
    if (px < 0 || px >= res || py < 0 || py >= res) continue;
    if (dilatedMask[py * res + px] === 1) continue;

    // 38% organic bare soil clearings using deterministic 3-octave FBM noise
    const patchVal = fbm2D(worldPos.x * 0.12 + 4.3, worldPos.z * 0.12 - 2.1, cfg.seed);
    const keepProb = THREE.MathUtils.smoothstep(
      patchVal,
      cfg.patchiness - 0.06,
      cfg.patchiness + 0.22
    );
    if (rng() > keepProb) continue;

    // Spatially coherent height patches: short/trimmed lawn, medium grass, and tall wild grass clusters
    const macroHeight = fbm2D(worldPos.x * 0.055 + 19.4, worldPos.z * 0.055 - 11.7, cfg.seed + 911);
    const tuftHeight = fbm2D(worldPos.x * 0.19 - 3.2, worldPos.z * 0.19 + 8.6, cfg.seed + 1423);
    const heightZone = macroHeight * 0.78 + tuftHeight * 0.22;

    // Smoothly blend short (0.50x), medium (0.85–1.20x), and tall wild grass patches (1.45–2.25x)
    const medFactor = THREE.MathUtils.smoothstep(heightZone, 0.32, 0.56);
    const tallFactor = THREE.MathUtils.smoothstep(heightZone, 0.58, 0.78);
    const zoneScaleY = 0.52 + medFactor * 0.52 + tallFactor * 0.98;

    // Transform & per-clump variation
    dummy.position.copy(worldPos);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    const sx = (0.82 + rng() * 0.54) * (1.0 + tallFactor * 0.26);
    const sy = zoneScaleY * (0.78 + rng() * 0.44);
    dummy.scale.set(sx, sy, sx);
    dummy.updateMatrix();
    dummy.matrix.toArray(matrices, placed * 16);

    // Subtle per-clump tint variation (taller wild patches slightly warmer/richer at tips)
    const shade = (0.84 + rng() * 0.28) * (1.0 + tallFactor * 0.06);
    colors[placed * 3] = shade * (0.96 + rng() * 0.08 + tallFactor * 0.04);
    colors[placed * 3 + 1] = shade * (1.0 + tallFactor * 0.02);
    colors[placed * 3 + 2] = shade * (0.91 + rng() * 0.10 - tallFactor * 0.03);

    // Dry mottling noise (tall patches carry slightly more sun-warmed tips) + random wind phase
    const dryNoise = Math.min(
      1.0,
      fbm2D(worldPos.x * 0.08 - 7.1, worldPos.z * 0.08 + 5.9, cfg.seed + 503) + tallFactor * 0.16
    );
    meta[placed * 2] = dryNoise;
    meta[placed * 2 + 1] = rng();

    clumpPositions[placed * 3] = worldPos.x;
    clumpPositions[placed * 3 + 1] = worldPos.y;
    clumpPositions[placed * 3 + 2] = worldPos.z;

    const gx = Math.min(gridSize - 1, Math.max(0, Math.floor(((worldPos.x - minX) / spanX) * gridSize)));
    const gz = Math.min(gridSize - 1, Math.max(0, Math.floor(((worldPos.z - minZ) / spanZ) * gridSize)));
    cellBuckets[gz * gridSize + gx].push(placed);

    placed++;
  }

  const baseClumpGeo = buildClumpGeometry(cfg);

  // Three.js r152+: ColorManagement automatically converts hex strings to linear
  const uniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: cfg.windStrength },
    uTurbulence: { value: cfg.turbulence },
    uBladeDroop: { value: cfg.droop },
    uWidthScale: { value: cfg.defaultWidthScale },
    uFadeStart: { value: cfg.fadeStart },
    uFadeEnd: { value: cfg.fadeEnd },
    uRootColor: { value: new THREE.Color(cfg.rootColor) },
    uTipColor: { value: new THREE.Color(cfg.tipColor) },
    uDryColor: { value: new THREE.Color(cfg.dryColor) },
    uDryStrength: { value: cfg.dryMix },
    uSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.42).normalize() },
    uSunColor: { value: new THREE.Color(0xfff5e4) },
  };

  const grassMat = createGrassMaterial(cfg, uniforms);
  const group = new THREE.Group();
  group.name = 'CampusGrass_Chunks';

  const baseClumps = cfg.baseClumps || 95000;
  const baseRatioFactor = placed > 0 ? baseClumps / placed : 0;
  const boundsPad = cfg.bladeHeight * 2.5 + 1.4;

  const chunks = [];
  const tmpMat = new THREE.Matrix4();
  const tmpCol = new THREE.Color();
  const tmpPt = new THREE.Vector3();

  for (let cellIdx = 0; cellIdx < cellBuckets.length; cellIdx++) {
    const indices = cellBuckets[cellIdx];
    const chunkTotal = indices.length;
    if (chunkTotal === 0) continue;

    // Lightweight per-chunk BufferGeometry sharing base blade index/vertex buffers
    const chunkGeo = new THREE.BufferGeometry();
    chunkGeo.setAttribute('position', baseClumpGeo.attributes.position);
    chunkGeo.setAttribute('normal', baseClumpGeo.attributes.normal);
    chunkGeo.setAttribute('uv', baseClumpGeo.attributes.uv);
    chunkGeo.setIndex(baseClumpGeo.index);

    const chunkMeta = new Float32Array(chunkTotal * 2);
    const chunkBox = new THREE.Box3();

    const chunkMesh = new THREE.InstancedMesh(chunkGeo, grassMat, chunkTotal);
    chunkMesh.name = `CampusGrass_Chunk_${chunks.length}`;
    chunkMesh.castShadow = false;
    chunkMesh.receiveShadow = true;
    chunkMesh.frustumCulled = true;

    for (let j = 0; j < chunkTotal; j++) {
      const srcIdx = indices[j];

      tmpMat.fromArray(matrices, srcIdx * 16);
      chunkMesh.setMatrixAt(j, tmpMat);

      tmpCol.setRGB(
        colors[srcIdx * 3],
        colors[srcIdx * 3 + 1],
        colors[srcIdx * 3 + 2]
      );
      chunkMesh.setColorAt(j, tmpCol);

      chunkMeta[j * 2] = meta[srcIdx * 2];
      chunkMeta[j * 2 + 1] = meta[srcIdx * 2 + 1];

      tmpPt.set(
        clumpPositions[srcIdx * 3],
        clumpPositions[srcIdx * 3 + 1],
        clumpPositions[srcIdx * 3 + 2]
      );
      chunkBox.expandByPoint(tmpPt);
    }

    chunkGeo.setAttribute('aClumpMeta', new THREE.InstancedBufferAttribute(chunkMeta, 2));
    chunkMesh.instanceMatrix.needsUpdate = true;
    if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true;

    // Pad bounds in all directions so wind-bent blades never pop at frustum edges
    chunkBox.expandByScalar(boundsPad);
    const chunkSphere = new THREE.Sphere();
    chunkBox.getBoundingSphere(chunkSphere);

    // Since chunkMesh sits at origin with identity matrix, local space === world space.
    // Assign accurate bounds to BOTH geometry and InstancedMesh for r170 Frustum.intersectsObject.
    chunkGeo.boundingBox = chunkBox.clone();
    chunkGeo.boundingSphere = chunkSphere.clone();
    chunkMesh.boundingBox = chunkBox;
    chunkMesh.boundingSphere = chunkSphere;

    const chunkBase = chunkTotal * baseRatioFactor;
    chunks.push({
      mesh: chunkMesh,
      geo: chunkGeo,
      sphere: chunkSphere,
      total: chunkTotal,
      base: chunkBase,
      inRange: true,
    });

    group.add(chunkMesh);
  }

  let globalVisible = true;
  let currentRatio = THREE.MathUtils.clamp(cfg.defaultDensityRatio, 0, 3);
  let activeClumpCount = 0;

  function applyDensity(ratio) {
    currentRatio = THREE.MathUtils.clamp(Number(ratio), 0, 3);
    let sum = 0;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const cnt = Math.min(c.total, Math.round(c.base * currentRatio));
      c.mesh.count = cnt;
      c.mesh.visible = globalVisible && c.inRange && cnt > 0;
      sum += cnt;
    }
    activeClumpCount = sum;
  }

  applyDensity(currentRatio);

  console.info(
    `[GrassField] Placed ${placed.toLocaleString()} / ${maxClumps.toLocaleString()} grass clumps across ${chunks.length} spatial chunks (${(placed * cfg.bladesPerClump * cfg.segments * 2 - placed * cfg.bladesPerClump).toLocaleString()} tris max)`
  );

  let maxCullDist = cfg.fadeEnd + 2.0;

  return {
    mesh: group,
    group,
    count: placed,
    baseClumps,
    get activeCount() {
      return activeClumpCount;
    },
    update(dt, camera) {
      uniforms.uTime.value += dt;

      if (camera && camera.position) {
        const camPos = camera.position;
        for (let i = 0; i < chunks.length; i++) {
          const c = chunks[i];
          const dist = camPos.distanceTo(c.sphere.center) - c.sphere.radius;
          const inRange = dist <= maxCullDist;
          c.inRange = inRange;
          c.mesh.visible = globalVisible && inRange && c.mesh.count > 0;
        }
      }
    },
    setWind(strength, turbulence) {
      if (strength !== undefined) uniforms.uWindStrength.value = strength;
      if (turbulence !== undefined) uniforms.uTurbulence.value = turbulence;
    },
    setWidthScale(scale) {
      if (scale !== undefined) {
        uniforms.uWidthScale.value = THREE.MathUtils.clamp(Number(scale), 0.5, 2.5);
      }
    },
    setSunLight(dirVec3, color) {
      if (dirVec3) uniforms.uSunDir.value.copy(dirVec3).normalize();
      if (color) uniforms.uSunColor.value.copy(color);
    },
    setFadeDistances(fadeStart, fadeEnd) {
      const start = Math.max(5, Number(fadeStart) || cfg.fadeStart);
      const end = Math.max(start + 5, Number(fadeEnd) || cfg.fadeEnd);
      uniforms.uFadeStart.value = start;
      uniforms.uFadeEnd.value = end;
      maxCullDist = end + 2.0;
    },
    setDensityRatio(ratio) {
      applyDensity(ratio);
    },
    setVisible(bool) {
      globalVisible = Boolean(bool);
      group.visible = globalVisible;
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        c.mesh.visible = globalVisible && c.inRange && c.mesh.count > 0;
      }
    },
    dispose() {
      for (let i = 0; i < chunks.length; i++) {
        chunks[i].mesh.dispose();
        chunks[i].geo.dispose();
      }
      baseClumpGeo.dispose();
      grassMat.dispose();
    },
  };
}
