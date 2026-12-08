/* Doubloon Bay: everything that runs in the browser.
   The server owns the rules. This file draws what the server says, animates
   cards between places, and turns clicks into "intents" sent to the server. */
(() => {
'use strict';

// ------------------------------------------------------------ small helpers
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

// ------------------------------------------------------------------- state
let CAT = {};            // card id -> definition (sent by the server)
let CH = {};             // chain id -> definition
let RULES = { handLimit: 7, chainsToWin: 3, fortBonus: 3 };
let V = null;            // the table as the server last described it
let G = null;            // V.game, the game in progress (or null in the lobby)
let ME = null;           // my player id
const ui = { sel: null, target: null, opts: [], paySel: new Set(), discSel: new Set(), discarding: false, zoom: null, log: [], pendingKey: '' };
const EMOTES = ['Ahoy!', 'Nicely played', 'Ouch!', 'Your move…', 'Ha ha!', 'Good game'];

const P = (id) => G.players.find((p) => p.id === id);
const seat = (id) => V.players.find((p) => p.id === id) || { name: 'Someone' };
const nm = (id) => (id === ME ? 'You' : esc(seat(id).name));
const nml = (id) => (id === ME ? 'you' : esc(seat(id).name));
const poss = (id) => (id === ME ? 'your' : `${esc(seat(id).name)}'s`);
const Poss = (id) => (id === ME ? 'Your' : `${esc(seat(id).name)}'s`);
const s3 = (id) => (id === ME ? '' : 's'); // "You draw" / "Mia draws"
const isHost = () => V && V.host === ME;

// The same table maths the server uses (see game/engine.js).
const cardsIn = (p, ch) => p.table[ch] || [];
const fortsOn = (p, ch) => p.forts[ch] || [];
const completeCount = (p, ch) => Math.floor(cardsIn(p, ch).length / CH[ch].size);
const completed = (p) => Object.keys(p.table).filter((ch) => completeCount(p, ch) > 0);
const chainOf = (p, cid) => Object.keys(p.table).find((ch) => p.table[ch].includes(cid)) || null;
const holdTotal = (p) => p.hold.reduce((sum, id) => sum + CAT[id].value, 0);
function tollOf(p, ch) {
  const n = cardsIn(p, ch).length;
  if (!n) return 0;
  const def = CH[ch];
  return def.tolls[Math.min(n, def.size) - 1] + (n >= def.size && fortsOn(p, ch).length ? RULES.fortBonus : 0);
}
function isLoose(p, cid) {
  const ch = chainOf(p, cid);
  return !!ch && p.table[ch].indexOf(cid) >= completeCount(p, ch) * CH[ch].size;
}
const looseOf = (p) => Object.values(p.table).flat().filter((cid) => isLoose(p, cid));
function payables(p) {
  const hold = p.hold.slice().sort((a, b) => CAT[a].value - CAT[b].value);
  const isles = Object.values(p.table).flat().filter((id) => CAT[id].value > 0);
  return { hold, isles, all: [...hold, ...isles] };
}
function groupsOf(p) {
  const out = [];
  for (const ch of Object.keys(CH)) {
    const list = cardsIn(p, ch);
    const size = CH[ch].size;
    for (let i = 0; i * size < list.length; i++) {
      const cards = list.slice(i * size, (i + 1) * size);
      const complete = cards.length === size;
      out.push({ chain: ch, idx: i, cards, complete, fort: complete ? fortsOn(p, ch)[i] || null : null });
    }
  }
  return out;
}
const rivals = () => {
  const i = G.players.findIndex((p) => p.id === ME);
  return [...G.players.slice(i + 1), ...G.players.slice(0, i)];
};
const myTurn = () => G && !ui.sent && G.turn === ME && !G.pending && !G.winner;

// --------------------------------------------------------------------- art
const ICON_PATHS = {
  toll: 'M20 42l2-21h4l2 21z M18 21h12 M21 14h6v7h-6z M24 8v6 M11 11l6 4 M37 11l-6 4 M9 19h6 M39 19h-6',
  royaltoll: 'M9 34L6 15l10 8 8-13 8 13 10-8-3 19z M9 40h30',
  tribute: 'M8 23h32v16H8z M8 23c0-8 6-13 16-13s16 5 16 13 M24 27v5 M8 31h32',
  feast: 'M14 8h20v9a10 10 0 0 1-20 0z M24 27v12 M16 40h16 M14 13h20',
  fairwinds: 'M6 17h21a5 5 0 1 0-5-5 M6 26h31a5 5 0 1 1-5 5 M6 35h15',
  secondwind: 'M23 5v31 M23 8c10 5 15 13 16 24H23 M23 15c-6 5-9 10-10 17h10 M7 37h34l-5 6H12z',
  spyglass: 'M6 32l18-10 4 8-18 10z M26 21l9-5 4 7-9 5 M37 15l4-2 3 5-4 2',
  salvage: 'M24 5v24a8 8 0 1 1-8-8 M19 6h10 M16 21l-4 4 M16 21l4 4',
  raid: 'M9 7l24 27 M39 7L15 34 M8 30l9 8 M40 30l-9 8 M9 41l4-5 M39 41l-4-5',
  barter: 'M9 16h27l-7-7 M39 32H12l7 7',
  mutiny: 'M24 12a12 12 0 1 0 0.01 0z M24 21a3 3 0 1 0 0.01 0z M24 4v8 M24 36v8 M4 24h8 M36 24h8 M10 10l6 6 M32 32l6 6 M38 10l-6 6 M16 32l-6 6',
  kraken: 'M11 43C10 27 30 29 31 16a8 8 0 0 0-16-1c0 5 5 7 8 4 M17 43c2-9 9-10 14-14 M26 43c1-4 5-5 9-8',
  fortress: 'M11 42V19H8v-9h6v4h6v-4h8v4h6v-4h6v9h-3v23z M20 42v-9a4 4 0 0 1 8 0v9',
  parley: 'M11 43V6 M11 8c9-5 15 5 26 0v17c-11 5-17-5-26 0',
};
const ICON = {};
for (const [k, d] of Object.entries(ICON_PATHS)) {
  ICON[k] = `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}
const ROSE = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M24 3l4 17 17 4-17 4-4 17-4-17-17-4 17-4z" fill="currentColor"/><path d="M24 12l2.5 9.5L36 24l-9.5 2.5L24 36l-2.5-9.5L12 24l9.5-2.5z" fill="#16394a"/></svg>';

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const f1 = (n) => n.toFixed(1);
// A smooth closed shape through n wobbly points around an ellipse.
function blob(pts) {
  const n = pts.length;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(pts[n - 1], pts[0]);
  let d = `M${f1(start[0])} ${f1(start[1])}`;
  for (let i = 0; i < n; i++) {
    const m = mid(pts[i], pts[(i + 1) % n]);
    d += `Q${f1(pts[i][0])} ${f1(pts[i][1])} ${f1(m[0])} ${f1(m[1])}`;
  }
  return d + 'Z';
}
function ring(r, cx, cy, rx, ry, n, rough, wobble) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const k = 1 - rough + wobble[i] * rough * 2;
    return [cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k];
  });
}
const artCache = new Map();
// Every island card gets its own little chart: a unique coastline with
// shoals and depth rings around it, grown from the card's number.
function islandArt(cid, color, uncharted) {
  const key = cid + (color || '') + (uncharted ? 'u' : '');
  if (artCache.has(key)) return artCache.get(key);
  const r = seeded(Number(cid.slice(1)) * 7919 + 13);
  const n = 9 + Math.floor(r() * 4);
  const wobble = Array.from({ length: n }, () => r());
  const cx = 46 + r() * 8, cy = 31 + r() * 4;
  const rx = 22 + r() * 6, ry = 13 + r() * 4;
  const land = blob(ring(r, cx, cy, rx, ry, n, 0.3, wobble));
  const shoal = blob(ring(r, cx, cy, rx + 6, ry + 5, n, 0.2, wobble));
  const deep1 = blob(ring(r, cx, cy, rx + 13, ry + 11, n, 0.12, wobble));
  const deep2 = blob(ring(r, cx, cy, rx + 21, ry + 18, n, 0.08, wobble));
  const hill = blob(ring(r, cx - 2 + r() * 4, cy - 1, rx * 0.45, ry * 0.42, 7, 0.3, wobble));
  const ix = r() < 0.5 ? 12 + r() * 8 : 80 + r() * 8, iy = 12 + r() * 40;
  const fill = color || '#b9b39d';
  const svg = `<svg viewBox="0 0 100 64" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="100" height="64" fill="#cfe1db"/>
    <path d="${deep2}" fill="none" stroke="#7fa7a8" stroke-width=".7" stroke-dasharray="1.5 2.5"/>
    <path d="${deep1}" fill="#dcebe2" stroke="#7fa7a8" stroke-width=".7"/>
    <path d="${shoal}" fill="#f4e6b8" stroke="#c9b680" stroke-width=".6"/>
    <path d="${land}" fill="${fill}" ${uncharted ? 'fill-opacity=".55" stroke-dasharray="3 2.5"' : ''} stroke="#1f262a" stroke-opacity=".55" stroke-width="1"/>
    <path d="${hill}" fill="#000" fill-opacity=".16"/>
    <circle cx="${f1(ix)}" cy="${f1(iy)}" r="${f1(1.6 + r() * 1.6)}" fill="${fill}" stroke="#1f262a" stroke-opacity=".5" stroke-width=".7"/>
    ${uncharted ? `<path d="M${f1(cx)} ${f1(cy - 8)}l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#1f262a" fill-opacity=".75"/>` : ''}
  </svg>`;
  artCache.set(key, svg);
  return svg;
}

function drawSea() {
  const cx = 660, cy = 360;
  let rays = '';
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    rays += `<line x1="${cx}" y1="${cy}" x2="${f1(cx + Math.cos(a) * 1600)}" y2="${f1(cy + Math.sin(a) * 1600)}" stroke-opacity="${i % 4 === 0 ? 0.16 : 0.07}"/>`;
  }
  $('#sea').innerHTML = `<svg viewBox="0 0 1000 700" preserveAspectRatio="xMidYMid slice">
    <g stroke="#efcd7f" stroke-width="1" fill="none">${rays}
      <circle cx="${cx}" cy="${cy}" r="150" stroke-opacity=".14"/><circle cx="${cx}" cy="${cy}" r="158" stroke-opacity=".08"/>
      <circle cx="${cx}" cy="${cy}" r="330" stroke-opacity=".07" stroke-dasharray="2 9"/>
    </g>
    <path d="M${cx} ${cy - 140}l22 118 118 22-118 22-22 118-22-118-118-22 118-22z" fill="#efcd7f" fill-opacity=".06"/>
  </svg>`;
}

// ------------------------------------------------------------------- cards
function tollsHTML(ch) {
  return `<div class="tolls">${ch.tolls.map((t, i) => `<span><i>${i + 1}</i>${t}</span>`).join('')}</div>`;
}

// o.flip: animate this card when it moves. o.as: the chain a wild card counts as.
function cardHTML(cid, o = {}) {
  const c = CAT[cid];
  if (!c) return '';
  const val = c.value > 0 ? `<i class="val">${c.value}</i>` : '';
  let chainAttr = '', style = '', inner = '';
  if (c.kind === 'island') {
    const ch = CH[c.chain];
    chainAttr = ` data-chain="${c.chain}"`;
    style = `--chain:${ch.color}`;
    inner = `<div class="band">${esc(ch.name)}</div><div class="art">${islandArt(cid, ch.color)}</div><div class="cname">${esc(c.name)}</div>${tollsHTML(ch)}`;
  } else if (c.kind === 'wild') {
    const any = c.chains === 'any';
    const as = o.as && CH[o.as] ? o.as : null;
    const [a, b] = any ? [] : c.chains;
    style = any ? '' : `--a:${CH[a].color};--b:${CH[b].color};`;
    if (as) {
      chainAttr = ` data-chain="${as}"`;
      style += `--chain:${CH[as].color}`;
      inner = `<div class="band">${esc(CH[as].name)}</div><span class="wmark${any ? ' any' : ''}"></span>`;
    } else {
      inner = any ? '<div class="band any">Any chain</div>' : `<div class="band split">${esc(CH[a].short)} / ${esc(CH[b].short)}</div>`;
    }
    inner += `<div class="art">${islandArt(cid, as ? CH[as].color : null, true)}</div><div class="cname">${esc(c.name)}</div>`;
    inner += as ? tollsHTML(CH[as]) : `<div class="sub">${any ? 'Joins any chain. Cannot be used to pay.' : `Joins ${esc(CH[a].name)} or ${esc(CH[b].name)}.`}</div>`;
  } else if (c.kind === 'coin') {
    inner = `<div class="coinface"><b>${c.value}</b></div><div class="cname">Doubloons</div>`;
  } else {
    let band = `<div class="band">${esc(c.name)}</div>`;
    if (c.action === 'toll') {
      style = `--a:${CH[c.chains[0]].color};--b:${CH[c.chains[1]].color}`;
      band = `<div class="band split">${esc(c.name)}</div>`;
    }
    inner = `${band}<span class="idx">${ICON[c.action]}</span><div class="art">${ICON[c.action]}</div><div class="text">${esc(cardText(c))}</div>`;
  }
  const cls = `card ${c.kind}${o.cls ? ' ' + o.cls : ''}`;
  return `<div class="${cls}" data-cid="${cid}"${o.flip ? ' data-flip' : ''}${o.act ? ` data-act="${o.act}"` : ''}${chainAttr}${style ? ` style="${style}"` : ''}><div class="face">${inner}${val}</div></div>`;
}
const backHTML = () => `<div class="card back"><div class="face">${ROSE}</div></div>`;
function cardText(c) {
  if (c.action === 'toll') return `Every rival pays your toll for ${CH[c.chains[0]].name} or ${CH[c.chains[1]].name}.`;
  if (c.kind === 'island') return `An island of ${CH[c.chain].name}. Hold all ${CH[c.chain].size} to complete the chain.`;
  if (c.kind === 'wild') return c.chains === 'any' ? 'Joins any chain you like. Cannot be used to pay.' : `Joins ${CH[c.chains[0]].name} or ${CH[c.chains[1]].name}. You may move it on your turn.`;
  if (c.kind === 'coin') return 'Stow it in your hold to pay tolls and tributes.';
  return c.text;
}

// ----------------------------------------------------------- sound + buzz
const audio = { ctx: null, on: store.get('db.sound') !== false };
function wake() {
  if (!audio.on) return;
  try {
    audio.ctx = audio.ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.ctx.state === 'suspended') audio.ctx.resume();
  } catch { audio.on = false; }
}
function tone(freq, dur, type = 'sine', gain = 0.07, delay = 0, slideTo = 0) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.03);
}
function hiss(dur, gain = 0.1, delay = 0) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx || ctx.state !== 'running') return;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = ctx.createBufferSource(), g = ctx.createGain(), hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1800;
  g.gain.value = gain;
  src.buffer = buf;
  src.connect(hp).connect(g).connect(ctx.destination);
  src.start(ctx.currentTime + delay);
}
const sfx = {
  card: () => hiss(0.07, 0.13),
  shuffle: () => { for (let i = 0; i < 6; i++) hiss(0.06, 0.09, i * 0.07); },
  coin: () => { tone(1760, 0.09, 'triangle', 0.06); tone(2349, 0.16, 'triangle', 0.05, 0.06); },
  turn: () => { tone(587, 0.14, 'sine', 0.07); tone(880, 0.26, 'sine', 0.07, 0.13); },
  alert: () => { tone(440, 0.12, 'square', 0.035); tone(554, 0.18, 'square', 0.035, 0.11); },
  parley: () => { tone(196, 0.7, 'triangle', 0.12); tone(293.7, 0.7, 'triangle', 0.07, 0.02); },
  steal: () => tone(660, 0.28, 'sawtooth', 0.04, 0, 190),
  sink: () => tone(170, 0.6, 'sine', 0.12, 0, 55),
  build: () => { tone(196, 0.12, 'square', 0.04); tone(196, 0.12, 'square', 0.04, 0.16); tone(262, 0.3, 'square', 0.04, 0.32); },
  win: () => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, 'triangle', 0.08, i * 0.13)),
};
const buzz = (ms) => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch { /* not supported */ } };

// -------------------------------------------------------------- connection
let ws = null;
let retry = 0;
let halted = false;
let session = null;
let urlRoom = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

function connect() {
  if (halted) return;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => {
    retry = 0;
    ui.sent = false;
    $('#offline').hidden = true;
    if (session) send({ t: 'join', room: session.room, secret: session.secret, name: session.name });
  };
  ws.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    onMessage(m);
  };
  ws.onclose = () => {
    if (halted) return;
    if (session) $('#offline').hidden = false;
    setTimeout(connect, Math.min(4000, 400 * 2 ** retry++));
  };
}
function send(m) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
  else toast('Not connected to the server yet. Give it a moment.');
}
// Send a move. Until the server has answered ("ack"), the page shows no
// buttons, so a double click or a slow animation cannot send a move twice.
const act = (intent) => {
  if (ui.sent || !ws || ws.readyState !== 1) return;
  ui.sel = null; ui.target = null;
  ui.sent = true;
  $('#zoom').hidden = true;
  $('#sheet').classList.remove('open');
  send({ t: 'act', intent });
  renderTray();
  highlight();
};

function onMessage(m) {
  if (m.t === 'hello') {
    CAT = m.catalog.cards; CH = m.catalog.chains; RULES = m.catalog.rules;
    renderLanding();
  } else if (m.t === 'joined') {
    ME = m.you.id;
    session = { room: m.room, secret: m.you.secret, name: m.you.name };
    store.set('db.session', session);
    store.set('db.name', m.you.name);
    history.replaceState(null, '', '?room=' + m.room);
  } else if (m.t === 'state' || m.t === 'ack') {
    queue.push(m);
    pump();
  } else if (m.t === 'emote') {
    showEmote(m.from, m.i);
  } else if (m.t === 'error') {
    onError(m);
  }
}

function onError(m) {
  if (m.code === 'replaced') {
    halted = true;
    $('#offline').hidden = true;
    openModal(`<h2>Open somewhere else</h2><p>${esc(m.msg)}</p><p><button class="btn" data-act="reload">Play in this tab instead</button></p>`, true);
    return;
  }
  if (['noroom', 'kicked', 'started', 'full'].includes(m.code)) {
    session = null;
    store.del('db.session');
    V = G = null;
    queue.length = 0;
    show('landing');
    renderLanding(m.msg);
    return;
  }
  toast(m.msg);
}

// Updates are played one at a time so every card movement can be seen.
const queue = [];
let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  while (queue.length) {
    const m = queue.shift();
    if (m.t === 'ack') {
      ui.sent = false;
      if (G) { syncUI(); renderHand(); renderTray(); renderSheet(); }
      continue;
    }
    const hurry = queue.length > 5;
    let wait = 0;
    try { wait = applyState(m, hurry); } catch (err) { console.error(err); }
    if (wait && !hurry && !reduceMotion) await sleep(wait);
  }
  pumping = false;
}

function applyState(m, hurry) {
  const before = G && !hurry ? snapshot() : null;
  const hadGame = !!G;
  V = m.view;
  G = V.game;
  ME = V.me;
  if (!G) {
    ui.log = [];
    ui.overHidden = false;
    show('lobby');
    renderLobby();
    $('#over').hidden = true;
    $('#sheet').classList.remove('open');
    return 0;
  }
  if (!hadGame && m.ev && m.ev.t === 'deal') ui.log = [];
  syncUI();
  const after = [];
  const wait = onEvent(m.ev, after);
  show('game');
  renderGame();
  if (!hurry && !reduceMotion) {
    if (before) flip(before, m.ev);
    else if (m.ev && m.ev.t === 'deal') flip(new Map(), m.ev);
    for (const fn of after) fn();
  }
  return wait;
}

// Forget selections that no longer make sense after an update.
function syncUI() {
  const me = P(ME);
  if (ui.sel && !me.hand.includes(ui.sel)) ui.sel = null;
  if (!myTurn()) { ui.sel = null; ui.target = null; ui.discarding = false; ui.discSel.clear(); }
  const pd = G.pending;
  const key = pd ? `${pd.kind}|${pd.card || ''}|${pd.targets && pd.targets[ME] ? pd.targets[ME].stage : ''}` : '';
  if (key !== ui.pendingKey) { ui.pendingKey = key; ui.paySel.clear(); }
  const mine = new Set(payables(me).all);
  for (const id of ui.paySel) if (!mine.has(id)) ui.paySel.delete(id);
  document.title = G.waiting.includes(ME) && !G.winner ? '▶ Your move · Doubloon Bay' : 'Doubloon Bay';
}

function show(name) {
  for (const id of ['landing', 'lobby', 'game']) $('#' + id).hidden = id !== name;
}

// ------------------------------------------------------------------ landing
function renderLanding(note) {
  if (V) return;
  const saved = store.get('db.session');
  const name = $('#name');
  if (!name.value) name.value = store.get('db.name') || '';
  const joining = !!urlRoom || ui.joinMode;
  $('#codeField').hidden = !joining;
  if (urlRoom && !$('#code').value) $('#code').value = urlRoom;
  if (note !== undefined) $('#landingNote').textContent = note || '';
  let buttons;
  if (joining) {
    buttons = '<button class="btn primary" type="submit" data-go="join">Join the table</button><button class="btn quiet" type="button" data-act="modeCreate">Start a new table instead</button>';
  } else {
    buttons = '<button class="btn primary" type="submit" data-go="create">Start a new table</button><button class="btn" type="button" data-act="modeJoin">Join with a code</button>';
    if (saved && saved.room) buttons += `<button class="btn quiet" type="button" data-act="rejoin">Return to table ${esc(saved.room)}</button>`;
  }
  $('#enterButtons').innerHTML = buttons;
  const ids = Object.keys(CAT);
  if (ids.length && !$('#heroFan').children.length) {
    const pick = (test) => ids.find((id) => test(CAT[id]));
    const fan = [
      pick((c) => c.kind === 'coin' && c.value === 5),
      pick((c) => c.chain === 'ember'),
      pick((c) => c.action === 'mutiny'),
      pick((c) => c.chain === 'sapphire'),
      pick((c) => c.action === 'kraken'),
    ];
    $('#heroFan').innerHTML = fan.map((id) => cardHTML(id)).join('');
  }
}

function submitLanding(e) {
  e.preventDefault();
  wake();
  const name = $('#name').value.trim();
  if (!name) { $('#landingNote').textContent = 'Type a name first so the others know who you are.'; $('#name').focus(); return; }
  store.set('db.name', name);
  const joining = !$('#codeField').hidden;
  if (joining) {
    const code = $('#code').value.toUpperCase().replace(/[^A-Z]/g, '');
    if (code.length !== 4) { $('#landingNote').textContent = 'The table code is 4 letters. Ask the host for it.'; $('#code').focus(); return; }
    const saved = store.get('db.session');
    send({ t: 'join', room: code, name, secret: saved && saved.room === code ? saved.secret : undefined });
  } else {
    send({ t: 'create', name });
  }
}

// -------------------------------------------------------------------- lobby
function renderLobby() {
  $('#lobbyCode').textContent = V.room;
  $('#inviteLink').value = `${location.origin}${location.pathname}?room=${V.room}`;
  const host = isHost();
  let seats = V.players.map((p) => `<li>
      <span class="who">${esc(p.name)}${p.id === ME ? ' (you)' : ''}</span>
      ${p.id === V.host ? '<span class="tag">host</span>' : ''}
      ${p.bot ? '<span class="tag">bot</span>' : !p.connected ? '<span class="tag off">away</span>' : ''}
      ${host && p.id !== ME ? `<button class="x" type="button" data-act="kick" data-id="${p.id}">Remove</button>` : ''}
    </li>`).join('');
  for (let i = V.players.length; i < V.max; i++) seats += '<li class="open">Open seat</li>';
  $('#seats').innerHTML = seats;
  const hostName = esc(seat(V.host).name);
  $('#lobbyButtons').innerHTML = host
    ? `<button class="btn primary" type="button" data-act="start" ${V.players.length < 2 ? 'disabled' : ''}>Start the game</button>
       <button class="btn" type="button" data-act="addBot" ${V.players.length >= V.max ? 'disabled' : ''}>Add a bot</button>`
    : `<span class="lede small">Waiting for ${hostName} to start the game…</span>`;
}

// --------------------------------------------------------------------- game
function pipsHTML(p) {
  const n = completed(p).length;
  return Array.from({ length: RULES.chainsToWin }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
}

function groupHTML(p, g) {
  const ch = CH[g.chain];
  return `<div class="group${g.complete ? ' complete' : ''}${g.fort ? ' forted' : ''}" data-owner="${p.id}" data-chain="${g.chain}" style="--chain:${ch.color}">
    <div class="stack">${g.fort ? cardHTML(g.fort, { flip: true, cls: 'fortcard' }) : ''}${g.cards.map((cid) => cardHTML(cid, { flip: true, as: g.chain })).join('')}</div>
    <div class="glabel"><span>${esc(ch.short)}</span><b>${g.cards.length}/${ch.size}</b></div>
  </div>`;
}

function holdHTML(p) {
  return p.hold.slice().sort((a, b) => CAT[b].value - CAT[a].value).map((cid) => cardHTML(cid, { flip: true })).join('');
}

function rivalHTML(p) {
  const s = seat(p.id);
  const cls = ['rival', G.turn === p.id ? 'turn' : '', G.waiting.includes(p.id) ? 'waiting' : ''].join(' ');
  const groups = groupsOf(p).map((g) => groupHTML(p, g)).join('') || '<span class="empty">No islands yet</span>';
  const away = !s.bot && !s.connected;
  let autoBtn = '';
  if (isHost() && !s.bot && (away || s.auto)) {
    autoBtn = `<button class="btn quiet autobtn" type="button" data-act="auto" data-id="${p.id}" data-on="${s.auto ? '' : '1'}">${s.auto ? 'Stop the bot playing for them' : `Let a bot play for ${esc(s.name)}`}</button>`;
  }
  return `<section class="${cls}" data-pid="${p.id}">
    <header>
      <span class="pname">${esc(s.name)}</span>
      <span class="pips" title="Complete chains">${pipsHTML(p)}</span>
      ${s.bot ? '<span class="tag">bot</span>' : s.auto ? '<span class="tag">bot playing</span>' : away ? '<span class="tag off">away</span>' : ''}
      <span class="hcount"><span title="Doubloons in their hold"><i class="minicoin"></i>${holdTotal(p)}</span><span title="Cards in hand"><i class="miniback" data-handof="${p.id}"></i>${p.handCount}</span></span>
    </header>
    <div class="rbody">
      <div class="groups">${groups}</div>
      <div class="rhold"><div class="hcards">${holdHTML(p)}</div></div>
    </div>
    ${autoBtn}
    <div class="bubble" data-bubble="${p.id}"></div>
  </section>`;
}

function statusText() {
  if (G.winner) return `${nm(G.winner)} ${G.winner === ME ? 'rule' : 'rules'} the bay!`;
  if (G.pending) {
    if (G.waiting.includes(ME)) return 'Waiting on you';
    return `Waiting on ${G.waiting.map(nml).join(' and ')}`;
  }
  if (G.turn === ME) return `Your turn: ${plural(G.playsLeft, 'play')} left`;
  return `${nm(G.turn)} is playing`;
}

function renderGame() {
  const me = P(ME);
  $('#roomCode').textContent = V.room;
  $('#game').dataset.n = G.players.length;
  $('#rivals').innerHTML = rivals().map(rivalHTML).join('');
  $('#deck').innerHTML = (G.deckCount > 2 ? backHTML() : '') + (G.deckCount > 1 ? backHTML() : '') + (G.deckCount > 0 ? backHTML() : '') + `<span class="count">Deck ${G.deckCount}</span>`;
  $('#discard').innerHTML = G.discardTop.slice().reverse().map((cid) => cardHTML(cid, { flip: true })).join('') + `<span class="count">Discard ${G.discardCount}</span>`;
  const st = $('#status');
  st.innerHTML = statusText();
  st.classList.toggle('me', G.waiting.includes(ME));
  $('#minilog').innerHTML = ui.log.slice(-3).map((l) => `<li>${l.html}</li>`).join('');
  $('#myPips').innerHTML = pipsHTML(me);
  $('#myTable').innerHTML = groupsOf(me).map((g) => groupHTML(me, g)).join('') || '<span class="empty">Play island cards from your hand to claim them.</span>';
  $('#myHold').innerHTML = holdHTML(me) || '<span class="empty">Empty</span>';
  $('#myHoldTotal').textContent = holdTotal(me);
  $('.mine').classList.toggle('turn', G.turn === ME && !G.winner);
  renderHand();
  renderTray();
  renderSheet();
  renderOver();
  highlight();
}

const handOrder = (id) => {
  const c = CAT[id];
  if (c.kind === 'island') return 100 + Object.keys(CH).indexOf(c.chain);
  if (c.kind === 'wild') return 200;
  if (c.kind === 'action') return 300 + Object.keys(ICON_PATHS).indexOf(c.action);
  return 400 + c.value;
};
function renderHand() {
  const me = P(ME);
  const hand = me.hand.slice().sort((a, b) => handOrder(a) - handOrder(b) || a.localeCompare(b));
  const el = $('#hand');
  el.style.setProperty('--n', hand.length);
  el.style.setProperty('--gaps', Math.max(1, hand.length - 1));
  el.classList.toggle('idle', !myTurn());
  el.innerHTML = hand.map((cid) => cardHTML(cid, { flip: true, cls: cid === ui.sel ? 'sel' : '' })).join('');
}

// ------------------------------------------------- the tray: what can I do?
function optionsFor(cid) {
  const c = CAT[cid];
  const me = P(ME);
  const out = [];
  const noPlays = G.playsLeft <= 0 ? 'You have no plays left this turn.' : '';
  const add = (label, run, off, extra) => out.push({ label, run, off: noPlays || off || '', ...extra });
  const play = (extra) => act({ type: 'play', card: cid, ...extra });
  const others = rivals();
  const aim = (kind, hint, pick) => { ui.target = { kind, hint, pick }; ui.sel = cid; renderTray(); highlight(); };
  const aimPlayer = (hint, done) => (others.length === 1 ? done(others[0].id) : aim('player', hint, done));

  if (c.kind === 'island') {
    add(`Claim for ${CH[c.chain].name}`, () => play({ as: 'island' }), '', { primary: true });
  } else if (c.kind === 'wild') {
    const chains = c.chains === 'any' ? Object.keys(CH) : c.chains;
    for (const ch of chains) add(c.chains === 'any' ? CH[ch].short : `Join ${CH[ch].name}`, () => play({ as: 'island', chain: ch }), '', { dot: CH[ch].color, primary: c.chains !== 'any' });
  } else if (c.kind === 'coin') {
    add(`Stow ${c.value} in your hold`, () => play({ as: 'bank' }), '', { primary: true });
  } else {
    const go = (extra) => play({ as: 'action', ...extra });
    switch (c.action) {
      case 'fairwinds': case 'secondwind': case 'spyglass': case 'feast':
        add('Play it', () => go(), '', { primary: true });
        break;
      case 'salvage':
        add('Play it', () => go(), G.discardCount ? '' : 'The discard pile is empty.', { primary: true });
        break;
      case 'fortress': {
        const chains = completed(me).filter((ch) => completeCount(me, ch) > fortsOn(me, ch).length);
        if (!chains.length) add('Build', null, 'You need a complete chain without a Fortress.', { primary: true });
        for (const ch of chains) add(`Build on ${CH[ch].short}`, () => go({ chain: ch }), '', { dot: CH[ch].color, primary: true });
        break;
      }
      case 'toll': {
        const chains = c.chains.filter((ch) => tollOf(me, ch) > 0);
        if (!chains.length) add('Charge toll', null, 'You hold no islands in these chains.', { primary: true });
        for (const ch of chains) add(`Charge ${CH[ch].short}: ${tollOf(me, ch)} each`, () => go({ chain: ch }), '', { dot: CH[ch].color, primary: true });
        break;
      }
      case 'royaltoll': {
        const chains = Object.keys(me.table).sort((a, b) => tollOf(me, b) - tollOf(me, a));
        if (!chains.length) add('Charge toll', null, 'You hold no islands yet.', { primary: true });
        for (const ch of chains) {
          add(`${CH[ch].short}: ${tollOf(me, ch)}`, () => aimPlayer(`Choose who pays the ${CH[ch].short} toll of ${tollOf(me, ch)}.`, (target) => go({ chain: ch, target })), '', { dot: CH[ch].color, primary: true });
        }
        break;
      }
      case 'tribute':
        add('Play it', () => aimPlayer('Choose who pays you 4.', (target) => go({ target })), '', { primary: true });
        break;
      case 'raid':
        add('Play it', () => aim('theirs', 'Choose an island to raid.', (t) => go(t)), others.some((r) => looseOf(r).length) ? '' : 'No rival has an island outside a complete chain.', { primary: true });
        break;
      case 'barter': {
        const off = !looseOf(me).length ? 'You have no spare island to offer.' : others.some((r) => looseOf(r).length) ? '' : 'No rival has an island outside a complete chain.';
        add('Play it', () => aim('theirs', 'Choose the island you want.', (t) => aim('mine', 'Now choose which of your islands to give.', (m) => go({ ...t, myCard: m.targetCard }))), off, { primary: true });
        break;
      }
      case 'mutiny': {
        const any = others.some((r) => completed(r).some((ch) => completeCount(r, ch) > fortsOn(r, ch).length));
        add('Play it', () => aim('group', 'Choose a complete chain to seize.', (t) => go(t)), any ? '' : 'No rival has a complete chain without a Fortress.', { primary: true });
        break;
      }
      case 'kraken': {
        const any = others.some((r) => looseOf(r).length || Object.keys(r.forts).length);
        add('Play it', () => aim('kraken', 'Choose a Fortress or a loose island to sink.', (t) => go(t)), any ? '' : 'There is nothing the Kraken can reach.', { primary: true });
        break;
      }
      case 'parley':
        add('Play it', null, 'Parley! is played when a rival plays a card against you.', { primary: true });
        break;
    }
    add(`Stow as ${c.value}`, () => play({ as: 'bank' }));
  }
  return out;
}

function renderTray() {
  const el = $('#tray');
  if (!G) return;
  const me = P(ME);
  if (ui.sent) { el.innerHTML = '<div class="tinfo"><span>Sending your move…</span></div>'; return; }
  if (ui.target) {
    el.innerHTML = `<div class="tinfo mine"><b>${esc(CAT[ui.sel].name)}</b><span>${esc(ui.target.hint)}</span></div><div class="tbtns"><button class="btn" type="button" data-act="cancel">Cancel</button></div>`;
    return;
  }
  if (ui.sel && myTurn()) {
    const c = CAT[ui.sel];
    ui.opts = optionsFor(ui.sel);
    const reason = (ui.opts.find((o) => o.primary && o.off) || {}).off;
    const btns = ui.opts.map((o, i) => `<button class="btn${o.primary && !o.off ? ' primary' : ' quiet'}" type="button" data-act="opt" data-i="${i}" ${o.off ? 'disabled' : ''}>${o.dot ? `<i class="dot" style="background:${o.dot}"></i>` : ''}${esc(o.label)}</button>`).join('');
    el.innerHTML = `<div class="tinfo"><b>${esc(c.name)}</b><span>${esc(reason || cardText(c))}</span></div><div class="tbtns">${btns}</div>`;
    return;
  }
  if (myTurn()) {
    const over = Math.max(0, me.hand.length - RULES.handLimit);
    const done = G.playsLeft <= 0;
    el.innerHTML = `<div class="tinfo mine"><b>Your turn</b><span>${done ? 'No plays left.' : `${plural(G.playsLeft, 'play')} left. Tap a card in your hand to use it.`}</span></div>
      <div class="tbtns"><button class="btn primary${done ? ' pulse' : ''}" type="button" data-act="end">End turn${over ? ` (discard ${over})` : ''}</button></div>`;
    return;
  }
  el.innerHTML = `<div class="tinfo"><span>${G.waiting.includes(ME) ? 'Answer the card played against you.' : 'Not your turn yet. Tap any card to read it.'}</span></div>`;
}

// Light up whatever can be chosen for the card being aimed.
function highlight() {
  $$('.targetable').forEach((e) => e.classList.remove('targetable'));
  const g = $('#game');
  g.classList.toggle('targeting', !!ui.target);
  const t = ui.target;
  if (!t || !G) return;
  const mark = (root, cid) => { const el = $(`${root} .card[data-cid="${cid}"]`); if (el) el.classList.add('targetable'); };
  if (t.kind === 'player') $$('#rivals .rival').forEach((e) => e.classList.add('targetable'));
  if (t.kind === 'theirs' || t.kind === 'kraken') for (const r of rivals()) for (const cid of looseOf(r)) mark('#rivals', cid);
  if (t.kind === 'kraken') $$('#rivals .fortcard').forEach((e) => e.classList.add('targetable'));
  if (t.kind === 'mine') for (const cid of looseOf(P(ME))) mark('#myTable', cid);
  if (t.kind === 'group') $$('#rivals .group.complete:not(.forted)').forEach((e) => e.classList.add('targetable'));
}

// ------------------------------------------------ sheets: questions for me
function actionTitle(pd) {
  const who = nm(pd.by);
  const c = CAT[pd.card];
  switch (pd.a) {
    case 'toll': case 'royaltoll': return `${who} charge${s3(pd.by)} a ${esc(CH[pd.chain].name)} toll`;
    case 'tribute': return `${who} demand${s3(pd.by)} Tribute`;
    case 'feast': return `${who} declare${s3(pd.by)} a Feast Day`;
    default: return `${who} play${s3(pd.by)} ${esc(c.name)}`;
  }
}

function paySheet(pd) {
  const me = P(ME);
  const { hold, isles, all } = payables(me);
  const sum = [...ui.paySel].reduce((t, id) => t + CAT[id].value, 0);
  const enough = sum >= pd.amount || ui.paySel.size === all.length;
  const parley = me.hand.find((id) => CAT[id].action === 'parley');
  const pick = (id) => cardHTML(id, { cls: 'pick' + (ui.paySel.has(id) ? ' on' : ''), act: 'pick', as: chainOf(me, id) });
  return `<div class="sheet-inner">
    <h3>${actionTitle(pd)}</h3>
    <p>You owe <b>${pd.amount}</b>. Tap the cards you will pay with. No change is given, and islands you hand over become theirs.</p>
    <div class="picks">
      ${hold.length ? `<span class="picklabel">From your hold</span>${hold.map(pick).join('')}` : ''}
      ${isles.length ? `<span class="picklabel">Your islands</span>${isles.map(pick).join('')}` : ''}
    </div>
    <div class="srow">
      <span class="tally">Chosen <b>${sum}</b> of ${pd.amount}</span>
      ${parley ? '<button class="btn hot" type="button" data-act="parley">Play Parley!</button>' : ''}
      <button class="btn primary" type="button" data-act="pay" ${enough ? '' : 'disabled'}>Pay ${sum}</button>
    </div>
  </div>`;
}

function respondSheet(pd) {
  const me = P(ME);
  const parley = me.hand.find((id) => CAT[id].action === 'parley');
  let what = '', cards = '';
  if (pd.a === 'raid') { what = `${nm(pd.by)} want${s3(pd.by)} to take this island from you.`; cards = cardHTML(pd.targetCard, { cls: 'pick', as: chainOf(me, pd.targetCard) }); }
  if (pd.a === 'barter') { what = `${nm(pd.by)} want${s3(pd.by)} your island (left) and offer${s3(pd.by)} theirs (right) in return.`; cards = cardHTML(pd.targetCard, { cls: 'pick', as: chainOf(me, pd.targetCard) }) + cardHTML(pd.myCard, { cls: 'pick', as: chainOf(P(pd.by), pd.myCard) }); }
  if (pd.a === 'mutiny') { what = `${nm(pd.by)} want${s3(pd.by)} to seize your whole ${esc(CH[pd.chain].name)} chain.`; cards = cardsIn(me, pd.chain).slice(0, CH[pd.chain].size).map((id) => cardHTML(id, { cls: 'pick', as: pd.chain })).join(''); }
  if (pd.a === 'kraken') {
    what = pd.fort ? `The Kraken is about to pull down your Fortress on ${esc(CH[pd.chain].name)}.` : 'The Kraken is about to sink this island. It goes to the discard pile.';
    cards = pd.fort ? cardHTML(fortsOn(me, pd.chain).slice(-1)[0], { cls: 'pick' }) : cardHTML(pd.targetCard, { cls: 'pick', as: chainOf(me, pd.targetCard) });
  }
  return `<div class="sheet-inner">
    <h3>${actionTitle(pd)}</h3>
    <p>${what}</p>
    <div class="picks">${cards}</div>
    <div class="srow">
      ${parley ? '<button class="btn hot" type="button" data-act="parley">Play Parley!</button>' : ''}
      <button class="btn primary" type="button" data-act="accept">${parley ? 'Let it happen' : 'Carry on'}</button>
    </div>
  </div>`;
}

function counterSheet(pd, tid) {
  const parley = P(ME).hand.find((id) => CAT[id].action === 'parley');
  return `<div class="sheet-inner">
    <h3>${nm(tid)} called Parley!</h3>
    <p>Your ${esc(CAT[pd.card].name)} does nothing to ${nml(tid)} unless you answer with a Parley! of your own.</p>
    <div class="srow">
      ${parley ? `<button class="btn hot" type="button" data-act="counter" data-id="${tid}" data-parley="1">Answer with Parley!</button>` : ''}
      <button class="btn primary" type="button" data-act="counter" data-id="${tid}">${parley ? 'Let it stand' : 'Carry on'}</button>
    </div>
  </div>`;
}

function spySheet(pd) {
  return `<div class="sheet-inner spy">
    <h3>Through the Spyglass</h3>
    <p>Tap one card to keep. The others go to the bottom of the deck.</p>
    <div class="picks">${pd.cards.map((id) => cardHTML(id, { act: 'spy' })).join('')}</div>
  </div>`;
}

function discardSheet() {
  const me = P(ME);
  const over = me.hand.length - RULES.handLimit;
  const pick = (id) => cardHTML(id, { cls: 'pick' + (ui.discSel.has(id) ? ' on' : ''), act: 'pickDiscard' });
  return `<div class="sheet-inner">
    <h3>Too many cards</h3>
    <p>You may keep ${RULES.handLimit}. Tap ${plural(over, 'card')} to discard.</p>
    <div class="picks">${me.hand.slice().sort((a, b) => handOrder(a) - handOrder(b)).map(pick).join('')}</div>
    <div class="srow">
      <span class="tally">Chosen <b>${ui.discSel.size}</b> of ${over}</span>
      <button class="btn" type="button" data-act="cancelDiscard">Back</button>
      <button class="btn primary" type="button" data-act="confirmDiscard" ${ui.discSel.size === over ? '' : 'disabled'}>Discard and end turn</button>
    </div>
  </div>`;
}

function renderSheet() {
  const el = $('#sheet');
  if (!G) return;
  const pd = G.pending;
  let html = '';
  if (G.winner || ui.sent) html = '';
  else if (ui.discarding && myTurn()) html = discardSheet();
  else if (pd && pd.kind === 'spyglass' && pd.by === ME && pd.cards) html = spySheet(pd);
  else if (pd && pd.kind === 'action') {
    const mine = pd.targets[ME];
    if (mine && mine.stage === 'respond') {
      html = ['toll', 'royaltoll', 'tribute', 'feast'].includes(pd.a) ? paySheet(pd) : respondSheet(pd);
    } else if (pd.by === ME) {
      const tid = Object.keys(pd.targets).find((id) => pd.targets[id].stage === 'counter');
      if (tid) html = counterSheet(pd, tid);
    }
  }
  if (html) {
    const old = $('.picks', el);
    const keep = old ? old.scrollTop : 0; // redrawing must not jump the list back to the top
    el.innerHTML = html;
    const now = $('.picks', el);
    if (now && keep) now.scrollTop = keep;
  }
  el.classList.toggle('open', !!html);
}

function renderOver() {
  const el = $('#over');
  if (!G.winner) { el.hidden = true; ui.overHidden = false; return; }
  if (ui.overHidden) { el.hidden = true; return; }
  const won = G.winner === ME;
  const chains = completed(P(G.winner)).map((ch) => esc(CH[ch].name)).join(', ');
  const host = isHost();
  el.innerHTML = `<div class="over-inner">
    <p class="eyebrow" style="color:#8a611c">${won ? 'Victory' : 'The bay has a ruler'}</p>
    <h2>${nm(G.winner)} ${won ? 'rule' : 'rules'} the bay</h2>
    <p>${chains}</p>
    <div class="buttons" style="justify-content:center">
      ${host ? '<button class="btn primary" type="button" data-act="start">Play again</button><button class="btn" type="button" data-act="toLobby">Back to the lobby</button>' : `<p>Waiting for ${esc(seat(V.host).name)} to start the next game…</p>`}
      <button class="btn" type="button" data-act="hideOver">Look at the table</button>
    </div>
  </div>`;
  el.hidden = false;
}

// --------------------------------------------------- moving cards (FLIP)
// Before an update we remember where every card is. After redrawing, any
// card that is now somewhere else flies from its old spot to its new one.
function snapshot() {
  const rects = new Map();
  for (const el of $$('#game [data-flip]')) rects.set(el.dataset.cid, el.getBoundingClientRect());
  return rects;
}
function rectOf(sel) {
  const el = $(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width ? r : null;
}
function originFor(cid, ev) {
  if (!ev) return null;
  if (P(ME).hand.includes(cid)) return ['deal', 'turn', 'action', 'spypick'].includes(ev.t) ? rectOf('#deck') : null;
  const actor = ev.p || ev.by;
  if (actor && actor !== ME && ['bank', 'place', 'action', 'parley', 'discard'].includes(ev.t)) return rectOf(`[data-handof="${actor}"]`);
  return null;
}
// Is this spot hidden because its panel is scrolled? Flying cards are drawn
// above everything, so a card heading somewhere unseen must not fly.
function scrolledAway(el, r) {
  for (const sel of ['.rivals', '.board', '.hand']) {
    const box = el.closest(sel);
    if (!box) continue;
    const b = box.getBoundingClientRect();
    if (r.top < b.top - 6 || r.bottom > b.bottom + 6 || r.left < b.left - 6 || r.right > b.right + 6) return true;
  }
  return false;
}
function flip(before, ev) {
  let i = 0;
  for (const el of $$('#game [data-flip]')) {
    const cid = el.dataset.cid;
    const to = el.getBoundingClientRect();
    if (scrolledAway(el, to)) continue;
    let from = before.get(cid);
    if (!from) {
      from = originFor(cid, ev);
      if (!from) { el.animate([{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' }); continue; }
    } else if (Math.abs(from.left - to.left) < 2 && Math.abs(from.top - to.top) < 2 && Math.abs(from.width - to.width) < 2) {
      continue;
    }
    fly(el, from, to, Math.min(i++, 8) * 55);
  }
}
function fly(el, from, to, delay) {
  const ghost = el.cloneNode(true);
  ghost.removeAttribute('data-flip');
  ghost.classList.remove('sel', 'targetable');
  ghost.style.cssText += `;left:${to.left}px;top:${to.top}px;width:${to.width}px;--cw:${to.width}px;`;
  $('#fx').appendChild(ghost);
  el.style.visibility = 'hidden';
  const dx = from.left - to.left, dy = from.top - to.top, k = from.width / to.width;
  const lift = Math.min(40, Math.hypot(dx, dy) * 0.12);
  const anim = ghost.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(${k})` },
    { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - lift}px) scale(${(k + 1) / 2 * 1.06})`, offset: 0.55 },
    { transform: 'none' },
  ], { duration: 480, delay, easing: 'cubic-bezier(.3,.7,.25,1)', fill: 'backwards' });
  const done = () => { ghost.remove(); el.style.visibility = ''; };
  anim.onfinish = done;
  anim.oncancel = done;
}
// Face-down cards flying from one spot to another (a rival drawing cards).
function flyBacks(fromSel, toSel, n) {
  const a = rectOf(fromSel), b = rectOf(toSel);
  if (!a || !b) return;
  for (let i = 0; i < Math.min(n, 5); i++) {
    const tmp = document.createElement('div');
    tmp.innerHTML = backHTML();
    const g = tmp.firstChild;
    g.style.cssText = `left:${a.left}px;top:${a.top}px;width:${a.width}px;--cw:${a.width}px;`;
    $('#fx').appendChild(g);
    const anim = g.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${b.width / a.width})`, opacity: 0.7 },
    ], { duration: 430, delay: i * 90, easing: 'cubic-bezier(.3,.7,.25,1)', fill: 'both' });
    anim.onfinish = anim.oncancel = () => g.remove();
  }
}

// ------------------------------------------ telling the story of each event
function log(html, cls) {
  ui.log.push({ html, cls: cls || '' });
  if (ui.log.length > 300) ui.log.shift();
}
let bannerTimer = 0;
function banner(title, sub, hot) {
  const el = $('#banner');
  el.innerHTML = `<b>${esc(title)}</b><span>${sub}</span>`;
  el.classList.toggle('hot', !!hot);
  el.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.remove('show'), 1500);
}
const cname = (cid) => `<b>${esc(CAT[cid].name)}</b>`;
const list = (ids) => ids.map(nml).join(', ').replace(/, ([^,]*)$/, ' and $1');

// Returns how long to pause before showing the next event.
function onEvent(ev, after) {
  if (!ev) return 0;
  if (ev.reshuffled) log('The discard pile is shuffled into a fresh deck.');
  for (const f of ev.fell || []) log(`${Poss(f.p)} Fortress on ${esc(CH[f.chain].name)} falls and is stowed as coins.`);
  const p = ev.p || ev.by;
  const mine = p === ME;
  switch (ev.t) {
    case 'deal':
      log('The cards are dealt. First to three complete chains wins.');
      sfx.shuffle();
      for (const r of rivals()) after.push(() => flyBacks('#deck', `[data-handof="${r.id}"]`, 3));
      return 800;
    case 'turn':
      log(`${nm(p)} start${s3(p)} a turn and draw${s3(p)} ${plural(ev.drew, 'card')}.`, 'turnline');
      if (mine) { sfx.turn(); buzz(60); } else { sfx.card(); after.push(() => flyBacks('#deck', `[data-handof="${p}"]`, ev.drew)); }
      return 620;
    case 'bank':
      log(`${nm(p)} stow${s3(p)} ${cname(ev.card)} (${CAT[ev.card].value}) in ${poss(p)} hold.`);
      sfx.coin();
      return 520;
    case 'place':
      log(`${nm(p)} claim${s3(p)} ${cname(ev.card)} for ${esc(CH[ev.chain].name)}.`);
      sfx.card();
      return 560;
    case 'action': return onAction(ev, after);
    case 'pay':
      if (!ev.cards.length) log(`${nm(ev.from)} ${ev.from === ME ? 'have' : 'has'} nothing to pay ${nml(ev.to)}.`);
      else log(`${nm(ev.from)} pay${s3(ev.from)} ${nml(ev.to)} <b>${ev.amount}</b>${ev.amount < ev.owed ? `, all ${ev.from === ME ? 'you' : 'they'} had` : ''}.`);
      if (ev.cards.length) sfx.coin();
      return ev.cards.length ? 760 : 250;
    case 'parley':
      banner('Parley!', `${nm(ev.p)} block${s3(ev.p)} ${nml(ev.vs)}`, true);
      log(`${nm(ev.p)} call${s3(ev.p)} <b>Parley!</b> against ${nml(ev.vs)}.`);
      sfx.parley();
      buzz(120);
      return 1300;
    case 'blocked':
      log(`${Poss(ev.by)} ${cname(ev.card)} does nothing to ${nml(ev.p)}.`);
      return 300;
    case 'effect':
      if (ev.a === 'raid') { log(`${nm(ev.by)} raid${s3(ev.by)} ${cname(ev.cards[0])} from ${nml(ev.target)}.`); sfx.steal(); }
      if (ev.a === 'barter') { log(`${nm(ev.by)} barter${s3(ev.by)} with ${nml(ev.target)}: ${cname(ev.cards[1])} for ${cname(ev.cards[0])}.`); sfx.steal(); }
      if (ev.a === 'mutiny') { log(`${nm(ev.by)} seize${s3(ev.by)} <b>${esc(CH[ev.chain].name)}</b> from ${nml(ev.target)}!`); sfx.steal(); buzz(150); }
      if (ev.a === 'kraken') { log(`The Kraken sinks ${poss(ev.target)} ${ev.fort ? `Fortress on ${esc(CH[ev.chain].name)}` : cname(ev.cards[0])}.`); sfx.sink(); }
      return 820;
    case 'move':
      log(`${nm(p)} move${s3(p)} ${cname(ev.card)} to ${esc(CH[ev.chain].name)}.`);
      sfx.card();
      return 520;
    case 'spypick':
      log(`${nm(p)} keep${s3(p)} one card from the Spyglass.`);
      if (!mine) after.push(() => flyBacks('#deck', `[data-handof="${p}"]`, 1));
      sfx.card();
      return 480;
    case 'discard':
      log(`${nm(p)} discard${s3(p)} ${plural(ev.cards.length, 'card')}.`);
      sfx.card();
      return 520;
    case 'win':
      log(`<b>${nm(p)} ${mine ? 'hold' : 'holds'} three complete chains and ${mine ? 'rule' : 'rules'} the bay!</b>`, 'turnline');
      sfx.win();
      buzz([80, 60, 200]);
      after.push(confetti);
      return 0;
    default:
      return 0;
  }
}

function onAction(ev, after) {
  const p = ev.by;
  const mine = p === ME;
  const c = CAT[ev.card];
  const to = ev.targets ? list(ev.targets) : '';
  const hitsMe = ev.targets && ev.targets.includes(ME);
  switch (ev.a) {
    case 'fairwinds':
      log(`${nm(p)} catch${mine ? '' : 'es'} ${cname(ev.card)} and draw${s3(p)} ${plural(ev.drew, 'card')}.`);
      if (!mine) after.push(() => flyBacks('#deck', `[data-handof="${p}"]`, ev.drew));
      sfx.card();
      return 620;
    case 'secondwind':
      log(`${nm(p)} get${s3(p)} a ${cname(ev.card)}: 2 more plays.`);
      sfx.card();
      return 560;
    case 'salvage':
      log(`${nm(p)} salvage${s3(p)} ${cname(ev.took)} from the discard pile.`);
      if (!mine) after.push(() => flyBacks('#discard', `[data-handof="${p}"]`, 1));
      sfx.card();
      return 620;
    case 'spyglass':
      log(`${nm(p)} look${s3(p)} through the ${cname(ev.card)}.`);
      sfx.card();
      return 520;
    case 'fortress':
      banner('Fortress', `${nm(p)} fortif${mine ? 'y' : 'ies'} ${esc(CH[ev.chain].name)}`);
      log(`${nm(p)} build${s3(p)} a ${cname(ev.card)} on ${esc(CH[ev.chain].name)}.`);
      sfx.build();
      return 1100;
    case 'toll': case 'royaltoll':
      banner(c.name, `${nm(p)} charge${s3(p)} ${to} ${ev.amount} for ${esc(CH[ev.chain].name)}`, hitsMe);
      log(`${nm(p)} play${s3(p)} ${cname(ev.card)}: ${to} owe${ev.targets.length === 1 && ev.targets[0] !== ME ? 's' : ''} <b>${ev.amount}</b> for ${esc(CH[ev.chain].name)}.`);
      break;
    case 'tribute': case 'feast':
      banner(c.name, `${nm(p)} collect${s3(p)} ${ev.amount} from ${to}`, hitsMe);
      log(`${nm(p)} play${s3(p)} ${cname(ev.card)}: ${to} owe${ev.targets.length === 1 && ev.targets[0] !== ME ? 's' : ''} <b>${ev.amount}</b>.`);
      break;
    case 'raid':
      banner('Raid', `${nm(p)} go${mine ? '' : 'es'} after ${poss(ev.targets[0])} ${esc(CAT[ev.targetCard].name)}`, hitsMe);
      log(`${nm(p)} play${s3(p)} ${cname(ev.card)} on ${nml(ev.targets[0])}.`);
      break;
    case 'barter':
      banner('Barter', `${nm(p)} offer${s3(p)} ${nml(ev.targets[0])} a swap`, hitsMe);
      log(`${nm(p)} play${s3(p)} ${cname(ev.card)} on ${nml(ev.targets[0])}.`);
      break;
    case 'mutiny':
      banner('Mutiny', `${nm(p)} reach${mine ? '' : 'es'} for ${poss(ev.targets[0])} ${esc(CH[ev.chain].name)}`, true);
      log(`${nm(p)} play${s3(p)} ${cname(ev.card)} on ${poss(ev.targets[0])} ${esc(CH[ev.chain].name)}.`);
      break;
    case 'kraken':
      banner('Kraken', `${nm(p)} send${s3(p)} it after ${nml(ev.targets[0])}`, hitsMe);
      log(`${nm(p)} play${s3(p)} ${cname(ev.card)} on ${nml(ev.targets[0])}.`);
      break;
  }
  if (hitsMe) { sfx.alert(); buzz(90); } else sfx.card();
  return 1250;
}

function showEmote(from, i) {
  const el = from === ME ? $('#myBubble') : $(`[data-bubble="${from}"]`);
  if (!el || !EMOTES[i]) return;
  el.textContent = EMOTES[i];
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2600);
  if (V && G) ui.log.push({ html: `${nm(from)}: “${esc(EMOTES[i])}”`, cls: '' });
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3700);
}

function confetti() {
  if (reduceMotion) return;
  const cv = $('#confetti');
  const ctx = cv.getContext('2d');
  const W = (cv.width = innerWidth), H = (cv.height = innerHeight);
  const colors = ['#efcd7f', '#c9973f', '#e5593b', '#259a78', '#2a6cc2', '#f4ead2'];
  const bits = Array.from({ length: 150 }, () => ({
    x: Math.random() * W, y: -20 - Math.random() * H * 0.6, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4,
    r: 4 + Math.random() * 6, a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3, c: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  (function frame(now) {
    ctx.clearRect(0, 0, W, H);
    if (now - start > 5200) return;
    for (const b of bits) {
      b.x += b.vx; b.y += b.vy; b.a += b.va;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.a);
      ctx.fillStyle = b.c;
      ctx.fillRect(-b.r / 2, -b.r / 4, b.r, b.r / 2);
      ctx.restore();
    }
    requestAnimationFrame(frame);
  })(start);
}

// ----------------------------------------------------- overlays: zoom, modal
function openZoom(cid) {
  const c = CAT[cid];
  const me = G ? P(ME) : null;
  const onMyTable = me ? chainOf(me, cid) : null;
  let extra = '';
  if (c.kind === 'wild' && onMyTable && myTurn()) {
    const options = (c.chains === 'any' ? Object.keys(CH) : c.chains).filter((ch) => ch !== onMyTable);
    extra = `<div class="buttons" style="justify-content:center">${options.map((ch) => `<button class="btn" type="button" data-act="moveWild" data-id="${cid}" data-chain="${ch}"><i class="dot" style="background:${CH[ch].color}"></i>Move to ${esc(CH[ch].short)}</button>`).join('')}</div>`;
  }
  let owner = null;
  if (G) for (const p of G.players) if (chainOf(p, cid)) owner = p;
  const as = owner ? chainOf(owner, cid) : null;
  $('#zoom').innerHTML = `${cardHTML(cid, { as })}<p class="zoomnote">${esc(cardText(c))}${c.value ? ` Worth ${c.value} as payment.` : ''}</p>${extra}`;
  $('#zoom').hidden = false;
}

function openModal(html, locked) {
  const el = $('#modal');
  el.innerHTML = `<div class="modal-inner">${html}</div>`;
  el.dataset.locked = locked ? '1' : '';
  el.hidden = false;
}
const closeModal = () => { if (!$('#modal').dataset.locked) $('#modal').hidden = true; };

function rulesHTML() {
  const chains = Object.values(CH).map((ch) => `<tr><td><i class="swatch" style="background:${ch.color}"></i>${esc(ch.name)}</td><td>${ch.size}</td><td>${ch.tolls.join(' · ')}</td><td>${ch.value}</td></tr>`).join('');
  const seen = new Set();
  const actions = Object.values(CAT).filter((c) => c.kind === 'action' && !seen.has(c.action) && seen.add(c.action))
    .map((c) => `<div><b>${esc(c.name)}</b> <small>stow value ${c.value}</small><br>${esc(c.action === 'toll' ? 'Every rival pays your toll for one of the two chains on the card.' : c.text)}</div>`).join('');
  return `<div class="top"><h2>How to play</h2><button class="btn" type="button" data-act="closeModal">Close</button></div>
    <p><b>Goal.</b> Be the first to hold ${RULES.chainsToWin} complete island chains, each a different colour.</p>
    <h3>On your turn</h3>
    <ol>
      <li>You draw 2 cards (5 if your hand was empty).</li>
      <li>Play up to 3 cards from your hand. Each of these is one play:
        <ul><li>claim an island by putting it on the table,</li><li>stow a coin or action card in your hold as money,</li><li>play an action card for its effect.</li></ul></li>
      <li>End your turn. If you hold more than ${RULES.handLimit} cards, discard down to ${RULES.handLimit}.</li>
    </ol>
    <h3>Paying</h3>
    <p>When you owe a toll or tribute you pay from your hold and from the islands on your table, never from your hand. No change is given. If you cannot cover it, you hand over everything you have. Islands you pay with go straight onto the other captain's table.</p>
    <h3>Parley!</h3>
    <p>When a rival plays a card against you, you may answer with Parley! and it does nothing to you. They may answer back with their own Parley!, and so on. Playing Parley! never uses up one of your 3 plays.</p>
    <h3>Chains and tolls</h3>
    <p>The toll grows with every island you hold in a chain. A Fortress adds ${RULES.fortBonus} to a complete chain and protects it from Mutiny. If a fortified chain is broken up, the Fortress drops into your hold as coins.</p>
    <div class="tablewrap"><table class="chaintable"><thead><tr><th>Chain</th><th>Islands</th><th>Toll for 1 · 2 · 3 · 4</th><th>Value each</th></tr></thead><tbody>${chains}</tbody></table></div>
    <p>Uncharted Isles count as either of two chains, and Drifting Isles as any chain. On your turn you may move them between chains for free: tap one on your table.</p>
    <h3>Action cards</h3>
    <div class="cardref">${actions}</div>`;
}

function logHTML() {
  return `<div class="top"><h2>Ship's log</h2><button class="btn" type="button" data-act="closeModal">Close</button></div>
    <ol class="logbox">${ui.log.map((l) => `<li class="${l.cls}">${l.html}</li>`).join('') || '<li>Nothing has happened yet.</li>'}</ol>`;
}

// --------------------------------------------------------------- input
const actions = {
  modeJoin() { ui.joinMode = true; renderLanding(''); $('#code').focus(); },
  modeCreate() { ui.joinMode = false; urlRoom = ''; history.replaceState(null, '', location.pathname); renderLanding(''); },
  rejoin() { const saved = store.get('db.session'); if (saved) { session = saved; send({ t: 'join', room: saved.room, secret: saved.secret, name: saved.name }); } },
  reload() { location.reload(); },
  rules() { openModal(rulesHTML()); },
  log() { openModal(logHTML()); const box = $('.modal-inner'); box.scrollTop = box.scrollHeight; },
  closeModal,
  copy(btn) {
    const input = $('#inviteLink');
    const ok = () => { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy link'; }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(input.value).then(ok, () => { input.select(); });
    else input.select();
  },
  leave() { send({ t: 'leave' }); session = null; store.del('db.session'); V = G = null; history.replaceState(null, '', location.pathname); show('landing'); renderLanding(''); },
  start() { send({ t: 'start' }); },
  toLobby() { send({ t: 'toLobby' }); },
  hideOver() { ui.overHidden = true; $('#over').hidden = true; },
  addBot() { send({ t: 'addBot' }); },
  kick(btn) { send({ t: 'kick', id: btn.dataset.id }); },
  auto(btn) { send({ t: 'auto', id: btn.dataset.id, on: !!btn.dataset.on }); },
  sound(btn) {
    audio.on = !audio.on;
    store.set('db.sound', audio.on);
    btn.textContent = audio.on ? 'Sound on' : 'Sound off';
    wake();
  },
  say() {
    const pop = $('#sayPop');
    pop.innerHTML = EMOTES.map((e, i) => `<button class="chip" type="button" data-act="emote" data-i="${i}">${esc(e)}</button>`).join('');
    pop.hidden = !pop.hidden;
  },
  emote(btn) { send({ t: 'emote', i: Number(btn.dataset.i) }); $('#sayPop').hidden = true; },
  opt(btn) { const o = ui.opts[Number(btn.dataset.i)]; if (o && o.run && !o.off) o.run(); },
  cancel() { ui.target = null; renderTray(); highlight(); },
  end() {
    const me = P(ME);
    if (me.hand.length > RULES.handLimit) { ui.discarding = true; ui.discSel.clear(); ui.sel = null; renderHand(); renderTray(); renderSheet(); } else act({ type: 'endTurn', discard: [] });
  },
  pickDiscard(el) {
    const id = el.dataset.cid;
    const over = P(ME).hand.length - RULES.handLimit;
    if (ui.discSel.has(id)) ui.discSel.delete(id); else if (ui.discSel.size < over) ui.discSel.add(id);
    renderSheet();
  },
  cancelDiscard() { ui.discarding = false; renderSheet(); },
  confirmDiscard() { ui.discarding = false; act({ type: 'endTurn', discard: [...ui.discSel] }); },
  pick(el) {
    const id = el.dataset.cid;
    if (ui.paySel.has(id)) ui.paySel.delete(id); else ui.paySel.add(id);
    renderSheet();
  },
  pay() { act({ type: 'pay', cards: [...ui.paySel] }); },
  accept() { act({ type: 'respond' }); },
  parley() { const id = P(ME).hand.find((c) => CAT[c].action === 'parley'); if (id) act({ type: 'respond', parley: id }); },
  counter(btn) {
    const parley = btn.dataset.parley ? P(ME).hand.find((c) => CAT[c].action === 'parley') : undefined;
    act({ type: 'counter', target: btn.dataset.id, parley });
  },
  spy(el) { act({ type: 'spyglass', card: el.dataset.cid }); },
  moveWild(btn) { act({ type: 'move', card: btn.dataset.id, chain: btn.dataset.chain }); },
};

document.addEventListener('click', (e) => {
  wake();
  const actEl = e.target.closest('[data-act]');
  if (actEl && !actEl.disabled) {
    if (actEl.dataset.act !== 'say' && actEl.dataset.act !== 'emote') $('#sayPop').hidden = true;
    actions[actEl.dataset.act](actEl);
    return;
  }
  if (!$('#sayPop').hidden) $('#sayPop').hidden = true;
  if (!$('#modal').hidden) { if (e.target === $('#modal')) closeModal(); return; }
  if (!$('#zoom').hidden) { $('#zoom').hidden = true; return; }
  if (!G) return;

  const t = ui.target;
  if (t) {
    const el = e.target.closest('.targetable');
    if (!el) return;
    if (t.kind === 'player') return t.pick(el.dataset.pid);
    if (t.kind === 'group') return t.pick({ target: el.dataset.owner, chain: el.dataset.chain });
    if (el.classList.contains('fortcard')) { const g = el.closest('.group'); return t.pick({ target: g.dataset.owner, chain: g.dataset.chain, fort: true }); }
    const owner = el.closest('.rival');
    return t.pick({ target: owner ? owner.dataset.pid : ME, targetCard: el.dataset.cid });
  }

  const card = e.target.closest('.card[data-cid]');
  if (!card) return;
  if (card.closest('#hand') && myTurn()) {
    ui.sel = ui.sel === card.dataset.cid ? null : card.dataset.cid;
    $$('#hand .card').forEach((el) => el.classList.toggle('sel', el.dataset.cid === ui.sel));
    renderTray();
    return;
  }
  if (card.closest('.sheet') || card.closest('#fx')) return;
  openZoom(card.dataset.cid);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#zoom').hidden) $('#zoom').hidden = true;
  else if (!$('#modal').hidden) closeModal();
  else if (ui.target) actions.cancel();
  else if (ui.sel) { ui.sel = null; renderHand(); renderTray(); }
});

$('#enter').addEventListener('submit', submitLanding);
$('#code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); });

// Free hosting puts quiet servers to sleep; a small ping while a table is
// open keeps the game awake.
setInterval(() => { if (session) fetch('/health').catch(() => {}); }, 4 * 60 * 1000);

// --------------------------------------------------------------------- boot
drawSea();
$('#btnSound').textContent = audio.on ? 'Sound on' : 'Sound off';
const saved = store.get('db.session');
if (saved && urlRoom && saved.room === urlRoom) session = saved; // refreshing the page puts you back in your seat
renderLanding();
connect();
})();
