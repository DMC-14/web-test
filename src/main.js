import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

import { SkySystem } from './SkySystem.js';
import { CameraRig } from './CameraRig.js';
import { FirstPersonController } from './FirstPersonController.js';
import { FPPTargetNPCs } from './FPPTargetNPCs.js';
import { FPPBallisticsFX } from './FPPBallisticsFX.js';
import { MultiplayerClient } from './MultiplayerClient.js';
import { PostFX } from './PostFX.js';
import { UIController } from './UIController.js';
import { spawnNarraTreesFromGLB } from './NarraForest.js';
import { createCampusGrass } from './GrassField.js';
import { prepareCampusMaterials, optimizeCampusScene } from './CampusOptimizer.js';
import { createRepairPinsFromGLB } from './RepairPins.js';
import { CampusCitizens } from './CampusCitizens.js';

const canvas = document.getElementById('scene-canvas');

// --- Renderer ---
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;

// --- Scene & Camera ---
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.8,
  1800
);
// Add camera to scene (world camera stays wide FOV; viewmodel uses its own zero-warp 48° pass)
scene.add(camera);

// --- Dedicated Viewmodel Scene & Camera (Zero FOV warping, live campus sun/sky lighting) ---
const vmScene = new THREE.Scene();
const vmCamera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.05, 10);
const vmHemi = new THREE.HemisphereLight(0x8ec5ff, 0x5c5344, 0.85);
const vmKey = new THREE.DirectionalLight(0xfff5e4, 2.6);
const vmRim = new THREE.DirectionalLight(0x9ec5fe, 0.35);
vmRim.position.set(-1.5, 1.2, -1.8);
vmScene.add(vmHemi, vmKey, vmRim);
const _vmSunDir = new THREE.Vector3();
const _vmInvQuat = new THREE.Quaternion();

// --- Core Systems ---
const skySystem = new SkySystem(scene, renderer, {
  target: new THREE.Vector3(35, 0, 85),
  initialTime: 12.0,
});

const cameraRig = new CameraRig(camera, renderer.domElement, {
  target: new THREE.Vector3(35, 4, 85),
  position: new THREE.Vector3(135, 58, 168),
});

const postFX = new PostFX(renderer, scene, camera, {
  enabled: false,
  strength: 0.25,
  radius: 0.4,
  threshold: 0.92,
});

let campusRoot = null;
let narraForest = null;
let repairPins = null;
let grassField = null;
let campusGroundMeshes = [];
let campusWallGrid = null;
let campusFloorGrid = null;
const campusCitizens = new CampusCitizens();
scene.add(campusCitizens.group);
let preFppDpr = null;

function applyAdaptiveDpr(isFpp) {
  if (isFpp) {
    if (preFppDpr === null) preFppDpr = renderer.getPixelRatio();
    const targetDpr = Math.min(window.devicePixelRatio || 1, 1.0);
    if (Math.abs(renderer.getPixelRatio() - targetDpr) > 0.01) {
      renderer.setPixelRatio(targetDpr);
      renderer.setSize(window.innerWidth, window.innerHeight);
      postFX.setSize(window.innerWidth, window.innerHeight);
    }
  } else if (preFppDpr !== null) {
    const restoreDpr = preFppDpr;
    preFppDpr = null;
    if (Math.abs(renderer.getPixelRatio() - restoreDpr) > 0.01) {
      renderer.setPixelRatio(restoreDpr);
      renderer.setSize(window.innerWidth, window.innerHeight);
      postFX.setSize(window.innerWidth, window.innerHeight);
    }
  }
}

const fppSlotBtns = Array.from(document.querySelectorAll('[data-fpp-mode]'));
const fppAmmoReadout = document.getElementById('fpp-ammo-readout');
const fppMuteBtn = document.getElementById('btn-fpp-mute');
const fppModeHud = document.getElementById('fpp-mode-hud');
const fppModeBtns = Array.from(document.querySelectorAll('[data-game-mode]'));
const fppModeReadout = document.getElementById('fpp-mode-readout');
const fppHpWrap = document.getElementById('fpp-hp-wrap');
const fppHpFill = document.getElementById('fpp-hp-fill');
const fppHpText = document.getElementById('fpp-hp-text');
const fppPickupPrompt = document.getElementById('fpp-pickup-prompt');
const fppBrToast = document.getElementById('fpp-br-toast');
const GAME_MODES = ['practice', 'zombie', 'ffa', 'br'];
const BR_SUPPLY_DROP_INTERVAL = 120; // 2 minutes

const targetNPCs = new FPPTargetNPCs();
scene.add(targetNPCs.group);

const ballisticsFX = new FPPBallisticsFX();
scene.add(ballisticsFX.group);

const BR_CONFIG_STORAGE_KEY = 'sunn_br_config_v1';
const BR_DEFAULT_CONFIG = {
  npcCount: 14,
  npcHp: 100,
  skillMix: 'random',
  strategyMix: 'random',
  lootCount: 26,
  startLoadout: 'scavenge',
  dropsEnabled: true,
  dropInterval: BR_SUPPLY_DROP_INTERVAL,
  zoneEnabled: true,
  zoneStartRadius: 130,
  zoneMinRadius: 18,
  zoneShrinkSpeed: 0.42,
  stormDps: 5,
};

function loadBrConfig() {
  try {
    const raw = localStorage.getItem(BR_CONFIG_STORAGE_KEY);
    if (!raw) return { ...BR_DEFAULT_CONFIG };
    return { ...BR_DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return { ...BR_DEFAULT_CONFIG };
  }
}

const brConfig = loadBrConfig();

function saveBrConfig() {
  try {
    localStorage.setItem(BR_CONFIG_STORAGE_KEY, JSON.stringify(brConfig));
  } catch {
    // Ignore storage quota errors
  }
}

const brState = {
  active: false,
  victory: false,
  nextDropTimer: brConfig.dropInterval,
  dropCount: 0,
  activeDropPos: null,
  stormDamageAccum: 0,
  toastTimer: 0,
  zone: {
    centerX: 35,
    centerZ: 85,
    radius: brConfig.zoneStartRadius,
    minRadius: brConfig.zoneMinRadius,
    shrinkRate: brConfig.zoneShrinkSpeed,
  },
};

function formatBrTimer(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function showBrToast(msg, duration = 4.5) {
  if (!fppBrToast) return;
  fppBrToast.textContent = msg;
  fppBrToast.classList.remove('is-hidden');
  brState.toastTimer = duration;
}

function scatterBrWeapons() {
  const spots = targetNPCs.findRandomOpenPoints(brConfig.lootCount, 7.0);
  const pool = [
    { mode: 'rifle', label: 'AK-47', ammo: 30, weight: 0.44 },
    { mode: 'sniper', label: 'AWMP', ammo: 5, weight: 0.22 },
    { mode: 'm200', label: 'M200', ammo: 7, weight: 0.14 },
    { mode: 'grenade', label: 'Grenade', ammo: 3, weight: 0.20 },
  ];
  for (let i = 0; i < spots.length; i++) {
    const pt = spots[i];
    let r = Math.random();
    let pick = pool[0];
    for (let j = 0; j < pool.length; j++) {
      r -= pool[j].weight;
      if (r <= 0) {
        pick = pool[j];
        break;
      }
    }
    const customMesh = fppController.viewmodel.cloneDroppedModel(pick.mode);
    ballisticsFX.spawnDroppedWeapon({
      mode: pick.mode,
      label: pick.label,
      ammo: pick.ammo,
      origin: new THREE.Vector3(pt.x, pt.y + 0.08, pt.z),
      velocity: new THREE.Vector3(0, 0, 0),
      floorGrid: campusFloorGrid,
      wallGrid: campusWallGrid,
      customMesh,
      settledOnSpawn: true,
    });
  }
}

function spawnBrSupplyDrop() {
  if (!brState.active) return;
  const candidates = targetNPCs.findRandomOpenPoints(12, 6.0);
  let chosen = candidates[0] || { x: brState.zone.centerX, y: 0, z: brState.zone.centerZ };
  const maxR = Math.max(12, brState.zone.radius * 0.78);
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const d = Math.hypot(c.x - brState.zone.centerX, c.z - brState.zone.centerZ);
    if (!brConfig.zoneEnabled || d <= maxR) {
      chosen = c;
      break;
    }
  }
  brState.dropCount += 1;
  brState.activeDropPos = { x: chosen.x, y: chosen.y, z: chosen.z };
  showBrToast(`RESOURCE DROP #${brState.dropCount} INBOUND — M82A1 .50 BMG!`, 5.5);
  fppController.audio.playWaveStart();

  ballisticsFX.spawnSupplyDrop({
    x: chosen.x,
    y: chosen.y,
    z: chosen.z,
    onLand: (landPos) => {
      if (!brState.active) return;
      const m82Mesh = fppController.viewmodel.cloneDroppedModel('m82a1');
      ballisticsFX.spawnDroppedWeapon({
        mode: 'm82a1',
        label: 'M82A1',
        ammo: 10,
        origin: new THREE.Vector3(landPos.x + 0.95, landPos.y + 0.08, landPos.z),
        velocity: new THREE.Vector3(0, 0, 0),
        floorGrid: campusFloorGrid,
        wallGrid: campusWallGrid,
        customMesh: m82Mesh,
        settledOnSpawn: true,
      });
      showBrToast('RESOURCE DROP LANDED · M82A1 .50 BMG READY!', 5.0);
    },
  });
}

function startBattleRoyaleMatch() {
  ballisticsFX.clear();
  brState.active = true;
  brState.victory = false;
  brState.nextDropTimer = brConfig.dropInterval;
  brState.dropCount = 0;
  brState.activeDropPos = null;
  brState.stormDamageAccum = 0;

  fppController.isBrMode = true;
  if (brConfig.startLoadout === 'full') {
    fppController.restoreFullLoadout();
    fppController.setWeaponMode('rifle');
  } else {
    fppController.setBattleRoyaleLoadout();
  }
  fppController.healFull();

  // Randomize player drop location on open campus ground
  const playerSpot = targetNPCs.findRandomOpenPoints(1, 4.0)[0];
  if (playerSpot && fppController.isEnabled()) {
    fppController.teleportTo(playerSpot.x, playerSpot.y, playerSpot.z);
  }

  // Randomize NPC skills, strategies, weapons, and scatter positions per brConfig
  targetNPCs.setGameMode('br', fppController.isEnabled() ? camera.position : null, {
    npcCount: brConfig.npcCount,
    npcHp: brConfig.npcHp,
    skillMix: brConfig.skillMix,
    strategyMix: brConfig.strategyMix,
  });

  // Scatter real .glb weapon models across random campus locations
  scatterBrWeapons();

  // Initialize shrinking Safe Zone centered on a random campus point
  const zoneSpot = targetNPCs.findRandomOpenPoints(1, 4.0)[0];
  brState.zone.centerX = zoneSpot ? zoneSpot.x : 35;
  brState.zone.centerZ = zoneSpot ? zoneSpot.z : 85;
  brState.zone.radius = brConfig.zoneStartRadius;
  brState.zone.minRadius = Math.min(brConfig.zoneMinRadius, brConfig.zoneStartRadius);
  brState.zone.shrinkRate = brConfig.zoneShrinkSpeed;
  ballisticsFX.setStormRing(
    brState.zone.centerX,
    brState.zone.centerZ,
    brState.zone.radius,
    brConfig.zoneEnabled
  );

  fppController.audio.playWaveStart();
  const dropMsg = brConfig.dropsEnabled
    ? `M82A1 Drop in ${formatBrTimer(brConfig.dropInterval)}`
    : 'Drops Off';
  showBrToast(`BATTLE ROYALE · ${brConfig.npcCount} NPCs · ${brConfig.lootCount} Loot · ${dropMsg}`, 5.0);
}

// --- Settings Drawer Tabs & Battle Royale Customization Controls ---
(function initBrSettingsTab() {
  const tabBtns = Array.from(document.querySelectorAll('[data-drawer-tab]'));
  const tabPanels = {
    env: document.getElementById('drawer-tab-env'),
    br: document.getElementById('drawer-tab-br'),
    mp: document.getElementById('drawer-tab-mp'),
  };

  for (const btn of tabBtns) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.drawerTab;
      for (const b of tabBtns) {
        const active = b.dataset.drawerTab === target;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      }
      for (const [key, panel] of Object.entries(tabPanels)) {
        if (!panel) continue;
        panel.classList.toggle('is-active', key === target);
        panel.classList.toggle('is-hidden', key !== target);
      }
    });
  }

  const elNpcCount = document.getElementById('br-npc-count');
  const valNpcCount = document.getElementById('val-br-npc-count');
  const elNpcHp = document.getElementById('br-npc-hp');
  const valNpcHp = document.getElementById('val-br-npc-hp');
  const elSkillMix = document.getElementById('br-skill-mix');
  const elStratMix = document.getElementById('br-strategy-mix');
  const elLootCount = document.getElementById('br-loot-count');
  const valLootCount = document.getElementById('val-br-loot-count');
  const elStartLoadout = document.getElementById('br-start-loadout');
  const elDropsEnabled = document.getElementById('br-drops-enabled');
  const elDropInterval = document.getElementById('br-drop-interval');
  const valDropInterval = document.getElementById('val-br-drop-interval');
  const elZoneEnabled = document.getElementById('br-zone-enabled');
  const elZoneStart = document.getElementById('br-zone-start');
  const valZoneStart = document.getElementById('val-br-zone-start');
  const elZoneMin = document.getElementById('br-zone-min');
  const valZoneMin = document.getElementById('val-br-zone-min');
  const elZoneSpeed = document.getElementById('br-zone-speed');
  const valZoneSpeed = document.getElementById('val-br-zone-speed');
  const elStormDps = document.getElementById('br-storm-dps');
  const valStormDps = document.getElementById('val-br-storm-dps');
  const btnCallDrop = document.getElementById('btn-br-call-drop');
  const btnApplyStart = document.getElementById('btn-br-apply-start');
  const btnResetDefaults = document.getElementById('btn-br-reset-defaults');

  function syncBrUiFromConfig() {
    if (elNpcCount) elNpcCount.value = String(brConfig.npcCount);
    if (valNpcCount) valNpcCount.textContent = String(brConfig.npcCount);
    if (elNpcHp) elNpcHp.value = String(brConfig.npcHp);
    if (valNpcHp) valNpcHp.textContent = `${brConfig.npcHp} HP`;
    if (elSkillMix) elSkillMix.value = brConfig.skillMix;
    if (elStratMix) elStratMix.value = brConfig.strategyMix;
    if (elLootCount) elLootCount.value = String(brConfig.lootCount);
    if (valLootCount) valLootCount.textContent = String(brConfig.lootCount);
    if (elStartLoadout) elStartLoadout.value = brConfig.startLoadout;
    if (elDropsEnabled) elDropsEnabled.checked = Boolean(brConfig.dropsEnabled);
    if (elDropInterval) elDropInterval.value = String(brConfig.dropInterval);
    if (valDropInterval) valDropInterval.textContent = formatBrTimer(brConfig.dropInterval);
    if (elZoneEnabled) elZoneEnabled.checked = Boolean(brConfig.zoneEnabled);
    if (elZoneStart) elZoneStart.value = String(brConfig.zoneStartRadius);
    if (valZoneStart) valZoneStart.textContent = `${brConfig.zoneStartRadius}m`;
    if (elZoneMin) elZoneMin.value = String(brConfig.zoneMinRadius);
    if (valZoneMin) valZoneMin.textContent = `${brConfig.zoneMinRadius}m`;
    if (elZoneSpeed) elZoneSpeed.value = String(brConfig.zoneShrinkSpeed);
    if (valZoneSpeed) valZoneSpeed.textContent = `${brConfig.zoneShrinkSpeed.toFixed(2)} m/s`;
    if (elStormDps) elStormDps.value = String(brConfig.stormDps);
    if (valStormDps) valStormDps.textContent = `${brConfig.stormDps} HP/s`;
  }

  syncBrUiFromConfig();

  elNpcCount?.addEventListener('input', () => {
    brConfig.npcCount = Number(elNpcCount.value);
    if (valNpcCount) valNpcCount.textContent = String(brConfig.npcCount);
    saveBrConfig();
  });
  elNpcHp?.addEventListener('input', () => {
    brConfig.npcHp = Number(elNpcHp.value);
    if (valNpcHp) valNpcHp.textContent = `${brConfig.npcHp} HP`;
    saveBrConfig();
  });
  elSkillMix?.addEventListener('change', () => {
    brConfig.skillMix = elSkillMix.value;
    saveBrConfig();
  });
  elStratMix?.addEventListener('change', () => {
    brConfig.strategyMix = elStratMix.value;
    saveBrConfig();
  });
  elLootCount?.addEventListener('input', () => {
    brConfig.lootCount = Number(elLootCount.value);
    if (valLootCount) valLootCount.textContent = String(brConfig.lootCount);
    saveBrConfig();
  });
  elStartLoadout?.addEventListener('change', () => {
    brConfig.startLoadout = elStartLoadout.value;
    saveBrConfig();
  });
  elDropsEnabled?.addEventListener('change', () => {
    brConfig.dropsEnabled = elDropsEnabled.checked;
    saveBrConfig();
  });
  elDropInterval?.addEventListener('input', () => {
    brConfig.dropInterval = Number(elDropInterval.value);
    if (valDropInterval) valDropInterval.textContent = formatBrTimer(brConfig.dropInterval);
    if (brState.active && brState.nextDropTimer > brConfig.dropInterval) {
      brState.nextDropTimer = brConfig.dropInterval;
    }
    saveBrConfig();
  });
  elZoneEnabled?.addEventListener('change', () => {
    brConfig.zoneEnabled = elZoneEnabled.checked;
    if (brState.active) {
      ballisticsFX.setStormRing(
        brState.zone.centerX,
        brState.zone.centerZ,
        brState.zone.radius,
        brConfig.zoneEnabled
      );
    }
    saveBrConfig();
  });
  elZoneStart?.addEventListener('input', () => {
    brConfig.zoneStartRadius = Number(elZoneStart.value);
    if (valZoneStart) valZoneStart.textContent = `${brConfig.zoneStartRadius}m`;
    saveBrConfig();
  });
  elZoneMin?.addEventListener('input', () => {
    brConfig.zoneMinRadius = Number(elZoneMin.value);
    if (valZoneMin) valZoneMin.textContent = `${brConfig.zoneMinRadius}m`;
    brState.zone.minRadius = Math.min(brConfig.zoneMinRadius, brState.zone.radius);
    saveBrConfig();
  });
  elZoneSpeed?.addEventListener('input', () => {
    brConfig.zoneShrinkSpeed = Number(elZoneSpeed.value);
    if (valZoneSpeed) valZoneSpeed.textContent = `${brConfig.zoneShrinkSpeed.toFixed(2)} m/s`;
    brState.zone.shrinkRate = brConfig.zoneShrinkSpeed;
    saveBrConfig();
  });
  elStormDps?.addEventListener('input', () => {
    brConfig.stormDps = Number(elStormDps.value);
    if (valStormDps) valStormDps.textContent = `${brConfig.stormDps} HP/s`;
    saveBrConfig();
  });

  btnCallDrop?.addEventListener('click', () => {
    if (!fppController.isEnabled()) {
      fppController.enter();
    }
    if (!brState.active) {
      startBattleRoyaleMatch();
    }
    spawnBrSupplyDrop();
  });

  btnApplyStart?.addEventListener('click', () => {
    if (!fppController.isEnabled()) {
      fppController.enter();
    }
    startBattleRoyaleMatch();
  });

  btnResetDefaults?.addEventListener('click', () => {
    Object.assign(brConfig, BR_DEFAULT_CONFIG);
    saveBrConfig();
    syncBrUiFromConfig();
    if (brState.active) {
      brState.zone.minRadius = brConfig.zoneMinRadius;
      brState.zone.shrinkRate = brConfig.zoneShrinkSpeed;
      ballisticsFX.setStormRing(
        brState.zone.centerX,
        brState.zone.centerZ,
        brState.zone.radius,
        brConfig.zoneEnabled
      );
      showBrToast('Battle Royale settings reset to defaults', 3.0);
    }
  });
})();

function updatePlayerHpHud(hp, maxHp) {
  if (!fppHpFill || !fppHpText) return;
  const pct = Math.max(0, Math.min(100, Math.round((hp / Math.max(1, maxHp)) * 100)));
  fppHpFill.style.width = `${pct}%`;
  fppHpFill.style.background = pct > 55 ? '#22c55e' : pct > 25 ? '#f59e0b' : '#ef4444';
  fppHpText.textContent = `${hp} HP`;
}

function setFppGameMode(nextMode) {
  if (nextMode === 'br') {
    startBattleRoyaleMatch();
    return;
  }
  if (brState.active) {
    brState.active = false;
    brState.victory = false;
    brState.activeDropPos = null;
    brState.toastTimer = 0;
    fppBrToast?.classList.add('is-hidden');
    fppController.isBrMode = false;
    fppController.restoreFullLoadout();
    ballisticsFX.clear();
  }
  targetNPCs.setGameMode(nextMode, fppController.isEnabled() ? camera.position : null);
  fppController.healFull();
  if (nextMode !== 'practice' && fppController.viewmodel.getDisplayMode() === 'hands') {
    fppController.setWeaponMode('rifle');
  }
  if (nextMode === 'zombie') {
    fppController.audio.playWaveStart();
  }
}

targetNPCs.onNpcDeath = (npc) => {
  if (!brState.active || targetNPCs.gameMode !== 'br') return;
  const dropMap = {
    m82a1: { label: 'M82A1', ammo: 10 },
    m200: { label: 'M200', ammo: 7 },
    rifle: { label: 'AK-47', ammo: 30 },
    sniper: { label: 'AWMP', ammo: 5 },
  };
  const info = dropMap[npc.weaponType];
  if (info) {
    const customMesh = fppController.viewmodel.cloneDroppedModel(npc.weaponType);
    const pos = npc.root.position;
    ballisticsFX.spawnDroppedWeapon({
      mode: npc.weaponType,
      label: info.label,
      ammo: info.ammo,
      origin: new THREE.Vector3(pos.x, pos.y + 0.9, pos.z),
      velocity: new THREE.Vector3((Math.random() - 0.5) * 2.5, 2.4, (Math.random() - 0.5) * 2.5),
      floorGrid: campusFloorGrid,
      wallGrid: campusWallGrid,
      customMesh,
      settledOnSpawn: false,
    });
    if (npc.weaponType === 'm82a1') {
      showBrToast('M82A1 CARRIER ELIMINATED · M82A1 DROPPED!', 4.5);
    }
  }
};

targetNPCs.onGameStateChange = ({ gameMode, wave, aliveCount, totalCount, playerKills, intermission }) => {
  for (const btn of fppModeBtns) {
    btn.classList.toggle('is-active', btn.dataset.gameMode === gameMode);
  }
  if (fppHpWrap) {
    fppHpWrap.classList.toggle('is-hidden', gameMode === 'practice');
  }
  if (fppModeReadout) {
    if (gameMode === 'zombie') {
      fppModeReadout.textContent = intermission > 0
        ? `Wave ${wave} Cleared! Next in ${intermission}s · Kills: ${playerKills}`
        : `Wave ${wave} · ${aliveCount}/${totalCount} Undead · Kills: ${playerKills}`;
    } else if (gameMode === 'ffa') {
      fppModeReadout.textContent = `FFA · ${aliveCount} Armed · Kills: ${playerKills}`;
    } else if (gameMode === 'br') {
      const totalAlive = aliveCount + (fppController.isDead ? 0 : 1);
      fppModeReadout.textContent = brState.victory
        ? `VICTORY ROYALE · Kills: ${playerKills}`
        : `BR · ${totalAlive} Alive · Kills: ${playerKills} · Drop ${formatBrTimer(brState.nextDropTimer)}`;
    } else {
      fppModeReadout.textContent = 'Target Practice · [B] Mode';
    }
  }
};

// --- Online WebSocket Multiplayer ---
const mpStatusBadge = document.getElementById('mp-status-badge');
const mpNameInput = document.getElementById('mp-player-name');
const mpRoomInput = document.getElementById('mp-room-code');
const mpServerInput = document.getElementById('mp-server-url');
const mpHostBtn = document.getElementById('btn-mp-host');
const mpJoinBtn = document.getElementById('btn-mp-join');
const mpCopyBtn = document.getElementById('btn-mp-copy');
const mpLeaveBtn = document.getElementById('btn-mp-leave');
const mpErrorText = document.getElementById('mp-error-text');
const mpPingReadout = document.getElementById('mp-ping-readout');
const mpRosterList = document.getElementById('mp-roster-list');

let lastMpAttacker = null;
let wasLocalDead = false;

function getEnvironmentSnapshot() {
  const num = (id, fallback) => {
    const el = document.getElementById(id);
    const v = el ? parseFloat(el.value) : NaN;
    return Number.isFinite(v) ? v : fallback;
  };
  const checked = (id, fallback) => {
    const el = document.getElementById(id);
    return el ? Boolean(el.checked) : fallback;
  };
  return {
    sunAzimuth: num('slider-sun-azimuth', skySystem.getSunAzimuth?.() ?? 0),
    sunElevation: num('slider-sun-elevation', skySystem.getSunElevation?.() ?? 45),
    cloudCover: num('slider-clouds', 0.45),
    fogDensity: num('slider-fog', 0.0012),
    exposure: num('slider-exposure', 1.0),
    foliageAmount: num('slider-foliage-amount', 1.0),
    grassVisible: checked('toggle-grass', true),
    grassDensity: num('slider-grass-density', 0.68),
    grassFullness: num('slider-grass-fullness', 1.0),
    windStrength: num('slider-wind-strength', 2.0),
    windTurbulence: num('slider-wind-turbulence', 0.4),
  };
}

let applyingRemoteEnv = false;
function applyEnvironmentSnapshot(env) {
  if (!env || typeof env !== 'object') return;
  applyingRemoteEnv = true;
  try {
    const setSlider = (id, valId, val, fmt) => {
      if (!Number.isFinite(val)) return;
      const el = document.getElementById(id);
      if (el) el.value = String(val);
      const valEl = valId ? document.getElementById(valId) : null;
      if (valEl && fmt) valEl.textContent = fmt(val);
    };

    if (Number.isFinite(env.sunAzimuth)) {
      skySystem.setSunAzimuth?.(env.sunAzimuth);
      setSlider('slider-sun-azimuth', 'val-sun-azimuth', env.sunAzimuth, (v) => `${Math.round(v)}°`);
    }
    if (Number.isFinite(env.sunElevation)) {
      skySystem.setSunElevation?.(env.sunElevation);
      setSlider('slider-sun-elevation', 'val-sun-elevation', env.sunElevation, (v) => `${Math.round(v)}°`);
    }
    if (Number.isFinite(env.cloudCover)) {
      skySystem.setCloudCover?.(env.cloudCover);
      setSlider('slider-clouds', 'val-clouds', env.cloudCover, (v) => v.toFixed(2));
    }
    if (Number.isFinite(env.fogDensity)) {
      skySystem.setFogDensity?.(env.fogDensity);
      setSlider('slider-fog', 'val-fog', env.fogDensity, (v) => v.toFixed(4));
    }
    if (Number.isFinite(env.exposure)) {
      skySystem.setExposure?.(env.exposure);
      setSlider('slider-exposure', 'val-exposure', env.exposure, (v) => v.toFixed(2));
    }
    if (Number.isFinite(env.foliageAmount)) {
      narraForest?.setFoliageAmount?.(env.foliageAmount);
      setSlider('slider-foliage-amount', 'val-foliage-amount', env.foliageAmount, (v) => `${Math.round(v * 100)}%`);
    }
    if (typeof env.grassVisible === 'boolean') {
      const grassEl = document.getElementById('toggle-grass');
      if (grassEl) grassEl.checked = env.grassVisible;
      grassField?.setVisible?.(env.grassVisible);
    }
    if (Number.isFinite(env.grassDensity)) {
      grassField?.setDensityRatio?.(env.grassDensity);
      setSlider('slider-grass-density', 'val-grass-density', env.grassDensity, (v) => `${Math.round(v * 100)}%`);
    }
    if (Number.isFinite(env.grassFullness)) {
      grassField?.setWidthScale?.(env.grassFullness);
      setSlider('slider-grass-fullness', 'val-grass-fullness', env.grassFullness, (v) => `${v.toFixed(1)}×`);
    }
    if (Number.isFinite(env.windStrength) || Number.isFinite(env.windTurbulence)) {
      const wStr = Number.isFinite(env.windStrength) ? env.windStrength : 2.0;
      const wTurb = Number.isFinite(env.windTurbulence) ? env.windTurbulence : 0.4;
      skySystem.setWindSpeed?.(wStr);
      narraForest?.setWind?.(wStr, wTurb);
      grassField?.setWind?.(wStr, wTurb);
      setSlider('slider-wind-strength', 'val-wind-strength', wStr, (v) => v.toFixed(2));
      setSlider('slider-wind-turbulence', 'val-wind-turbulence', wTurb, (v) => v.toFixed(2));
    }
  } finally {
    applyingRemoteEnv = false;
  }
}

const mpClient = new MultiplayerClient({
  scene,
  getViewmodel: () => fppController.viewmodel,
  getBallisticsFX: () => ballisticsFX,
  getAudio: () => fppController.audio,
  onEnvSync: (env) => {
    applyEnvironmentSnapshot(env);
    showBrToast('Synced environment to host preset.', 2.4);
  },
  onRemoteGrenade: (msg) => {
    if (!Array.isArray(msg.origin) || !Array.isArray(msg.velocity)) return;
    const origin = new THREE.Vector3(msg.origin[0], msg.origin[1], msg.origin[2]);
    const velocity = new THREE.Vector3(msg.velocity[0], msg.velocity[1], msg.velocity[2]);
    fppController.audio?.playGrenadeThrow?.();
    ballisticsFX.spawnGrenade({
      origin,
      velocity,
      fuseSeconds: msg.fuseSeconds || 3.0,
      radius: msg.radius || 8.5,
      maxDamage: msg.maxDamage || 160,
      floorGrid: campusFloorGrid,
      wallGrid: campusWallGrid,
      onBounce: (speed) => {
        fppController.audio?.playGrenadeBounce?.(speed);
      },
      onExplode: (pos, radius, maxDamage) => {
        const dist = camera.position.distanceTo(pos);
        fppController.audio?.playExplosion?.(dist);

        // Distance-attenuated camera blast shake
        if (dist < 32) {
          const shake = Math.pow(1 - dist / 32, 1.6);
          fppController._recoilPitchVel += (0.55 + Math.random() * 0.35) * shake;
          fppController._recoilRollVel += (Math.random() > 0.5 ? 1 : -1) * 0.65 * shake;
          fppController._recoilYawVel += (Math.random() - 0.5) * 0.5 * shake;
        }

        // Apply accurate blast damage to the local player if inside blast radius
        if (dist < radius && !fppController.isDead) {
          const falloff = 1 - dist / radius;
          const dmg = Math.round(maxDamage * Math.pow(falloff, 1.15));
          if (dmg > 0) {
            lastMpAttacker = {
              fromId: msg.id,
              fromName: msg.fromName || 'Enemy',
              weapon: 'grenade',
              damage: dmg,
            };
            fppController.takeDamage(dmg, pos, `${msg.fromName || 'Enemy'} [GRENADE]`);
          }
        }
      },
    });
  },
  onIncomingHit: (msg) => {
    lastMpAttacker = msg;
    fppController.takeDamage(
      msg.damage,
      Array.isArray(msg.sourcePos)
        ? new THREE.Vector3(msg.sourcePos[0], msg.sourcePos[1], msg.sourcePos[2])
        : null,
      `${msg.fromName} [${String(msg.weapon || '').toUpperCase()}]`
    );
  },
  onKillFeed: (text) => {
    showBrToast(text, 4.0);
  },
  onStatusChange: (status) => {
    if (mpStatusBadge) {
      mpStatusBadge.textContent = status.connected
        ? `Room ${status.roomCode}`
        : status.connecting
          ? 'Connecting...'
          : 'Offline';
      mpStatusBadge.classList.toggle('mp-online', status.connected);
      mpStatusBadge.classList.toggle('mp-connecting', status.connecting);
      mpStatusBadge.classList.toggle('mp-offline', !status.connected && !status.connecting);
    }
    if (mpRoomInput && status.roomCode && !status.connected) {
      mpRoomInput.value = status.roomCode;
    } else if (mpRoomInput && status.connected) {
      mpRoomInput.value = status.roomCode;
    }
    if (mpCopyBtn) mpCopyBtn.classList.toggle('is-hidden', !status.connected);
    if (mpLeaveBtn) mpLeaveBtn.classList.toggle('is-hidden', !status.connected && !status.connecting);
    if (mpPingReadout) mpPingReadout.textContent = status.pingMs ? `${status.pingMs} ms` : '-- ms';
    if (mpErrorText) {
      if (status.error) {
        mpErrorText.textContent = status.error;
        mpErrorText.classList.remove('is-hidden');
      } else {
        mpErrorText.classList.add('is-hidden');
      }
    }
    if (mpRosterList) {
      if (!status.connected || !status.roster?.length) {
        mpRosterList.innerHTML = '<div class="mp-empty">Not connected to a room yet.</div>';
      } else {
        mpRosterList.innerHTML = status.roster
          .map((p) => {
            const role = p.isHost ? 'HOST' : p.alive ? `${p.hp} HP` : 'OUT';
            const me = p.id === status.playerId ? ' (You)' : '';
            return `<div class="mp-roster-item"><span>${p.name}${me}</span><span class="mp-roster-meta">${role} · ${p.kills}K</span></div>`;
          })
          .join('');
      }
    }
  },
});

if (mpNameInput) mpNameInput.value = mpClient.playerName;
if (mpServerInput) mpServerInput.value = mpClient.serverUrl;
if (mpRoomInput) mpRoomInput.value = mpClient.roomCode;

mpHostBtn?.addEventListener('click', () => {
  const newCode = mpClient.generateRoomCode();
  if (mpRoomInput) mpRoomInput.value = newCode;
  mpClient.connect({
    name: mpNameInput?.value,
    serverUrl: mpServerInput?.value,
    roomCode: newCode,
    mode: targetNPCs.gameMode,
    env: getEnvironmentSnapshot(),
  });
});

// Broadcast host environment slider/toggle changes to all players in the room
let envBroadcastTimer = null;
const broadcastHostEnv = () => {
  if (applyingRemoteEnv || !mpClient.connected || !mpClient.isHost) return;
  clearTimeout(envBroadcastTimer);
  envBroadcastTimer = setTimeout(() => {
    mpClient.sendEnv(getEnvironmentSnapshot());
  }, 80);
};
for (const id of [
  'slider-sun-azimuth',
  'slider-sun-elevation',
  'slider-clouds',
  'slider-fog',
  'slider-exposure',
  'slider-foliage-amount',
  'toggle-grass',
  'slider-grass-density',
  'slider-grass-fullness',
  'slider-wind-strength',
  'slider-wind-turbulence',
]) {
  const el = document.getElementById(id);
  el?.addEventListener('input', broadcastHostEnv);
  el?.addEventListener('change', broadcastHostEnv);
}

mpJoinBtn?.addEventListener('click', () => {
  const code = (mpRoomInput?.value || '').trim().toUpperCase();
  mpClient.connect({
    name: mpNameInput?.value,
    serverUrl: mpServerInput?.value,
    roomCode: code || mpClient.generateRoomCode(),
    mode: targetNPCs.gameMode,
  });
});

mpCopyBtn?.addEventListener('click', () => {
  const url = mpClient.getInviteUrl();
  if (!url) return;
  navigator.clipboard?.writeText(url).then(() => {
    showBrToast('Invite link copied! Send it to your friends.', 3.2);
  }).catch(() => {
    window.prompt('Copy invite link:', url);
  });
});

mpLeaveBtn?.addEventListener('click', () => {
  mpClient.disconnect();
  showBrToast('Left online room.', 2.5);
});

// Auto-join room when opening an invite link (?room=CODE)
const inviteRoomParam = new URLSearchParams(window.location.search).get('room');
if (inviteRoomParam) {
  const inviteCode = inviteRoomParam.trim().toUpperCase();
  if (mpRoomInput) mpRoomInput.value = inviteCode;
  setTimeout(() => {
    mpClient.connect({
      name: mpNameInput?.value || mpClient.playerName,
      serverUrl: mpServerInput?.value || mpClient.serverUrl,
      roomCode: inviteCode,
      mode: targetNPCs.gameMode,
    });
    showBrToast(`Joining room ${inviteCode}...`, 3.0);
  }, 400);
}

// Mobile / Touch Device Detection (declared before fppController so onModeChange can always read it)
const isMobileDevice =
  Boolean(window.matchMedia?.('(pointer: coarse)')?.matches) ||
  (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && Math.min(window.innerWidth, window.innerHeight) <= 900);
document.body.classList.toggle('is-mobile', isMobileDevice);

let weaponsUnlocked = false;

const fppController = new FirstPersonController(camera, renderer.domElement, {
  getCollisionRoot: () => campusRoot,
  getGroundMeshes: () => campusGroundMeshes,
  getWallGrid: () => campusWallGrid,
  getFloorGrid: () => campusFloorGrid,
  getTargetNPCs: () => targetNPCs,
  getCampusCitizens: () => campusCitizens,
  getBallisticsFX: () => ballisticsFX,
  getMultiplayer: () => mpClient,
  onHealthChange: (hp, maxHp) => updatePlayerHpHud(hp, maxHp),
  onToggleWeaponTuner: () => {
    if (weaponsUnlocked) toggleWeaponTuner();
  },
  onCitizenInteract: (hit) => {
    const el = document.getElementById('inspector-name');
    if (el && hit?.citizen) {
      const reaction = hit.action === 'nudged' ? 'Nudged!' : 'Waving back!';
      el.textContent = `${hit.citizen.name} · ${reaction}`;
    }
  },
  onBrRestart: () => startBattleRoyaleMatch(),
  onCycleGameMode: () => {
    const idx = GAME_MODES.indexOf(targetNPCs.gameMode);
    const next = GAME_MODES[(idx + 1) % GAME_MODES.length];
    setFppGameMode(next);
  },
  onPickupPrompt: (pickup) => {
    if (!fppPickupPrompt) return;
    if (!pickup) {
      fppPickupPrompt.classList.add('is-hidden');
      return;
    }
    const hasAmmo =
      pickup.mode === 'rifle' ||
      pickup.mode === 'sniper' ||
      pickup.mode === 'm200' ||
      pickup.mode === 'm82a1' ||
      pickup.mode === 'grenade';
    const ammoText = hasAmmo ? ` (${pickup.ammo})` : '';
    fppPickupPrompt.textContent = `[F] Pick up ${pickup.label}${ammoText}`;
    fppPickupPrompt.classList.remove('is-hidden');
  },
  onHudUpdate: ({ mode, current, max, isReloading, isSwitching, owned, muted }) => {
    for (const btn of fppSlotBtns) {
      const slotMode = btn.dataset.fppMode;
      btn.classList.toggle('is-active', slotMode === mode);
      if (owned && slotMode && slotMode !== 'hands') {
        btn.classList.toggle('is-unowned', !owned[slotMode]);
      }
    }
    if (fppAmmoReadout) {
      if (isSwitching) {
        fppAmmoReadout.textContent = 'EQUIPPING…';
      } else if (mode === 'hands') {
        fppAmmoReadout.textContent = 'LMB / RMB Interact · [F] Pickup';
      } else if (mode === 'melee') {
        fppAmmoReadout.textContent = 'LMB Slash · RMB Heavy Stab · [G] Drop';
      } else if (mode === 'grenade') {
        fppAmmoReadout.textContent = isReloading
          ? 'RESTOCKING…'
          : `${current} / ${max} · Hold LMB Aim · [G] Drop`;
      } else if (isReloading) {
        fppAmmoReadout.textContent = 'RELOADING…';
      } else {
        fppAmmoReadout.textContent = `${current} / ${max} [R] · [G] Drop`;
      }
    }
    if (fppMuteBtn) {
      fppMuteBtn.textContent = muted ? 'SFX Off' : 'SFX On';
      fppMuteBtn.classList.toggle('is-muted', muted);
    }
    syncWeaponTunerUI(mode);
  },
  onModeChange: (isFpp) => {
    cameraRig.controls.enabled = !isFpp;
    const combatActive = isFpp && weaponsUnlocked;
    targetNPCs.setVisible(combatActive);
    campusCitizens.setVisible(!combatActive);
    // FPP budget profile: drop DPR cap, tighten grass draw distance, slightly boost horizon fog
    applyAdaptiveDpr(isFpp);
    grassField?.setFadeDistances?.(isFpp ? 35 : 86, isFpp ? 65 : 127);
    skySystem?.setFogBoost?.(isFpp ? 1.5 : 1.0);

    const crosshair = document.getElementById('crosshair');
    if (crosshair) {
      crosshair.classList.toggle('is-hidden', !isFpp);
    }
    const weaponHud = document.getElementById('fpp-weapon-hud');
    if (weaponHud) {
      weaponHud.classList.toggle('is-hidden', !combatActive);
    }
    if (fppModeHud) {
      fppModeHud.classList.toggle('is-hidden', !combatActive);
    }
    if (!combatActive) {
      setWeaponTunerOpen(false);
      fppPickupPrompt?.classList.add('is-hidden');
    }
    if (!isFpp) {
      fppBrToast?.classList.add('is-hidden');
    }
    const fppBtn = document.getElementById('btn-fpp-toggle');
    if (fppBtn) {
      fppBtn.classList.toggle('is-active', isFpp);
      const label = fppBtn.querySelector('span');
      if (label) label.textContent = isFpp ? 'Exit FPP' : 'Walk (FPP)';
    }
    const mobileControlsEl = document.getElementById('mobile-controls');
    if (mobileControlsEl) {
      mobileControlsEl.classList.toggle('is-hidden', !(isMobileDevice && isFpp));
    }
    const mQuickFppEl = document.getElementById('m-quick-fpp');
    if (mQuickFppEl) {
      mQuickFppEl.textContent = isFpp ? 'Exit FPP' : 'Walk (FPP)';
    }
    const hint = document.getElementById('inspector-name');
    if (hint && isFpp) {
      hint.textContent = weaponsUnlocked
        ? 'FPP: WASD walk · 2×W sprint · Shift crouch · Space jump · 1–6 / Scroll loadout · F pickup · G discard · B mode · T tune · P exit'
        : 'FPP: WASD walk · 2×W sprint · Shift crouch · Space jump · LMB / E greet · RMB nudge · P exit';
    }
  },
});

const mBtnPickup = document.getElementById('m-btn-pickup');
const origOnPickupPrompt = fppController.onPickupPrompt;
fppController.onPickupPrompt = (pickup) => {
  if (!weaponsUnlocked) {
    fppPickupPrompt?.classList.add('is-hidden');
    if (mBtnPickup) mBtnPickup.classList.add('is-hidden');
    return;
  }
  origOnPickupPrompt?.(pickup);
  if (mBtnPickup) mBtnPickup.classList.toggle('is-hidden', !pickup);
};

function applyWeaponsUnlocked(unlocked, { notify = false } = {}) {
  weaponsUnlocked = Boolean(unlocked);
  fppController.setWeaponsUnlocked(weaponsUnlocked);

  const isFpp = fppController.isEnabled();
  const combatActive = isFpp && weaponsUnlocked;
  targetNPCs.setVisible(combatActive);
  campusCitizens.setVisible(!combatActive);

  document.getElementById('fpp-weapon-hud')?.classList.toggle('is-hidden', !combatActive);
  if (fppModeHud) fppModeHud.classList.toggle('is-hidden', !combatActive);
  if (!weaponsUnlocked) {
    setWeaponTunerOpen(false);
    fppPickupPrompt?.classList.add('is-hidden');
  }

  // Hide/show weapon & Battle Royale controls in the drawer and mobile HUD
  const brTabBtn = document.querySelector('[data-drawer-tab="br"]');
  if (brTabBtn) {
    brTabBtn.classList.toggle('is-hidden', !weaponsUnlocked);
    if (!weaponsUnlocked && brTabBtn.classList.contains('is-active')) {
      document.querySelector('[data-drawer-tab="env"]')?.click();
    }
  }
  document.querySelector('.drawer-quick-modes')?.classList.toggle('is-hidden', !weaponsUnlocked);
  document.getElementById('m-btn-ads')?.classList.toggle('is-hidden', !weaponsUnlocked);
  document.getElementById('m-btn-reload')?.classList.toggle('is-hidden', !weaponsUnlocked);
  if (!weaponsUnlocked && mBtnPickup) mBtnPickup.classList.add('is-hidden');
  const mFireBtn = document.getElementById('m-btn-fire');
  if (mFireBtn) mFireBtn.textContent = weaponsUnlocked ? 'FIRE' : 'WAVE';

  const hint = document.getElementById('inspector-name');
  if (hint && isFpp) {
    hint.textContent = weaponsUnlocked
      ? 'FPP: WASD walk · 2×W sprint · Shift crouch · Space jump · 1–6 / Scroll loadout · F pickup · G discard · B mode · T tune · P exit'
      : 'FPP: WASD walk · 2×W sprint · Shift crouch · Space jump · LMB / E greet · RMB nudge · P exit';
  }

  if (notify) {
    showBrToast(
      weaponsUnlocked
        ? 'CHEAT ACTIVATED · Tactical Weapons Unlocked (Ctrl+Shift+G to hide)'
        : 'CAMPUS MODE RESTORED · Weapons Hidden',
      3.4
    );
  }
}


// Secret cheat combo: Ctrl + Shift + G or typing "SUNNWAR" toggles Tactical Weapons Mode
let cheatKeyBuffer = '';
let cheatKeyTimer = null;
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;

  if (e.ctrlKey && e.shiftKey && e.code === 'KeyG') {
    e.preventDefault();
    applyWeaponsUnlocked(!weaponsUnlocked, { notify: true });
    return;
  }

  if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key && e.key.length === 1 && /[a-z]/i.test(e.key)) {
    cheatKeyBuffer = (cheatKeyBuffer + e.key.toUpperCase()).slice(-10);
    clearTimeout(cheatKeyTimer);
    cheatKeyTimer = setTimeout(() => {
      cheatKeyBuffer = '';
    }, 2500);
    if (cheatKeyBuffer.endsWith('SUNNWAR')) {
      cheatKeyBuffer = '';
      applyWeaponsUnlocked(!weaponsUnlocked, { notify: true });
    }
  }
});

// Compact quick actions inside the single Settings drawer
document.getElementById('m-quick-fpp')?.addEventListener('click', () => {
  document.getElementById('btn-fpp-toggle')?.click();
  document.getElementById('controls-drawer')?.classList.add('is-collapsed');
  document.getElementById('drawer-toggle')?.setAttribute('aria-expanded', 'false');
});
document.getElementById('m-quick-reset')?.addEventListener('click', () => {
  document.getElementById('btn-reset-view')?.click();
  document.getElementById('controls-drawer')?.classList.add('is-collapsed');
  document.getElementById('drawer-toggle')?.setAttribute('aria-expanded', 'false');
});
const mQuickMuteBtn = document.getElementById('m-quick-mute');
mQuickMuteBtn?.addEventListener('click', () => {
  document.getElementById('btn-fpp-mute')?.click();
  const muted = Boolean(fppController.audio?.muted);
  mQuickMuteBtn.textContent = muted ? 'SFX Off' : 'SFX On';
  mQuickMuteBtn.classList.toggle('is-muted', muted);
});
for (const btn of document.querySelectorAll('[data-mobile-mode]')) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mobileMode;
    if (!mode) return;
    setFppGameMode(mode);
    for (const b of document.querySelectorAll('[data-mobile-mode]')) {
      b.classList.toggle('is-active', b.dataset.mobileMode === mode);
    }
    document.getElementById('controls-drawer')?.classList.add('is-collapsed');
    document.getElementById('drawer-toggle')?.setAttribute('aria-expanded', 'false');
  });
}

// 3 Selectable Mobile Control Layouts (Classic / Claw / Lefty)
const MOBILE_LAYOUT_KEY = 'sunn_mobile_layout_v1';
const layoutBtns = Array.from(document.querySelectorAll('[data-mobile-layout]'));
const applyMobileLayout = (layout) => {
  const valid = layout === 'claw' || layout === 'lefty' ? layout : 'classic';
  document.body.dataset.mobileLayout = valid;
  for (const b of layoutBtns) {
    b.classList.toggle('is-active', b.dataset.mobileLayout === valid);
  }
  try {
    localStorage.setItem(MOBILE_LAYOUT_KEY, valid);
  } catch {
    // ignore storage errors
  }
};
let savedLayout = 'classic';
try {
  savedLayout = localStorage.getItem(MOBILE_LAYOUT_KEY) || 'classic';
} catch {
  // ignore
}
applyMobileLayout(savedLayout);
for (const btn of layoutBtns) {
  btn.addEventListener('click', () => {
    applyMobileLayout(btn.dataset.mobileLayout);
    const label = btn.dataset.mobileLayout === 'claw'
      ? 'Claw (3-Finger)'
      : btn.dataset.mobileLayout === 'lefty'
        ? 'Left-Handed'
        : 'Classic (2-Thumb)';
    showBrToast(`Layout: ${label}`, 2.0);
  });
}

// Disable pan zone whenever the Settings drawer is open so drawer taps always register
const drawerEl = document.getElementById('controls-drawer');
if (drawerEl) {
  const syncDrawerOpen = () => {
    document.body.classList.toggle('drawer-open', !drawerEl.classList.contains('is-collapsed'));
  };
  syncDrawerOpen();
  new MutationObserver(syncDrawerOpen).observe(drawerEl, { attributes: true, attributeFilter: ['class'] });
}

// Multi-touch virtual joystick (left thumb)
const joyZone = document.getElementById('mobile-joy-zone');
const joyBase = document.getElementById('mobile-joy-base');
const joyThumb = document.getElementById('mobile-joy-thumb');
if (joyZone && joyBase && joyThumb) {
  let joyPointerId = null;
  let joyOrigin = { x: 0, y: 0 };
  const maxRadius = 40;

  const updateJoy = (clientX, clientY) => {
    const dx = clientX - joyOrigin.x;
    const dy = clientY - joyOrigin.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxRadius);
    const angle = Math.atan2(dy, dx);
    const tx = Math.cos(angle) * clamped;
    const ty = Math.sin(angle) * clamped;
    joyThumb.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px)`;
    const normX = tx / maxRadius;
    const normY = -ty / maxRadius;
    const sprint = dist > maxRadius * 0.85 && normY > 0.55;
    joyBase.classList.toggle('is-sprinting', sprint);
    fppController.setMobileMove(normX, normY, sprint);
  };

  const resetJoy = () => {
    joyPointerId = null;
    joyThumb.style.transform = 'translate(0px, 0px)';
    joyBase.classList.remove('is-sprinting');
    fppController.setMobileMove(0, 0, false);
  };

  joyZone.addEventListener('pointerdown', (e) => {
    if (joyPointerId !== null) return;
    e.preventDefault();
    joyPointerId = e.pointerId;
    joyZone.setPointerCapture?.(e.pointerId);
    const rect = joyBase.getBoundingClientRect();
    joyOrigin = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
    updateJoy(e.clientX, e.clientY);
  });
  joyZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyPointerId) return;
    e.preventDefault();
    updateJoy(e.clientX, e.clientY);
  });
  joyZone.addEventListener('pointerup', (e) => {
    if (e.pointerId !== joyPointerId) return;
    resetJoy();
  });
  joyZone.addEventListener('pointercancel', (e) => {
    if (e.pointerId !== joyPointerId) return;
    resetJoy();
  });
}

// Multi-touch right-side look drag zone
const lookZone = document.getElementById('mobile-look-zone');
if (lookZone) {
  let lookPointerId = null;
  let lastLook = { x: 0, y: 0 };

  lookZone.addEventListener('pointerdown', (e) => {
    if (lookPointerId !== null) return;
    e.preventDefault();
    lookPointerId = e.pointerId;
    lookZone.setPointerCapture?.(e.pointerId);
    lastLook = { x: e.clientX, y: e.clientY };
  });
  lookZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookPointerId) return;
    e.preventDefault();
    const dx = e.clientX - lastLook.x;
    const dy = e.clientY - lastLook.y;
    lastLook = { x: e.clientX, y: e.clientY };
    fppController.applyMobileLook(dx, dy);
  });
  const endLook = (e) => {
    if (e.pointerId !== lookPointerId) return;
    lookPointerId = null;
  };
  lookZone.addEventListener('pointerup', endLook);
  lookZone.addEventListener('pointercancel', endLook);
}

// Mobile Action Buttons (FIRE also acts as a drag-to-aim joystick while held)
const mBtnFire = document.getElementById('m-btn-fire');
if (mBtnFire) {
  let firePointerId = null;
  let lastFirePos = { x: 0, y: 0 };

  mBtnFire.addEventListener('pointerdown', (e) => {
    if (firePointerId !== null) return;
    e.preventDefault();
    e.stopPropagation();
    firePointerId = e.pointerId;
    mBtnFire.setPointerCapture?.(e.pointerId);
    lastFirePos = { x: e.clientX, y: e.clientY };
    mBtnFire.classList.add('is-active');
    fppController.setMobileFire(true);
  });
  mBtnFire.addEventListener('pointermove', (e) => {
    if (e.pointerId !== firePointerId) return;
    e.preventDefault();
    e.stopPropagation();
    const dx = e.clientX - lastFirePos.x;
    const dy = e.clientY - lastFirePos.y;
    lastFirePos = { x: e.clientX, y: e.clientY };
    fppController.applyMobileLook(dx, dy);
  });
  const stopFire = (e) => {
    if (e.pointerId !== firePointerId) return;
    e.preventDefault();
    firePointerId = null;
    mBtnFire.classList.remove('is-active');
    fppController.setMobileFire(false);
  };
  mBtnFire.addEventListener('pointerup', stopFire);
  mBtnFire.addEventListener('pointercancel', stopFire);
}

document.getElementById('m-btn-ads')?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  fppController.triggerMobileAds();
});
document.getElementById('m-btn-jump')?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  fppController.triggerMobileJump();
});
const mBtnCrouch = document.getElementById('m-btn-crouch');
mBtnCrouch?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const active = fppController.toggleMobileCrouch();
  mBtnCrouch.classList.toggle('is-active', active);
});
document.getElementById('m-btn-reload')?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  fppController.triggerMobileReload();
});
mBtnPickup?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  fppController.triggerMobilePickup();
});
// Attach FPP viewmodel (hands, rifle, custom AWMP / M82A1) to dedicated zero-warp viewmodel scene
vmScene.add(fppController.viewmodel.root);

// Live Weapon Viewmodel Tuner UI (Position, Angle, Size, Distortion FOV & Z-Stretch)
const fppTunerBtn = document.getElementById('btn-fpp-tuner');
const fppTunerPanel = document.getElementById('fpp-tuner-panel');
const fppTunerWeaponEl = document.getElementById('fpp-tuner-weapon');
const fppTunerCloseBtn = document.getElementById('btn-tuner-close');
const fppTunerResetBtn = document.getElementById('btn-tuner-reset');
const fppTunerCopyBtn = document.getElementById('btn-tuner-copy');
const meleeTunerSection = document.getElementById('melee-tuner-section');
const meleeSnapRotInput = document.getElementById('tune-meleeSnapRot');
const btnTunerTestLmb = document.getElementById('btn-tuner-test-lmb');
const btnTunerTestRmb = document.getElementById('btn-tuner-test-rmb');
const TUNER_FIELDS = [
  { key: 'posX', fmt: (v) => v.toFixed(3) },
  { key: 'posY', fmt: (v) => v.toFixed(3) },
  { key: 'posZ', fmt: (v) => v.toFixed(3) },
  { key: 'rotX', fmt: (v) => `${v.toFixed(1)}°` },
  { key: 'rotY', fmt: (v) => `${v.toFixed(1)}°` },
  { key: 'rotZ', fmt: (v) => `${v.toFixed(1)}°` },
  { key: 'scale', fmt: (v) => `${v.toFixed(2)}×` },
  { key: 'vmFov', fmt: (v) => `${Math.round(v)}°` },
  { key: 'adsVmFov', fmt: (v) => `${Math.round(v)}°` },
  { key: 'distortion', fmt: (v) => `${v.toFixed(2)}×` },
  { key: 'lmbPosX', fmt: (v) => v.toFixed(2) },
  { key: 'lmbPosY', fmt: (v) => v.toFixed(2) },
  { key: 'lmbPosZ', fmt: (v) => v.toFixed(2) },
  { key: 'lmbRotX', fmt: (v) => v.toFixed(2) },
  { key: 'lmbRotY', fmt: (v) => v.toFixed(2) },
  { key: 'lmbRotZ', fmt: (v) => v.toFixed(2) },
  { key: 'lmbDuration', fmt: (v) => `${v.toFixed(2)}s` },
  { key: 'rmbWindPosX', fmt: (v) => v.toFixed(2) },
  { key: 'rmbWindPosY', fmt: (v) => v.toFixed(2) },
  { key: 'rmbWindPosZ', fmt: (v) => v.toFixed(2) },
  { key: 'rmbWindRotX', fmt: (v) => v.toFixed(2) },
  { key: 'rmbWindRotY', fmt: (v) => v.toFixed(2) },
  { key: 'rmbWindRotZ', fmt: (v) => v.toFixed(2) },
  { key: 'rmbChopPosX', fmt: (v) => v.toFixed(2) },
  { key: 'rmbChopPosY', fmt: (v) => v.toFixed(2) },
  { key: 'rmbChopPosZ', fmt: (v) => v.toFixed(2) },
  { key: 'rmbChopRotX', fmt: (v) => v.toFixed(2) },
  { key: 'rmbChopRotY', fmt: (v) => v.toFixed(2) },
  { key: 'rmbChopRotZ', fmt: (v) => v.toFixed(2) },
  { key: 'rmbDuration', fmt: (v) => `${v.toFixed(2)}s` },
];
const tunerInputs = new Map();
for (const field of TUNER_FIELDS) {
  const input = document.getElementById(`tune-${field.key}`);
  const out = document.getElementById(`val-${field.key}`);
  if (input && out) {
    tunerInputs.set(field.key, { input, out, fmt: field.fmt });
    input.addEventListener('input', () => {
      const mode = fppController.viewmodel.getDisplayMode();
      const val = parseFloat(input.value);
      if (Number.isNaN(val)) return;
      out.textContent = field.fmt(val);
      fppController.viewmodel.setWeaponTuning(mode, { [field.key]: val });
    });
  }
}

meleeSnapRotInput?.addEventListener('change', () => {
  const mode = fppController.viewmodel.getDisplayMode();
  if (mode !== 'melee') return;
  fppController.viewmodel.setWeaponTuning('melee', { meleeSnapRot: meleeSnapRotInput.checked });
});
btnTunerTestLmb?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (fppController.viewmodel.mode !== 'melee') return;
  fppController.viewmodel.triggerPrimary(fppController.audio);
});
btnTunerTestRmb?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (fppController.viewmodel.mode !== 'melee') return;
  fppController.viewmodel.triggerSecondaryDown(fppController.audio);
});

function syncWeaponTunerUI(mode = fppController.viewmodel.getDisplayMode()) {
  if (!fppTunerPanel) return;
  const cfg = fppController.viewmodel.getConfig();
  const label = mode === 'm82a1' ? 'M82A1' : mode === 'sniper' ? 'AWMP' : cfg.label;
  if (fppTunerWeaponEl) {
    fppTunerWeaponEl.textContent =
      mode === 'hands' ? 'Switch to a weapon (2–6) to tune' : `${label} · Saved Auto`;
  }
  const tune = fppController.viewmodel.getWeaponTuning(mode);
  const disabled = mode === 'hands';
  for (const [key, { input, out, fmt }] of tunerInputs.entries()) {
    const val = tune[key] ?? 0;
    input.value = String(val);
    input.disabled = disabled;
    out.textContent = fmt(val);
  }
  if (meleeTunerSection) {
    meleeTunerSection.classList.toggle('is-hidden', mode !== 'melee');
  }
  if (meleeSnapRotInput) {
    meleeSnapRotInput.checked = Boolean(tune.meleeSnapRot);
    meleeSnapRotInput.disabled = mode !== 'melee';
  }
}

function setWeaponTunerOpen(open) {
  if (!fppTunerPanel) return;
  fppTunerPanel.classList.toggle('is-hidden', !open);
  fppTunerBtn?.classList.toggle('is-active', open);
  if (open) {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    syncWeaponTunerUI();
  }
}

function toggleWeaponTuner() {
  if (!fppTunerPanel || !fppController.isEnabled()) return;
  const willOpen = fppTunerPanel.classList.contains('is-hidden');
  setWeaponTunerOpen(willOpen);
}

fppTunerBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleWeaponTuner();
});
fppTunerCloseBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setWeaponTunerOpen(false);
});
fppTunerResetBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  const mode = fppController.viewmodel.getDisplayMode();
  fppController.viewmodel.resetWeaponTuning(mode);
  syncWeaponTunerUI(mode);
});
fppTunerCopyBtn?.addEventListener('click', async (e) => {
  e.stopPropagation();
  const mode = fppController.viewmodel.getDisplayMode();
  const payload = JSON.stringify({ weapon: mode, ...fppController.viewmodel.getWeaponTuning(mode) }, null, 2);
  try {
    await navigator.clipboard?.writeText(payload);
    fppTunerCopyBtn.textContent = 'Copied!';
    setTimeout(() => {
      fppTunerCopyBtn.textContent = 'Copy Values';
    }, 1200);
  } catch {
    console.log('[WeaponTuner]', payload);
  }
});

for (const btn of fppSlotBtns) {
  btn.addEventListener('click', () => {
    if (btn.dataset.fppMode) fppController.setWeaponMode(btn.dataset.fppMode);
  });
}
for (const btn of fppModeBtns) {
  btn.addEventListener('click', () => {
    if (btn.dataset.gameMode) setFppGameMode(btn.dataset.gameMode);
  });
}
if (fppMuteBtn) {
  fppMuteBtn.addEventListener('click', () => fppController.toggleMute());
}

// Hide all weapon UI & combat features by default once HUD & tuner refs are initialized
applyWeaponsUnlocked(false, { notify: false });

window.addEventListener('keydown', (e) => {
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    fppController.toggle();
  }
});

const ui = new UIController({
  scene,
  camera,
  renderer,
  skySystem,
  cameraRig,
  fppController,
  postFX,
  getNarraForest: () => narraForest,
  getGrassField: () => grassField,
  getCampusRoot: () => campusRoot,
  getCampusCitizens: () => campusCitizens,
});

// Expose read-only debug handle for inspection & verification
Object.defineProperty(window, '__campusApp', {
  configurable: true,
  enumerable: false,
  value: Object.freeze({
    get treeCount() {
      return narraForest?.treeCount ?? narraForest?.count ?? 0;
    },
    get grassCount() {
      return grassField?.activeCount ?? 0;
    },
    get grassField() {
      return grassField;
    },
    get skySystem() {
      return skySystem;
    },
    get cameraRig() {
      return cameraRig;
    },
    get postFX() {
      return postFX;
    },
    get renderer() {
      return renderer;
    },
    get scene() {
      return scene;
    },
    get camera() {
      return camera;
    },
    get narraForest() {
      return narraForest;
    },
  }),
});

// --- Load Campus GLB + Spawn Narra Forest ---
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./draco/');

const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

ui.setLoading(5, 'Downloading campus geometry (REMODELv3.glb)…');

gltfLoader.load(
  './models/REMODELv3.glb',
  (gltf) => {
    ui.setLoading(86, 'Configuring materials & shadows…');

    campusRoot = gltf.scene;
    campusRoot.updateMatrixWorld(true);

    const { windowMaterials } = prepareCampusMaterials(campusRoot);

    if (windowMaterials.length > 0) {
      skySystem.bindWindowMaterials(windowMaterials);
    }

    scene.add(campusRoot);

    ui.setLoading(90, 'Generating procedural campus grass…');

    grassField = createCampusGrass(campusRoot, renderer);
    if (grassField?.mesh) {
      scene.add(grassField.mesh);
      grassField.setSunLight(skySystem._sunDir, skySystem.sunLight?.color);
    }

    ui.setLoading(94, 'Generating procedural Narra forest…');

    narraForest = spawnNarraTreesFromGLB(campusRoot);
    if (narraForest?.group) {
      scene.add(narraForest.group);
    }

    repairPins = createRepairPinsFromGLB(campusRoot);
    if (repairPins?.group) {
      scene.add(repairPins.group);
    }

    const tint = skySystem.getAmbientTint?.() ?? 1.0;
    narraForest?.setAmbientTint?.(tint);

    ui.setLoading(97, 'Batching static campus geometry…');
    const optResult = optimizeCampusScene(campusRoot);
    campusGroundMeshes = optResult?.groundMeshes || [];
    campusWallGrid = optResult?.wallGrid || null;
    campusFloorGrid = optResult?.floorGrid || null;

    // Scatter FPP practice NPCs randomly across open campus grounds (excluding roofs and walls)
    targetNPCs.spawnAll({
      floorGrid: campusFloorGrid,
      wallGrid: campusWallGrid,
      groundMeshes: campusGroundMeshes,
      count: 14,
    });
    const initialCombatActive = fppController.isEnabled() && weaponsUnlocked;
    targetNPCs.setVisible(initialCombatActive);

    // Spawn campus teachers & students (visible in both Orbit and peaceful FPP mode)
    campusCitizens.spawnAll({
      floorGrid: campusFloorGrid,
      wallGrid: campusWallGrid,
      groundMeshes: campusGroundMeshes,
      avoidPoints: (repairPins?.pins || []).map((p) => p.root.position),
      teacherCount: 12,
      studentCount: 44,
    });
    campusCitizens.setVisible(!initialCombatActive);

    // Re-apply saved foliage, grass, and wind settings from Controls
    ui.syncSceneSettings();

    // Freeze static shadow map after campus + Narra forest are placed
    renderer.shadowMap.needsUpdate = true;

    const count = narraForest?.treeCount ?? narraForest?.count ?? 0;
    const repairCount = repairPins?.count ?? 0;
    ui.setLoading(100, `Ready — ${count} Narra trees · ${repairCount} repair pins`);

    // Allow one clean rendered frame before fading out the loading overlay
    requestAnimationFrame(() => {
      postFX.render();
      ui.hideLoading();
    });

    dracoLoader.dispose();
  },
  (progress) => {
    if (progress.total > 0) {
      const pct = 5 + (progress.loaded / progress.total) * 78;
      const mbLoaded = (progress.loaded / (1024 * 1024)).toFixed(1);
      const mbTotal = (progress.total / (1024 * 1024)).toFixed(1);
      ui.setLoading(pct, `Downloading campus (${mbLoaded} / ${mbTotal} MB)…`);
    } else {
      ui.setLoading(45, 'Downloading campus geometry…');
    }
  },
  (error) => {
    console.error('Failed to load REMODELv3.glb:', error);
    ui.setLoading(100, 'Error loading REMODELv3.glb — check console');
    dracoLoader.dispose();
  }
);

// --- Resize Handler ---
function handleResize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const maxDpr = fppController.isEnabled() ? 1.0 : 1.5;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  vmCamera.aspect = width / height;
  vmCamera.updateProjectionMatrix();
  renderer.setSize(width, height);
  postFX.setSize(width, height);
}
window.addEventListener('resize', handleResize);

// --- Animation Loop ---
const clock = new THREE.Clock();
let rafId = 0;

function animate(now) {
  rafId = requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  skySystem.update(dt, elapsed);
  if (fppController.isEnabled()) {
    fppController.update(dt);
  } else {
    cameraRig.update(dt);
  }
  if (campusCitizens.group.visible) {
    campusCitizens.update(dt, elapsed, camera, {
      playerPos: fppController.isEnabled() ? camera.position : null,
    });
  }

  if (narraForest) {
    narraForest.update?.(dt, camera);
    if (typeof skySystem.getAmbientTint === 'function') {
      narraForest.setAmbientTint?.(skySystem.getAmbientTint());
    }
  }

  if (grassField) {
    grassField.update?.(dt, camera);
    grassField.setSunLight(skySystem._sunDir, skySystem.sunLight?.color);
  }

  if (repairPins) {
    repairPins.update?.(elapsed, camera, fppController.isEnabled(), campusRoot);
  }

  if (brState.toastTimer > 0) {
    brState.toastTimer -= dt;
    if (brState.toastTimer <= 0) {
      fppBrToast?.classList.add('is-hidden');
    }
  }

  if (weaponsUnlocked && brState.active && targetNPCs.gameMode === 'br' && fppController.isEnabled()) {
    // Shrink Safe Zone smoothly toward minimum radius (when enabled)
    if (brConfig.zoneEnabled && !brState.victory && brState.zone.radius > brState.zone.minRadius) {
      brState.zone.radius = Math.max(
        brState.zone.minRadius,
        brState.zone.radius - brState.zone.shrinkRate * dt
      );
      ballisticsFX.setStormRing(brState.zone.centerX, brState.zone.centerZ, brState.zone.radius, true);
    }

    // Customizable Resource Drop timer (M82A1 .50 BMG)
    if (brConfig.dropsEnabled && !brState.victory) {
      brState.nextDropTimer -= dt;
      if (brState.nextDropTimer <= 0) {
        brState.nextDropTimer = brConfig.dropInterval;
        spawnBrSupplyDrop();
      }
    }

    // Safe Zone storm damage if player is outside ring
    if (brConfig.zoneEnabled && !fppController.isDead && !brState.victory) {
      const distFromZone = Math.hypot(
        camera.position.x - brState.zone.centerX,
        camera.position.z - brState.zone.centerZ
      );
      if (distFromZone > brState.zone.radius) {
        brState.stormDamageAccum += dt * brConfig.stormDps;
        if (brState.stormDamageAccum >= 1.0) {
          const dmg = Math.floor(brState.stormDamageAccum);
          brState.stormDamageAccum -= dmg;
          fppController.takeDamage(dmg, null, 'SAFE ZONE');
        }
      } else {
        brState.stormDamageAccum = 0;
      }
    }

    // Live Battle Royale HUD readout
    if (fppModeReadout) {
      const totalAlive = targetNPCs.getAliveCount() + (fppController.isDead ? 0 : 1);
      const zonePart = brConfig.zoneEnabled ? ` · Zone ${Math.round(brState.zone.radius)}m` : '';
      const dropPart = brConfig.dropsEnabled ? ` · Drop ${formatBrTimer(brState.nextDropTimer)}` : '';
      fppModeReadout.textContent = brState.victory
        ? `VICTORY ROYALE · Kills: ${targetNPCs.playerKills}`
        : `BR · ${totalAlive} Alive · Kills: ${targetNPCs.playerKills}${zonePart}${dropPart}`;
    }
  }

  if (weaponsUnlocked && fppController.isEnabled()) {
    targetNPCs.update(dt, camera, {
      playerPos: camera.position,
      playerAlive: !fppController.isDead,
      collisionRoot: campusRoot,
      ballisticsFX,
      audio: fppController.audio,
      brZone: brState.active && brConfig.zoneEnabled ? brState.zone : null,
      brDropPos: brState.active ? brState.activeDropPos : null,
      onPlayerHit: ({ damage, sourcePos, label }) => {
        fppController.takeDamage(damage, sourcePos, label);
      },
      onWaveClear: () => {
        fppController.healFull();
      },
      onBrVictory: ({ kills }) => {
        brState.victory = true;
        showBrToast(`VICTORY ROYALE! · ${kills} Eliminations · Click Battle Royale to Play Again`, 10);
        fppController.audio.playWaveStart();
      },
      onNpcPickupDrop: ({ label }) => {
        const remaining = ballisticsFX.findNearestDroppedByMode('m82a1', camera.position, 999);
        if (!remaining) {
          brState.activeDropPos = null;
        }
        showBrToast(`ALERT: ${label} CLAIMED THE M82A1 AIRDROP!`, 5.0);
        fppController.audio.playWaveStart();
      },
    });
  }
  ballisticsFX.update(dt);

  // Sync local player state & interpolate remote players
  const localDead = Boolean(fppController.isDead);
  if (localDead && !wasLocalDead && mpClient.connected) {
    mpClient.reportDeath({
      killerId: lastMpAttacker?.fromId || null,
      killerName: lastMpAttacker?.fromName || 'Campus Hazard',
      weapon: lastMpAttacker?.weapon || '',
    });
  } else if (!localDead && wasLocalDead && mpClient.connected) {
    lastMpAttacker = null;
    mpClient.reportRespawn();
  }
  wasLocalDead = localDead;

  mpClient.update(dt, {
    pos: camera.position,
    yaw: fppController.yaw,
    pitch: fppController.pitch,
    crouch: fppController.isCrouching,
    weapon: fppController.viewmodel?.mode || 'hands',
    hp: fppController.health ?? 100,
    alive: fppController.isEnabled() && !fppController.isDead,
  });

  postFX.render();

  // Render FPP hands/weapons in a crisp second pass (zero FOV warping, live campus sun & sky lighting)
  if (fppController.isEnabled()) {
    if (vmScene.environment !== scene.environment) {
      vmScene.environment = scene.environment;
    }
    // Transform world sun/moon direction into viewmodel camera space so light sweeps as you turn 360°
    if (skySystem.sunLight && skySystem._sunDir) {
      _vmSunDir.copy(skySystem._sunDir).normalize();
      _vmInvQuat.copy(camera.quaternion).invert();
      _vmSunDir.applyQuaternion(_vmInvQuat);
      vmKey.position.copy(_vmSunDir).multiplyScalar(4.0);
      vmKey.color.copy(skySystem.sunLight.color);
      vmKey.intensity = Math.max(0.28, skySystem.sunLight.intensity * 0.95);
    }
    if (skySystem.hemiLight) {
      vmHemi.color.copy(skySystem.hemiLight.color);
      vmHemi.groundColor.copy(skySystem.hemiLight.groundColor);
      vmHemi.intensity = Math.max(0.32, skySystem.hemiLight.intensity * 1.15);
    }
    vmRim.intensity = skySystem.sunLight ? Math.max(0.18, Math.min(0.42, 0.65 - skySystem.sunLight.intensity * 0.12)) : 0.28;

    // Smoothly blend viewmodel FOV between Hipfire FOV and ADS FOV per weapon
    const targetVmFov = fppController.viewmodel.getActiveVmFov();
    if (Math.abs(vmCamera.fov - targetVmFov) > 0.05) {
      vmCamera.fov = targetVmFov;
      vmCamera.updateProjectionMatrix();
    }

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(vmScene, vmCamera);
    renderer.autoClear = prevAutoClear;
  }

  ui.recordRenderStats(postFX.lastRenderStats);
  ui.update(dt, now);
}

rafId = requestAnimationFrame(animate);

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
  cancelAnimationFrame(rafId);
  window.removeEventListener('resize', handleResize);
  ui.dispose();
  fppController.dispose();
  targetNPCs.dispose();
  campusCitizens.dispose();
  ballisticsFX.dispose();
  narraForest?.dispose?.();
  repairPins?.dispose?.();
  grassField?.dispose?.();
  skySystem.dispose();
  cameraRig.dispose();
  postFX.dispose();
  renderer.dispose();
});
