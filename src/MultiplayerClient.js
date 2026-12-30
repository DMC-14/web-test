// src/MultiplayerClient.js — WebSocket multiplayer client for SUNN Virtual Campus
// Syncs remote player avatars, held weapons, gunshots/tracers, PvP hit/kill events, and room roster.

import * as THREE from 'three';

const DEFAULT_STORAGE_KEY = 'sunn_mp_prefs_v1';

const WEAPON_DAMAGE = {
  rifle: 26,
  sniper: 112,
  m200: 118,
  m82a1: 145,
  melee: 55,
  melee_heavy: 125,
};

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(DEFAULT_STORAGE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(DEFAULT_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function getDefaultServerUrl() {
  if (import.meta.env?.VITE_MP_SERVER_URL) {
    return import.meta.env.VITE_MP_SERVER_URL;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || 'localhost';
  return `${proto}//${host}:3001`;
}

function createNameTagSprite(name) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;

  const draw = (label, hp = 100) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Pill background
    ctx.fillStyle = 'rgba(12, 18, 28, 0.78)';
    ctx.beginPath();
    ctx.roundRect(16, 8, 224, 48, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Name
    ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 18), 128, 26);

    // HP bar
    const ratio = Math.max(0, Math.min(1, hp / 100));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(42, 42, 172, 7);
    ctx.fillStyle = ratio > 0.5 ? '#22c55e' : ratio > 0.25 ? '#eab308' : '#ef4444';
    ctx.fillRect(42, 42, 172 * ratio, 7);

    texture.needsUpdate = true;
  };

  draw(name, 100);
  const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.45, 0.36, 1);
  sprite.renderOrder = 10;
  return { sprite, draw, texture, mat };
}

const PEER_ACCENT_COLORS = [
  0x3b82f6, // blue
  0xf59e0b, // amber
  0x10b981, // emerald
  0xef4444, // coral red
  0x06b6d4, // cyan
  0xa855f7, // violet
];

function getAccentColorForId(id) {
  const s = String(id || '0');
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
  return PEER_ACCENT_COLORS[Math.abs(hash) % PEER_ACCENT_COLORS.length];
}

function createMuzzleFlashGroup() {
  const flashGroup = new THREE.Group();
  flashGroup.visible = false;

  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xfff6d1,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const outerMat = new THREE.MeshBasicMaterial({
    color: 0xff9b2f,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), coreMat);
  const flareH = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.14), outerMat);
  const flareV = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.46), outerMat);
  const flareD = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.36), outerMat);
  flareD.rotation.y = Math.PI * 0.5;
  flareD.rotation.z = Math.PI * 0.25;

  const light = new THREE.PointLight(0xffb347, 0, 9, 2);
  light.position.set(0, 0, -0.1);

  flashGroup.add(core, flareH, flareV, flareD, light);
  flashGroup.userData = { coreMat, outerMat, light };
  return flashGroup;
}

export class MultiplayerClient {
  constructor({ scene, getViewmodel, getBallisticsFX, getAudio, onIncomingHit, onStatusChange, onKillFeed, onEnvSync, onRemoteGrenade }) {
    this.scene = scene;
    this.getViewmodel = getViewmodel;
    this.getBallisticsFX = getBallisticsFX;
    this.getAudio = getAudio;
    this.onIncomingHit = onIncomingHit;
    this.onStatusChange = onStatusChange;
    this.onKillFeed = onKillFeed;
    this.onEnvSync = onEnvSync;
    this.onRemoteGrenade = onRemoteGrenade;

    const prefs = loadPrefs();
    this.playerName = prefs.name || `Player-${Math.floor(100 + Math.random() * 899)}`;
    this.serverUrl = prefs.serverUrl || getDefaultServerUrl();
    const urlRoom = new URLSearchParams(window.location.search).get('room');
    this.roomCode = urlRoom ? urlRoom.toUpperCase() : prefs.roomCode || '';

    this.ws = null;
    this.connected = false;
    this.connecting = false;
    this.playerId = null;
    this.hostId = null;
    this.pingMs = null;
    this.roster = [];
    this.lastError = '';

    this._peers = new Map();
    this._stateTimer = 0;
    this._pingTimer = 0;
    this._raycaster = new THREE.Raycaster();
    this._tmpVec = new THREE.Vector3();

    this._peerGroup = new THREE.Group();
    this._peerGroup.name = 'MultiplayerPeers';
    this.scene.add(this._peerGroup);

    // Shared tactical operator materials (balanced roughness + gentle emissive floor so figures read well in shadows)
    this._matUniform = new THREE.MeshStandardMaterial({ color: 0x3f4c5d, roughness: 0.82, metalness: 0.08, emissive: 0x10161e, emissiveIntensity: 0.28 });
    this._matPants = new THREE.MeshStandardMaterial({ color: 0x363e48, roughness: 0.88, metalness: 0.05, emissive: 0x0d1015, emissiveIntensity: 0.22 });
    this._matVest = new THREE.MeshStandardMaterial({ color: 0x262d36, roughness: 0.72, metalness: 0.16, emissive: 0x0b0e12, emissiveIntensity: 0.22 });
    this._matPouches = new THREE.MeshStandardMaterial({ color: 0x4b5544, roughness: 0.85, metalness: 0.05, emissive: 0x121610, emissiveIntensity: 0.18 });
    this._matBoots = new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.78, metalness: 0.12 });
    this._matGloves = new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.75, metalness: 0.1 });
    this._matSkin = new THREE.MeshStandardMaterial({ color: 0xe6b896, roughness: 0.7, metalness: 0.02, emissive: 0x281a12, emissiveIntensity: 0.14 });
    this._matHelmet = new THREE.MeshStandardMaterial({ color: 0x34404d, roughness: 0.58, metalness: 0.25, emissive: 0x0f151b, emissiveIntensity: 0.24 });
    this._matVisor = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.18, metalness: 0.82, emissive: 0x1e3a5f, emissiveIntensity: 0.35 });
    this._matHeadset = new THREE.MeshStandardMaterial({ color: 0x1f242b, roughness: 0.65, metalness: 0.25 });
  }

  get isHost() {
    return Boolean(this.connected && this.playerId && this.playerId === this.hostId);
  }

  getInviteUrl() {
    if (!this.roomCode) return '';
    const url = new URL(window.location.href);
    url.searchParams.set('room', this.roomCode);
    return url.toString();
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  setPrefs({ name, serverUrl, roomCode }) {
    if (typeof name === 'string') this.playerName = name.trim().slice(0, 20) || this.playerName;
    if (typeof serverUrl === 'string' && serverUrl.trim()) this.serverUrl = serverUrl.trim();
    if (typeof roomCode === 'string') this.roomCode = roomCode.trim().toUpperCase();
    savePrefs({ name: this.playerName, serverUrl: this.serverUrl, roomCode: this.roomCode });
  }

  connect({ roomCode, name, serverUrl, mode = 'ffa', env = null } = {}) {
    this.setPrefs({ name, serverUrl, roomCode: roomCode || this.roomCode || this.generateRoomCode() });
    this.disconnect(true);

    this.connecting = true;
    this.lastError = '';
    this._emitStatus();

    let ws;
    try {
      ws = new WebSocket(this.serverUrl);
    } catch (err) {
      this.connecting = false;
      this.lastError = `Invalid server URL: ${this.serverUrl}`;
      this._emitStatus();
      return;
    }

    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.connected = true;
      this.connecting = false;
      this.lastError = '';
      this._send({
        type: 'join',
        room: this.roomCode,
        name: this.playerName,
        mode,
        env,
      });
      this._send({ type: 'ping', t: performance.now() });
      this._emitStatus();
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      this._handleMessage(msg);
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.lastError = 'Could not reach WebSocket server.';
      this._emitStatus();
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.connected = false;
      this.connecting = false;
      this.playerId = null;
      this.hostId = null;
      this.pingMs = null;
      this.roster = [];
      this._clearPeers();
      this._emitStatus();
    };
  }

  disconnect(silent = false) {
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      try {
        oldWs.onopen = null;
        oldWs.onmessage = null;
        oldWs.onerror = null;
        oldWs.onclose = null;
        if (oldWs.readyState === WebSocket.OPEN) {
          oldWs.send(JSON.stringify({ type: 'leave' }));
        }
        oldWs.close();
      } catch {
        // ignore
      }
    }
    this.connected = false;
    this.connecting = false;
    this.playerId = null;
    this.hostId = null;
    this.pingMs = null;
    this.roster = [];
    this._clearPeers();
    if (!silent) this._emitStatus();
  }

  _send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  _emitStatus() {
    this.onStatusChange?.({
      connected: this.connected,
      connecting: this.connecting,
      roomCode: this.roomCode,
      playerId: this.playerId,
      hostId: this.hostId,
      isHost: this.isHost,
      pingMs: this.pingMs,
      roster: this.roster,
      error: this.lastError,
      inviteUrl: this.getInviteUrl(),
    });
  }

  _handleMessage(msg) {
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'pong') {
      this.pingMs = Math.max(1, Math.round(performance.now() - Number(msg.t || performance.now())));
      this._emitStatus();
      return;
    }

    if (msg.type === 'error') {
      this.lastError = msg.message || 'Server error';
      this._emitStatus();
      return;
    }

    if (msg.type === 'welcome') {
      this.playerId = msg.id;
      this.roomCode = msg.room;
      this.hostId = msg.hostId;
      this.roster = msg.roster || [];
      // Put ?room=CODE in browser bar so URL is instantly shareable
      const url = new URL(window.location.href);
      url.searchParams.set('room', this.roomCode);
      window.history.replaceState({}, '', url.toString());
      if (msg.env && !this.isHost) {
        this.onEnvSync?.(msg.env);
      }
      this._emitStatus();
      return;
    }

    if (msg.type === 'env') {
      if (msg.env && !this.isHost) {
        this.onEnvSync?.(msg.env);
      }
      return;
    }

    if (msg.type === 'player_joined') {
      this.hostId = msg.hostId;
      this.roster = msg.roster || [];
      if (msg.player && msg.player.id !== this.playerId) {
        this._ensurePeer(msg.player.id, msg.player.name);
        this.onKillFeed?.(`${msg.player.name} joined room ${this.roomCode}`);
      }
      this._emitStatus();
      return;
    }

    if (msg.type === 'player_left') {
      this.hostId = msg.hostId;
      this.roster = msg.roster || [];
      this._removePeer(msg.id);
      this._emitStatus();
      return;
    }

    if (msg.type === 'state') {
      if (msg.id === this.playerId) return;
      const peer = this._ensurePeer(msg.id, msg.name);
      if (Array.isArray(msg.pos) && msg.pos.length === 3) {
        peer.targetPos.set(msg.pos[0], msg.pos[1], msg.pos[2]);
        if (!peer.hasInitialPos) {
          peer.group.position.copy(peer.targetPos);
          peer.hasInitialPos = true;
        }
      }
      if (typeof msg.yaw === 'number') peer.targetYaw = msg.yaw;
      if (typeof msg.pitch === 'number') peer.targetPitch = msg.pitch;
      peer.crouch = Boolean(msg.crouch);
      peer.alive = Boolean(msg.alive);
      if (typeof msg.hp === 'number' && msg.hp !== peer.hp) {
        peer.hp = msg.hp;
        peer.nameTag.draw(peer.name, peer.hp);
      }
      if (typeof msg.weapon === 'string' && msg.weapon !== peer.weapon) {
        this._setPeerWeapon(peer, msg.weapon);
      }
      peer.group.visible = peer.alive;
      return;
    }

    if (msg.type === 'shot') {
      const weapon = msg.weapon || 'rifle';
      const isSniperClass = weapon === 'sniper' || weapon === 'm200' || weapon === 'm82a1';
      const fx = this.getBallisticsFX?.();
      if (fx && Array.isArray(msg.origin) && Array.isArray(msg.end)) {
        const start = new THREE.Vector3(msg.origin[0], msg.origin[1], msg.origin[2]);
        const end = new THREE.Vector3(msg.end[0], msg.end[1], msg.end[2]);
        fx.spawnShot?.({
          start,
          end,
          normal: null,
          hitWorld: false,
          hitNpc: false,
          weaponMode: isSniperClass ? 'sniper' : 'rifle',
        });
      }

      // Play shooter's weapon audio on remote clients
      const audio = this.getAudio?.();
      if (audio?.playShot) {
        audio.playShot(weapon);
      }

      // Trigger muzzle flash & recoil kick on remote player model
      const peer = this._peers.get(msg.id);
      if (peer) {
        const isSuppressed = weapon === 'm200';
        const isHeavy = weapon === 'm82a1';
        peer.flashTimer = isHeavy ? 0.095 : isSuppressed ? 0.045 : 0.07;
        peer.recoilKick = isHeavy ? 0.14 : isSniperClass ? 0.1 : 0.06;
        const flashScale = isHeavy ? 1.55 : isSuppressed ? 0.42 : isSniperClass ? 1.15 : 0.85;
        peer.muzzleFlash.scale.setScalar(flashScale);
        peer.muzzleFlash.rotation.z = Math.random() * Math.PI;
        peer.muzzleFlash.visible = true;
        const { coreMat, outerMat, light } = peer.muzzleFlash.userData;
        if (coreMat) coreMat.opacity = isSuppressed ? 0.45 : 0.96;
        if (outerMat) outerMat.opacity = isSuppressed ? 0.28 : 0.88;
        if (light) light.intensity = isHeavy ? 4.2 : isSuppressed ? 0.6 : 2.6;
      }
      return;
    }

    if (msg.type === 'grenade') {
      this.onRemoteGrenade?.(msg);
      return;
    }

    if (msg.type === 'hit') {
      this.onIncomingHit?.(msg);
      return;
    }

    if (msg.type === 'kill') {
      this.roster = msg.roster || this.roster;
      const peer = this._peers.get(msg.victimId);
      if (peer) {
        peer.alive = false;
        peer.hp = 0;
        peer.group.visible = false;
      }
      const wLabel = msg.weapon ? ` [${msg.weapon.toUpperCase()}]` : '';
      this.onKillFeed?.(`${msg.killerName} eliminated ${msg.victimName}${wLabel}`);
      this._emitStatus();
      return;
    }

    if (msg.type === 'respawn') {
      this.roster = msg.roster || this.roster;
      const peer = this._peers.get(msg.id);
      if (peer) {
        peer.alive = true;
        peer.hp = 100;
        peer.nameTag.draw(peer.name, 100);
        peer.group.visible = true;
      }
      this._emitStatus();
    }
  }

  _ensurePeer(id, name = 'Player') {
    let peer = this._peers.get(id);
    if (peer) {
      if (name && name !== peer.name) {
        peer.name = name;
        peer.nameTag.draw(peer.name, peer.hp);
      }
      return peer;
    }

    const accentHex = getAccentColorForId(id);
    const matAccent = new THREE.MeshStandardMaterial({
      color: accentHex,
      roughness: 0.45,
      metalness: 0.2,
      emissive: accentHex,
      emissiveIntensity: 0.25,
    });

    const group = new THREE.Group();
    group.name = `RemotePlayer_${id}`;

    // Ground-anchored tactical operator body (camera eye pos sits at ~1.62m above feet)
    const bodyRoot = new THREE.Group();

    // Articulated Legs (pivot at hip height y = 0.78)
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.115, 0.78, 0);
    const leftThigh = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.42, 0.19), this._matPants);
    leftThigh.position.set(0, -0.21, 0);
    const leftKnee = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.05), this._matBoots);
    leftKnee.position.set(0, -0.39, -0.09);
    const leftShin = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.26, 0.17), this._matPants);
    leftShin.position.set(0, -0.52, 0);
    const leftBoot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.24), this._matBoots);
    leftBoot.position.set(0, -0.715, -0.03);
    leftLegPivot.add(leftThigh, leftKnee, leftShin, leftBoot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.115, 0.78, 0);
    const rightThigh = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.42, 0.19), this._matPants);
    rightThigh.position.set(0, -0.21, 0);
    const rightKnee = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.05), this._matBoots);
    rightKnee.position.set(0, -0.39, -0.09);
    const rightShin = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.26, 0.17), this._matPants);
    rightShin.position.set(0, -0.52, 0);
    const rightBoot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.24), this._matBoots);
    rightBoot.position.set(0, -0.715, -0.03);
    rightLegPivot.add(rightThigh, rightKnee, rightShin, rightBoot);

    // Waist / Utility Belt
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.26), this._matBoots);
    belt.position.set(0, 0.80, 0);
    const beltPouchL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.11, 0.08), this._matPouches);
    beltPouchL.position.set(-0.22, 0.80, -0.08);
    const beltPouchR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.11, 0.08), this._matPouches);
    beltPouchR.position.set(0.22, 0.80, -0.08);

    // Torso & Tactical Plate Carrier Vest
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.56, 0.24), this._matUniform);
    torso.position.set(0, 1.11, 0);
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 0.29), this._matVest);
    vest.position.set(0, 1.12, 0);
    const vestStripe = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.045, 0.30), matAccent);
    vestStripe.position.set(0, 1.24, 0);
    const magPouch1 = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.14, 0.06), this._matPouches);
    magPouch1.position.set(-0.11, 1.04, -0.155);
    const magPouch2 = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.14, 0.06), this._matPouches);
    magPouch2.position.set(0, 1.04, -0.155);
    const magPouch3 = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.14, 0.06), this._matPouches);
    magPouch3.position.set(0.11, 1.04, -0.155);
    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.12), this._matPouches);
    backpack.position.set(0, 1.14, 0.18);

    // Shoulders & Arms oriented forward to grip the weapon
    const leftShoulder = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.14, 0.18), matAccent);
    leftShoulder.position.set(-0.29, 1.32, 0);
    const rightShoulder = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.14, 0.18), matAccent);
    rightShoulder.position.set(0.29, 1.32, 0);

    const rightUpperArm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.30), this._matUniform);
    rightUpperArm.position.set(0.27, 1.23, -0.14);
    rightUpperArm.rotation.x = 0.22;
    const rightHand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.10), this._matGloves);
    rightHand.position.set(0.24, 1.19, -0.30);

    const leftUpperArm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.36), this._matUniform);
    leftUpperArm.position.set(-0.12, 1.21, -0.22);
    leftUpperArm.rotation.y = -0.58;
    leftUpperArm.rotation.x = 0.16;
    const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.10), this._matGloves);
    leftHand.position.set(0.14, 1.18, -0.44);

    // Neck & Head with Tactical Helmet, Visor & Headset
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.1, 8), this._matSkin);
    neck.position.set(0, 1.41, 0);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.26, 0.25), this._matSkin);
    head.position.set(0, 1.56, 0);

    const helmetDome = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.16, 0.29), this._matHelmet);
    helmetDome.position.set(0, 1.66, 0.005);
    const helmetRim = new THREE.Mesh(new THREE.BoxGeometry(0.305, 0.04, 0.31), matAccent);
    helmetRim.position.set(0, 1.60, 0);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.085, 0.04), this._matVisor);
    visor.position.set(0, 1.57, -0.13);
    const earL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.09), this._matHeadset);
    earL.position.set(-0.15, 1.56, 0.01);
    const earR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.09), this._matHeadset);
    earR.position.set(0.15, 1.56, 0.01);

    // Hitbox tagging
    head.userData = { peerId: id, isHead: true };
    helmetDome.userData = { peerId: id, isHead: true };
    helmetRim.userData = { peerId: id, isHead: true };
    visor.userData = { peerId: id, isHead: true };
    torso.userData = { peerId: id, isHead: false };
    vest.userData = { peerId: id, isHead: false };
    leftThigh.userData = { peerId: id, isHead: false };
    rightThigh.userData = { peerId: id, isHead: false };
    leftShin.userData = { peerId: id, isHead: false };
    rightShin.userData = { peerId: id, isHead: false };

    // Weapon mount + dedicated muzzle flash
    const weaponMount = new THREE.Group();
    weaponMount.position.set(0.20, 1.19, -0.34);

    const muzzleFlash = createMuzzleFlashGroup();
    muzzleFlash.position.set(0.20, 1.22, -0.96);

    bodyRoot.add(
      leftLegPivot, rightLegPivot,
      belt, beltPouchL, beltPouchR,
      torso, vest, vestStripe, magPouch1, magPouch2, magPouch3, backpack,
      leftShoulder, rightShoulder, rightUpperArm, rightHand, leftUpperArm, leftHand,
      neck, head, helmetDome, helmetRim, visor, earL, earR,
      weaponMount, muzzleFlash
    );
    group.add(bodyRoot);

    const nameTag = createNameTagSprite(name);
    nameTag.sprite.position.set(0, 2.08, 0);
    group.add(nameTag.sprite);

    this._peerGroup.add(group);

    peer = {
      id,
      name,
      hp: 100,
      alive: true,
      crouch: false,
      weapon: 'hands',
      hasInitialPos: false,
      targetPos: new THREE.Vector3(),
      targetYaw: 0,
      targetPitch: 0,
      walkPhase: 0,
      flashTimer: 0,
      recoilKick: 0,
      group,
      bodyRoot,
      leftLegPivot,
      rightLegPivot,
      weaponMount,
      muzzleFlash,
      matAccent,
      hitMeshes: [head, helmetDome, helmetRim, visor, torso, vest, leftThigh, rightThigh, leftShin, rightShin],
      nameTag,
    };
    this._peers.set(id, peer);
    return peer;
  }

  _setPeerWeapon(peer, mode) {
    peer.weapon = mode;
    peer.weaponMount.clear();
    if (!mode || mode === 'hands') return;
    const vm = this.getViewmodel?.();
    const cloned = vm?.cloneDroppedModel?.(mode);
    if (cloned) {
      cloned.scale.setScalar(0.85);
      peer.weaponMount.add(cloned);
    }
  }

  _removePeer(id) {
    const peer = this._peers.get(id);
    if (!peer) return;
    this._peerGroup.remove(peer.group);
    peer.nameTag.texture.dispose();
    peer.nameTag.mat.dispose();
    peer.matAccent?.dispose?.();
    this._peers.delete(id);
  }

  _clearPeers() {
    for (const id of Array.from(this._peers.keys())) {
      this._removePeer(id);
    }
  }

  raycastRemotePlayer(camera, weaponMode, maxDist, ndc) {
    if (!this.connected || this._peers.size === 0) return null;
    this._raycaster.setFromCamera(ndc, camera);
    this._raycaster.near = 0.2;
    this._raycaster.far = maxDist;

    let closest = null;
    for (const peer of this._peers.values()) {
      if (!peer.alive || !peer.group.visible) continue;
      const hits = this._raycaster.intersectObjects(peer.hitMeshes, false);
      if (!hits.length) continue;
      const h = hits[0];
      if (!closest || h.distance < closest.distance) {
        const isHeadshot = Boolean(h.object.userData?.isHead);
        const baseDmg = WEAPON_DAMAGE[weaponMode] || 24;
        const damage = Math.round(isHeadshot ? baseDmg * 1.85 : baseDmg);
        closest = {
          peerId: peer.id,
          name: peer.name,
          distance: h.distance,
          point: h.point.clone(),
          normal: h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize() : new THREE.Vector3(0, 1, 0),
          isHeadshot,
          damage,
          isKill: peer.hp - damage <= 0,
        };
      }
    }
    return closest;
  }

  reportShot(weapon, origin, end) {
    if (!this.connected) return;
    this._send({
      type: 'shot',
      weapon,
      origin: [Number(origin.x.toFixed(2)), Number(origin.y.toFixed(2)), Number(origin.z.toFixed(2))],
      end: [Number(end.x.toFixed(2)), Number(end.y.toFixed(2)), Number(end.z.toFixed(2))],
    });
  }

  reportGrenade(origin, velocity, fuseSeconds = 3.0, radius = 8.5, maxDamage = 160) {
    if (!this.connected) return;
    this._send({
      type: 'grenade',
      origin: [Number(origin.x.toFixed(2)), Number(origin.y.toFixed(2)), Number(origin.z.toFixed(2))],
      velocity: [Number(velocity.x.toFixed(2)), Number(velocity.y.toFixed(2)), Number(velocity.z.toFixed(2))],
      fuseSeconds,
      radius,
      maxDamage,
    });
  }

  reportHit(hit, weapon) {
    if (!this.connected || !hit) return;
    this._send({
      type: 'hit',
      targetId: hit.peerId,
      weapon,
      damage: hit.damage,
      headshot: hit.isHeadshot,
    });
  }

  reportDeath({ killerId = null, killerName = 'Unknown', weapon = '' } = {}) {
    if (!this.connected) return;
    this._send({ type: 'kill', killerId, killerName, weapon });
  }

  reportRespawn() {
    if (!this.connected) return;
    this._send({ type: 'respawn' });
  }

  sendEnv(env) {
    if (!this.connected || !this.isHost || !env) return;
    this._send({ type: 'env', env });
  }

  update(dt, localState) {
    // Smoothly interpolate all remote players
    const lerpAlpha = 1 - Math.exp(-14 * dt);
    const safeDt = Math.min(Math.max(dt || 0.016, 0.001), 0.1);
    for (const peer of this._peers.values()) {
      if (!peer.alive || !peer.hasInitialPos) continue;
      // Camera Y sits ~1.62m above ground; drop body so feet plant cleanly on campus floor
      const footY = peer.targetPos.y - (peer.crouch ? 1.15 : 1.62);
      this._tmpVec.set(peer.targetPos.x, footY, peer.targetPos.z);

      const moveDx = this._tmpVec.x - peer.group.position.x;
      const moveDz = this._tmpVec.z - peer.group.position.z;
      const horizSpeed = Math.hypot(moveDx, moveDz) / safeDt;

      peer.group.position.lerp(this._tmpVec, lerpAlpha);
      peer.group.rotation.y = peer.targetYaw;
      peer.bodyRoot.scale.y = THREE.MathUtils.lerp(peer.bodyRoot.scale.y, peer.crouch ? 0.72 : 1.0, lerpAlpha);

      // Leg stride swing when moving
      if (horizSpeed > 0.35) {
        peer.walkPhase += safeDt * Math.min(13, 5.5 + horizSpeed * 1.1);
        const swing = Math.sin(peer.walkPhase) * Math.min(0.55, horizSpeed * 0.085);
        peer.leftLegPivot.rotation.x = swing;
        peer.rightLegPivot.rotation.x = -swing;
      } else {
        peer.leftLegPivot.rotation.x = THREE.MathUtils.lerp(peer.leftLegPivot.rotation.x, 0, lerpAlpha);
        peer.rightLegPivot.rotation.x = THREE.MathUtils.lerp(peer.rightLegPivot.rotation.x, 0, lerpAlpha);
      }

      // Remote weapon recoil recovery
      if (peer.recoilKick > 0.001) {
        peer.recoilKick = THREE.MathUtils.lerp(peer.recoilKick, 0, 1 - Math.exp(-18 * safeDt));
        peer.weaponMount.position.z = -0.34 + peer.recoilKick * 0.55;
        peer.weaponMount.rotation.x = peer.recoilKick * 1.35;
      } else {
        peer.weaponMount.position.z = -0.34;
        peer.weaponMount.rotation.x = 0;
      }

      // Remote muzzle flash decay
      if (peer.flashTimer > 0) {
        peer.flashTimer -= safeDt;
        const { coreMat, outerMat, light } = peer.muzzleFlash.userData;
        if (peer.flashTimer <= 0) {
          peer.muzzleFlash.visible = false;
          if (light) light.intensity = 0;
        } else {
          const fade = Math.max(0, peer.flashTimer / 0.08);
          if (coreMat) coreMat.opacity = Math.min(1, fade * 1.15);
          if (outerMat) outerMat.opacity = Math.min(1, fade * 0.95);
          if (light) light.intensity *= 0.72;
        }
      }
    }

    if (!this.connected) return;

    // Broadcast local state at ~20 Hz
    this._stateTimer += dt;
    if (this._stateTimer >= 0.05 && localState) {
      this._stateTimer = 0;
      this._send({
        type: 'state',
        pos: [
          Number(localState.pos.x.toFixed(2)),
          Number(localState.pos.y.toFixed(2)),
          Number(localState.pos.z.toFixed(2)),
        ],
        yaw: Number(localState.yaw.toFixed(3)),
        pitch: Number(localState.pitch.toFixed(3)),
        crouch: Boolean(localState.crouch),
        weapon: localState.weapon || 'hands',
        hp: Math.round(localState.hp ?? 100),
        alive: Boolean(localState.alive),
      });
    }

    // Ping every 3s for live latency readout
    this._pingTimer += dt;
    if (this._pingTimer >= 3.0) {
      this._pingTimer = 0;
      this._send({ type: 'ping', t: performance.now() });
    }
  }
}
