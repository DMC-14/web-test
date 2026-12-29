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

export class MultiplayerClient {
  constructor({ scene, getViewmodel, getBallisticsFX, onIncomingHit, onStatusChange, onKillFeed }) {
    this.scene = scene;
    this.getViewmodel = getViewmodel;
    this.getBallisticsFX = getBallisticsFX;
    this.onIncomingHit = onIncomingHit;
    this.onStatusChange = onStatusChange;
    this.onKillFeed = onKillFeed;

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

    // Shared materials for remote player avatars
    this._matBody = new THREE.MeshLambertMaterial({ color: 0x2563eb });
    this._matVest = new THREE.MeshLambertMaterial({ color: 0x1e293b });
    this._matHead = new THREE.MeshLambertMaterial({ color: 0xf1c7a4 });
    this._matLegs = new THREE.MeshLambertMaterial({ color: 0x334155 });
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

  connect({ roomCode, name, serverUrl, mode = 'ffa' } = {}) {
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
      this.connected = true;
      this.connecting = false;
      this._send({
        type: 'join',
        room: this.roomCode,
        name: this.playerName,
        mode,
      });
      this._send({ type: 'ping', t: performance.now() });
      this._emitStatus();
    };

    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      this._handleMessage(msg);
    };

    ws.onerror = () => {
      this.lastError = 'Could not reach WebSocket server.';
      this._emitStatus();
    };

    ws.onclose = () => {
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
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'leave' }));
        }
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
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
      this._emitStatus();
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
      const fx = this.getBallisticsFX?.();
      if (fx && Array.isArray(msg.origin) && Array.isArray(msg.end)) {
        const start = new THREE.Vector3(msg.origin[0], msg.origin[1], msg.origin[2]);
        const end = new THREE.Vector3(msg.end[0], msg.end[1], msg.end[2]);
        fx.spawnTracer?.(start, end, msg.weapon === 'm82a1' ? 0xfbbf24 : 0x38bdf8);
      }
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

    const group = new THREE.Group();
    group.name = `RemotePlayer_${id}`;

    // Ground-anchored body (camera eye pos sits at ~1.62m above feet)
    const bodyRoot = new THREE.Group();
    const legGeo = new THREE.BoxGeometry(0.18, 0.72, 0.18);
    const leftLeg = new THREE.Mesh(legGeo, this._matLegs);
    leftLeg.position.set(-0.11, 0.36, 0);
    const rightLeg = new THREE.Mesh(legGeo, this._matLegs);
    rightLeg.position.set(0.11, 0.36, 0);

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.24), this._matBody);
    torso.position.set(0, 1.03, 0);
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.42, 0.27), this._matVest);
    vest.position.set(0, 1.05, 0);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.28), this._matHead);
    head.position.set(0, 1.54, 0);
    head.userData = { peerId: id, isHead: true };

    torso.userData = { peerId: id, isHead: false };
    vest.userData = { peerId: id, isHead: false };
    leftLeg.userData = { peerId: id, isHead: false };
    rightLeg.userData = { peerId: id, isHead: false };

    const weaponMount = new THREE.Group();
    weaponMount.position.set(0.24, 1.18, -0.32);

    bodyRoot.add(leftLeg, rightLeg, torso, vest, head, weaponMount);
    group.add(bodyRoot);

    const nameTag = createNameTagSprite(name);
    nameTag.sprite.position.set(0, 2.02, 0);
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
      group,
      bodyRoot,
      weaponMount,
      hitMeshes: [head, torso, vest, leftLeg, rightLeg],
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

  update(dt, localState) {
    // Smoothly interpolate all remote players
    const lerpAlpha = 1 - Math.exp(-14 * dt);
    for (const peer of this._peers.values()) {
      if (!peer.alive || !peer.hasInitialPos) continue;
      // Camera Y sits ~1.62m above ground; drop body so feet plant cleanly on campus floor
      const footY = peer.targetPos.y - (peer.crouch ? 1.15 : 1.62);
      this._tmpVec.set(peer.targetPos.x, footY, peer.targetPos.z);
      peer.group.position.lerp(this._tmpVec, lerpAlpha);
      peer.group.rotation.y = peer.targetYaw;
      peer.bodyRoot.scale.y = THREE.MathUtils.lerp(peer.bodyRoot.scale.y, peer.crouch ? 0.72 : 1.0, lerpAlpha);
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
