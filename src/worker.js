import {
  BOTS,
  PICK_MAX,
  PICK_MIN,
  PICK_SECONDS,
  REVEAL_SECONDS,
  ROUNDS,
  botPick,
  cleanName,
  roomCode,
  scoreRound,
  standings,
} from './game.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/room' && request.method === 'POST') {
      const code = roomCode();
      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      await room.fetch('https://room.internal/create', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      return json({ code });
    }

    if (url.pathname === '/ws') {
      const code = String(url.searchParams.get('room') || '').toUpperCase();
      if (!/^[A-Z]{4}$/.test(code)) return json({ error: 'bad code' }, 400);
      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      return room.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};

// One Durable Object per room: the whole room lives in one place, so the
// average is computed once and nobody's phone is ever the referee.
export class Room {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async load() {
    if (!this.room) this.room = (await this.state.storage.get('room')) || null;
    return this.room;
  }

  async save() {
    await this.state.storage.put('room', this.room);
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/create') {
      const { code } = await request.json();
      await this.load();
      if (!this.room) {
        this.room = {
          code,
          createdAt: Date.now(),
          phase: 'lobby',
          round: 0,
          endsAt: 0,
          hostId: null,
          players: [],
          lastRound: null,
        };
        await this.save();
      }
      return json({ ok: true, code });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return json({ error: 'websocket only' }, 426);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;

    const room = await this.load();
    if (!room) {
      ws.send(JSON.stringify({ t: 'gone' }));
      ws.close(1000, 'no room');
      return;
    }

    const now = Date.now();
    const meta = ws.deserializeAttachment() || {};
    const me = meta.playerId ? room.players.find((p) => p.id === meta.playerId) : null;

    if (msg.t === 'join') {
      this.join(ws, room, msg, now);
    } else if (msg.t === 'pick' && me) {
      if (room.phase !== 'picking') return;
      const value = Number(msg.value);
      if (!Number.isFinite(value) || value < PICK_MIN || value > PICK_MAX) return;
      me.pick = Math.round(value);
      me.pickedAt = now;
      if (this.allPicked(room)) room.endsAt = Math.min(room.endsAt, now + 1400);
    } else if (msg.t === 'start' && me && me.id === room.hostId) {
      if (room.phase === 'lobby') this.startRound(room, 1, now);
    } else if (msg.t === 'next' && me && me.id === room.hostId) {
      if (room.phase === 'reveal') this.advance(room, now);
    } else if (msg.t === 'standins' && me && me.id === room.hostId) {
      if (room.phase === 'lobby') this.addStandins(room);
    } else if (msg.t === 'again' && me && me.id === room.hostId) {
      if (room.phase === 'final') this.reset(room, now);
    } else {
      return;
    }

    await this.save();
    await this.syncAlarm();
    this.broadcast(room);
  }

  async webSocketClose(ws) {
    const room = await this.load();
    if (!room) return;
    const meta = ws.deserializeAttachment() || {};
    const player = room.players.find((p) => p.id === meta.playerId);
    if (!player) return;
    const stillOpen = this.state
      .getWebSockets()
      .some((s) => (s.deserializeAttachment() || {}).playerId === player.id);
    if (!stillOpen) {
      player.connected = false;
      if (room.phase === 'lobby') {
        room.players = room.players.filter((p) => p.id !== player.id);
      }
      if (room.hostId === player.id) {
        const next = room.players.find((p) => p.connected && !p.standin);
        room.hostId = next ? next.id : room.hostId;
      }
      await this.save();
      this.broadcast(room);
    }
  }

  async alarm() {
    const room = await this.load();
    if (!room) return;
    const now = Date.now();
    if (room.phase === 'picking' && now >= room.endsAt) {
      this.reveal(room, now);
      await this.save();
      await this.syncAlarm();
      this.broadcast(room);
    } else if (room.phase === 'reveal' && now >= room.endsAt) {
      this.advance(room, now);
      await this.save();
      await this.syncAlarm();
      this.broadcast(room);
    } else {
      // Woke early (or the phase moved on): keep the alarm pointed at the deadline.
      await this.syncAlarm();
    }
  }

  async syncAlarm() {
    const room = this.room;
    if (!room) return;
    if ((room.phase === 'picking' || room.phase === 'reveal') && room.endsAt) {
      await this.state.storage.setAlarm(room.endsAt);
    } else {
      await this.state.storage.deleteAlarm();
    }
  }

  join(ws, room, msg, now) {
    const existing = msg.playerId && room.players.find((p) => p.id === msg.playerId);
    if (existing) {
      existing.connected = true;
      if (msg.name) existing.name = cleanName(msg.name, []);
      ws.serializeAttachment({ playerId: existing.id });
      ws.send(JSON.stringify({ t: 'hello', you: existing.id }));
      return;
    }

    if (room.players.length >= 300) {
      ws.send(JSON.stringify({ t: 'full' }));
      return;
    }

    const names = room.players.map((p) => p.name.toLowerCase());
    const player = {
      id: `p${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName(msg.name, names),
      points: 0,
      totalDistance: 0,
      pick: null,
      lastPoints: null,
      lastDistance: null,
      connected: true,
      standin: false,
      joinedAt: now,
    };
    room.players.push(player);
    if (!room.hostId) room.hostId = player.id;
    ws.serializeAttachment({ playerId: player.id });
    ws.send(JSON.stringify({ t: 'hello', you: player.id }));
  }

  addStandins(room) {
    const names = ['Stand-in A', 'Stand-in B', 'Stand-in C'];
    for (let i = 0; i < BOTS; i += 1) {
      if (room.players.some((p) => p.name === names[i])) continue;
      room.players.push({
        id: `bot${i}${room.createdAt.toString(36)}`,
        name: names[i],
        points: 0,
        totalDistance: 0,
        pick: null,
        lastPoints: null,
        lastDistance: null,
        connected: true,
        standin: true,
        joinedAt: Date.now() + i,
      });
    }
  }

  startRound(room, round, now) {
    room.phase = 'picking';
    room.round = round;
    room.endsAt = now + PICK_SECONDS * 1000;
    room.lastRound = null;
    for (const p of room.players) {
      p.pick = null;
      p.lastPoints = null;
      p.lastDistance = null;
      if (p.standin) {
        p.pick = botPick(round, room.createdAt % 1000 + p.joinedAt % 97);
        p.pickedAt = now;
      }
    }
  }

  reveal(room, now) {
    const picks = room.players
      .filter((p) => Number.isFinite(p.pick))
      .map((p) => ({ id: p.id, value: p.pick }));
    const result = scoreRound(picks);
    room.phase = 'reveal';
    room.endsAt = now + REVEAL_SECONDS * 1000;
    room.lastRound = result
      ? {
          round: room.round,
          average: result.average,
          target: result.target,
          winnerIds: result.winnerIds,
          rows: result.rows,
          buckets: bucketise(result.rows),
        }
      : { round: room.round, average: 0, target: 0, winnerIds: [], rows: [], buckets: [] };
    if (result) {
      for (const row of result.rows) {
        const p = room.players.find((x) => x.id === row.id);
        if (!p) continue;
        p.points += row.points;
        p.totalDistance += row.distance;
        p.lastPoints = row.points;
        p.lastDistance = row.distance;
      }
    }
  }

  advance(room, now) {
    if (room.round >= ROUNDS) {
      room.phase = 'final';
      room.endsAt = 0;
      return;
    }
    this.startRound(room, room.round + 1, now);
  }

  reset(room, now) {
    room.phase = 'lobby';
    room.round = 0;
    room.endsAt = 0;
    room.lastRound = null;
    room.players = room.players.filter((p) => p.connected && !p.standin);
    for (const p of room.players) {
      p.points = 0;
      p.totalDistance = 0;
      p.pick = null;
      p.lastPoints = null;
      p.lastDistance = null;
    }
    if (!room.players.some((p) => p.id === room.hostId)) {
      room.hostId = room.players[0] ? room.players[0].id : null;
    }
  }

  allPicked(room) {
    const playing = room.players.filter((p) => p.connected || p.standin);
    return playing.length > 1 && playing.every((p) => Number.isFinite(p.pick));
  }

  broadcast(room) {
    const state = this.view(room);
    const payload = JSON.stringify({ t: 'state', state });
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // a dead socket cleans itself up in webSocketClose
      }
    }
  }

  view(room) {
    const showing = room.phase === 'reveal' || room.phase === 'final';
    const players = standings(room.players).map((p, index) => ({
      id: p.id,
      name: p.name,
      points: p.points,
      rank: index + 1,
      connected: p.connected,
      standin: p.standin,
      host: p.id === room.hostId,
      picked: Number.isFinite(p.pick),
      pick: showing ? p.pick : null,
      lastPoints: showing ? p.lastPoints : null,
      lastDistance: showing ? p.lastDistance : null,
    }));
    return {
      code: room.code,
      phase: room.phase,
      round: room.round,
      rounds: ROUNDS,
      endsAt: room.endsAt,
      now: Date.now(),
      hostId: room.hostId,
      players,
      lastRound: room.lastRound,
      counts: {
        players: room.players.filter((p) => !p.standin).length,
        picked: room.players.filter((p) => Number.isFinite(p.pick)).length,
      },
    };
  }
}

function bucketise(rows) {
  const buckets = new Array(10).fill(0);
  for (const row of rows) {
    const index = Math.min(9, Math.floor(row.value / 10));
    buckets[index] += 1;
  }
  return buckets;
}
