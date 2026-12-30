// src/RepairPins.js — Interactive & FPP "Under Repair" 3D map pins spawned from GLB empties named "repair*"
import * as THREE from 'three';

function createRepairPinTexture() {
  const w = 320;
  const h = 112;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;

  // Main dark pill body
  const rx = 14;
  const ry = 10;
  const rw = w - 28;
  const rh = 68;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  ctx.beginPath();
  ctx.roundRect(rx, ry, rw, rh, 16);
  ctx.fill();
  ctx.restore();

  // Amber construction border
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.roundRect(rx, ry, rw, rh, 16);
  ctx.stroke();

  // Pointer triangle at bottom center
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.moveTo(w * 0.5 - 12, ry + rh);
  ctx.lineTo(w * 0.5 + 12, ry + rh);
  ctx.lineTo(w * 0.5, ry + rh + 18);
  ctx.closePath();
  ctx.fill();

  // Left amber warning circle badge
  const iconCx = rx + 36;
  const iconCy = ry + rh * 0.5;
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.arc(iconCx, iconCy, 21, 0, Math.PI * 2);
  ctx.fill();

  // Warning triangle inside circle
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.moveTo(iconCx, iconCy - 12);
  ctx.lineTo(iconCx + 12, iconCy + 9);
  ctx.lineTo(iconCx - 12, iconCy + 9);
  ctx.closePath();
  ctx.fill();

  // Exclamation mark
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(iconCx - 2, iconCy - 5, 4, 8);
  ctx.fillRect(iconCx - 2, iconCy + 5, 4, 3);

  // Label text
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fde68a';
  ctx.font = '700 22px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('UNDER REPAIR', rx + 68, iconCy - 9);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 13px "JetBrains Mono", monospace';
  ctx.fillText('CONSTRUCTION ZONE', rx + 68, iconCy + 14);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Scan campusRoot for empties named "repair" / "repair.001" / "repair_001" (underconstruction)
 * and spawn lightweight 3D Under Repair pins visible in both Interactive and FPP modes.
 */
export function createRepairPinsFromGLB(campusRoot) {
  const group = new THREE.Group();
  group.name = 'UnderRepairPins';

  if (!campusRoot) {
    return { group, count: 0, pins: [], update: () => {}, dispose: () => {} };
  }

  campusRoot.updateMatrixWorld(true);

  const repairNodes = [];
  campusRoot.traverse((obj) => {
    const name = obj.name || '';
    if (/^repair([._\-\s]?\d+)?$/i.test(name)) {
      const worldPos = new THREE.Vector3();
      obj.getWorldPosition(worldPos);
      repairNodes.push({ name, pos: worldPos });
    }
  });

  if (repairNodes.length === 0) {
    return { group, count: 0, pins: [], update: () => {}, dispose: () => {} };
  }

  const pinTex = createRepairPinTexture();
  const spriteMat = new THREE.SpriteMaterial({
    map: pinTex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });

  // Shared beacon geometries & materials for minimal draw overhead
  const stemGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.2, 8);
  const ringGeo = new THREE.RingGeometry(0.45, 0.72, 24);
  ringGeo.rotateX(-Math.PI * 0.5);
  const dotGeo = new THREE.SphereGeometry(0.18, 10, 10);

  const stemMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.78,
    depthTest: false,
    depthWrite: false,
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const dotMat = new THREE.MeshBasicMaterial({
    color: 0xfde047,
    depthTest: false,
    depthWrite: false,
  });

  const pins = [];
  const tmpPos = new THREE.Vector3();

  repairNodes.forEach((item, idx) => {
    const pinRoot = new THREE.Group();
    pinRoot.name = `Under Repair (${item.name})`;
    pinRoot.position.copy(item.pos);
    pinRoot.userData = {
      isRepairPin: true,
      label: `Under Repair #${idx + 1}`,
      sourceNode: item.name,
    };

    // Vertical beacon stem rising from the empty anchor
    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.position.y = 1.1;
    stem.renderOrder = 48;
    stem.userData = pinRoot.userData;

    // Glowing anchor dot & pulsing ring at empty position
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.position.y = 0.08;
    dot.renderOrder = 49;
    dot.userData = pinRoot.userData;

    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.06;
    ring.userData = pinRoot.userData;

    // Floating billboard badge sprite (renders cleanly above walls/facades)
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(0, 2.9, 0);
    sprite.scale.set(3.4, 1.19, 1);
    sprite.renderOrder = 50;
    sprite.userData = pinRoot.userData;

    pinRoot.add(stem, dot, ring, sprite);
    group.add(pinRoot);

    pins.push({
      root: pinRoot,
      sprite,
      ring,
      baseSpriteY: 2.9,
      phase: idx * 0.75,
    });
  });

  const frustum = new THREE.Frustum();
  const projScreenMatrix = new THREE.Matrix4();
  const raycaster = new THREE.Raycaster();
  const rayDir = new THREE.Vector3();
  const targetPos = new THREE.Vector3();
  const lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  const lastCamQuat = new THREE.Quaternion();
  let lastOcclusionCheck = -1;

  function isOccludedBySolidMesh(origin, target, dist, occlusionRoot) {
    if (!occlusionRoot || dist <= 2.0) return false;
    rayDir.subVectors(target, origin).normalize();
    raycaster.set(origin, rayDir);
    raycaster.near = 0.5;
    raycaster.far = dist - 1.5;

    const hits = raycaster.intersectObject(occlusionRoot, true);
    for (let h = 0; h < hits.length; h++) {
      const obj = hits[h].object;
      if (!obj || !obj.visible) continue;
      if (obj.userData?.isRepairPin) continue;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (!mat) continue;
      if (mat.transparent && mat.opacity < 0.75) continue;
      const mn = (mat.name || '').toLowerCase();
      if (mn.includes('fence') || mn.includes('glass') || mn.includes('nicepng') || mn.includes('sunn') || mn.includes('trace_default')) {
        continue;
      }
      return true;
    }
    return false;
  }

  function update(elapsed, camera, isFpp = false, occlusionRoot = null) {
    if (!camera || !group.visible) return;

    camera.updateMatrixWorld();
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);

    const camMoved =
      camera.position.distanceToSquared(lastCamPos) > 0.04 ||
      Math.abs(camera.quaternion.dot(lastCamQuat)) < 0.9999;
    const shouldCheckOcclusion =
      Boolean(occlusionRoot) && (camMoved || elapsed - lastOcclusionCheck >= 0.14);

    if (shouldCheckOcclusion) {
      lastOcclusionCheck = elapsed;
      lastCamPos.copy(camera.position);
      lastCamQuat.copy(camera.quaternion);
    }

    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      p.root.getWorldPosition(tmpPos);
      targetPos.set(tmpPos.x, tmpPos.y + p.baseSpriteY, tmpPos.z);

      // 1. Hide immediately when outside the camera view frustum
      const inView = frustum.containsPoint(targetPos) || frustum.containsPoint(tmpPos);
      if (!inView) {
        p.root.visible = false;
        p.occluded = false;
        continue;
      }

      const dist = camera.position.distanceTo(targetPos);

      // 2. Throttled line-of-sight check: hide when behind solid buildings/walls
      if (shouldCheckOcclusion) {
        p.occluded = isOccludedBySolidMesh(camera.position, targetPos, dist, occlusionRoot);
      }

      p.root.visible = !p.occluded;
      if (!p.root.visible) continue;

      // Gentle bobbing motion
      const bob = Math.sin(elapsed * 2.4 + p.phase) * 0.22;
      p.sprite.position.y = p.baseSpriteY + bob;

      // Subtle pulse on ground ring
      const pulse = 1 + Math.sin(elapsed * 3.0 + p.phase) * 0.16;
      p.ring.scale.set(pulse, 1, pulse);

      // Distance-aware scaling so pins stay crisp in both Orbit overview and FPP close-up
      const scaleFactor = isFpp
        ? THREE.MathUtils.clamp(dist * 0.065, 0.75, 2.6)
        : THREE.MathUtils.clamp(dist * 0.048, 0.9, 4.4);
      p.sprite.scale.set(3.4 * scaleFactor, 1.19 * scaleFactor, 1);
    }
  }

  function dispose() {
    pinTex.dispose();
    spriteMat.dispose();
    stemGeo.dispose();
    ringGeo.dispose();
    dotGeo.dispose();
    stemMat.dispose();
    ringMat.dispose();
    dotMat.dispose();
  }

  return { group, count: pins.length, pins, update, dispose };
}
