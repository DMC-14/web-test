// FirstPersonController.js — First-Person camera, walking physics, jump/landing spring,
// procedural footsteps & ambience, articulated low-poly hands, and optional Rifle/Sniper viewmodels.
import * as THREE from 'three';
import { FPPAudio } from './FPPAudio.js';
import { FPPViewmodel, LOADOUT_ORDER } from './FPPViewmodel.js';
import { isShootThroughObject } from './CampusOptimizer.js';

const DEFAULT_SPAWN = new THREE.Vector3(95, 1.7, 138);

export class FirstPersonController {
  constructor(
    camera,
    domElement,
    {
      getCollisionRoot = () => null,
      getGroundMeshes = () => [],
      getWallGrid = () => null,
      getFloorGrid = () => null,
      getTargetNPCs = () => null,
      getCampusCitizens = () => null,
      getBallisticsFX = () => null,
      getMultiplayer = () => null,
      onModeChange = null,
      onHudUpdate = null,
      onHealthChange = null,
      onCycleGameMode = null,
      onPickupPrompt = null,
      onBrRestart = null,
      onCitizenInteract = null,
      onToggleWeaponTuner = null,
    } = {}
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.getCollisionRoot = getCollisionRoot;
    this.getGroundMeshes = getGroundMeshes;
    this.getWallGrid = getWallGrid;
    this.getFloorGrid = getFloorGrid;
    this.getTargetNPCs = getTargetNPCs;
    this.getCampusCitizens = getCampusCitizens;
    this.getBallisticsFX = getBallisticsFX;
    this.getMultiplayer = getMultiplayer;
    this.onModeChange = onModeChange;
    this.onHudUpdate = onHudUpdate;
    this.onHealthChange = onHealthChange;
    this.onCycleGameMode = onCycleGameMode;
    this.onPickupPrompt = onPickupPrompt;
    this.onBrRestart = onBrRestart;
    this.onCitizenInteract = onCitizenInteract;
    this.onToggleWeaponTuner = onToggleWeaponTuner;
    this.weaponsUnlocked = false;
    this.isBrMode = false;
    this._brDeadGrace = 0;
    this._lastGroundY = 0;
    this._groundHits = [];

    this.enabled = false;
    this.eyeHeight = 1.65;
    this.crouchEyeHeight = 1.02;
    this._currentEyeHeight = this.eyeHeight;
    this.isCrouching = false;
    this._isSprinting = false;
    this._lastWTapTime = 0;
    this._doubleTapWindowMs = 300;
    this._hitmarkerTimer = 0;
    this._damageFeedTimer = 0;
    this.walkSpeed = 6.0;
    this.sprintMultiplier = 1.7;
    this.jumpVelocity = 8.2;
    this.gravity = 21.0;
    this.groundAccel = 16.0;
    this.groundFriction = 12.0;
    this.airAccel = 4.0;
    this.mouseSensitivity = 0.0022;
    this.playerRadius = 0.42;
    this.stepHeight = 0.85;
    this.fppFov = 72;

    // Physics & camera feel state
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.grounded = true;
    this._wasGrounded = true;
    this._bobTimer = 0;
    this._bobOffsetY = 0;
    this._stepReady = true;
    this._landOffsetY = 0;
    this._landVelY = 0;
    this._handLandDipY = 0;
    this._baseFov = camera.fov || 45;
    this._currentFov = this._baseFov;

    // Dynamic spring-damped recoil state (recovers smoothly back to starting sight position)
    this._recoilPitch = 0;
    this._recoilYaw = 0;
    this._recoilRoll = 0;
    this._recoilPitchVel = 0;
    this._recoilYawVel = 0;
    this._recoilRollVel = 0;
    this._recoilTargetPitch = 0;
    this._recoilTargetYaw = 0;
    this._recoilBurst = 0;
    this._timeSinceShot = 10;

    // Player survival health & respawn state (used in Zombie & Free-For-All modes)
    this.maxHealth = 100;
    this.health = 100;
    this.isDead = false;
    this._respawnTimer = 0;
    this._timeSinceDamaged = 10;
    this._damageFlash = 0;
    this._lastKillerLabel = '';

    // Audio & Viewmodel (rendered in dedicated zero-warp viewmodel pass in main.js)
    this.audio = new FPPAudio();
    this.viewmodel = new FPPViewmodel();
    this._lastHudSig = '';

    // Cached overlay DOM refs (optional; resolved lazily)
    this._crosshairEl = null;
    this._scopeEl = null;
    this._blurEl = null;
    this._damageVignetteEl = null;
    this._deathOverlayEl = null;
    this._deathMsgEl = null;

    // Pointer lock / drag look fallback & mouse buttons
    this._pointerLocked = false;
    this._isDragging = false;
    this._primaryDown = false;
    this._holdingGrenade = false;
    this._nearbyPickup = null;
    this._lastMouse = { x: 0, y: 0 };
    this._lastWheelSwitchTime = 0;

    // Input state
    this._keys = new Set();
    this._mobileMove = { x: 0, y: 0, sprint: false };
    this._mobileCrouch = false;

    // Reusable math temporaries
    this._raycaster = new THREE.Raycaster();
    this._down = new THREE.Vector3(0, -1, 0);
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._wishDir = new THREE.Vector3();
    this._rayOrigin = new THREE.Vector3();
    this._horizDir = new THREE.Vector3();
    this._feetPos = new THREE.Vector3();
    this._shotRaycaster = new THREE.Raycaster();
    this._shotNdc = new THREE.Vector2(0, 0);
    this._shotStart = new THREE.Vector3();
    this._shotEnd = new THREE.Vector3();
    this._shotNormal = new THREE.Vector3();
    this._camFwd = new THREE.Vector3();
    this._camRight = new THREE.Vector3();
    this._camUp = new THREE.Vector3();
    this._grenadeVel = new THREE.Vector3();

    this._onKeyDown = (e) => {
      if (!this.enabled) return;
      if (this._isTypingTarget(e.target)) return;
      this.audio.unlock();
      const code = e.code;

      if (this.isDead) {
        if (code === 'Space') {
          if (this.isBrMode) {
            if (this._brDeadGrace <= 0) {
              e.preventDefault();
              this.onBrRestart?.();
            }
          } else if (this._respawnTimer < 2.2) {
            e.preventDefault();
            this.respawnPlayer();
          }
        }
        return;
      }

      if (code === 'Space') {
        e.preventDefault();
        if (this.grounded) {
          this.velocity.y = this.jumpVelocity;
          this.grounded = false;
          this._landVelY += 0.55;
          this._handLandDipY = Math.max(-0.08, this._handLandDipY - 0.03);
          this.audio.playJump();
        }
        return;
      }

      // Double-tap W (or ArrowUp) to sprint; single press walks
      if ((code === 'KeyW' || code === 'ArrowUp') && !e.repeat && !this._keys.has(code)) {
        const now = performance.now();
        if (now - this._lastWTapTime <= this._doubleTapWindowMs) {
          this._isSprinting = true;
          this._lastWTapTime = 0;
        } else {
          this._isSprinting = false;
          this._lastWTapTime = now;
        }
      }

      if (code === 'ShiftLeft' || code === 'ShiftRight') {
        this._isSprinting = false;
        this._keys.add(code);
        return;
      }

      if (code === 'KeyM') {
        this.toggleMute();
        return;
      }
      if (code === 'KeyE' && !e.repeat) {
        if (this.viewmodel.mode === 'hands') {
          this._firePrimary();
        }
        return;
      }
      if (this.weaponsUnlocked) {
        if (code === 'Digit1') {
          this.setWeaponMode('hands');
          return;
        }
        if (code === 'Digit2') {
          this.setWeaponMode('rifle');
          return;
        }
        if (code === 'Digit3') {
          this.setWeaponMode('sniper');
          return;
        }
        if (code === 'Digit4') {
          this.setWeaponMode('m200');
          return;
        }
        if (code === 'Digit5') {
          this.setWeaponMode('m82a1');
          return;
        }
        if (code === 'Digit6') {
          this.setWeaponMode('melee');
          return;
        }
        if (code === 'Digit7') {
          this.setWeaponMode('grenade');
          return;
        }
        if (code === 'KeyR') {
          this.viewmodel.triggerReload(this.audio);
          this._emitHudUpdate(true);
          return;
        }
        if (code === 'KeyF' && !e.repeat) {
          this._tryPickupWeapon();
          return;
        }
        if (code === 'KeyG' && !e.repeat && !e.ctrlKey && !e.shiftKey) {
          this._discardCurrentWeapon();
          return;
        }
        if (code === 'KeyB' && !e.repeat) {
          this.onCycleGameMode?.();
          return;
        }
        if ((code === 'KeyZ' || code === 'KeyV') && !e.repeat) {
          if (this.viewmodel.mode === 'm82a1' && this.viewmodel.isScopedFully()) {
            this.viewmodel.toggleM82Zoom();
            this.audio.playScopeToggle(true);
          } else if (this.viewmodel.mode === 'm200' && this.viewmodel.isScopedFully()) {
            this.viewmodel.toggleM200Zoom();
            this.audio.playScopeToggle(true);
          }
          return;
        }
        if (code === 'KeyT' && !e.repeat) {
          this.onToggleWeaponTuner?.();
          return;
        }
      } else if (code === 'KeyF' && !e.repeat) {
        this._firePrimary();
        return;
      }

      this._keys.add(code);
    };

    this._onKeyUp = (e) => {
      this._keys.delete(e.code);
      if (e.code === 'KeyW' || e.code === 'ArrowUp') {
        this._isSprinting = false;
      }
    };

    this._onMouseMove = (e) => {
      if (!this.enabled) return;
      const sensScale = THREE.MathUtils.clamp(this._currentFov / this.fppFov, 0.2, 1.0);
      let dYaw = 0;
      let dPitch = 0;
      let swayX = 0;
      let swayY = 0;

      if (this._pointerLocked) {
        swayX = e.movementX || 0;
        swayY = e.movementY || 0;
        dYaw = -swayX * this.mouseSensitivity * sensScale;
        dPitch = -swayY * this.mouseSensitivity * sensScale;
      } else if (this._isDragging) {
        swayX = e.clientX - this._lastMouse.x;
        swayY = e.clientY - this._lastMouse.y;
        this._lastMouse.x = e.clientX;
        this._lastMouse.y = e.clientY;
        dYaw = -swayX * this.mouseSensitivity * 1.4 * sensScale;
        dPitch = -swayY * this.mouseSensitivity * 1.4 * sensScale;
      } else {
        return;
      }

      // Absorb manual downward recoil control into active recoil offset so recovery never overshoots down
      if (dPitch < 0 && this._recoilTargetPitch > 0.0005) {
        const absorb = Math.min(this._recoilTargetPitch, -dPitch);
        this._recoilTargetPitch -= absorb;
        this._recoilPitch = Math.max(0, this._recoilPitch - absorb * 0.85);
        dPitch += absorb;
      }

      this.yaw += dYaw;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -Math.PI * 0.47, Math.PI * 0.47);
      this.viewmodel.addMouseSway(swayX, swayY);
    };

    this._onPointerDown = (e) => {
      if (!this.enabled) return;
      this.audio.unlock();
      if (this.isDead) {
        if (e.button === 0) {
          if (this.isBrMode) {
            if (this._brDeadGrace <= 0) this.onBrRestart?.();
          } else if (this._respawnTimer < 2.2) {
            this.respawnPlayer();
          }
        }
        return;
      }

      if (e.button === 2) {
        e.preventDefault();
        // Right-click: nudge citizen when unarmed, ADS/scope for guns, heavy stab for melee, lob for grenade
        const res = this.viewmodel.triggerSecondaryDown(this.audio);
        if (this.viewmodel.mode === 'hands') {
          this._interactCitizen(true);
        } else if (res?.meleeSwing) {
          // CrossFire-style Kukri heavy RMB cleave: trigger whoosh + full-damage hit right at slash apex
          if (this._heavyMeleeTimer) clearTimeout(this._heavyMeleeTimer);
          this._heavyMeleeTimer = setTimeout(() => {
            this._heavyMeleeTimer = null;
            if (this.enabled && !this.isDead && this.viewmodel.mode === 'melee') {
              this.audio?.playMeleeSwing?.(true);
              this._performMeleeAttack(true);
            }
          }, 275);
        } else if (res?.grenadeThrown) {
          this._launchGrenade(true);
        }
        this._emitHudUpdate(true);
        return;
      }

      if (e.button === 1) {
        if (this.viewmodel.mode === 'm82a1' && this.viewmodel.isScopedFully()) {
          e.preventDefault();
          this.viewmodel.toggleM82Zoom();
          this.audio.playScopeToggle(true);
        } else if (this.viewmodel.mode === 'm200' && this.viewmodel.isScopedFully()) {
          e.preventDefault();
          this.viewmodel.toggleM200Zoom();
          this.audio.playScopeToggle(true);
        }
        return;
      }

      if (e.button !== 0) return;

      if (!this._pointerLocked) {
        this._isDragging = true;
        this._lastMouse.x = e.clientX;
        this._lastMouse.y = e.clientY;
        if (this.domElement.requestPointerLock) {
          try {
            this.domElement.requestPointerLock();
          } catch {
            // Pointer lock may be blocked in sandboxed iframes; drag fallback remains active.
          }
        }
      }

      this._primaryDown = true;
      if (this.viewmodel.mode === 'grenade') {
        this._holdingGrenade = this.viewmodel.startGrenadeHold(this.audio);
        this._emitHudUpdate(true);
      } else {
        this._firePrimary();
      }
    };

    this._onPointerUp = (e) => {
      if (e.button === 0) {
        this._isDragging = false;
        this._primaryDown = false;
        if (this._holdingGrenade) {
          this._holdingGrenade = false;
          const res = this.viewmodel.releaseGrenadeThrow(this.audio, false);
          this.getBallisticsFX?.()?.hideGrenadePreview?.();
          if (res?.grenadeThrown) {
            this._launchGrenade(false);
          }
          this._emitHudUpdate(true);
        }
      }
    };

    this._onContextMenu = (e) => {
      if (this.enabled) {
        e.preventDefault();
      }
    };

    this._onPointerLockChange = () => {
      this._pointerLocked = document.pointerLockElement === this.domElement;
    };

    this._onBlur = () => {
      this._keys.clear();
      this._isSprinting = false;
      this._lastWTapTime = 0;
      this._isDragging = false;
      this._primaryDown = false;
      this._holdingGrenade = false;
      if (this.enabled) {
        this.viewmodel.isHoldingGrenade = false;
        this.viewmodel.clearAim?.();
        this.getBallisticsFX?.()?.hideGrenadePreview?.();
      }
    };

    this._onBeforeUnload = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      e.returnValue = '';
    };

    this._onWheel = (e) => {
      if (!this.enabled || !this.weaponsUnlocked) return;
      if (this._isTypingTarget(e.target)) return;
      if (Math.abs(e.deltaY) < 1) return;
      e.preventDefault();
      const now = performance.now();
      if (now - this._lastWheelSwitchTime < 75) return;
      this._lastWheelSwitchTime = now;
      const idx = LOADOUT_ORDER.indexOf(this.viewmodel.getDisplayMode());
      const dir = e.deltaY > 0 ? 1 : -1;
      for (let step = 1; step <= LOADOUT_ORDER.length; step++) {
        const nextIdx = (idx + dir * step + LOADOUT_ORDER.length) % LOADOUT_ORDER.length;
        const candidate = LOADOUT_ORDER[nextIdx];
        if (candidate === 'hands' || this.viewmodel.owned[candidate]) {
          this.setWeaponMode(candidate);
          break;
        }
      }
    };

    this._onFullscreenChange = () => {
      if (this.enabled && document.fullscreenElement) {
        this._lockFppKeys();
      } else {
        this._unlockFppKeys();
      }
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mouseup', this._onPointerUp);
    window.addEventListener('wheel', this._onWheel, { passive: false });
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('beforeunload', this._onBeforeUnload);
    this.domElement.addEventListener('mousedown', this._onPointerDown);
    this.domElement.addEventListener('contextmenu', this._onContextMenu);
    document.addEventListener('pointerlockchange', this._onPointerLockChange);
    document.addEventListener('fullscreenchange', this._onFullscreenChange);
  }

  _lockFppKeys() {
    if (!document.fullscreenElement) return;
    const kb = navigator.keyboard;
    if (kb && typeof kb.lock === 'function') {
      kb.lock([
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        'KeyR',
        'ControlLeft',
        'ControlRight',
        'ShiftLeft',
        'ShiftRight',
      ]).catch(() => {});
    }
  }

  _unlockFppKeys() {
    const kb = navigator.keyboard;
    if (kb && typeof kb.unlock === 'function') {
      try {
        kb.unlock();
      } catch {
        // Ignore
      }
    }
  }

  _isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  _resolveOverlayEls() {
    if (!this._crosshairEl) this._crosshairEl = document.getElementById('crosshair');
    if (!this._scopeEl) this._scopeEl = document.getElementById('sniper-scope');
    if (!this._scopeZoomBadgeEl) this._scopeZoomBadgeEl = document.getElementById('scope-zoom-badge');
    if (!this._blurEl) this._blurEl = document.getElementById('fpp-blur-vignette');
    if (!this._hitmarkerEl) this._hitmarkerEl = document.getElementById('fpp-hitmarker');
    if (!this._damageFeedEl) this._damageFeedEl = document.getElementById('fpp-damage-feed');
    if (!this._damageVignetteEl) this._damageVignetteEl = document.getElementById('fpp-damage-vignette');
    if (!this._deathOverlayEl) this._deathOverlayEl = document.getElementById('fpp-death-overlay');
    if (!this._deathMsgEl) this._deathMsgEl = document.getElementById('fpp-death-msg');
  }

  takeDamage(amount, sourcePos = null, label = 'ENEMY') {
    if (!this.enabled || this.isDead || amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this._timeSinceDamaged = 0;
    this._damageFlash = Math.min(1.0, this._damageFlash + 0.72);
    this._lastKillerLabel = label;

    // Tactile camera flinch + hurt sound
    this._recoilPitchVel += (0.22 + Math.random() * 0.14);
    this._recoilRollVel += (Math.random() > 0.5 ? 1 : -1) * 0.34;
    this.audio.playPlayerHurt(Math.min(1.2, 0.55 + amount / 30));

    if (this.health <= 0) {
      this.isDead = true;
      this._respawnTimer = 3.0;
      this._brDeadGrace = 0.8;
      this._keys.clear();
      this._primaryDown = false;
      this.viewmodel.clearAim?.();
      this._resolveOverlayEls();
      if (this._deathOverlayEl) this._deathOverlayEl.classList.remove('is-hidden');
      if (this._deathMsgEl) {
        if (this.isBrMode) {
          const aliveNpcs = this.getTargetNPCs?.()?.getAliveCount?.() ?? 0;
          const rank = aliveNpcs + 1;
          this._deathMsgEl.textContent = `Eliminated by ${label} · #${rank} Place · Press Space or Click for New BR Match`;
        } else {
          this._deathMsgEl.textContent = `Eliminated by ${label} · Respawning in 3s…`;
        }
      }
    }
    this.onHealthChange?.(Math.ceil(this.health), this.maxHealth, this.isDead);
  }

  healFull() {
    this.health = this.maxHealth;
    this.isDead = false;
    this._respawnTimer = 0;
    this._brDeadGrace = 0;
    this._damageFlash = 0;
    this._resolveOverlayEls();
    this._deathOverlayEl?.classList.add('is-hidden');
    if (this._damageVignetteEl) this._damageVignetteEl.style.opacity = '0';
    this.onHealthChange?.(this.health, this.maxHealth, false);
  }

  setBattleRoyaleLoadout() {
    this._holdingGrenade = false;
    this.viewmodel.isHoldingGrenade = false;
    this.viewmodel.clearAim?.();
    this.getBallisticsFX?.()?.hideGrenadePreview?.();
    this.viewmodel.owned.hands = true;
    this.viewmodel.owned.rifle = false;
    this.viewmodel.owned.sniper = false;
    this.viewmodel.owned.m200 = false;
    this.viewmodel.owned.m82a1 = false;
    this.viewmodel.owned.melee = true;
    this.viewmodel.owned.grenade = false;
    this.viewmodel.ammo.rifle = 0;
    this.viewmodel.ammo.sniper = 0;
    this.viewmodel.ammo.m200 = 0;
    this.viewmodel.ammo.m82a1 = 0;
    this.viewmodel.ammo.grenade = 0;
    this.viewmodel.setMode('hands', this.audio);
    this._emitHudUpdate(true);
  }

  restoreFullLoadout() {
    this._holdingGrenade = false;
    this.viewmodel.isHoldingGrenade = false;
    this.getBallisticsFX?.()?.hideGrenadePreview?.();
    for (const slot of LOADOUT_ORDER) {
      this.viewmodel.owned[slot] = true;
    }
    this.viewmodel.ammo.rifle = 30;
    this.viewmodel.ammo.sniper = 5;
    this.viewmodel.ammo.m200 = 7;
    this.viewmodel.ammo.m82a1 = 10;
    this.viewmodel.ammo.grenade = 3;
    this._emitHudUpdate(true);
  }

  teleportTo(x, y, z) {
    this._feetPos.set(x, y, z);
    this._lastGroundY = y;
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this._wasGrounded = true;
    this._currentEyeHeight = this.eyeHeight;
    this._resetRecoil();
    const dx = 35 - this._feetPos.x;
    const dz = 85 - this._feetPos.z;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = 0.0;
    this.camera.position.set(this._feetPos.x, this._feetPos.y + this.eyeHeight, this._feetPos.z);
    this._applyRotation();
  }

  respawnPlayer() {
    const targets = this.getTargetNPCs?.();
    const pt = targets?.findSafeRespawnPoint?.(this.camera.position, 14, 52);
    if (pt) {
      this._feetPos.set(pt.x, pt.y, pt.z);
      this._lastGroundY = pt.y;
    } else {
      const groundY = this._sampleGroundY(DEFAULT_SPAWN.x, DEFAULT_SPAWN.z, 25);
      this._feetPos.set(DEFAULT_SPAWN.x, groundY, DEFAULT_SPAWN.z);
      this._lastGroundY = groundY;
    }
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this._wasGrounded = true;
    this._resetRecoil();
    this._holdingGrenade = false;
    this.viewmodel.isHoldingGrenade = false;
    this.getBallisticsFX?.()?.hideGrenadePreview?.();
    for (const slot of LOADOUT_ORDER) {
      this.viewmodel.owned[slot] = true;
    }
    this.viewmodel.ammo.rifle = 30;
    this.viewmodel.ammo.sniper = 5;
    this.viewmodel.ammo.m200 = 7;
    this.viewmodel.ammo.m82a1 = 10;
    this.viewmodel.ammo.grenade = 3;
    this.healFull();
    this._emitHudUpdate(true);
  }

  _showHitFeedback(hit) {
    this._resolveOverlayEls();
    this._hitmarkerTimer = hit.isHeadshot ? 0.24 : 0.16;
    this._damageFeedTimer = 1.15;

    if (this._hitmarkerEl) {
      this._hitmarkerEl.classList.add('is-active');
      this._hitmarkerEl.classList.toggle('is-headshot', Boolean(hit.isHeadshot));
    }
    if (this._damageFeedEl) {
      const killTag = hit.isKill ? ' · ELIMINATED' : ` (${hit.remainingHp}/${hit.maxHp} HP)`;
      this._damageFeedEl.textContent = `${hit.zoneLabel} -${hit.damage}${killTag} · ${hit.distance}m`;
      this._damageFeedEl.classList.add('is-visible');
      this._damageFeedEl.classList.toggle('is-headshot', Boolean(hit.isHeadshot));
      this._damageFeedEl.classList.toggle('is-kill', Boolean(hit.isKill && !hit.isHeadshot));
    }
  }

  _applyDynamicRecoil(weaponMode) {
    const isRifleCrouch = weaponMode === 'rifle' && this.isCrouching;
    const aimFactor = THREE.MathUtils.lerp(1.0, 0.74, this.viewmodel.aimProgress);
    const crouchFactor = isRifleCrouch ? 0.42 : this.isCrouching ? 0.68 : 1.0;
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const moveFactor = !this.grounded ? 1.4 : horizSpeed > 1.2 ? (isRifleCrouch ? 1.05 : 1.15) : 1.0;
    const scale = aimFactor * crouchFactor * moveFactor;

    this._timeSinceShot = 0;
    this._recoilBurst = Math.min(30, this._recoilBurst + 1);

    if (weaponMode === 'm82a1') {
      // Heavy .50 BMG anti-materiel semi-auto kick with strong muzzle brake jolt
      const pitchKick = (0.056 + Math.random() * 0.016) * scale;
      const yawKick = (-0.007 - Math.random() * 0.010) * scale;
      this._recoilTargetPitch = Math.min(0.34, this._recoilTargetPitch + pitchKick);
      this._recoilTargetYaw = THREE.MathUtils.clamp(this._recoilTargetYaw + yawKick, -0.16, 0.16);
      this._recoilPitchVel += 1.15 * scale;
      this._recoilYawVel += yawKick * 12.5;
      this._recoilRollVel += (0.36 + Math.random() * 0.14) * scale;
    } else if (weaponMode === 'm200') {
      // Exaggerated heavy .408 CheyTac shoulder kick and camera punch
      const pitchKick = (0.074 + Math.random() * 0.020) * scale;
      const yawKick = (-0.009 - Math.random() * 0.012) * scale;
      this._recoilTargetPitch = Math.min(0.42, this._recoilTargetPitch + pitchKick);
      this._recoilTargetYaw = THREE.MathUtils.clamp(this._recoilTargetYaw + yawKick, -0.18, 0.18);
      this._recoilPitchVel += 1.50 * scale;
      this._recoilYawVel += yawKick * 14.0;
      this._recoilRollVel += (0.48 + Math.random() * 0.16) * scale;
    } else if (weaponMode === 'sniper') {
      // Heavy bolt-action shoulder kick with subtle rightward torque and roll punch
      const pitchKick = (0.044 + Math.random() * 0.012) * scale;
      const yawKick = (-0.005 - Math.random() * 0.008) * scale;
      this._recoilTargetPitch = Math.min(0.28, this._recoilTargetPitch + pitchKick);
      this._recoilTargetYaw = THREE.MathUtils.clamp(this._recoilTargetYaw + yawKick, -0.14, 0.14);
      this._recoilPitchVel += 0.92 * scale;
      this._recoilYawVel += yawKick * 11.0;
      this._recoilRollVel += (0.30 + Math.random() * 0.12) * scale;
    } else {
      // Dynamic rifle recoil: crouched stance heavily stabilizes climb and horizontal sway
      const maxClimb = isRifleCrouch ? 0.13 : 0.22;
      const maxYaw = isRifleCrouch ? 0.065 : 0.13;
      const horizStab = isRifleCrouch ? 0.45 : 1.0;
      const climbDamp = Math.max(0.32, 1.0 - this._recoilTargetPitch / maxClimb);
      const pitchKick = (0.011 + Math.random() * 0.0055) * scale * climbDamp;
      const wave = Math.sin(this._recoilBurst * 0.65) * (this._recoilBurst > 2 ? 0.0085 : 0.0028);
      const jitter = (Math.random() - 0.5) * (this._recoilBurst > 2 ? 0.018 : 0.007);
      const yawKick = (wave + jitter) * scale * horizStab;

      this._recoilTargetPitch = Math.min(maxClimb, this._recoilTargetPitch + pitchKick);
      this._recoilTargetYaw = THREE.MathUtils.clamp(this._recoilTargetYaw + yawKick, -maxYaw, maxYaw);
      this._recoilPitchVel += (0.28 + Math.random() * 0.10) * scale;
      this._recoilYawVel += yawKick * 13.0;
      this._recoilRollVel += (Math.random() > 0.5 ? 1 : -1) * (0.14 + Math.random() * 0.08) * scale;
    }
  }

  _updateRecoil(safeDt) {
    this._timeSinceShot += safeDt;
    const isRifleCrouch = this.isCrouching && this.viewmodel.mode === 'rifle';
    const crouchRecMult = isRifleCrouch ? 1.5 : 1.0;

    // Regenerate recoil target back toward starting sight position once trigger pauses
    if (this._timeSinceShot > 0.085) {
      const recRate = (this._timeSinceShot > 0.22 ? 6.8 : 2.6) * crouchRecMult;
      const decay = Math.exp(-recRate * safeDt);
      this._recoilTargetPitch *= decay;
      this._recoilTargetYaw *= decay;
      if (Math.abs(this._recoilTargetPitch) < 0.0002) this._recoilTargetPitch = 0;
      if (Math.abs(this._recoilTargetYaw) < 0.0002) this._recoilTargetYaw = 0;
    }

    if (this._timeSinceShot > 0.28 && this._recoilBurst > 0) {
      this._recoilBurst = Math.max(0, this._recoilBurst - safeDt * (isRifleCrouch ? 26 : 18));
    }

    // 2-substep critically damped spring for snappy kick and smooth sight return
    const subDt = safeDt * 0.5;
    const stiffness = 145;
    const damping = 22.5;
    const rollStiffness = 115;
    const rollDamping = 17;

    for (let s = 0; s < 2; s++) {
      const aP = (this._recoilTargetPitch - this._recoilPitch) * stiffness - this._recoilPitchVel * damping;
      this._recoilPitchVel += aP * subDt;
      this._recoilPitch += this._recoilPitchVel * subDt;

      const aY = (this._recoilTargetYaw - this._recoilYaw) * stiffness - this._recoilYawVel * damping;
      this._recoilYawVel += aY * subDt;
      this._recoilYaw += this._recoilYawVel * subDt;

      const aR = -this._recoilRoll * rollStiffness - this._recoilRollVel * rollDamping;
      this._recoilRollVel += aR * subDt;
      this._recoilRoll += this._recoilRollVel * subDt;
    }
  }

  _resetRecoil() {
    this._recoilPitch = 0;
    this._recoilYaw = 0;
    this._recoilRoll = 0;
    this._recoilPitchVel = 0;
    this._recoilYawVel = 0;
    this._recoilRollVel = 0;
    this._recoilTargetPitch = 0;
    this._recoilTargetYaw = 0;
    this._recoilBurst = 0;
    this._timeSinceShot = 10;
  }

  _performMeleeAttack(heavy = false) {
    const reach = heavy ? 3.15 : 2.6;
    const weaponTag = heavy ? 'melee_heavy' : 'melee';

    // Subtle swing camera punch (heavy left-to-right chop kicks roll rightward)
    this._recoilPitchVel += heavy ? 0.16 : 0.08;
    this._recoilRollVel += heavy ? 0.28 : 0.14;

    this._shotNdc.set(0, 0);
    this._shotRaycaster.setFromCamera(this._shotNdc, this.camera);
    this._shotRaycaster.near = 0.15;
    this._shotRaycaster.far = reach;

    let worldHit = null;
    const collisionRoot = this.getCollisionRoot?.();
    if (collisionRoot) {
      const worldHits = this._shotRaycaster.intersectObject(collisionRoot, true);
      for (let i = 0; i < worldHits.length; i++) {
        const wh = worldHits[i];
        if (!wh.object?.visible) continue;
        worldHit = wh;
        break;
      }
    }

    const maxNpcDist = worldHit ? worldHit.distance : reach;
    const targets = this.getTargetNPCs?.();
    let npcHit = null;
    if (targets) {
      const sweepOffsets = heavy ? [0, -0.075, 0.075] : [0];
      for (let i = 0; i < sweepOffsets.length; i++) {
        this._shotNdc.set(sweepOffsets[i], 0);
        npcHit = targets.raycastShot(this.camera, weaponTag, maxNpcDist, this._shotNdc);
        if (npcHit) break;
      }
      this._shotNdc.set(0, 0);
    }
    const ballistics = this.getBallisticsFX?.();

    if (npcHit) {
      this.audio.playMeleeHit(true);
      this.audio.playHitmarker(npcHit.isHeadshot, npcHit.isKill);
      this._showHitFeedback(npcHit);
      ballistics?.spawnMeleeImpact(npcHit.point, npcHit.normal, true);
    } else if (worldHit) {
      this._camFwd.copy(this._shotRaycaster.ray.direction).normalize();
      if (worldHit.face) {
        this._shotNormal
          .copy(worldHit.face.normal)
          .transformDirection(worldHit.object.matrixWorld)
          .normalize();
        if (this._shotNormal.dot(this._camFwd) > 0) {
          this._shotNormal.negate();
        }
      } else {
        this._shotNormal.copy(this._camFwd).negate();
      }
      this.audio.playMeleeHit(false);
      ballistics?.spawnMeleeImpact(worldHit.point, this._shotNormal, false);
    }
  }

  _launchGrenade(underhand = false) {
    const ballistics = this.getBallisticsFX?.();
    if (!ballistics) return;

    this._camFwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this._camRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
    this._camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();

    this._shotStart
      .copy(this.camera.position)
      .addScaledVector(this._camFwd, 0.55)
      .addScaledVector(this._camRight, 0.18)
      .addScaledVector(this._camUp, -0.12);

    const throwSpeed = underhand ? 9.5 : 17.5;
    const loftUp = underhand ? 3.2 : 4.2;
    this._grenadeVel
      .copy(this._camFwd)
      .multiplyScalar(throwSpeed)
      .addScaledVector(this._camUp, loftUp)
      .addScaledVector(this.velocity, 0.45);

    this._recoilPitchVel += underhand ? 0.08 : 0.18;
    this._recoilRollVel -= underhand ? 0.08 : 0.16;

    this.getMultiplayer?.()?.reportGrenade?.(this._shotStart, this._grenadeVel, 3.0, 8.5, 160);

    ballistics.spawnGrenade({
      origin: this._shotStart,
      velocity: this._grenadeVel,
      fuseSeconds: 3.0,
      radius: 8.5,
      maxDamage: 160,
      floorGrid: this.getFloorGrid?.(),
      wallGrid: this.getWallGrid?.(),
      onBounce: (speed) => {
        this.audio.playGrenadeBounce(speed);
      },
      onExplode: (pos, radius, maxDamage) => {
        const dist = this.camera.position.distanceTo(pos);
        this.audio.playExplosion(dist);

        // Distance-attenuated camera blast shake
        if (dist < 32) {
          const shake = Math.pow(1 - dist / 32, 1.6);
          this._recoilPitchVel += (0.55 + Math.random() * 0.35) * shake;
          this._recoilRollVel += (Math.random() > 0.5 ? 1 : -1) * 0.65 * shake;
          this._recoilYawVel += (Math.random() - 0.5) * 0.5 * shake;
        }

        const targets = this.getTargetNPCs?.();
        const hit = targets?.applyExplosionDamage(pos, radius, maxDamage);
        if (hit) {
          this.audio.playHitmarker(false, hit.isKill);
          this._showHitFeedback(hit);
        }
      },
    });
  }

  _interactCitizen(isNudge = false) {
    const hit = this.getCampusCitizens?.()?.interactFromFpp?.(this.camera, { isNudge });
    if (hit) {
      this.onCitizenInteract?.(hit);
    }
    return hit;
  }

  _firePrimary() {
    const res = this.viewmodel.triggerPrimary(this.audio);
    if (res?.handInteract) {
      this._interactCitizen(false);
      return;
    }
    if (res?.meleeSwing) {
      this._performMeleeAttack(false);
      this._emitHudUpdate(true);
      return;
    }
    if (res?.grenadeThrown) {
      this._launchGrenade(false);
      this._emitHudUpdate(true);
      return;
    }
    if (res?.fired) {
      const isSniperClass = res.weapon === 'sniper' || res.weapon === 'm200' || res.weapon === 'm82a1';
      const maxRange = res.weapon === 'm200' ? 460 : res.weapon === 'm82a1' ? 420 : res.weapon === 'sniper' ? 360 : 240;

      // Realistic dispersion: crouching with a rifle dramatically tightens both hipfire & ADS accuracy
      const aiming = this.viewmodel.aimProgress > 0.55;
      const isRifleCrouch = res.weapon === 'rifle' && this.isCrouching;
      const crouchSpread = isRifleCrouch ? 0.28 : this.isCrouching ? 0.65 : 1.0;
      const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      const moveSpread = !this.grounded ? 1.8 : horizSpeed > 1.2 ? (isRifleCrouch ? 1.06 : 1.25) : 1.0;
      const burstPerShot = isRifleCrouch ? 0.0012 : 0.0028;
      const burstCap = isRifleCrouch ? 0.011 : 0.026;
      const spreadRadius = aiming
        ? (res.weapon === 'm200' ? 0.00022 : res.weapon === 'm82a1' ? 0.00035 : res.weapon === 'sniper' ? 0.0004 : isRifleCrouch ? 0.0005 : 0.002)
        : (0.005 + Math.min(burstCap, this._recoilBurst * burstPerShot)) * crouchSpread * moveSpread;
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(Math.random()) * spreadRadius;
      this._shotNdc.set(Math.cos(ang) * rad, Math.sin(ang) * rad);

      this._shotRaycaster.setFromCamera(this._shotNdc, this.camera);
      this._shotRaycaster.near = 0.25;
      this._shotRaycaster.far = maxRange;

      // 1) Raycast static campus world (buildings, walls, ground) strictly on shot fired
      let worldHit = null;
      const collisionRoot = this.getCollisionRoot?.();
      if (collisionRoot) {
        const worldHits = this._shotRaycaster.intersectObject(collisionRoot, true);
        for (let i = 0; i < worldHits.length; i++) {
          const wh = worldHits[i];
          if (!wh.object?.visible) continue;
          if (isShootThroughObject(wh.object)) continue;
          worldHit = wh;
          break;
        }
      }

      // 2) Raycast remote online players & NPCs up to worldHit distance so walls block shots
      const maxNpcDist = worldHit ? worldHit.distance : maxRange;
      const mp = this.getMultiplayer?.();
      const mpHit = mp?.connected
        ? mp.raycastRemotePlayer(this.camera, res.weapon, maxNpcDist, this._shotNdc)
        : null;
      const npcMaxDist = mpHit ? mpHit.distance : maxNpcDist;
      const targets = this.getTargetNPCs?.();
      const npcHit = targets
        ? targets.raycastShot(this.camera, res.weapon, npcMaxDist, this._shotNdc)
        : null;
      const activeMpHit = mpHit && !npcHit ? mpHit : null;
      if (activeMpHit) {
        mp.reportHit(activeMpHit, res.weapon);
        this.audio.playHitmarker(activeMpHit.isHeadshot, activeMpHit.isKill);
        this._showHitFeedback({ ...activeMpHit, npcLabel: activeMpHit.name });
      } else if (npcHit && !npcHit.ragdollOnly) {
        this.audio.playHitmarker(npcHit.isHeadshot, npcHit.isKill);
        this._showHitFeedback(npcHit);
      }

      // 3) Spawn bullet tracer + vapor trail and fading impact mark on world surfaces
      const ballistics = this.getBallisticsFX?.();
      if (ballistics) {
        this._camFwd.copy(this._shotRaycaster.ray.direction).normalize();
        this._camRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
        this._camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();

        const rightOff = aiming ? 0.0 : isSniperClass ? 0.16 : 0.14;
        const downOff = aiming ? -0.06 : -0.11;
        const fwdOff = res.weapon === 'm82a1' ? 0.85 : res.weapon === 'sniper' ? 0.82 : 0.65;
        const fxWeaponMode = isSniperClass ? 'sniper' : res.weapon;

        this._shotStart
          .copy(this.camera.position)
          .addScaledVector(this._camFwd, fwdOff)
          .addScaledVector(this._camRight, rightOff)
          .addScaledVector(this._camUp, downOff);

        const remoteEnd = activeMpHit
          ? activeMpHit.point
          : npcHit
            ? npcHit.point
            : worldHit
              ? worldHit.point
              : this._shotEnd.copy(this.camera.position).addScaledVector(this._camFwd, maxRange);
        mp?.reportShot?.(res.weapon, this._shotStart, remoteEnd);

        if (activeMpHit) {
          ballistics.spawnShot({
            start: this._shotStart,
            end: activeMpHit.point,
            normal: activeMpHit.normal,
            hitWorld: false,
            hitNpc: true,
            weaponMode: fxWeaponMode,
          });
        } else if (npcHit) {
          ballistics.spawnShot({
            start: this._shotStart,
            end: npcHit.point,
            normal: npcHit.normal,
            hitWorld: false,
            hitNpc: true,
            weaponMode: fxWeaponMode,
          });
        } else if (worldHit) {
          if (worldHit.face) {
            this._shotNormal
              .copy(worldHit.face.normal)
              .transformDirection(worldHit.object.matrixWorld)
              .normalize();
            // Ensure decal faces toward the shooter even on DoubleSide meshes
            if (this._shotNormal.dot(this._camFwd) > 0) {
              this._shotNormal.negate();
            }
          } else {
            this._shotNormal.copy(this._camFwd).negate();
          }
          ballistics.spawnShot({
            start: this._shotStart,
            end: worldHit.point,
            normal: this._shotNormal,
            hitWorld: true,
            hitNpc: false,
            weaponMode: fxWeaponMode,
          });
        } else {
          this._shotEnd.copy(this.camera.position).addScaledVector(this._camFwd, maxRange);
          ballistics.spawnShot({
            start: this._shotStart,
            end: this._shotEnd,
            normal: null,
            hitWorld: false,
            hitNpc: false,
            weaponMode: fxWeaponMode,
          });
        }
      }

      if (res.recoilPitch) {
        this._applyDynamicRecoil(res.weapon);
      }
      this._emitHudUpdate(true);
    } else if (res?.empty) {
      this._emitHudUpdate(true);
    }
  }

  _discardCurrentWeapon() {
    if (this.viewmodel.mode === 'hands') return;
    const ballistics = this.getBallisticsFX?.();
    const customMesh = this.viewmodel.cloneDroppedModel(this.viewmodel.mode);
    const dropped = this.viewmodel.dropMode(this.viewmodel.mode, this.audio);
    if (!dropped) return;

    this._holdingGrenade = false;
    ballistics?.hideGrenadePreview?.();

    if (ballistics) {
      this._camFwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this._camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
      this._shotStart
        .copy(this.camera.position)
        .addScaledVector(this._camFwd, 0.72)
        .addScaledVector(this._camUp, -0.22);
      this._grenadeVel
        .copy(this._camFwd)
        .multiplyScalar(4.5)
        .addScaledVector(this._camUp, 2.2)
        .addScaledVector(this.velocity, 0.4);

      ballistics.spawnDroppedWeapon({
        mode: dropped.mode,
        label: dropped.label,
        ammo: dropped.ammo,
        origin: this._shotStart,
        velocity: this._grenadeVel,
        floorGrid: this.getFloorGrid?.(),
        wallGrid: this.getWallGrid?.(),
        customMesh,
      });
    }
    this._emitHudUpdate(true);
  }

  _tryPickupWeapon() {
    if (!this._nearbyPickup) return;
    const ballistics = this.getBallisticsFX?.();
    const drop = this._nearbyPickup;
    this._nearbyPickup = null;
    this.onPickupPrompt?.(null);

    if (ballistics) {
      ballistics.removeDroppedWeapon(drop.id);
    }
    this.viewmodel.pickupMode(drop.mode, drop.ammo, this.audio);
    this._emitHudUpdate(true);
  }

  setWeaponsUnlocked(unlocked) {
    this.weaponsUnlocked = Boolean(unlocked);
    if (!this.weaponsUnlocked) {
      this._holdingGrenade = false;
      this.viewmodel.isHoldingGrenade = false;
      this.viewmodel.clearAim?.();
      this.getBallisticsFX?.()?.hideGrenadePreview?.();
      this.viewmodel.setMode('hands', null);
      this._emitHudUpdate(true);
    }
  }

  setWeaponMode(mode) {
    if (!this.weaponsUnlocked && mode !== 'hands') return;
    if (this.viewmodel.setMode(mode, this.audio)) {
      this._holdingGrenade = false;
      this.getBallisticsFX?.()?.hideGrenadePreview?.();
      this.audio.playHolster();
      this._emitHudUpdate(true);
    }
  }

  toggleMute() {
    this.audio.setMuted(!this.audio.muted);
    this._emitHudUpdate(true);
  }

  isMuted() {
    return this.audio.muted;
  }

  _emitHudUpdate(force = false) {
    const st = this.viewmodel.getAmmoState();
    const ownedSig = LOADOUT_ORDER.map((k) => (this.viewmodel.owned[k] ? '1' : '0')).join('');
    const sig = `${st.mode}|${st.current}|${st.isReloading}|${st.isSwitching}|${this.audio.muted}|${ownedSig}`;
    if (!force && sig === this._lastHudSig) return;
    this._lastHudSig = sig;
    this.onHudUpdate?.({ ...st, owned: { ...this.viewmodel.owned }, muted: this.audio.muted });
  }

  isEnabled() {
    return this.enabled;
  }

  enter(spawnPos = null) {
    if (this.enabled) return;
    this.enabled = true;
    this._keys.clear();
    this._primaryDown = false;
    this.velocity.set(0, 0, 0);
    this._bobTimer = 0;
    this._bobOffsetY = 0;
    this._stepReady = true;
    this._landOffsetY = 0;
    this._landVelY = 0;
    this._handLandDipY = 0;
    this._resetRecoil();
    this.healFull();

    this._baseFov = this.camera.fov || 45;
    this._baseNear = this.camera.near || 0.8;
    this._baseFar = this.camera.far || 1800;
    this._currentFov = this.fppFov;
    this.camera.fov = this.fppFov;
    this.camera.near = 0.25;
    this.camera.far = 1200;
    this.camera.updateProjectionMatrix();

    this.viewmodel.setVisible(true);
    this._resolveOverlayEls();
    this._blurEl?.classList.remove('is-hidden');
    this.audio.startAmbience();

    // Start at street level or requested position facing campus center
    if (spawnPos) {
      this._feetPos.set(spawnPos.x, spawnPos.y, spawnPos.z);
      this._lastGroundY = spawnPos.y;
    } else {
      const groundY = this._sampleGroundY(DEFAULT_SPAWN.x, DEFAULT_SPAWN.z, 25);
      this._feetPos.set(DEFAULT_SPAWN.x, groundY, DEFAULT_SPAWN.z);
      this._lastGroundY = groundY;
    }
    this.grounded = true;
    this._wasGrounded = true;

    // Face toward campus center (35, 4, 85)
    const dx = 35 - this._feetPos.x;
    const dz = 85 - this._feetPos.z;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = 0.0;

    this.camera.position.set(this._feetPos.x, this._feetPos.y + this.eyeHeight, this._feetPos.z);
    this._applyRotation();
    this._lockFppKeys();

    this._emitHudUpdate(true);
    this.onModeChange?.(true);
  }

  exit() {
    if (!this.enabled) return;
    this.enabled = false;
    this._keys.clear();
    this._isDragging = false;
    this._primaryDown = false;
    this.velocity.set(0, 0, 0);
    this._bobOffsetY = 0;
    this._landOffsetY = 0;
    this._landVelY = 0;
    this._handLandDipY = 0;

    this.viewmodel.isAiming = false;
    this.viewmodel.isHoldingGrenade = false;
    this._holdingGrenade = false;
    this._nearbyPickup = null;
    this.onPickupPrompt?.(null);
    this.getBallisticsFX?.()?.hideGrenadePreview?.();
    this.viewmodel.setVisible(false);
    this.audio.stopAmbience();

    this._resolveOverlayEls();
    this._scopeEl?.classList.add('is-hidden');
    this._blurEl?.classList.add('is-hidden');
    this._deathOverlayEl?.classList.add('is-hidden');
    if (this._damageVignetteEl) this._damageVignetteEl.style.opacity = '0';
    if (this._blurEl) {
      this._blurEl.style.setProperty('--fpp-blur-px', '0px');
      this._blurEl.style.setProperty('--fpp-blur-opacity', '0');
    }

    if (document.pointerLockElement === this.domElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }

    this._unlockFppKeys();
    this._resetRecoil();

    // Restore base FOV & Orbit depth planes (high far-distance precision)
    this.camera.fov = this._baseFov;
    this.camera.near = this._baseNear ?? 0.8;
    this.camera.far = this._baseFar ?? 1800;
    this.camera.updateProjectionMatrix();

    this.onModeChange?.(false);
  }

  toggle() {
    if (this.enabled) this.exit();
    else this.enter();
  }

  _applyRotation() {
    const finalPitch = THREE.MathUtils.clamp(this.pitch + this._recoilPitch, -Math.PI * 0.47, Math.PI * 0.47);
    this._euler.set(finalPitch, this.yaw + this._recoilYaw, this._recoilRoll, 'YXZ');
    this.camera.quaternion.setFromEuler(this._euler);
  }

  _sampleGroundY(x, z, currentFeetY) {
    const maxY = currentFeetY + this.stepHeight + 0.05;
    const floorGrid = this.getFloorGrid?.();
    if (floorGrid) {
      const y = floorGrid.sampleY(x, z, maxY);
      if (y !== null) return y;
    }

    const groundMeshes = this.getGroundMeshes?.();

    // Fallback: cast downward from just above stepHeight relative to feet
    this._rayOrigin.set(x, currentFeetY + this.stepHeight + 0.5, z);
    this._raycaster.set(this._rayOrigin, this._down);
    this._raycaster.near = 0.0;
    this._raycaster.far = 40.0;

    if (groundMeshes && groundMeshes.length > 0) {
      this._groundHits.length = 0;
      for (let m = 0; m < groundMeshes.length; m++) {
        const mesh = groundMeshes[m];
        if (!mesh || !mesh.visible) continue;
        const box = mesh.geometry?.boundingBox;
        if (box && (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z)) {
          continue;
        }
        this._raycaster.intersectObject(mesh, false, this._groundHits);
      }
      if (this._groundHits.length > 0) {
        let bestY = -Infinity;
        for (let i = 0; i < this._groundHits.length; i++) {
          const py = this._groundHits[i].point.y;
          if (py <= maxY && py > bestY) bestY = py;
        }
        if (bestY > -Infinity) return bestY;
      }
      return 0;
    }

    const root = this.getCollisionRoot?.();
    if (!root) return 0;

    const hits = this._raycaster.intersectObject(root, true);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (!h.object?.visible) continue;
      if (h.point.y <= maxY) {
        return h.point.y;
      }
    }
    return 0;
  }

  _checkWallBlocked(originX, feetY, originZ, dirX, dirZ, dist) {
    const wallGrid = this.getWallGrid?.();
    if (wallGrid) {
      const nextX = originX + dirX * (dist - this.playerRadius);
      const nextZ = originZ + dirZ * (dist - this.playerRadius);
      return wallGrid.isBlocked(nextX, feetY, nextZ, this.playerRadius);
    }

    const root = this.getCollisionRoot?.();
    if (!root) return false;
    this._horizDir.set(dirX, 0, dirZ);
    const len = this._horizDir.length();
    if (len < 1e-4) return false;
    this._horizDir.divideScalar(len);

    this._raycaster.near = 0.05;
    this._raycaster.far = dist;

    for (const hOffset of [0.75, 1.35]) {
      this._rayOrigin.set(originX, feetY + hOffset, originZ);
      this._raycaster.set(this._rayOrigin, this._horizDir);
      const hits = this._raycaster.intersectObject(root, true);
      for (let i = 0; i < hits.length; i++) {
        if (hits[i].object?.visible) return true;
      }
    }
    return false;
  }

  update(dt) {
    if (!this.enabled) return;
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.05);

    // Decay red damage vignette flash
    this._resolveOverlayEls();
    if (this._damageFlash > 0) {
      this._damageFlash = Math.max(0, this._damageFlash - safeDt * 2.2);
    }
    if (this._damageVignetteEl) {
      const lowHpPulse = !this.isDead && this.health < 35 ? (1 - this.health / 35) * 0.45 : 0;
      const alpha = this.isDead ? 0.65 : Math.min(0.85, Math.max(this._damageFlash * 0.72, lowHpPulse));
      this._damageVignetteEl.style.opacity = alpha.toFixed(2);
    }

    // Handle player death & respawn countdown
    if (this.isDead) {
      this._currentEyeHeight = THREE.MathUtils.lerp(this._currentEyeHeight, 0.35, 1 - Math.exp(-6 * safeDt));
      this.camera.position.set(this._feetPos.x, this._feetPos.y + this._currentEyeHeight, this._feetPos.z);
      this._euler.set(0.25, this.yaw, 0.32, 'YXZ');
      this.camera.quaternion.setFromEuler(this._euler);
      if (this.isBrMode) {
        this._brDeadGrace = Math.max(0, this._brDeadGrace - safeDt);
      } else {
        this._respawnTimer -= safeDt;
        if (this._deathMsgEl) {
          const secs = Math.max(1, Math.ceil(this._respawnTimer));
          this._deathMsgEl.textContent = `Eliminated by ${this._lastKillerLabel} · Respawning in ${secs}s (or press Space)`;
        }
        if (this._respawnTimer <= 0) {
          this.respawnPlayer();
        }
      }
      return;
    }

    // Out-of-combat health regeneration
    this._timeSinceDamaged += safeDt;
    if (this.health < this.maxHealth && this._timeSinceDamaged > 5.5) {
      const prev = Math.ceil(this.health);
      this.health = Math.min(this.maxHealth, this.health + safeDt * 14);
      if (Math.ceil(this.health) !== prev) {
        this.onHealthChange?.(Math.ceil(this.health), this.maxHealth, false);
      }
    }

    // Hold-to-fire for automatic rifle
    if (this._primaryDown && this.viewmodel.mode === 'rifle') {
      this._firePrimary();
    }

    this._updateRecoil(safeDt);
    this._applyRotation();

    // Forward & right vectors on XZ plane
    this._forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    let moveF = this._mobileMove.y || 0;
    let moveR = this._mobileMove.x || 0;
    if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) moveF += 1;
    if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) moveF -= 1;
    if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) moveR += 1;
    if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) moveR -= 1;

    this.isCrouching =
      this._mobileCrouch || this._keys.has('ShiftLeft') || this._keys.has('ShiftRight');
    if (this._mobileMove.sprint && moveF > 0.3 && !this.isCrouching && !this.viewmodel.isAiming) {
      this._isSprinting = true;
    } else if (moveF <= 0 || this.isCrouching || this.viewmodel.isAiming) {
      this._isSprinting = false;
    }
    const isSprinting = this._isSprinting;
    const aimSpeedScale = this.viewmodel.isAiming ? 0.58 : 1.0;
    const crouchSpeedScale = this.isCrouching ? 0.55 : 1.0;
    const targetSpeed =
      this.walkSpeed *
      (isSprinting ? this.sprintMultiplier : 1.0) *
      aimSpeedScale *
      crouchSpeedScale;

    this._wishDir.set(0, 0, 0);
    if (moveF !== 0 || moveR !== 0) {
      this._wishDir
        .addScaledVector(this._forward, moveF)
        .addScaledVector(this._right, moveR)
        .normalize();
    }

    // Smooth ground friction & acceleration
    const accel = this.grounded ? this.groundAccel : this.airAccel;
    if (this._wishDir.lengthSq() > 0) {
      const targetVx = this._wishDir.x * targetSpeed;
      const targetVz = this._wishDir.z * targetSpeed;
      const blend = 1 - Math.exp(-accel * safeDt);
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, targetVx, blend);
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, targetVz, blend);
    } else if (this.grounded) {
      const damping = Math.exp(-this.groundFriction * safeDt);
      this.velocity.x *= damping;
      this.velocity.z *= damping;
      if (Math.abs(this.velocity.x) < 0.01) this.velocity.x = 0;
      if (Math.abs(this.velocity.z) < 0.01) this.velocity.z = 0;
    }

    // Horizontal movement with spatial wall collision
    const dx = this.velocity.x * safeDt;
    const dz = this.velocity.z * safeDt;
    if (Math.abs(dx) > 1e-5) {
      const blockedX = this._checkWallBlocked(
        this._feetPos.x,
        this._feetPos.y,
        this._feetPos.z,
        Math.sign(dx),
        0,
        this.playerRadius + Math.abs(dx)
      );
      if (!blockedX) this._feetPos.x += dx;
      else this.velocity.x = 0;
    }
    if (Math.abs(dz) > 1e-5) {
      const blockedZ = this._checkWallBlocked(
        this._feetPos.x,
        this._feetPos.y,
        this._feetPos.z,
        0,
        Math.sign(dz),
        this.playerRadius + Math.abs(dz)
      );
      if (!blockedZ) this._feetPos.z += dz;
      else this.velocity.z = 0;
    }

    // Gravity, ground snapping, and landing impact detection
    const preFallVelY = this.velocity.y;
    this.velocity.y -= this.gravity * safeDt;
    this._feetPos.y += this.velocity.y * safeDt;

    const needsGroundSample = !this.grounded || Math.abs(dx) > 1e-4 || Math.abs(dz) > 1e-4;
    const groundY = needsGroundSample
      ? this._sampleGroundY(this._feetPos.x, this._feetPos.z, this._feetPos.y)
      : this._lastGroundY;
    if (needsGroundSample) {
      this._lastGroundY = groundY;
    }

    if (this._feetPos.y <= groundY) {
      this._feetPos.y = groundY;
      // Trigger damped camera bounce + hand dip on landing
      if (!this._wasGrounded && preFallVelY < -2.2) {
        const impact = Math.min(14, -preFallVelY);
        this._landVelY = -impact * 0.22;
        this._handLandDipY = -Math.min(0.11, impact * 0.011);
        this.audio.playLand(impact / 11.0);
      }
      this.velocity.y = 0;
      this.grounded = true;
    } else if (this._feetPos.y - groundY > 0.12) {
      this.grounded = false;
    }
    this._wasGrounded = this.grounded;

    // Damped spring integration for camera landing bounce & hand dip recovery
    const springAcc = -150 * this._landOffsetY - 19 * this._landVelY;
    this._landVelY += springAcc * safeDt;
    this._landOffsetY += this._landVelY * safeDt;
    if (Math.abs(this._landOffsetY) < 0.0005 && Math.abs(this._landVelY) < 0.005) {
      this._landOffsetY = 0;
      this._landVelY = 0;
    }
    this._handLandDipY = THREE.MathUtils.lerp(this._handLandDipY, 0, 1 - Math.exp(-11 * safeDt));

    // Ocean-wave head bobbing + procedural footstep sync + soft landing lerp
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const isWalking = this.grounded && horizSpeed > 0.35;
    const smoothLerp = 1 - Math.exp(-8 * safeDt);
    const aimBobScale = (1 - this.viewmodel.aimProgress * 0.78) * (this.isCrouching ? 0.5 : 1.0);

    if (isWalking) {
      const freq = isSprinting ? 13.0 : this.isCrouching ? 7.5 : 10.0;
      const bobAmp = (isSprinting ? 0.08 : 0.06) * aimBobScale;
      this._bobTimer += safeDt * freq;

      const wave = Math.sin(this._bobTimer);
      this._bobOffsetY = THREE.MathUtils.lerp(
        this._bobOffsetY,
        wave * bobAmp,
        1 - Math.exp(-16 * safeDt)
      );

      // Sync procedural footstep to bottom trough of head bob
      if (wave < -0.82 && this._stepReady) {
        this._stepReady = false;
        this.audio.playFootstep(isSprinting);
      } else if (wave > 0.2) {
        this._stepReady = true;
      }
    } else {
      this._bobOffsetY = THREE.MathUtils.lerp(this._bobOffsetY, 0, smoothLerp);
      if (Math.abs(this._bobOffsetY) < 0.0005) this._bobOffsetY = 0;
      this._stepReady = true;
    }

    // Smooth crouch eye height transition
    const targetEye = this.isCrouching ? this.crouchEyeHeight : this.eyeHeight;
    this._currentEyeHeight = THREE.MathUtils.lerp(
      this._currentEyeHeight,
      targetEye,
      1 - Math.exp(-12 * safeDt)
    );

    // Update articulated low-poly hands / optional rifle & sniper viewmodels
    const blurIntensity = this.viewmodel.update(safeDt, {
      isWalking,
      isSprinting,
      bobTimer: this._bobTimer,
      landDipY: this._handLandDipY,
      jumpVelY: this.grounded ? 0 : this.velocity.y,
    });

    // Dynamic FOV across walk, sprint, Rifle ADS, and Sniper Scope (with 4x/8x on M82A1)
    const activeAdsFov = this.viewmodel.getActiveAdsFov();
    let desiredFov = this.fppFov;
    if (this.viewmodel.aimProgress > 0.01 && this.viewmodel.mode !== 'hands') {
      desiredFov = THREE.MathUtils.lerp(this.fppFov, activeAdsFov, this.viewmodel.aimProgress);
    } else if (isSprinting && horizSpeed > 2.0) {
      desiredFov = this.fppFov + 6;
    }

    if (Math.abs(desiredFov - this._currentFov) > 0.02) {
      this._currentFov = THREE.MathUtils.lerp(
        this._currentFov,
        desiredFov,
        1 - Math.exp(-12 * safeDt)
      );
      this.camera.fov = this._currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Sync Sniper Scope overlay, M82A1 4x/8x Zoom Badge, Crosshair, Hitmarker, and Blur
    this._resolveOverlayEls();
    const scoped = this.viewmodel.isScopedFully();
    if (this._scopeEl) {
      this._scopeEl.classList.toggle('is-hidden', !scoped);
    }
    if (this._scopeZoomBadgeEl) {
      const isM82 = this.viewmodel.mode === 'm82a1';
      const isM200 = this.viewmodel.mode === 'm200';
      const showZoom = scoped && (isM82 || isM200);
      this._scopeZoomBadgeEl.classList.toggle('is-hidden', !showZoom);
      if (showZoom) {
        const curZoom = isM200 ? this.viewmodel.m200Zoom : this.viewmodel.m82a1Zoom;
        const nextHint = isM200
          ? (curZoom === 5 ? '10×' : 'Exit')
          : (curZoom === 4 ? '8×' : 'Exit');
        const zText = `${curZoom}× · [RMB] ${nextHint}`;
        if (this._scopeZoomBadgeEl.textContent !== zText) {
          this._scopeZoomBadgeEl.textContent = zText;
        }
      }
    }
    if (this._crosshairEl) {
      const hideCrosshair = scoped || (this.viewmodel.mode === 'rifle' && this.viewmodel.aimProgress > 0.55);
      const rifleCrouchFocused = this.isCrouching && this.viewmodel.mode === 'rifle' && !this.viewmodel.isSwitching();
      this._crosshairEl.classList.toggle('is-hidden', hideCrosshair);
      this._crosshairEl.classList.toggle('is-crouch-focused', rifleCrouchFocused);
    }
    if (this._hitmarkerTimer > 0) {
      this._hitmarkerTimer -= safeDt;
      if (this._hitmarkerTimer <= 0 && this._hitmarkerEl) {
        this._hitmarkerEl.classList.remove('is-active', 'is-headshot');
      }
    }
    if (this._damageFeedTimer > 0) {
      this._damageFeedTimer -= safeDt;
      if (this._damageFeedTimer <= 0 && this._damageFeedEl) {
        this._damageFeedEl.classList.remove('is-visible', 'is-headshot', 'is-kill');
      }
    }
    if (this._blurEl) {
      const blurPx = (blurIntensity * 3.5).toFixed(2);
      this._blurEl.style.setProperty('--fpp-blur-px', `${blurPx}px`);
      this._blurEl.style.setProperty('--fpp-blur-opacity', blurIntensity.toFixed(2));
    }

    this._emitHudUpdate(false);

    this.camera.position.set(
      this._feetPos.x,
      this._feetPos.y + this._currentEyeHeight + this._bobOffsetY + this._landOffsetY,
      this._feetPos.z
    );

    // Grenade trajectory arc preview while holding LMB + nearby dropped weapon pickup detection
    const ballistics = this.getBallisticsFX?.();
    if (ballistics) {
      this._camFwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      if (this._holdingGrenade && this.viewmodel.mode === 'grenade' && this.viewmodel.ammo.grenade > 0) {
        this._camRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
        this._camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
        this._shotStart
          .copy(this.camera.position)
          .addScaledVector(this._camFwd, 0.55)
          .addScaledVector(this._camRight, 0.18)
          .addScaledVector(this._camUp, -0.12);
        this._grenadeVel
          .copy(this._camFwd)
          .multiplyScalar(17.5)
          .addScaledVector(this._camUp, 4.2)
          .addScaledVector(this.velocity, 0.45);
        ballistics.updateGrenadePreview(
          this._shotStart,
          this._grenadeVel,
          this.getFloorGrid?.(),
          this.getWallGrid?.()
        );
      } else {
        ballistics.hideGrenadePreview();
      }

      const pickup = ballistics.findNearestPickup(this.camera.position, this._camFwd, 3.8);
      if (pickup?.id !== this._nearbyPickup?.id) {
        this._nearbyPickup = pickup;
        this.onPickupPrompt?.(pickup);
      }
    }
  }

  // Mobile touch input API (called by virtual joystick, look zone, and action buttons)
  setMobileMove(x, y, sprint = false) {
    this._mobileMove.x = THREE.MathUtils.clamp(x || 0, -1, 1);
    this._mobileMove.y = THREE.MathUtils.clamp(y || 0, -1, 1);
    this._mobileMove.sprint = Boolean(sprint);
    if (!this._mobileMove.sprint) this._isSprinting = false;
  }

  applyMobileLook(dx, dy) {
    if (!this.enabled || this.isDead) return;
    const isScoped = this.viewmodel.isAiming && this.viewmodel.isSniperClass?.();
    const zoomScale = isScoped ? 0.35 : 1.0;
    const sens = this.mouseSensitivity * 1.65 * zoomScale;
    this.yaw -= dx * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -1.35, 1.35);
    this._applyRotation();
  }

  triggerMobileJump() {
    if (!this.enabled) return;
    if (this.isDead) {
      if (this.isBrMode && this._brDeadGrace <= 0) {
        this.onBrRestart?.();
      } else if (!this.isBrMode) {
        this.respawnPlayer();
      }
      return;
    }
    if (this.grounded) {
      this.velocity.y = this.jumpVelocity;
      this.grounded = false;
      this.audio?.playJump?.();
    }
  }

  toggleMobileCrouch() {
    this._mobileCrouch = !this._mobileCrouch;
    return this._mobileCrouch;
  }

  setMobileFire(down) {
    if (!this.enabled || this.isDead) {
      this._primaryDown = false;
      return;
    }
    this.audio.unlock();
    if (this.viewmodel.mode === 'grenade') {
      if (down) {
        this._holdingGrenade = this.viewmodel.startGrenadeHold(this.audio);
        this._emitHudUpdate(true);
      } else if (this._holdingGrenade) {
        this._holdingGrenade = false;
        const res = this.viewmodel.releaseGrenadeThrow(this.audio, false);
        this.getBallisticsFX?.()?.hideGrenadePreview?.();
        if (res?.grenadeThrown) {
          this._launchGrenade(false);
        }
        this._emitHudUpdate(true);
      }
      return;
    }
    this._primaryDown = Boolean(down);
    if (down) {
      this._firePrimary();
    }
  }

  triggerMobileAds() {
    if (!this.enabled || this.isDead) return;
    this.audio.unlock();
    const res = this.viewmodel.triggerSecondaryDown(this.audio);
    if (res?.meleeSwing) {
      if (this._heavyMeleeTimer) clearTimeout(this._heavyMeleeTimer);
      this._heavyMeleeTimer = setTimeout(() => {
        this._heavyMeleeTimer = null;
        if (this.enabled && !this.isDead && this.viewmodel.mode === 'melee') {
          this.audio?.playMeleeSwing?.(true);
          this._performMeleeAttack(true);
        }
      }, 275);
    } else if (res?.grenadeThrown) {
      this._launchGrenade(true);
    }
    this._emitHudUpdate(true);
  }

  triggerMobileReload() {
    if (!this.enabled || this.isDead) return;
    this.audio.unlock();
    this.viewmodel.triggerReload(this.audio);
  }

  triggerMobilePickup() {
    if (!this.enabled || this.isDead) return;
    this._tryPickupWeapon();
  }

  dispose() {
    this.exit();
    this.camera.remove(this.viewmodel.root);
    this.viewmodel.dispose();
    this.audio.dispose();
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mouseup', this._onPointerUp);
    window.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('beforeunload', this._onBeforeUnload);
    this.domElement.removeEventListener('mousedown', this._onPointerDown);
    this.domElement.removeEventListener('contextmenu', this._onContextMenu);
    document.removeEventListener('pointerlockchange', this._onPointerLockChange);
    document.removeEventListener('fullscreenchange', this._onFullscreenChange);
  }
}
