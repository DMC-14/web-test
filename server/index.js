// server/index.js — Lightweight WebSocket room relay server for SUNN Virtual Campus Multiplayer
// Run locally:  npm run server   (listens on ws://localhost:3001)
// Deploy free:  Render / Railway / Fly.io with Start Command: node server/index.js

import http from 'http';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT || 3001);
const MAX_PLAYERS_PER_ROOM = 16;

/** @type {Map<string, { code: string, hostId: string | null, mode: string, clients: Map<string, any> }>} */
const rooms = new Map();

function sanitizeRoomCode(raw) {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 12);
  return cleaned || generateRoomCode();
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function sanitizeName(raw) {
  const s = String(raw || 'Player')
    .replace(/[<>&"'`]/g, '')
    .trim()
    .slice(0, 20);
  return s || 'Player';
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(room, payload, excludeId = null) {
  const msg = JSON.stringify(payload);
  for (const [id, client] of room.clients.entries()) {
    if (id === excludeId) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(msg);
    }
  }
}

function getRoomRoster(room) {
  const list = [];
  for (const client of room.clients.values()) {
    list.push({
      id: client.id,
      name: client.name,
      hp: client.hp,
      alive: client.alive,
      kills: client.kills,
      weapon: client.weapon,
      isHost: client.id === room.hostId,
    });
  }
  return list;
}

function leaveCurrentRoom(meta) {
  if (!meta.roomCode) return;
  const room = rooms.get(meta.roomCode);
  meta.roomCode = null;
  if (!room) return;

  room.clients.delete(meta.id);
  if (room.clients.size === 0) {
    rooms.delete(room.code);
    return;
  }

  if (room.hostId === meta.id) {
    const nextHost = room.clients.keys().next().value;
    room.hostId = nextHost || null;
  }

  broadcast(room, {
    type: 'player_left',
    id: meta.id,
    hostId: room.hostId,
    roster: getRoomRoster(room),
  });
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        rooms: rooms.size,
        players: Array.from(rooms.values()).reduce((sum, r) => sum + r.clients.size, 0),
        uptime: Math.round(process.uptime()),
      })
    );
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const meta = {
    id: crypto.randomUUID().slice(0, 8),
    name: 'Player',
    roomCode: null,
    ws,
    alive: true,
    hp: 100,
    kills: 0,
    weapon: 'hands',
    pos: [0, 2, 0],
    yaw: 0,
    pitch: 0,
    crouch: false,
    isAliveSocket: true,
  };

  ws.on('pong', () => {
    meta.isAliveSocket = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'ping') {
      sendJson(ws, { type: 'pong', t: msg.t });
      return;
    }

    if (msg.type === 'join') {
      leaveCurrentRoom(meta);
      const code = sanitizeRoomCode(msg.room);
      meta.name = sanitizeName(msg.name);
      let room = rooms.get(code);
      if (!room) {
        room = {
          code,
          hostId: meta.id,
          mode: typeof msg.mode === 'string' ? msg.mode : 'ffa',
          env: msg.env && typeof msg.env === 'object' ? msg.env : null,
          clients: new Map(),
        };
        rooms.set(code, room);
      }
      if (room.clients.size >= MAX_PLAYERS_PER_ROOM) {
        sendJson(ws, { type: 'error', message: `Room ${code} is full (${MAX_PLAYERS_PER_ROOM} max).` });
        return;
      }

      meta.roomCode = code;
      meta.hp = 100;
      meta.alive = true;
      meta.kills = 0;
      room.clients.set(meta.id, meta);

      sendJson(ws, {
        type: 'welcome',
        id: meta.id,
        room: code,
        hostId: room.hostId,
        mode: room.mode,
        env: room.env,
        roster: getRoomRoster(room),
      });

      broadcast(
        room,
        {
          type: 'player_joined',
          player: {
            id: meta.id,
            name: meta.name,
            hp: meta.hp,
            alive: meta.alive,
            kills: meta.kills,
            weapon: meta.weapon,
            pos: meta.pos,
            yaw: meta.yaw,
            pitch: meta.pitch,
            crouch: meta.crouch,
          },
          hostId: room.hostId,
          roster: getRoomRoster(room),
        },
        meta.id
      );
      return;
    }

    if (msg.type === 'leave') {
      leaveCurrentRoom(meta);
      return;
    }

    const room = meta.roomCode ? rooms.get(meta.roomCode) : null;
    if (!room) return;

    if (msg.type === 'state') {
      if (Array.isArray(msg.pos) && msg.pos.length === 3) meta.pos = msg.pos;
      if (typeof msg.yaw === 'number') meta.yaw = msg.yaw;
      if (typeof msg.pitch === 'number') meta.pitch = msg.pitch;
      meta.crouch = Boolean(msg.crouch);
      if (typeof msg.weapon === 'string') meta.weapon = msg.weapon;
      if (typeof msg.hp === 'number') meta.hp = Math.max(0, Math.min(100, msg.hp));
      meta.alive = Boolean(msg.alive);

      broadcast(
        room,
        {
          type: 'state',
          id: meta.id,
          name: meta.name,
          pos: meta.pos,
          yaw: meta.yaw,
          pitch: meta.pitch,
          crouch: meta.crouch,
          weapon: meta.weapon,
          hp: meta.hp,
          alive: meta.alive,
        },
        meta.id
      );
      return;
    }

    if (msg.type === 'shot') {
      broadcast(
        room,
        {
          type: 'shot',
          id: meta.id,
          weapon: msg.weapon,
          origin: msg.origin,
          end: msg.end,
        },
        meta.id
      );
      return;
    }

    if (msg.type === 'grenade') {
      broadcast(
        room,
        {
          type: 'grenade',
          id: meta.id,
          fromName: meta.name,
          origin: msg.origin,
          velocity: msg.velocity,
          fuseSeconds: Math.max(0.2, Math.min(8, Number(msg.fuseSeconds) || 3.0)),
          radius: Math.max(1, Math.min(20, Number(msg.radius) || 8.5)),
          maxDamage: Math.max(0, Math.min(250, Number(msg.maxDamage) || 160)),
        },
        meta.id
      );
      return;
    }

    if (msg.type === 'hit') {
      const target = room.clients.get(msg.targetId);
      if (!target) return;
      sendJson(target.ws, {
        type: 'hit',
        fromId: meta.id,
        fromName: meta.name,
        weapon: msg.weapon || 'rifle',
        damage: Math.max(0, Math.min(200, Number(msg.damage) || 0)),
        headshot: Boolean(msg.headshot),
        sourcePos: meta.pos,
      });
      return;
    }

    if (msg.type === 'kill') {
      const killer = room.clients.get(msg.killerId);
      if (killer) killer.kills += 1;
      meta.alive = false;
      meta.hp = 0;
      broadcast(room, {
        type: 'kill',
        victimId: meta.id,
        victimName: meta.name,
        killerId: msg.killerId || null,
        killerName: killer ? killer.name : msg.killerName || 'Unknown',
        weapon: msg.weapon || '',
        roster: getRoomRoster(room),
      });
      return;
    }

    if (msg.type === 'respawn') {
      meta.alive = true;
      meta.hp = 100;
      broadcast(room, {
        type: 'respawn',
        id: meta.id,
        roster: getRoomRoster(room),
      });
      return;
    }

    if (msg.type === 'mode' && room.hostId === meta.id) {
      room.mode = String(msg.mode || 'ffa');
      broadcast(room, { type: 'mode', mode: room.mode, by: meta.name }, meta.id);
      return;
    }

    if (msg.type === 'env' && room.hostId === meta.id && msg.env && typeof msg.env === 'object') {
      room.env = msg.env;
      broadcast(room, { type: 'env', env: room.env, by: meta.name }, meta.id);
    }
  });

  ws.on('close', () => {
    leaveCurrentRoom(meta);
  });

  ws.on('error', () => {
    leaveCurrentRoom(meta);
  });
});

// Clean up silently dropped connections every 25s
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    ws.ping();
  }
}, 25000);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[SUNN MP] WebSocket room server listening on http://localhost:${PORT}`);
});
