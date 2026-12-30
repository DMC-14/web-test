import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Convert a heavy MeshPhysicalMaterial (or material using transmission/clearcoat/ior/specular)
 * into a lightweight MeshStandardMaterial while preserving visual fidelity, polygonOffset,
 * textures, and glass styling — completely eliminating WebGLRenderer's double-scene
 * transmissionRenderTarget pass.
 *
 * @param {THREE.Material} mat
 * @returns {THREE.Material}
 */
function convertToLightweightMaterial(mat) {
  if (!mat) return mat;

  const rawName = mat.name || '';
  const lowerName = rawName.toLowerCase();
  const isGlassName = lowerName.includes('glass');
  const hasTransmission = typeof mat.transmission === 'number' && mat.transmission > 0;
  const isPhysical = Boolean(mat.isMeshPhysicalMaterial) || hasTransmission;

  // Non-physical, non-glass materials can stay as-is
  if (!isPhysical && !isGlassName) {
    return mat;
  }

  let nextMat = mat;

  if (isPhysical) {
    const std = new THREE.MeshStandardMaterial();
    std.name = mat.name || '';

    if (mat.color) std.color.copy(mat.color);
    std.map = mat.map || null;
    std.normalMap = mat.normalMap || null;
    if (mat.normalScale && std.normalScale) {
      std.normalScale.copy(mat.normalScale);
    }
    if (typeof mat.roughness === 'number') std.roughness = mat.roughness;
    std.roughnessMap = mat.roughnessMap || null;
    if (typeof mat.metalness === 'number') std.metalness = mat.metalness;
    std.metalnessMap = mat.metalnessMap || null;

    if (mat.emissive && std.emissive) {
      std.emissive.copy(mat.emissive);
    }
    std.emissiveMap = mat.emissiveMap || null;
    if (typeof mat.emissiveIntensity === 'number') {
      std.emissiveIntensity = mat.emissiveIntensity;
    }

    std.alphaMap = mat.alphaMap || null;
    if (typeof mat.alphaTest === 'number') std.alphaTest = mat.alphaTest;
    if (typeof mat.opacity === 'number') std.opacity = mat.opacity;
    std.transparent = Boolean(mat.transparent);
    std.depthWrite = mat.depthWrite !== undefined ? mat.depthWrite : true;
    std.side = mat.side !== undefined ? mat.side : THREE.DoubleSide;

    std.polygonOffset = Boolean(mat.polygonOffset);
    std.polygonOffsetFactor = mat.polygonOffsetFactor || 0;
    std.polygonOffsetUnits = mat.polygonOffsetUnits || 0;

    if (typeof mat.envMapIntensity === 'number') {
      std.envMapIntensity = mat.envMapIntensity;
    }
    std.vertexColors = Boolean(mat.vertexColors);
    std.flatShading = Boolean(mat.flatShading);

    nextMat = std;
  }

  // Architectural tinted glass styling (zero transmission pass)
  // Note: textured signage decals like SUNN.png_trace_default exported with accidental
  // Blender transmission > 0 keep their crisp opaque/alpha-blended texture without turning translucent,
  // unless they are untextured or explicitly named 'glass'.
  const isPureGlass = isGlassName || (hasTransmission && !nextMat.map);
  if (isPureGlass) {
    nextMat.transparent = true;
    const baseOpacity = nextMat.opacity < 1 ? nextMat.opacity : 0.42;
    nextMat.opacity = Math.min(baseOpacity, 0.55);
    nextMat.roughness = 0.12;
    nextMat.metalness = 0.1;
    nextMat.depthWrite = false;
  }

  nextMat.needsUpdate = true;
  return nextMat;
}

/**
 * Configure campus materials, replace all MeshPhysicalMaterial instances with lightweight
 * MeshStandardMaterial (eliminating the full-scene transmission double-pass), apply coplanar
 * polygonOffset rules & shadow flags, and return the live window materials for SkySystem.
 *
 * Safe to call BEFORE createCampusGrass() and spawnNarraTreesFromGLB() because the node
 * hierarchy (including VICINITY and Empty.* markers) stays completely intact.
 *
 * @param {THREE.Object3D} campusRoot
 * @returns {{ windowMaterials: THREE.Material[], replacedPhysicalCount: number }}
 */
const SHOOT_THROUGH_NAME_RE = /png|fence|chain[-_ ]?link|wire|grille|grate|window|glass/i;

export function isShootThroughMaterial(mat) {
  if (!mat) return false;
  if (
    mat.transparent ||
    (typeof mat.alphaTest === 'number' && mat.alphaTest > 0) ||
    Boolean(mat.alphaMap) ||
    (typeof mat.opacity === 'number' && mat.opacity < 0.99)
  ) {
    return true;
  }
  const matName = mat.name || '';
  const mapName = mat.map?.name || '';
  return SHOOT_THROUGH_NAME_RE.test(matName) || SHOOT_THROUGH_NAME_RE.test(mapName);
}

export function isShootThroughObject(obj) {
  if (!obj) return false;
  if (obj.userData?.shootThrough) return true;
  if (!obj.material) return false;
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  return mats.length > 0 && mats.every((m) => isShootThroughMaterial(m));
}

export function prepareCampusMaterials(campusRoot) {
  if (!campusRoot) {
    return { windowMaterials: [], replacedPhysicalCount: 0 };
  }

  const convertedCache = new Map();
  const toDispose = new Set();
  const windowMaterials = new Set();

  const resolveMaterial = (mat) => {
    if (!mat) return mat;
    if (convertedCache.has(mat)) {
      return convertedCache.get(mat);
    }
    const converted = convertToLightweightMaterial(mat);
    convertedCache.set(mat, converted);
    if (converted !== mat) {
      toDispose.add(mat);
    }
    return converted;
  };

  campusRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(resolveMaterial);
    } else {
      obj.material = resolveMaterial(obj.material);
    }

    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    let hasTransparentGlass = false;

    for (const mat of materials) {
      if (!mat) continue;

      // Render both sides so single-sided/inverted/negative-scale Blender meshes never disappear
      mat.side = THREE.DoubleSide;

      const name = (mat.name || '').toLowerCase();
      const isWindow = name.includes('window_class') || name.includes('window_2');
      const isDoorOrDecal =
        name.includes('door') || name.includes('sunn') || name.includes('trace_default');
      const isGlass = name.includes('glass');

      if (isWindow) {
        windowMaterials.add(mat);
        // window_class & window_2 are opaque textured window panes; strong negative
        // polygonOffset ensures coplanar panes always win depth over walls.
        mat.transparent = false;
        mat.depthWrite = true;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -4;
        mat.polygonOffsetUnits = -4;
      } else if (isDoorOrDecal) {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -3;
        mat.polygonOffsetUnits = -3;
        if (mat.transparent && mat.opacity < 0.85) {
          hasTransparentGlass = true;
        }
      } else if (name.includes('grey_wall') || name === 'material' || name === 'material.001') {
        // Push primary wall materials slightly back in depth to eliminate coplanar Z-fighting
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = 2;
        mat.polygonOffsetUnits = 2;
      } else if (name === 'ground') {
        // Push terrain slightly back so coplanar concrete roads/sidewalks never bleed dirt at far zoom
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = 2;
        mat.polygonOffsetUnits = 2;
      } else if (isGlass || (mat.transparent && mat.opacity < 0.85)) {
        hasTransparentGlass = true;
      }

      mat.needsUpdate = true;
    }

    obj.castShadow = !hasTransparentGlass;
    obj.receiveShadow = true;
  });

  for (const oldMat of toDispose) {
    oldMat.dispose();
  }

  campusRoot.userData.__materialsPrepared = true;
  campusRoot.userData.__replacedPhysicalCount = toDispose.size;

  return {
    windowMaterials: Array.from(windowMaterials),
    replacedPhysicalCount: toDispose.size,
  };
}

/**
 * Determine if an object and all its ancestors up to root are visible.
 *
 * @param {THREE.Object3D} obj
 * @param {THREE.Object3D} root
 * @returns {boolean}
 */
function isEffectivelyVisible(obj, root) {
  let curr = obj;
  while (curr) {
    if (!curr.visible) return false;
    if (curr === root) break;
    curr = curr.parent;
  }
  return true;
}

/**
 * Resolve a human-readable part name for UIController raycast inspection.
 * For GLTFLoader multi-primitive groups (e.g. Group "VICINITY" -> Mesh "Plane175_1"),
 * prefers the named parent Group before campusRoot/Scene over generic primitive suffixes.
 *
 * @param {THREE.Object3D} mesh
 * @param {THREE.Object3D} campusRoot
 * @returns {string}
 */
function getReadablePartName(mesh, campusRoot) {
  if (
    mesh.parent &&
    mesh.parent !== campusRoot &&
    mesh.parent.name &&
    mesh.parent.name !== 'Scene' &&
    mesh.parent.name !== 'AuxScene'
  ) {
    return mesh.parent.name;
  }

  let curr = mesh;
  while (curr && curr !== campusRoot) {
    if (curr.name && curr.name !== 'Scene' && curr.name !== 'AuxScene') {
      return curr.name;
    }
    curr = curr.parent;
  }

  return mesh.name || 'Campus Surface';
}

/**
 * Extract a sub-geometry from a single draw group of a multi-material BufferGeometry.
 *
 * @param {THREE.BufferGeometry} srcGeo
 * @param {{ start: number, count: number }} group
 * @returns {THREE.BufferGeometry | null}
 */
function extractGroupSubGeometry(srcGeo, group) {
  if (!srcGeo || !srcGeo.attributes?.position || group.count <= 0) return null;

  const sub = new THREE.BufferGeometry();
  const attrNames = Object.keys(srcGeo.attributes);

  if (srcGeo.index) {
    const srcIdx = srcGeo.index.array;
    const start = Math.max(0, group.start);
    const end = Math.min(srcIdx.length, start + group.count);
    if (end <= start) return null;

    // Remap only referenced vertices so sub-geometry stays compact
    const oldToNew = new Map();
    const remappedIndices = [];
    for (let i = start; i < end; i++) {
      const oldVert = srcIdx[i];
      let newVert = oldToNew.get(oldVert);
      if (newVert === undefined) {
        newVert = oldToNew.size;
        oldToNew.set(oldVert, newVert);
      }
      remappedIndices.push(newVert);
    }

    const vertCount = oldToNew.size;
    for (const name of attrNames) {
      const attr = srcGeo.attributes[name];
      if (!attr || attr.isInterleavedBufferAttribute) continue;
      const itemSize = attr.itemSize;
      const ArrayCtor = attr.array.constructor;
      const nextArr = new ArrayCtor(vertCount * itemSize);
      let dstIdx = 0;
      for (const oldVert of oldToNew.keys()) {
        const srcOffset = oldVert * itemSize;
        const dstOffset = dstIdx * itemSize;
        for (let k = 0; k < itemSize; k++) {
          nextArr[dstOffset + k] = attr.array[srcOffset + k];
        }
        dstIdx++;
      }
      sub.setAttribute(name, new THREE.BufferAttribute(nextArr, itemSize, attr.normalized));
    }

    const IndexCtor = vertCount > 65535 ? Uint32Array : Uint16Array;
    sub.setIndex(new THREE.BufferAttribute(new IndexCtor(remappedIndices), 1));
  } else {
    const totalVerts = srcGeo.attributes.position.count;
    const start = Math.max(0, group.start);
    const end = Math.min(totalVerts, start + group.count);
    if (end <= start) return null;

    const vertCount = end - start;
    for (const name of attrNames) {
      const attr = srcGeo.attributes[name];
      if (!attr || attr.isInterleavedBufferAttribute) continue;
      const itemSize = attr.itemSize;
      const slice = attr.array.slice(start * itemSize, end * itemSize);
      sub.setAttribute(name, new THREE.BufferAttribute(slice, itemSize, attr.normalized));
    }
  }

  return sub;
}

/**
 * Normalize an array of cloned world-baked geometries across a bucket so
 * BufferGeometryUtils.mergeGeometries() always succeeds with identical attribute schemas.
 *
 * @param {THREE.BufferGeometry[]} geos
 */
function normalizeBucketGeometries(geos) {
  let anyIndexed = false;
  let anyNonIndexed = false;

  for (let i = 0; i < geos.length; i++) {
    const g = geos[i];
    if (g.index) anyIndexed = true;
    else anyNonIndexed = true;
  }

  // If mixed indexed and non-indexed, convert indexed ones to non-indexed
  if (anyIndexed && anyNonIndexed) {
    for (let i = 0; i < geos.length; i++) {
      if (geos[i].index) {
        const nonIdx = geos[i].toNonIndexed();
        geos[i].dispose();
        geos[i] = nonIdx;
      }
    }
  }

  // De-interleave any InterleavedBufferAttributes if present and ensure normals exist
  let anyHasUV = false;
  let allHaveUV1 = true;
  let allHaveColor = true;

  for (let i = 0; i < geos.length; i++) {
    const g = geos[i];

    for (const name of Object.keys(g.attributes)) {
      const attr = g.attributes[name];
      if (attr && attr.isInterleavedBufferAttribute) {
        g.setAttribute(name, attr.clone());
      }
    }

    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    if (g.attributes.uv) {
      anyHasUV = true;
    }
    if (!g.attributes.uv1) {
      allHaveUV1 = false;
    }
    if (!g.attributes.color) {
      allHaveColor = false;
    }
  }

  // Keep standard attributes consistent across every geometry in the bucket
  const allowedAttrs = new Set(['position', 'normal']);
  if (anyHasUV) allowedAttrs.add('uv');
  if (allHaveUV1) allowedAttrs.add('uv1');
  if (allHaveColor) allowedAttrs.add('color');

  let targetColorItemSize = 3;
  if (allHaveColor) {
    for (const g of geos) {
      if (g.attributes.color.itemSize === 4) {
        targetColorItemSize = 4;
        break;
      }
    }
  }

  for (const g of geos) {
    const vertCount = g.attributes.position.count;

    // Ensure dummy zero uv if some meshes in the same material bucket have uv and one doesn't
    if (anyHasUV && !g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vertCount * 2), 2));
    } else if (anyHasUV && g.attributes.uv.itemSize !== 2) {
      const src = g.attributes.uv;
      const fixed = new Float32Array(vertCount * 2);
      for (let v = 0; v < vertCount; v++) {
        fixed[v * 2] = src.getX(v);
        fixed[v * 2 + 1] = src.getY(v);
      }
      g.setAttribute('uv', new THREE.BufferAttribute(fixed, 2));
    }

    // Ensure position and normal are standard Float32 itemSize=3
    for (const vec3Name of ['position', 'normal']) {
      const attr = g.attributes[vec3Name];
      if (attr && (attr.itemSize !== 3 || !(attr.array instanceof Float32Array))) {
        const fixed = new Float32Array(vertCount * 3);
        for (let v = 0; v < vertCount; v++) {
          fixed[v * 3] = attr.getX(v);
          fixed[v * 3 + 1] = attr.getY(v);
          fixed[v * 3 + 2] = attr.getZ(v);
        }
        g.setAttribute(vec3Name, new THREE.BufferAttribute(fixed, 3));
      }
    }

    if (allHaveColor && g.attributes.color) {
      const cAttr = g.attributes.color;
      if (cAttr.itemSize !== targetColorItemSize || !(cAttr.array instanceof Float32Array)) {
        const fixed = new Float32Array(vertCount * targetColorItemSize);
        for (let v = 0; v < vertCount; v++) {
          fixed[v * targetColorItemSize] = cAttr.getX(v);
          fixed[v * targetColorItemSize + 1] = cAttr.getY(v);
          fixed[v * targetColorItemSize + 2] = cAttr.getZ(v);
          if (targetColorItemSize === 4) {
            fixed[v * 4 + 3] = cAttr.itemSize >= 4 ? cAttr.getW(v) : 1.0;
          }
        }
        g.setAttribute('color', new THREE.BufferAttribute(fixed, targetColorItemSize));
      }
    }

    // Strip mismatched optional attributes (tangent, uv1, morphs, etc.)
    for (const attrName of Object.keys(g.attributes)) {
      if (!allowedAttrs.has(attrName)) {
        g.deleteAttribute(attrName);
      }
    }

    g.morphAttributes = {};
    g.clearGroups();
  }
}

/**
 * Build lightweight 2D spatial hash grids for BOTH walls (vertical segments) and walkable
 * surfaces (floors, walkways, porches, stairs, ramps — regardless of material name) from
 * pre-merge triangles so FPP navigation is O(1) with zero per-frame raycasts.
 *
 * @param {Array<THREE.Mesh>} sourceMeshes
 * @param {number} cellSize
 */
function buildNavigationGrids(sourceMeshes, cellSize = 4) {
  const wallCells = new Map();
  const floorCells = new Map();
  let wallSegmentCount = 0;
  let floorTriCount = 0;

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const normal = new THREE.Vector3();

  for (let m = 0; m < sourceMeshes.length; m++) {
    const mesh = sourceMeshes[m];
    if (!mesh || !mesh.geometry || !mesh.geometry.attributes?.position) continue;

    // Skip decals/signage meshes from collision altogether
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const isDecalOnly = mats.every((mat) => {
      if (!mat) return true;
      const n = (mat.name || '').toLowerCase();
      return n.includes('sunn') || n.includes('trace_default');
    });
    if (isDecalOnly) continue;

    const isGroundOnlyMat = mats.every((mat) => {
      if (!mat) return true;
      const n = (mat.name || '').toLowerCase();
      return n.includes('ground') || n.includes('road') || n.includes('grass');
    });
    const isShootThrough = isShootThroughObject(mesh);

    const pos = mesh.geometry.attributes.position;
    const index = mesh.geometry.index;
    const matWorld = mesh.matrixWorld;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(matWorld);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(matWorld);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(matWorld);

      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      normal.crossVectors(e1, e2);
      const nLenSq = normal.lengthSq();
      if (nLenSq < 1e-8) continue;

      const nyAbs = Math.abs(normal.y) / Math.sqrt(nLenSq);
      const minY = Math.min(vA.y, vB.y, vC.y);
      const maxY = Math.max(vA.y, vB.y, vC.y);

      if (nyAbs >= 0.45) {
        // Walkable surface (flat floors, walkways, slabs, stairs, and ramps up to ~63 deg)
        const minX = Math.min(vA.x, vB.x, vC.x);
        const maxX = Math.max(vA.x, vB.x, vC.x);
        const minZ = Math.min(vA.z, vB.z, vC.z);
        const maxZ = Math.max(vA.z, vB.z, vC.z);

        const abx = vB.x - vA.x;
        const abz = vB.z - vA.z;
        const acx = vC.x - vA.x;
        const acz = vC.z - vA.z;
        const det = abx * acz - abz * acx;
        if (Math.abs(det) < 1e-6) continue;

        const matName = (mats[0]?.name || '').toLowerCase();
        const isGroundMat = matName.includes('ground') || matName.includes('grass') || matName.includes('dirt');
        const isCementMat =
          matName.includes('cement') ||
          matName.includes('road') ||
          matName.includes('sidewalk') ||
          matName.includes('pave') ||
          matName.includes('asphalt') ||
          matName.includes('walkway') ||
          matName.includes('concrete');

        const tri = {
          ax: vA.x, ay: vA.y, az: vA.z,
          abx, aby: vB.y - vA.y, abz,
          acx, acy: vC.y - vA.y, acz,
          invDet: 1 / det,
          minX, maxX, minY, maxY, minZ, maxZ,
          nyAbs,
          isGround: isGroundMat,
          isCement: isCementMat,
          matName,
        };
        floorTriCount++;

        const minCX = Math.floor(minX / cellSize);
        const maxCX = Math.floor(maxX / cellSize);
        const minCZ = Math.floor(minZ / cellSize);
        const maxCZ = Math.floor(maxZ / cellSize);

        for (let cx = minCX; cx <= maxCX; cx++) {
          for (let cz = minCZ; cz <= maxCZ; cz++) {
            const key = `${cx},${cz}`;
            let list = floorCells.get(key);
            if (!list) {
              list = [];
              floorCells.set(key, list);
            }
            list.push(tri);
          }
        }
      } else if (!isGroundOnlyMat && maxY - minY >= 0.25) {
        // Steep/vertical wall segment
        const dAB = (vB.x - vA.x) * (vB.x - vA.x) + (vB.z - vA.z) * (vB.z - vA.z);
        const dBC = (vC.x - vB.x) * (vC.x - vB.x) + (vC.z - vB.z) * (vC.z - vB.z);
        const dCA = (vA.x - vC.x) * (vA.x - vC.x) + (vA.z - vC.z) * (vA.z - vC.z);

        let ax, az, bx, bz, lenSq;
        if (dAB >= dBC && dAB >= dCA) {
          ax = vA.x; az = vA.z; bx = vB.x; bz = vB.z; lenSq = dAB;
        } else if (dBC >= dCA) {
          ax = vB.x; az = vB.z; bx = vC.x; bz = vC.z; lenSq = dBC;
        } else {
          ax = vC.x; az = vC.z; bx = vA.x; bz = vA.z; lenSq = dCA;
        }
        if (lenSq < 1e-4) continue;

        const seg = {
          ax,
          az,
          bx,
          bz,
          abx: bx - ax,
          abz: bz - az,
          invLenSq: 1 / lenSq,
          minY,
          maxY,
          shootThrough: isShootThrough,
        };
        wallSegmentCount++;

        const minCX = Math.floor(Math.min(ax, bx) / cellSize);
        const maxCX = Math.floor(Math.max(ax, bx) / cellSize);
        const minCZ = Math.floor(Math.min(az, bz) / cellSize);
        const maxCZ = Math.floor(Math.max(az, bz) / cellSize);

        for (let cx = minCX; cx <= maxCX; cx++) {
          for (let cz = minCZ; cz <= maxCZ; cz++) {
            const key = `${cx},${cz}`;
            let list = wallCells.get(key);
            if (!list) {
              list = [];
              wallCells.set(key, list);
            }
            list.push(seg);
          }
        }
      }
    }
  }

  const wallGrid = {
    cellSize,
    count: wallSegmentCount,
    isBlocked(x, feetY, z, radius, ignoreShootThrough = false) {
      const minCX = Math.floor((x - radius) / cellSize);
      const maxCX = Math.floor((x + radius) / cellSize);
      const minCZ = Math.floor((z - radius) / cellSize);
      const maxCZ = Math.floor((z + radius) / cellSize);
      const rSq = radius * radius;
      const bodyMinY = feetY + 0.85;
      const bodyMaxY = feetY + 1.65;

      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const list = wallCells.get(`${cx},${cz}`);
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const s = list[i];
            if (ignoreShootThrough && s.shootThrough) continue;
            if (s.maxY < bodyMinY || s.minY > bodyMaxY) continue;
            let t = ((x - s.ax) * s.abx + (z - s.az) * s.abz) * s.invLenSq;
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
            const dx = x - (s.ax + t * s.abx);
            const dz = z - (s.az + t * s.abz);
            if (dx * dx + dz * dz < rSq) {
              return true;
            }
          }
        }
      }
      return false;
    },
  };

  const floorGrid = {
    cellSize,
    count: floorTriCount,
    sampleY(x, z, maxY) {
      const cx = Math.floor(x / cellSize);
      const cz = Math.floor(z / cellSize);
      const list = floorCells.get(`${cx},${cz}`);
      if (!list) return null;

      let bestY = -Infinity;
      const eps = -1e-4;
      const maxUV = 1 + 1e-4;

      for (let i = 0; i < list.length; i++) {
        const tri = list[i];
        if (x < tri.minX - 1e-3 || x > tri.maxX + 1e-3 || z < tri.minZ - 1e-3 || z > tri.maxZ + 1e-3) {
          continue;
        }
        if (tri.minY > maxY || tri.maxY <= bestY) continue;

        const px = x - tri.ax;
        const pz = z - tri.az;
        const u = (px * tri.acz - pz * tri.acx) * tri.invDet;
        if (u < eps || u > maxUV) continue;
        const v = (tri.abx * pz - tri.abz * px) * tri.invDet;
        if (v < eps || u + v > maxUV) continue;

        const y = tri.ay + u * tri.aby + v * tri.acy;
        if (y <= maxY && y > bestY) {
          bestY = y;
        }
      }

      return bestY > -Infinity ? bestY : null;
    },
    sampleSurface(x, z, maxY) {
      const cx = Math.floor(x / cellSize);
      const cz = Math.floor(z / cellSize);
      const list = floorCells.get(`${cx},${cz}`);
      if (!list) return null;

      let bestY = -Infinity;
      let bestTri = null;
      const eps = -1e-4;
      const maxUV = 1 + 1e-4;

      for (let i = 0; i < list.length; i++) {
        const tri = list[i];
        if (x < tri.minX - 1e-3 || x > tri.maxX + 1e-3 || z < tri.minZ - 1e-3 || z > tri.maxZ + 1e-3) {
          continue;
        }
        if (tri.minY > maxY || tri.maxY <= bestY) continue;

        const px = x - tri.ax;
        const pz = z - tri.az;
        const u = (px * tri.acz - pz * tri.acx) * tri.invDet;
        if (u < eps || u > maxUV) continue;
        const v = (tri.abx * pz - tri.abz * px) * tri.invDet;
        if (v < eps || u + v > maxUV) continue;

        const y = tri.ay + u * tri.aby + v * tri.acy;
        if (y <= maxY && y > bestY) {
          bestY = y;
          bestTri = tri;
        }
      }

      if (!bestTri) return null;
      return {
        y: bestY,
        isGround: bestTri.isGround,
        isCement: bestTri.isCement,
        nyAbs: bestTri.nyAbs,
        matName: bestTri.matName,
      };
    },
    getLevels(x, z) {
      const cx = Math.floor(x / cellSize);
      const cz = Math.floor(z / cellSize);
      const list = floorCells.get(`${cx},${cz}`);
      if (!list) return [];

      const hits = [];
      const eps = -1e-4;
      const maxUV = 1 + 1e-4;

      for (let i = 0; i < list.length; i++) {
        const tri = list[i];
        if (x < tri.minX - 1e-3 || x > tri.maxX + 1e-3 || z < tri.minZ - 1e-3 || z > tri.maxZ + 1e-3) {
          continue;
        }
        const px = x - tri.ax;
        const pz = z - tri.az;
        const u = (px * tri.acz - pz * tri.acx) * tri.invDet;
        if (u < eps || u > maxUV) continue;
        const v = (tri.abx * pz - tri.abz * px) * tri.invDet;
        if (v < eps || u + v > maxUV) continue;

        const y = tri.ay + u * tri.aby + v * tri.acy;
        hits.push({
          y,
          isGround: tri.isGround,
          isCement: tri.isCement,
          nyAbs: tri.nyAbs,
          matName: tri.matName,
        });
      }

      if (hits.length === 0) return [];
      hits.sort((a, b) => a.y - b.y);

      // Deduplicate surfaces within 0.55m vertically, preferring non-ground cement/interior
      const levels = [];
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        const prev = levels[levels.length - 1];
        if (prev && Math.abs(h.y - prev.y) < 0.55) {
          if (prev.isGround && !h.isGround) {
            levels[levels.length - 1] = h;
          } else if (h.y > prev.y) {
            levels[levels.length - 1] = h;
          }
        } else {
          levels.push(h);
        }
      }
      return levels;
    },
  };

  return { wallGrid, floorGrid };
}

function isGroundLikeMaterial(mat) {
  if (!mat) return false;
  const n = (mat.name || '').toLowerCase();
  return (
    n.includes('ground') ||
    n.includes('road') ||
    n.includes('floor') ||
    n.includes('pave') ||
    n.includes('sidewalk') ||
    n.includes('walkway') ||
    n.includes('concrete') ||
    n.includes('asphalt') ||
    n.includes('court') ||
    n.includes('step') ||
    n.includes('stair') ||
    n.includes('ramp') ||
    n.includes('stage') ||
    n.includes('tile')
  );
}

/**
 * Optimize the static campus GLB scene:
 * 1. Ensures all MeshPhysicalMaterial / transmissive materials are converted to lightweight
 *    MeshStandardMaterial (eliminating the full-scene transmissionRenderTarget pass).
 * 2. Builds 2D spatial wall-segment & floor/ramp triangle grids BEFORE merging for O(1) FPP navigation.
 * 3. Spatially chunks visible static meshes (4x4 XZ grid) and batches them by
 *    (Material, castShadow, receiveShadow, cellX, cellZ) using BufferGeometryUtils.mergeGeometries
 *    so Three.js frustum culling hides off-screen buildings in FPP.
 *
 * @param {THREE.Object3D} campusRoot
 * @returns {{ mergedMeshCount: number, batchedDrawCalls: number, batchGroup: THREE.Group | null, groundMeshes: THREE.Mesh[], wallGrid: object, floorGrid: object }}
 */
export function optimizeCampusScene(campusRoot) {
  if (!campusRoot) {
    return { mergedMeshCount: 0, batchedDrawCalls: 0, batchGroup: null, groundMeshes: [], wallGrid: null, floorGrid: null };
  }

  // Ensure physical->standard conversion has run even if optimizeCampusScene is called standalone
  if (!campusRoot.userData.__materialsPrepared) {
    prepareCampusMaterials(campusRoot);
  }

  campusRoot.updateMatrixWorld(true);
  const invRoot = campusRoot.matrixWorld.clone().invert();

  // Compute campus XZ bounds for 4x4 spatial chunking so off-screen buildings frustum-cull in FPP
  const campusBox = new THREE.Box3();
  const tmpObjBox = new THREE.Box3();
  const tmpCenter = new THREE.Vector3();
  const candidateMeshes = [];

  campusRoot.traverse((obj) => {
    if (!obj.isMesh || obj.isInstancedMesh || obj.isSkinnedMesh) return;
    if (obj.userData?.isMergedCampusBatch) return;
    if (!isEffectivelyVisible(obj, campusRoot)) return;
    if (!obj.geometry || !obj.geometry.attributes?.position) return;
    if (!obj.material) return;
    candidateMeshes.push(obj);
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    if (obj.geometry.boundingBox) {
      tmpObjBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
      campusBox.union(tmpObjBox);
    }
  });

  if (candidateMeshes.length === 0) {
    return { mergedMeshCount: 0, batchedDrawCalls: 0, batchGroup: null, groundMeshes: [], wallGrid: null, floorGrid: null };
  }

  // Build 2D spatial wall & walkable floor/ramp grids before merging & disposing original meshes
  const { wallGrid, floorGrid } = buildNavigationGrids(candidateMeshes, 4);

  const SPATIAL_GRID = 4;
  const minX = Number.isFinite(campusBox.min.x) ? campusBox.min.x : -200;
  const minZ = Number.isFinite(campusBox.min.z) ? campusBox.min.z : -200;
  const spanX = Math.max(1, campusBox.max.x - minX);
  const spanZ = Math.max(1, campusBox.max.z - minZ);

  const getSpatialCellKey = (mesh) => {
    if (!mesh.geometry.boundingBox) return '0_0';
    tmpObjBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
    tmpObjBox.getCenter(tmpCenter);
    const cx = Math.min(SPATIAL_GRID - 1, Math.max(0, Math.floor(((tmpCenter.x - minX) / spanX) * SPATIAL_GRID)));
    const cz = Math.min(SPATIAL_GRID - 1, Math.max(0, Math.floor(((tmpCenter.z - minZ) / spanZ) * SPATIAL_GRID)));
    return `${cx}_${cz}`;
  };

  // Map Material reference -> unique integer ID for deterministic bucket keys
  const matIdMap = new Map();
  let nextMatId = 1;
  const getMatId = (mat) => {
    let id = matIdMap.get(mat);
    if (!id) {
      id = nextMatId++;
      matIdMap.set(mat, id);
    }
    return id;
  };

  /**
   * @type {Map<string, {
   *   material: THREE.Material,
   *   castShadow: boolean,
   *   receiveShadow: boolean,
   *   entries: Array<{ mesh: THREE.Mesh, subGroup: { start: number, count: number } | null, readableName: string }>
   * }>}
   */
  const buckets = new Map();
  const sourceMeshes = [];

  for (let mIdx = 0; mIdx < candidateMeshes.length; mIdx++) {
    const obj = candidateMeshes[mIdx];
    const readableName = getReadablePartName(obj, campusRoot);
    const castShadow = Boolean(obj.castShadow);
    const receiveShadow = Boolean(obj.receiveShadow);
    const cellKey = getSpatialCellKey(obj);

    if (Array.isArray(obj.material)) {
      const groups = obj.geometry.groups;
      if (!groups || groups.length === 0) {
        const mat = obj.material[0];
        if (!mat) continue;
        const key = `${getMatId(mat)}_${castShadow ? 1 : 0}_${receiveShadow ? 1 : 0}_${cellKey}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = { material: mat, castShadow, receiveShadow, entries: [] };
          buckets.set(key, bucket);
        }
        bucket.entries.push({ mesh: obj, subGroup: null, readableName });
        sourceMeshes.push(obj);
      } else {
        let addedAnyGroup = false;
        for (const grp of groups) {
          const mat = obj.material[grp.materialIndex ?? 0];
          if (!mat || grp.count <= 0) continue;
          const key = `${getMatId(mat)}_${castShadow ? 1 : 0}_${receiveShadow ? 1 : 0}_${cellKey}`;
          let bucket = buckets.get(key);
          if (!bucket) {
            bucket = { material: mat, castShadow, receiveShadow, entries: [] };
            buckets.set(key, bucket);
          }
          bucket.entries.push({
            mesh: obj,
            subGroup: { start: grp.start, count: grp.count },
            readableName,
          });
          addedAnyGroup = true;
        }
        if (addedAnyGroup) {
          sourceMeshes.push(obj);
        }
      }
    } else {
      const mat = obj.material;
      const key = `${getMatId(mat)}_${castShadow ? 1 : 0}_${receiveShadow ? 1 : 0}_${cellKey}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { material: mat, castShadow, receiveShadow, entries: [] };
        buckets.set(key, bucket);
      }
      bucket.entries.push({ mesh: obj, subGroup: null, readableName });
      sourceMeshes.push(obj);
    }
  }

  if (sourceMeshes.length === 0) {
    return { mergedMeshCount: 0, batchedDrawCalls: 0, batchGroup: null, groundMeshes: [], wallGrid };
  }

  const batchGroup = new THREE.Group();
  batchGroup.name = 'CampusMergedBatches';
  const relMatrix = new THREE.Matrix4();
  const groundMeshes = [];

  let batchedDrawCalls = 0;

  for (const bucket of buckets.values()) {
    const { material, castShadow, receiveShadow, entries } = bucket;
    if (entries.length === 0) continue;

    const preparedGeos = [];
    const entryNames = [];

    for (const entry of entries) {
      const { mesh, subGroup, readableName } = entry;
      const cloned = subGroup
        ? extractGroupSubGeometry(mesh.geometry, subGroup)
        : mesh.geometry.clone();

      if (!cloned || !cloned.attributes?.position || cloned.attributes.position.count === 0) {
        cloned?.dispose?.();
        continue;
      }

      relMatrix.copy(invRoot).multiply(mesh.matrixWorld);
      cloned.applyMatrix4(relMatrix);

      // Fix winding order if mesh had an odd-axis negative scale (determinant < 0)
      if (relMatrix.determinant() < 0 && cloned.index) {
        const idxArr = cloned.index.array;
        for (let i = 0; i + 2 < idxArr.length; i += 3) {
          const tmp = idxArr[i + 1];
          idxArr[i + 1] = idxArr[i + 2];
          idxArr[i + 2] = tmp;
        }
        cloned.index.needsUpdate = true;
      }

      preparedGeos.push(cloned);
      entryNames.push(readableName);
    }

    if (preparedGeos.length === 0) continue;

    normalizeBucketGeometries(preparedGeos);

    const partRanges = [];
    let currentFace = 0;
    for (let i = 0; i < preparedGeos.length; i++) {
      const g = preparedGeos[i];
      const vertOrIdxCount = g.index ? g.index.count : g.attributes.position.count;
      const faceCount = Math.floor(vertOrIdxCount / 3);
      partRanges.push({
        startFace: currentFace,
        endFace: currentFace + faceCount,
        name: entryNames[i],
      });
      currentFace += faceCount;
    }

    let finalGeo = null;
    if (preparedGeos.length === 1) {
      finalGeo = preparedGeos[0];
    } else {
      finalGeo = mergeGeometries(preparedGeos, false);
      for (const g of preparedGeos) {
        g.dispose();
      }
    }

    if (!finalGeo) {
      console.warn(
        `[CampusOptimizer] mergeGeometries returned null for material "${material.name || 'Mat'}"`
      );
      continue;
    }

    finalGeo.computeBoundingBox();
    finalGeo.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(finalGeo, material);
    mergedMesh.name = `Merged_${material.name || 'Mat'}`;
    mergedMesh.castShadow = castShadow;
    mergedMesh.receiveShadow = receiveShadow;
    mergedMesh.frustumCulled = true;
    mergedMesh.userData.partRanges = partRanges;
    mergedMesh.userData.isMergedCampusBatch = true;

    if (isGroundLikeMaterial(material)) {
      groundMeshes.push(mergedMesh);
    }

    batchGroup.add(mergedMesh);
    batchedDrawCalls++;
  }

  // Add merged batches to campusRoot
  campusRoot.add(batchGroup);

  // Cleanly detach & dispose original unmerged geometries so zero stale VRAM leaks remain
  const sourceGeometries = new Set();
  for (const mesh of sourceMeshes) {
    if (mesh.geometry) {
      sourceGeometries.add(mesh.geometry);
    }
    mesh.visible = false;
    if (mesh.parent) {
      mesh.parent.remove(mesh);
    }
  }

  // Only dispose geometries that are not still referenced by any remaining mesh in campusRoot
  const stillReferencedGeos = new Set();
  campusRoot.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      stillReferencedGeos.add(obj.geometry);
    }
  });
  for (const geo of sourceGeometries) {
    if (!stillReferencedGeos.has(geo)) {
      geo.dispose();
    }
  }

  // Prune empty intermediate Group wrappers left behind after removing merged child meshes
  const pruneEmptyGroups = (node) => {
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      if (child === batchGroup) continue;
      pruneEmptyGroups(child);
      if (!child.isMesh && !child.isLight && !child.isCamera && child.children.length === 0) {
        node.remove(child);
      }
    }
  };
  pruneEmptyGroups(campusRoot);

  campusRoot.updateMatrixWorld(true);

  console.info(
    `[CampusOptimizer] Merged ${sourceMeshes.length} meshes into ${batchedDrawCalls} spatially-chunked draw calls (${wallGrid.count} wall segments, ${floorGrid.count} floor/ramp tris)`
  );

  return {
    mergedMeshCount: sourceMeshes.length,
    batchedDrawCalls,
    batchGroup,
    groundMeshes,
    wallGrid,
    floorGrid,
  };
}
