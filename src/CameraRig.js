import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const CAMERA_PRESETS = {
  Overview: {
    position: new THREE.Vector3(135, 58, 168),
    target: new THREE.Vector3(35, 4, 85),
  },
  Courtyard: {
    position: new THREE.Vector3(62, 16, 108),
    target: new THREE.Vector3(35, 5, 82),
  },
  'Aerial Map': {
    position: new THREE.Vector3(35, 220, 95),
    target: new THREE.Vector3(35, 0, 85),
  },
  'Street Level': {
    position: new THREE.Vector3(95, 5.5, 138),
    target: new THREE.Vector3(32, 6, 84),
  },
  Reset: {
    position: new THREE.Vector3(135, 58, 168),
    target: new THREE.Vector3(35, 4, 85),
  },
};

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class CameraRig {
  constructor(
    camera,
    domElement,
    {
      target = new THREE.Vector3(35, 4, 85),
      position = new THREE.Vector3(135, 58, 168),
    } = {}
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.presets = CAMERA_PRESETS;

    this._initialPosition = position.clone();
    this._initialTarget = target.clone();

    this.camera.position.copy(this._initialPosition);

    this.controls = new OrbitControls(this.camera, this.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08; // Matches model-viewer interpolation-decay="200"
    this.controls.enablePan = true;
    this.controls.enableRotate = true;
    this.controls.enableZoom = true;
    this.controls.screenSpacePanning = false;
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(85);
    this.controls.minDistance = 1;
    this.controls.maxDistance = 600;
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = 0.6;
    this.controls.target.copy(this._initialTarget);
    this.controls.update();

    // Active fly-to transition state
    this._transition = null;

    // Keyboard navigation state
    this._keys = new Set();
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._move = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);

    // Event bindings
    this._onControlsStart = () => {
      this._cancelTransition();
    };
    this._onWheel = () => {
      this._cancelTransition();
    };
    this._onKeyDown = (e) => {
      if (this._isTypingTarget(e.target)) return;
      const code = e.code;
      if (code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.reset();
        return;
      }
      if (
        code === 'KeyW' ||
        code === 'KeyA' ||
        code === 'KeyS' ||
        code === 'KeyD' ||
        code === 'KeyQ' ||
        code === 'KeyE' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        this._keys.add(code);
        this._cancelTransition();
      }
    };
    this._onKeyUp = (e) => {
      this._keys.delete(e.code);
    };
    this._onBlur = () => {
      this._keys.clear();
    };

    this.controls.addEventListener('start', this._onControlsStart);
    this.domElement.addEventListener('wheel', this._onWheel, { passive: true });
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
  }

  _isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      Boolean(el.isContentEditable)
    );
  }

  _cancelTransition() {
    this._transition = null;
  }

  _startTransition(toPosition, toTarget, duration = 1.05) {
    this._transition = {
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      toPos: toPosition.clone(),
      toTarget: toTarget.clone(),
      elapsed: 0,
      duration: Math.max(0.15, duration),
    };
  }

  setPreset(name) {
    if (!name) return;
    let preset = CAMERA_PRESETS[name];
    if (!preset) {
      const lower = String(name).toLowerCase();
      for (const [key, value] of Object.entries(CAMERA_PRESETS)) {
        if (key.toLowerCase() === lower) {
          preset = value;
          break;
        }
      }
    }
    if (!preset) return;
    this._startTransition(preset.position, preset.target, 1.1);
  }

  focusPoint(point, distance = null) {
    if (!point) return;
    const targetPos = new THREE.Vector3(point.x, point.y, point.z);
    const viewDir = new THREE.Vector3().subVectors(
      this.camera.position,
      this.controls.target
    );
    const currentDist = viewDir.length();
    if (currentDist > 0.0001) {
      viewDir.divideScalar(currentDist);
    } else {
      viewDir.set(0.6, 0.4, 0.7).normalize();
    }

    const desiredDist =
      distance !== null && Number.isFinite(distance)
        ? THREE.MathUtils.clamp(
            distance,
            this.controls.minDistance,
            this.controls.maxDistance
          )
        : THREE.MathUtils.clamp(currentDist * 0.65, 22, 68);

    const newCamPos = targetPos.clone().addScaledVector(viewDir, desiredDist);
    if (newCamPos.y < targetPos.y + 3) {
      newCamPos.y = targetPos.y + 3;
    }

    this._startTransition(newCamPos, targetPos, 0.9);
  }

  setAutoOrbit(enabled) {
    this.controls.autoRotate = Boolean(enabled);
  }

  getAutoOrbit() {
    return this.controls.autoRotate;
  }

  reset() {
    this._startTransition(this._initialPosition, this._initialTarget, 1.0);
  }

  update(dt = 0.016) {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);

    // Smooth cubic-eased camera fly-to
    if (this._transition) {
      this._transition.elapsed += safeDt;
      const t = Math.min(this._transition.elapsed / this._transition.duration, 1);
      const eased = easeInOutCubic(t);

      this.camera.position.lerpVectors(
        this._transition.fromPos,
        this._transition.toPos,
        eased
      );
      this.controls.target.lerpVectors(
        this._transition.fromTarget,
        this._transition.toTarget,
        eased
      );

      if (t >= 1) {
        this._transition = null;
      }
    }

    // Smooth keyboard panning & elevation
    if (this._keys.size > 0) {
      const dist = this.camera.position.distanceTo(this.controls.target);
      const speed = THREE.MathUtils.clamp(dist * 0.65, 18, 120) * safeDt;

      this.camera.getWorldDirection(this._forward);
      this._forward.y = 0;
      if (this._forward.lengthSq() < 0.0001) {
        this._forward.set(0, 0, -1);
      } else {
        this._forward.normalize();
      }
      this._right.crossVectors(this._forward, this._up).normalize();
      this._move.set(0, 0, 0);

      if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) {
        this._move.add(this._forward);
      }
      if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) {
        this._move.sub(this._forward);
      }
      if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) {
        this._move.add(this._right);
      }
      if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) {
        this._move.sub(this._right);
      }

      if (this._move.lengthSq() > 0) {
        this._move.normalize().multiplyScalar(speed);
        this.camera.position.add(this._move);
        this.controls.target.add(this._move);
      }

      let elevDelta = 0;
      if (this._keys.has('KeyE')) elevDelta += speed * 0.7;
      if (this._keys.has('KeyQ')) elevDelta -= speed * 0.7;
      if (elevDelta !== 0) {
        const nextCamY = Math.max(1.5, this.camera.position.y + elevDelta);
        const applied = nextCamY - this.camera.position.y;
        this.camera.position.y = nextCamY;
        this.controls.target.y += applied;
      }
    }

    this.controls.update();
  }

  dispose() {
    this.controls.removeEventListener('start', this._onControlsStart);
    this.domElement.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this.controls.dispose();
  }
}
