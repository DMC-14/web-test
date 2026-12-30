import * as THREE from 'three';

function formatHours(hours) {
  const wrapped = ((hours % 24) + 24) % 24;
  const h = Math.floor(wrapped);
  const m = Math.floor((wrapped - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatCompactNumber(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export class UIController {
  /**
   * @param {object} options
   * @param {THREE.Scene} options.scene
   * @param {THREE.PerspectiveCamera} options.camera
   * @param {THREE.WebGLRenderer} options.renderer
   * @param {import('./SkySystem.js').SkySystem} options.skySystem
   * @param {import('./CameraRig.js').CameraRig} options.cameraRig
   * @param {import('./PostFX.js').PostFX} options.postFX
   * @param {() => any} options.getNarraForest
   * @param {() => any} [options.getGrassField]
   * @param {() => THREE.Object3D | null} [options.getCampusRoot]
   * @param {(quality: string) => void} [options.onQualityChange]
   */
  constructor({
    scene,
    camera,
    renderer,
    skySystem,
    cameraRig,
    fppController = null,
    postFX,
    getNarraForest,
    getGrassField = () => null,
    getCampusRoot = () => null,
    getCampusCitizens = () => null,
    onQualityChange = null,
  }) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.skySystem = skySystem;
    this.cameraRig = cameraRig;
    this.fppController = fppController;
    this.postFX = postFX;
    this.getNarraForest = getNarraForest;
    this.getGrassField = getGrassField;
    this.getCampusRoot = getCampusRoot;
    this.getCampusCitizens = getCampusCitizens;
    this.onQualityChange = onQualityChange;

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this._pointerDownPos = null;
    this._isScrubbingTime = false;
    this._wireframeEnabled = false;
    this._disposed = false;

    // Telemetry state
    this._frameCount = 0;
    this._lastTelemetryTime = performance.now();
    this._fps = 0;
    this._lastRenderCalls = null;
    this._lastRenderTris = null;

    // Bind DOM references
    this.els = {
      canvas: renderer.domElement,
      loadingOverlay: document.getElementById('loading-overlay'),
      loadingBar: document.getElementById('loading-bar'),
      loadingPercent: document.getElementById('loading-percent'),
      loadingStatus: document.getElementById('loading-status'),

      telFps: document.getElementById('tel-fps'),
      telDraws: document.getElementById('tel-draws'),
      telTris: document.getElementById('tel-tris'),
      telTrees: document.getElementById('tel-trees'),

      drawerToggle: document.getElementById('drawer-toggle'),
      controlsDrawer: document.getElementById('controls-drawer'),
      drawerTimeReadout: document.getElementById('drawer-time-readout'),

      skyButtons: Array.from(document.querySelectorAll('[data-sky-preset]')),
      cameraButtons: Array.from(document.querySelectorAll('[data-camera-preset]')),
      qualityButtons: Array.from(document.querySelectorAll('[data-quality]')),

      sliderSunAzimuth: document.getElementById('slider-sun-azimuth'),
      valSunAzimuth: document.getElementById('val-sun-azimuth'),
      sliderSunElevation: document.getElementById('slider-sun-elevation'),
      valSunElevation: document.getElementById('val-sun-elevation'),

      sliderClouds: document.getElementById('slider-clouds'),
      valClouds: document.getElementById('val-clouds'),
      sliderFog: document.getElementById('slider-fog'),
      valFog: document.getElementById('val-fog'),
      sliderExposure: document.getElementById('slider-exposure'),
      valExposure: document.getElementById('val-exposure'),

      sliderFoliageAmount: document.getElementById('slider-foliage-amount'),
      valFoliageAmount: document.getElementById('val-foliage-amount'),
      toggleGrass: document.getElementById('toggle-grass'),
      sliderGrassDensity: document.getElementById('slider-grass-density'),
      valGrassDensity: document.getElementById('val-grass-density'),
      sliderGrassFullness: document.getElementById('slider-grass-fullness'),
      valGrassFullness: document.getElementById('val-grass-fullness'),
      sliderWindStrength: document.getElementById('slider-wind-strength'),
      valWindStrength: document.getElementById('val-wind-strength'),
      sliderWindTurbulence: document.getElementById('slider-wind-turbulence'),
      valWindTurbulence: document.getElementById('val-wind-turbulence'),

      toggleBloom: document.getElementById('toggle-bloom'),
      inputBloomColor: document.getElementById('input-bloom-color'),
      valBloomColor: document.getElementById('val-bloom-color'),
      toggleAutoOrbit: document.getElementById('toggle-auto-orbit'),
      toggleWireframe: document.getElementById('toggle-wireframe'),

      btnPlayCycle: document.getElementById('btn-play-cycle'),
      iconPlay: document.getElementById('icon-play'),
      iconPause: document.getElementById('icon-pause'),
      sliderTime: document.getElementById('slider-time'),
      quickTimeReadout: document.getElementById('quick-time-readout'),
      btnResetView: document.getElementById('btn-reset-view'),
      btnFppToggle: document.getElementById('btn-fpp-toggle'),

      inspectorBadge: document.getElementById('inspector-badge'),
      inspectorName: document.getElementById('inspector-name'),
      inspectorCoords: document.getElementById('inspector-coords'),
    };

    this._cleanupFns = [];
    this._bindEvents();
    this._syncInitialValues();
  }

  _listen(target, event, handler, options) {
    if (!target) return;
    target.addEventListener(event, handler, options);
    this._cleanupFns.push(() => target.removeEventListener(event, handler, options));
  }

  _getStorageKey() {
    return 'campus3d_ui_settings_v1';
  }

  _loadSavedSettings() {
    const defaults = {
      sunAzimuth: -2,
      sunElevation: 5,
      clouds: 0.0,
      fog: 0.005,
      exposure: 2.0,
      foliageAmount: 1.0,
      grassVisible: true,
      grassDensity: 3.0,
      grassFullness: 2.5,
      windStrength: 2.0,
      windTurbulence: 0.4,
      quality: 'high',
      bloom: false,
      autoOrbit: false,
    };
    try {
      const raw = window.localStorage?.getItem(this._getStorageKey());
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return { ...defaults, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    } catch {
      return defaults;
    }
  }

  _saveSettings() {
    try {
      const activeQualityBtn = this.els.qualityButtons.find((b) =>
        b.classList.contains('is-active')
      );
      const data = {
        sunAzimuth: this.els.sliderSunAzimuth ? parseFloat(this.els.sliderSunAzimuth.value) : -2,
        sunElevation: this.els.sliderSunElevation ? parseFloat(this.els.sliderSunElevation.value) : 5,
        clouds: this.els.sliderClouds ? parseFloat(this.els.sliderClouds.value) : 0,
        fog: this.els.sliderFog ? parseFloat(this.els.sliderFog.value) : 0.005,
        exposure: this.els.sliderExposure ? parseFloat(this.els.sliderExposure.value) : 2.0,
        foliageAmount: this.els.sliderFoliageAmount ? parseFloat(this.els.sliderFoliageAmount.value) : 1.0,
        grassVisible: this.els.toggleGrass ? Boolean(this.els.toggleGrass.checked) : true,
        grassDensity: this.els.sliderGrassDensity ? parseFloat(this.els.sliderGrassDensity.value) : 3.0,
        grassFullness: this.els.sliderGrassFullness ? parseFloat(this.els.sliderGrassFullness.value) : 2.5,
        windStrength: this.els.sliderWindStrength ? parseFloat(this.els.sliderWindStrength.value) : 2.0,
        windTurbulence: this.els.sliderWindTurbulence ? parseFloat(this.els.sliderWindTurbulence.value) : 0.4,
        quality: activeQualityBtn?.dataset?.quality || 'high',
        bloom: this.els.toggleBloom ? Boolean(this.els.toggleBloom.checked) : false,
        bloomColor: this.els.inputBloomColor ? this.els.inputBloomColor.value : undefined,
        autoOrbit: this.els.toggleAutoOrbit ? Boolean(this.els.toggleAutoOrbit.checked) : false,
      };
      window.localStorage?.setItem(this._getStorageKey(), JSON.stringify(data));
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }

  _syncInitialValues() {
    const saved = this._loadSavedSettings();
    const initialTime = this.skySystem?.getTimeOfDay?.() ?? 12.0;
    this._updateTimeReadout(initialTime);
    if (this.els.sliderTime) this.els.sliderTime.value = String(initialTime);

    if (this.els.sliderSunAzimuth) {
      this.els.sliderSunAzimuth.value = String(saved.sunAzimuth);
      if (this.els.valSunAzimuth) this.els.valSunAzimuth.textContent = `${Math.round(saved.sunAzimuth)}°`;
      this.skySystem?.setSunAzimuth?.(saved.sunAzimuth);
    }
    if (this.els.sliderSunElevation) {
      this.els.sliderSunElevation.value = String(saved.sunElevation);
      if (this.els.valSunElevation) this.els.valSunElevation.textContent = `${Math.round(saved.sunElevation)}°`;
      this.skySystem?.setSunElevation?.(saved.sunElevation);
    }
    if (this.els.sliderClouds) {
      this.els.sliderClouds.value = String(saved.clouds);
      this.skySystem?.setCloudCover?.(saved.clouds);
      if (this.els.valClouds) this.els.valClouds.textContent = saved.clouds.toFixed(2);
    }
    if (this.els.sliderFog) {
      this.els.sliderFog.value = String(saved.fog);
      this.skySystem?.setFogDensity?.(saved.fog);
      if (this.els.valFog) this.els.valFog.textContent = saved.fog.toFixed(4);
    }
    if (this.els.sliderExposure) {
      this.els.sliderExposure.value = String(saved.exposure);
      this.skySystem?.setExposure?.(saved.exposure);
      if (this.els.valExposure) this.els.valExposure.textContent = saved.exposure.toFixed(2);
    }
    if (this.els.sliderFoliageAmount) {
      this.els.sliderFoliageAmount.value = String(saved.foliageAmount);
      if (this.els.valFoliageAmount) {
        this.els.valFoliageAmount.textContent = `${Math.round(saved.foliageAmount * 100)}%`;
      }
    }
    if (this.els.toggleGrass) {
      this.els.toggleGrass.checked = Boolean(saved.grassVisible);
    }
    if (this.els.sliderGrassDensity) {
      this.els.sliderGrassDensity.value = String(saved.grassDensity);
      if (this.els.valGrassDensity) {
        this.els.valGrassDensity.textContent = `${Math.round(saved.grassDensity * 100)}%`;
      }
    }
    if (this.els.sliderGrassFullness) {
      this.els.sliderGrassFullness.value = String(saved.grassFullness);
      if (this.els.valGrassFullness) {
        this.els.valGrassFullness.textContent = `${saved.grassFullness.toFixed(1)}×`;
      }
    }
    if (this.els.sliderWindStrength) {
      this.els.sliderWindStrength.value = String(saved.windStrength);
      if (this.els.valWindStrength) this.els.valWindStrength.textContent = saved.windStrength.toFixed(2);
      this.skySystem?.setWindSpeed?.(saved.windStrength);
    }
    if (this.els.sliderWindTurbulence) {
      this.els.sliderWindTurbulence.value = String(saved.windTurbulence);
      if (this.els.valWindTurbulence) this.els.valWindTurbulence.textContent = saved.windTurbulence.toFixed(2);
    }

    const qBtn = this.els.qualityButtons.find((b) => b.dataset.quality === saved.quality);
    if (qBtn) {
      this._setActiveChip(this.els.qualityButtons, qBtn);
      this.applyQuality(saved.quality, { preserveGrassDensity: true });
    }

    if (this.els.toggleBloom) {
      this.els.toggleBloom.checked = Boolean(saved.bloom);
      this.postFX?.setEnabled?.(Boolean(saved.bloom));
    }
    if (saved.bloomColor && this.els.inputBloomColor) {
      this.els.inputBloomColor.value = saved.bloomColor;
      if (this.els.valBloomColor) this.els.valBloomColor.textContent = saved.bloomColor.toLowerCase();
      this.postFX?.setBloomColor?.(saved.bloomColor);
    }
    if (this.els.toggleAutoOrbit) {
      this.els.toggleAutoOrbit.checked = Boolean(saved.autoOrbit);
      this.cameraRig?.setAutoOrbit?.(Boolean(saved.autoOrbit));
    }
  }

  /**
   * Re-apply saved foliage, grass, and wind settings right after the campus GLB,
   * grassField, and narraForest finish spawning.
   */
  syncSceneSettings() {
    const foliage = parseFloat(this.els.sliderFoliageAmount?.value ?? '1');
    const grassVisible = this.els.toggleGrass ? this.els.toggleGrass.checked : true;
    const grassDensity = parseFloat(this.els.sliderGrassDensity?.value ?? '3.0');
    const grassFullness = parseFloat(this.els.sliderGrassFullness?.value ?? '2.5');
    const windStrength = parseFloat(this.els.sliderWindStrength?.value ?? '2.0');
    const windTurbulence = parseFloat(this.els.sliderWindTurbulence?.value ?? '0.4');

    const forest = this.getNarraForest?.();
    forest?.setFoliageAmount?.(foliage);
    forest?.setWind?.(windStrength, windTurbulence);

    const grass = this.getGrassField?.();
    grass?.setVisible?.(grassVisible);
    grass?.setDensityRatio?.(grassDensity);
    grass?.setWidthScale?.(grassFullness);
    grass?.setWind?.(windStrength, windTurbulence);
  }

  _bindEvents() {
    // Persist any control slider/toggle change automatically
    this._listen(this.els.controlsDrawer, 'input', () => this._saveSettings());
    this._listen(this.els.controlsDrawer, 'change', () => this._saveSettings());

    // Collapsible drawer
    this._listen(this.els.drawerToggle, 'click', () => {
      const drawer = this.els.controlsDrawer;
      const isCollapsed = drawer.classList.toggle('is-collapsed');
      const expanded = !isCollapsed;
      this.els.drawerToggle.setAttribute('aria-expanded', String(expanded));
      drawer.setAttribute('aria-hidden', String(isCollapsed));
    });

    // Sky presets
    for (const btn of this.els.skyButtons) {
      this._listen(btn, 'click', () => {
        const preset = btn.dataset.skyPreset;
        if (!preset) return;
        this.skySystem?.setPreset?.(preset);
        this._setActiveChip(this.els.skyButtons, btn);
        const h = this.skySystem?.getTimeOfDay?.() ?? 15.5;
        this._updateTimeReadout(h);
        if (this.els.sliderTime) this.els.sliderTime.value = String(h);
      });
    }

    // Time scrubber
    this._listen(this.els.sliderTime, 'pointerdown', () => {
      this._isScrubbingTime = true;
    });
    this._listen(window, 'pointerup', () => {
      this._isScrubbingTime = false;
    });
    this._listen(this.els.sliderTime, 'input', () => {
      const hours = parseFloat(this.els.sliderTime.value);
      this.skySystem?.setTimeOfDay?.(hours);
      this._updateTimeReadout(hours);
      this._clearActiveChips(this.els.skyButtons);
    });

    // Play/Pause cycle
    this._listen(this.els.btnPlayCycle, 'click', () => {
      const next = !this.skySystem?.isPlaying?.();
      this.skySystem?.setPlaying?.(next);
      this._updatePlayButton(next);
    });

    // Sun horizontal (azimuth) & vertical (elevation) sliders
    this._listen(this.els.sliderSunAzimuth, 'input', () => {
      const deg = parseFloat(this.els.sliderSunAzimuth.value);
      if (this.els.valSunAzimuth) this.els.valSunAzimuth.textContent = `${Math.round(deg)}°`;
      this.skySystem?.setSunAzimuth?.(deg);
    });

    this._listen(this.els.sliderSunElevation, 'input', () => {
      const deg = parseFloat(this.els.sliderSunElevation.value);
      if (this.els.valSunElevation) this.els.valSunElevation.textContent = `${Math.round(deg)}°`;
      this.skySystem?.setSunElevation?.(deg);
    });

    // Atmosphere sliders
    this._listen(this.els.sliderClouds, 'input', () => {
      const v = parseFloat(this.els.sliderClouds.value);
      if (this.els.valClouds) this.els.valClouds.textContent = v.toFixed(2);
      this.skySystem?.setCloudCover?.(v);
    });

    this._listen(this.els.sliderFog, 'input', () => {
      const v = parseFloat(this.els.sliderFog.value);
      if (this.els.valFog) this.els.valFog.textContent = v.toFixed(4);
      this.skySystem?.setFogDensity?.(v);
    });

    this._listen(this.els.sliderExposure, 'input', () => {
      const v = parseFloat(this.els.sliderExposure.value);
      if (this.els.valExposure) this.els.valExposure.textContent = v.toFixed(2);
      this.skySystem?.setExposure?.(v);
    });

    // Foliage amount slider
    const applyFoliageAmount = () => {
      const amount = parseFloat(this.els.sliderFoliageAmount?.value ?? '1');
      if (this.els.valFoliageAmount) {
        this.els.valFoliageAmount.textContent = `${Math.round(amount * 100)}%`;
      }
      const forest = this.getNarraForest?.();
      forest?.setFoliageAmount?.(amount);
    };
    this._listen(this.els.sliderFoliageAmount, 'input', applyFoliageAmount);

    // Campus grass toggle & density slider
    this._listen(this.els.toggleGrass, 'change', () => {
      const grass = this.getGrassField?.();
      grass?.setVisible?.(this.els.toggleGrass.checked);
    });

    const applyGrassDensity = () => {
      const ratio = parseFloat(this.els.sliderGrassDensity?.value ?? '0.68');
      if (this.els.valGrassDensity) {
        this.els.valGrassDensity.textContent = `${Math.round(ratio * 100)}%`;
      }
      const grass = this.getGrassField?.();
      grass?.setDensityRatio?.(ratio);
    };
    this._listen(this.els.sliderGrassDensity, 'input', applyGrassDensity);

    const applyGrassFullness = () => {
      const scale = parseFloat(this.els.sliderGrassFullness?.value ?? '1.0');
      if (this.els.valGrassFullness) {
        this.els.valGrassFullness.textContent = `${scale.toFixed(1)}×`;
      }
      const grass = this.getGrassField?.();
      grass?.setWidthScale?.(scale);
    };
    this._listen(this.els.sliderGrassFullness, 'input', applyGrassFullness);

    // Wind sliders (drive both Narra trees and Campus Grass)
    const applyWind = () => {
      const strength = parseFloat(this.els.sliderWindStrength?.value ?? '2.00');
      const turbulence = parseFloat(this.els.sliderWindTurbulence?.value ?? '0.40');
      if (this.els.valWindStrength) this.els.valWindStrength.textContent = strength.toFixed(2);
      if (this.els.valWindTurbulence) this.els.valWindTurbulence.textContent = turbulence.toFixed(2);
      this.skySystem?.setWindSpeed?.(strength);
      const forest = this.getNarraForest?.();
      forest?.setWind?.(strength, turbulence);
      const grass = this.getGrassField?.();
      grass?.setWind?.(strength, turbulence);
    };
    this._listen(this.els.sliderWindStrength, 'input', applyWind);
    this._listen(this.els.sliderWindTurbulence, 'input', applyWind);

    // Camera view buttons
    for (const btn of this.els.cameraButtons) {
      this._listen(btn, 'click', () => {
        const preset = btn.dataset.cameraPreset;
        if (!preset) return;
        this.fppController?.exit?.();
        if (preset === 'Reset') {
          this.cameraRig?.reset?.();
          const overviewBtn = this.els.cameraButtons.find((b) => b.dataset.cameraPreset === 'Overview');
          if (overviewBtn) this._setActiveChip(this.els.cameraButtons, overviewBtn);
        } else {
          this.cameraRig?.setPreset?.(preset);
          this._setActiveChip(this.els.cameraButtons, btn);
        }
      });
    }

    // Bottom Reset View & FPP Toggle buttons
    this._listen(this.els.btnFppToggle, 'click', () => {
      this.fppController?.toggle?.();
    });

    this._listen(this.els.btnResetView, 'click', () => {
      this.fppController?.exit?.();
      this.cameraRig?.reset?.();
      const overviewBtn = this.els.cameraButtons.find((b) => b.dataset.cameraPreset === 'Overview');
      if (overviewBtn) this._setActiveChip(this.els.cameraButtons, overviewBtn);
    });

    // Render Quality selector
    for (const btn of this.els.qualityButtons) {
      this._listen(btn, 'click', () => {
        const q = btn.dataset.quality;
        if (!q) return;
        this._setActiveChip(this.els.qualityButtons, btn);
        this.applyQuality(q);
        this._saveSettings();
      });
    }

    // Toggles
    this._listen(this.els.toggleBloom, 'change', () => {
      this.postFX?.setEnabled?.(this.els.toggleBloom.checked);
    });

    this._listen(this.els.inputBloomColor, 'input', () => {
      const hex = this.els.inputBloomColor.value;
      if (this.els.valBloomColor) this.els.valBloomColor.textContent = hex.toLowerCase();
      this.postFX?.setBloomColor?.(hex);
    });

    this._listen(this.els.toggleAutoOrbit, 'change', () => {
      this.cameraRig?.setAutoOrbit?.(this.els.toggleAutoOrbit.checked);
    });

    this._listen(this.els.toggleWireframe, 'change', () => {
      this._setWireframe(this.els.toggleWireframe.checked);
    });

    // Raycast single-click inspector & double-click focus
    this._listen(this.els.canvas, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      this._pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    this._listen(this.els.canvas, 'pointerup', (e) => {
      if (e.button !== 0 || !this._pointerDownPos) return;
      const dx = e.clientX - this._pointerDownPos.x;
      const dy = e.clientY - this._pointerDownPos.y;
      this._pointerDownPos = null;
      if (Math.hypot(dx, dy) >= 5) return; // Dragged, not clicked

      if (!this.fppController?.isEnabled?.()) {
        const citizenHit = this.getCampusCitizens?.()?.handlePointerInteract?.(
          e.clientX,
          e.clientY,
          this.els.canvas,
          this.camera,
          { isNudge: false }
        );
        if (citizenHit) {
          const status = citizenHit.action === 'nudged' ? 'Nudged!' : 'Click again to nudge';
          const { x, y, z } = citizenHit.point;
          this._showInspector(`${citizenHit.citizen.name} · ${status}`, x, y, z);
          return;
        }
      }

      const hit = this._raycastCampus(e.clientX, e.clientY);
      if (hit) {
        const name = this._getReadableHitName(hit.object, hit);
        const { x, y, z } = hit.point;
        this._showInspector(name, x, y, z);
      }
    });

    this._listen(this.els.canvas, 'dblclick', (e) => {
      if (!this.fppController?.isEnabled?.()) {
        const citizenHit = this.getCampusCitizens?.()?.handlePointerInteract?.(
          e.clientX,
          e.clientY,
          this.els.canvas,
          this.camera,
          { isNudge: true }
        );
        if (citizenHit) {
          const { x, y, z } = citizenHit.point;
          this._showInspector(`${citizenHit.citizen.name} · Nudged!`, x, y, z);
          return;
        }
      }

      const hit = this._raycastCampus(e.clientX, e.clientY);
      if (hit) {
        const name = this._getReadableHitName(hit.object, hit);
        this._showInspector(name, hit.point.x, hit.point.y, hit.point.z);
        this.cameraRig?.focusPoint?.(hit.point);
      }
    });
  }

  _setActiveChip(group, activeEl) {
    for (const el of group) {
      el.classList.toggle('is-active', el === activeEl);
    }
  }

  _clearActiveChips(group) {
    for (const el of group) {
      el.classList.remove('is-active');
    }
  }

  _updateTimeReadout(_hours) {
    if (this.els.drawerTimeReadout) this.els.drawerTimeReadout.textContent = 'Noon (Fixed)';
    if (this.els.quickTimeReadout) this.els.quickTimeReadout.textContent = '12:00 · Fixed Noon';
  }

  _updatePlayButton(isPlaying) {
    this.els.btnPlayCycle?.classList.toggle('is-active', isPlaying);
    this.els.btnPlayCycle?.setAttribute(
      'aria-label',
      isPlaying ? 'Pause day-night cycle' : 'Play day-night cycle'
    );
    this.els.iconPlay?.classList.toggle('is-hidden', isPlaying);
    this.els.iconPause?.classList.toggle('is-hidden', !isPlaying);
  }

  applyQuality(preset, { preserveGrassDensity = false } = {}) {
    const dpr = window.devicePixelRatio || 1;
    let pixelRatio = Math.min(dpr, 1.5);
    let shadowsEnabled = true;

    let grassDensity = 0.68;

    if (preset === 'performance') {
      pixelRatio = 1;
      shadowsEnabled = false;
      grassDensity = 0.42;
    } else if (preset === 'balanced') {
      pixelRatio = Math.min(dpr, 1.5);
      shadowsEnabled = true;
      grassDensity = 0.68;
    } else if (preset === 'high') {
      pixelRatio = Math.min(dpr, 1.75);
      shadowsEnabled = true;
      grassDensity = 1.0;
    }

    if (!preserveGrassDensity) {
      if (this.els.sliderGrassDensity) {
        this.els.sliderGrassDensity.value = String(grassDensity);
      }
      if (this.els.valGrassDensity) {
        this.els.valGrassDensity.textContent = `${Math.round(grassDensity * 100)}%`;
      }
      this.getGrassField?.()?.setDensityRatio?.(grassDensity);
    }

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.shadowMap.enabled = shadowsEnabled;
    if (this.skySystem?.sunLight) {
      this.skySystem.sunLight.castShadow = shadowsEnabled;
    }
    if (shadowsEnabled) {
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.postFX?.setSize?.(window.innerWidth, window.innerHeight);
    this.onQualityChange?.(preset);
  }

  _setWireframe(enabled) {
    this._wireframeEnabled = Boolean(enabled);
    const root = this.getCampusRoot?.() || this.scene;
    const seenMats = new Set();
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.visible || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || seenMats.has(mat)) continue;
        seenMats.add(mat);
        if ('wireframe' in mat && !mat.isShaderMaterial) {
          mat.wireframe = this._wireframeEnabled;
          mat.needsUpdate = true;
        }
      }
    });
  }

  _raycastCampus(clientX, clientY) {
    const rect = this.els.canvas.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const targets = [];
    const campusRoot = this.getCampusRoot?.();
    if (campusRoot) {
      targets.push(campusRoot);
    }
    const forest = this.getNarraForest?.();
    if (forest?.group) {
      targets.push(forest.group);
    }
    if (targets.length === 0) return null;

    const hits = this.raycaster.intersectObjects(targets, true);
    for (const hit of hits) {
      if (hit.object?.visible) return hit;
    }
    return null;
  }

  _getReadableHitName(obj, hit) {
    const partRanges = obj?.userData?.partRanges;
    const faceIndex = hit?.faceIndex;
    if (Array.isArray(partRanges) && partRanges.length > 0 && typeof faceIndex === 'number') {
      let lo = 0;
      let hi = partRanges.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const r = partRanges[mid];
        if (faceIndex < r.startFace) {
          hi = mid - 1;
        } else if (faceIndex >= r.endFace) {
          lo = mid + 1;
        } else {
          if (r.name) return r.name;
          break;
        }
      }
      // Linear fallback in case partRanges wasn't strictly sorted
      for (let i = 0; i < partRanges.length; i++) {
        const r = partRanges[i];
        if (r.startFace <= faceIndex && faceIndex < r.endFace && r.name) {
          return r.name;
        }
      }
    }

    if (obj?.isInstancedMesh) return 'Narra Tree';

    let curr = obj;
    while (curr) {
      if (curr.name && curr.name !== 'Scene' && !curr.name.startsWith('Merged_')) {
        return curr.name;
      }
      curr = curr.parent;
    }
    return obj?.name || 'Campus Surface';
  }

  _showInspector(name, x, y, z) {
    if (!this.els.inspectorBadge) return;
    this.els.inspectorBadge.classList.remove('is-empty');
    if (this.els.inspectorName) this.els.inspectorName.textContent = name;
    if (this.els.inspectorCoords) {
      this.els.inspectorCoords.textContent = `(${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`;
    }
  }

  setLoading(percent, status) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (this.els.loadingBar) this.els.loadingBar.style.width = `${clamped}%`;
    if (this.els.loadingPercent) this.els.loadingPercent.textContent = `${clamped}%`;
    if (status && this.els.loadingStatus) this.els.loadingStatus.textContent = status;
  }

  hideLoading() {
    this.els.loadingOverlay?.classList.add('is-hidden');
  }

  recordRenderStats(renderInfo) {
    if (!renderInfo) return;
    this._lastRenderCalls = renderInfo.calls;
    this._lastRenderTris = renderInfo.triangles;
  }

  update(dt, now) {
    if (this._disposed) return;

    this._frameCount += 1;

    // Sync time scrubber while day-night cycle is playing
    if (this.skySystem?.isPlaying?.() && !this._isScrubbingTime) {
      const h = this.skySystem.getTimeOfDay();
      if (this.els.sliderTime) this.els.sliderTime.value = String(h);
      this._updateTimeReadout(h);
    }

    // Throttled telemetry update (every 250ms)
    const elapsedMs = now - this._lastTelemetryTime;
    if (elapsedMs >= 250) {
      this._fps = Math.round((this._frameCount * 1000) / elapsedMs);
      this._frameCount = 0;
      this._lastTelemetryTime = now;

      const calls = this._lastRenderCalls ?? this.renderer.info?.render?.calls;
      const tris = this._lastRenderTris ?? this.renderer.info?.render?.triangles;
      if (this.els.telFps) this.els.telFps.textContent = String(this._fps);
      if (this.els.telDraws) this.els.telDraws.textContent = calls != null ? String(calls) : '--';
      if (this.els.telTris) {
        this.els.telTris.textContent = tris != null ? formatCompactNumber(tris) : '--';
      }

      const forest = this.getNarraForest?.();
      const count = forest?.treeCount ?? forest?.count ?? null;
      if (this.els.telTrees) {
        this.els.telTrees.textContent = count !== null ? String(count) : '--';
      }
    }
  }

  dispose() {
    this._disposed = true;
    for (const fn of this._cleanupFns) fn();
    this._cleanupFns.length = 0;
  }
}
