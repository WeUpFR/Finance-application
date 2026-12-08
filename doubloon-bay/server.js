'use strict';
// The Doubloon Bay server. It does three jobs:
//   1. hands the web page (the `public` folder) to browsers,
//   2. keeps "tables" (rooms) of players, connected over WebSockets,
//   3. runs the rules for each table and tells every player what they may see.
// Game state lives in memory only. If the server restarts, tables are gone.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { CHAINS, CATALOG } = require('./game/cards');
const { Game, RuleError, HAND_LIMIT, CHAINS_TO_WIN, FORT_BONUS } = require('./game/engine');
const bot = require('./game/bot');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MAX_PLAYERS = 5;
const EMOTE_COUNT = 6;
const BOT_NAMES = ['Bosun Bea', 'Old Salt Sal', 'Mate Finn', 'Gunner Gus', 'Cook Coco'];
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CATALOG_MESSAGE = { chains: CHAINS, cards: CATALOG, rules: { handLimit: HAND_LIMIT, chainsToWin: CHAINS_TO_WIN, fortBonus: FORT_BONUS } };

// ------------------------------------------------------------- web pages
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  let file = path.normalize(path.join(PUBLIC, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const cache = path.extname(file) === '.woff2' ? 'public, max-age=604800' : 'no-cache';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
    res.end(data);
  });
});

// ----------------------------------------------------------------- tables
const rooms = new Map();

function newCode() {
  for (;;) {
    let code = '';
    for (let i = 0; i < 4; i++) code += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
    if (!rooms.has(code)) return code;
  }
}

function cleanName(raw, room) {
  let name = String(raw || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14) || 'Sailor';
  const taken = new Set(room.players.map((p) => p.name.toLowerCase()));
  const base = name;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base.slice(0, 12)} ${n}`;
  return name;
}

function addPlayer(room, name, isBot) {
  const p = {
    id: 'p' + (++room.seq),
    secret: crypto.randomBytes(12).toString('hex'),
    name: isBot ? name : cleanName(name, room),
    ws: null,
    connected: isBot,
    bot: isBot,   // a computer player added in the lobby
    auto: false,  // a human seat the host has handed to the computer for now
  };
  room.players.push(p);
  return p;
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function viewFor(room, p) {
  return {
    room: room.code,
    phase: room.phase,
    host: room.host,
    me: p.id,
    max: MAX_PLAYERS,
    players: room.players.map((q) => ({ id: q.id, name: q.name, connected: q.connected, bot: q.bot, auto: q.auto })),
    game: room.game ? room.game.view(p.id) : null,
  };
}

function broadcast(room, ev) {
  room.touched = Date.now();
  for (const p of room.players) send(p.ws, { t: 'state', view: viewFor(room, p), ev: ev || null });
}

function startGame(room) {
  clearTimeout(room.botTimer);
  const game = new Game(room.players.map((p) => p.id));
  room.game = game;
  room.phase = 'playing';
  for (const p of room.players) p.auto = false;
  game.onEvent = (ev) => {
    if (ev.t === 'win') room.phase = 'over';
    broadcast(room, ev);
  };
  game.begin();
  scheduleBots(room);
}

// If the game is waiting on a computer player, let it move after a short pause.
function scheduleBots(room) {
  clearTimeout(room.botTimer);
  const game = room.game;
  if (!game || game.winner) return;
  const seat = game.waitingOn().map((id) => room.players.find((p) => p.id === id)).find((p) => p && (p.bot || p.auto));
  if (!seat) return;
  const answering = game.pending && game.pending.kind === 'action';
  room.botTimer = setTimeout(() => {
    if (room.game !== game || game.winner) return;
    try {
      game.act(seat.id, bot.decide(game, seat.id));
    } catch (err) {
      if (!(err instanceof RuleError)) console.error('bot error:', err);
      try { game.act(seat.id, bot.fallback(game, seat.id)); } catch (err2) { console.error('bot fallback failed:', err2); return; }
    }
    scheduleBots(room);
  }, (answering ? 900 : 1300) + Math.random() * 600);
}

// ------------------------------------------------------------- messages
const handlers = {
  create(ws, m) {
    if (ws.player) return;
    const code = newCode();
    const room = { code, players: [], seq: 0, phase: 'lobby', game: null, host: null, botTimer: null, touched: Date.now() };
    rooms.set(code, room);
    const p = addPlayer(room, m.name, false);
    room.host = p.id;
    attach(ws, room, p);
  },

  join(ws, m) {
    if (ws.player) return;
    const code = String(m.room || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return send(ws, { t: 'error', code: 'noroom', msg: `There is no table with the code ${code || '(blank)'}. Check the code, or start a new table.` });
    const known = m.secret && room.players.find((p) => !p.bot && p.secret === m.secret);
    if (known) return attach(ws, room, known);
    if (room.phase !== 'lobby') return send(ws, { t: 'error', code: 'started', msg: 'That game has already started. Ask the host to invite you to the next one.' });
    if (room.players.length >= MAX_PLAYERS) return send(ws, { t: 'error', code: 'full', msg: `That table is full (${MAX_PLAYERS} players).` });
    attach(ws, room, addPlayer(room, m.name, false));
  },

  start(ws) {
    const { room, player } = ws;
    if (room.host !== player.id || room.phase === 'playing') return;
    if (room.players.length < 2) return send(ws, { t: 'error', msg: 'You need at least 2 players. Invite someone or add a bot.' });
    startGame(room);
  },

  toLobby(ws) {
    const { room, player } = ws;
    if (room.host !== player.id || room.phase !== 'over') return;
    room.phase = 'lobby';
    room.game = null;
    broadcast(room, { t: 'lobby' });
  },

  addBot(ws) {
    const { room, player } = ws;
    if (room.host !== player.id || room.phase !== 'lobby' || room.players.length >= MAX_PLAYERS) return;
    const used = new Set(room.players.map((p) => p.name));
    addPlayer(room, BOT_NAMES.find((n) => !used.has(n)) || 'Deckhand', true);
    broadcast(room, { t: 'lobby' });
  },

  kick(ws, m) {
    const { room, player } = ws;
    if (room.host !== player.id || room.phase !== 'lobby' || m.id === player.id) return;
    const gone = room.players.find((p) => p.id === m.id);
    if (!gone) return;
    room.players = room.players.filter((p) => p !== gone);
    if (gone.ws) {
      send(gone.ws, { t: 'error', code: 'kicked', msg: 'The host removed you from the table.' });
      gone.ws.player = gone.ws.room = null;
      gone.ws.close();
    }
    broadcast(room, { t: 'lobby' });
  },

  // The host hands an absent player's seat to the computer (or takes it back).
  auto(ws, m) {
    const { room, player } = ws;
    const seat = room.players.find((p) => p.id === m.id);
    if (!seat || seat.bot || room.phase !== 'playing') return;
    if (room.host !== player.id && seat.id !== player.id) return;
    seat.auto = !!m.on;
    broadcast(room, { t: 'seat' });
    scheduleBots(room);
  },

  act(ws, m) {
    const { room, player } = ws;
    try {
      if (room.game && room.phase === 'playing') room.game.act(player.id, m.intent);
    } catch (err) {
      if (err instanceof RuleError) send(ws, { t: 'error', msg: err.message });
      else { console.error('game error:', err); send(ws, { t: 'error', msg: 'Something went wrong with that move.' }); }
    }
    // "ack" arrives after every update the move caused, so the page knows
    // it is showing the result before it lets the player click again.
    send(ws, { t: 'ack' });
    scheduleBots(room);
  },

  emote(ws, m) {
    const { room, player } = ws;
    const i = Number(m.i);
    if (!Number.isInteger(i) || i < 0 || i >= EMOTE_COUNT) return;
    const now = Date.now();
    if (now - (player.lastEmote || 0) < 800) return;
    player.lastEmote = now;
    for (const p of room.players) send(p.ws, { t: 'emote', from: player.id, i });
  },

  leave(ws) {
    const { room, player } = ws;
    if (room.phase === 'lobby') {
      room.players = room.players.filter((p) => p !== player);
      ws.player = ws.room = null;
      player.ws = null;
      passHostIfNeeded(room, true);
      broadcast(room, { t: 'lobby' });
    }
    ws.close();
  },
};

function attach(ws, room, p) {
  if (p.ws && p.ws !== ws) {
    const old = p.ws;
    old.player = old.room = null;
    send(old, { t: 'error', code: 'replaced', msg: 'You opened this table in another tab. This one is now paused.' });
    old.close();
  }
  p.ws = ws;
  p.connected = true;
  p.auto = false; // a returning player takes their seat back from the computer
  ws.player = p;
  ws.room = room;
  send(ws, { t: 'joined', room: room.code, you: { id: p.id, secret: p.secret, name: p.name } });
  broadcast(room, { t: 'seat' });
  scheduleBots(room);
}

function passHostIfNeeded(room, now) {
  const host = room.players.find((p) => p.id === room.host);
  if (host && host.connected) return;
  const pass = () => {
    const current = room.players.find((p) => p.id === room.host);
    if (current && current.connected) return;
    const next = room.players.find((p) => !p.bot && p.connected);
    if (next) { room.host = next.id; broadcast(room, { t: 'seat' }); }
  };
  if (now) pass(); else setTimeout(pass, 20000);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  send(ws, { t: 'hello', catalog: CATALOG_MESSAGE }); // the card list, so the page can draw cards
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string' || !Object.prototype.hasOwnProperty.call(handlers, m.t)) return;
    const needsSeat = m.t !== 'create' && m.t !== 'join';
    if (needsSeat && !ws.player) return;
    try { handlers[m.t](ws, m); } catch (err) { console.error('handler error:', err); }
  });
  ws.on('close', () => {
    const { room, player } = ws;
    if (!room || !player || player.ws !== ws) return;
    player.ws = null;
    player.connected = false;
    broadcast(room, { t: 'seat' });
    passHostIfNeeded(room, false);
  });
});

// Drop dead connections, and forget tables nobody has touched for 3 hours.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
  const cutoff = Date.now() - 3 * 60 * 60 * 1000;
  for (const [code, room] of rooms) {
    const anyoneHere = room.players.some((p) => !p.bot && p.connected);
    if (!anyoneHere && room.touched < cutoff) {
      clearTimeout(room.botTimer);
      rooms.delete(code);
    }
  }
}, 25000);

server.listen(PORT, () => console.log(`Doubloon Bay is running on http://localhost:${PORT}`));
