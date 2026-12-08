'use strict';
// Stress test: plays thousands of games with a mix of bot players and
// players who try random (often illegal) moves. After every single move it
// checks that no card was lost or duplicated and that the game can go on.
// Run with: npm test

const { CATALOG, ALL_IDS, CHAINS } = require('../game/cards');
const E = require('../game/engine');
const bot = require('../game/bot');

function rngFrom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function checkCards(g, where) {
  const seen = new Map();
  const add = (id, zone) => {
    if (seen.has(id)) throw new Error(`${where}: card ${id} is in two places (${seen.get(id)} and ${zone})`);
    seen.set(id, zone);
  };
  g.deck.forEach((id) => add(id, 'deck'));
  g.discard.forEach((id) => add(id, 'discard'));
  if (g.pending && g.pending.kind === 'spyglass') g.pending.cards.forEach((id) => add(id, 'spyglass'));
  for (const p of Object.values(g.players)) {
    p.hand.forEach((id) => add(id, 'hand ' + p.id));
    p.hold.forEach((id) => {
      add(id, 'hold ' + p.id);
      if (['island', 'wild'].includes(CATALOG[id].kind)) throw new Error(`${where}: island in a hold`);
    });
    for (const [ch, list] of Object.entries(p.table)) {
      if (!list.length) throw new Error(`${where}: empty chain left on table`);
      for (const id of list) {
        add(id, 'table ' + p.id);
        const c = CATALOG[id];
        const fits = c.kind === 'island' ? c.chain === ch : c.kind === 'wild' && (c.chains === 'any' || c.chains.includes(ch));
        if (!fits) throw new Error(`${where}: ${c.name} is in the wrong chain (${ch})`);
      }
    }
    for (const [ch, list] of Object.entries(p.forts)) {
      list.forEach((id) => add(id, 'fort ' + p.id));
      if (list.length > E.completeCount(p, ch)) throw new Error(`${where}: Fortress on an incomplete chain`);
    }
  }
  if (seen.size !== ALL_IDS.length) throw new Error(`${where}: ${seen.size} cards accounted for, expected ${ALL_IDS.length}`);
}

function checkView(g) {
  for (const id of g.order) {
    const v = g.view(id);
    for (const p of v.players) {
      if (p.id !== id && p.hand !== null) throw new Error('view leaks a rival hand');
    }
    if (v.pending && v.pending.kind === 'spyglass' && v.pending.by !== id && v.pending.cards) throw new Error('view leaks spyglass cards');
    JSON.stringify(v);
  }
}

// A random, possibly illegal, intent for whoever the game is waiting on.
function randomIntent(g, pid, r) {
  const me = g.players[pid];
  const pick = (a) => a[Math.floor(r() * a.length)];
  const rivals = g.order.filter((id) => id !== pid);
  const chains = Object.keys(CHAINS);
  const pd = g.pending;
  if (pd && pd.kind === 'spyglass') return { type: 'spyglass', card: pick(pd.cards) };
  if (pd && pd.kind === 'action') {
    const parley = me.hand.find((id) => CATALOG[id].action === 'parley');
    const mine = pd.targets[pid];
    if (mine && mine.stage === 'respond') {
      if (parley && r() < 0.6) return { type: 'respond', parley };
      if (E.PAY_ACTIONS.has(pd.a)) {
        const all = E.payables(me).map((x) => x.id);
        return { type: 'pay', cards: r() < 0.5 ? all : all.filter(() => r() < 0.5) };
      }
      return { type: 'respond' };
    }
    const target = Object.keys(pd.targets).find((id) => pd.targets[id].stage === 'counter');
    return parley && r() < 0.6 ? { type: 'counter', target, parley } : { type: 'counter', target };
  }
  const roll = r();
  if (roll < 0.12 || !me.hand.length) {
    const excess = Math.max(0, me.hand.length - E.HAND_LIMIT);
    return { type: 'endTurn', discard: me.hand.slice().sort(() => r() - 0.5).slice(0, excess) };
  }
  if (roll < 0.2) {
    const wilds = Object.values(me.table).flat().filter((id) => CATALOG[id].kind === 'wild');
    if (wilds.length) return { type: 'move', card: pick(wilds), chain: pick(chains) };
  }
  const cid = pick(me.hand);
  const c = CATALOG[cid];
  if (c.kind === 'coin') return { type: 'play', card: cid, as: 'bank' };
  if (c.kind === 'island') return { type: 'play', card: cid, as: 'island' };
  if (c.kind === 'wild') return { type: 'play', card: cid, as: 'island', chain: c.chains === 'any' ? pick(chains) : pick(c.chains) };
  if (r() < 0.25) return { type: 'play', card: cid, as: 'bank' };
  const target = pick(rivals);
  const t = g.players[target];
  const theirs = Object.values(t.table).flat();
  const mine = Object.values(me.table).flat();
  return {
    type: 'play', card: cid, as: 'action', target,
    chain: pick(c.chains || (r() < 0.5 ? Object.keys(t.table) : Object.keys(me.table)).concat(chains.slice(0, 1))),
    targetCard: pick(theirs), myCard: pick(mine), fort: r() < 0.5,
  };
}

function playGame(seed, nPlayers, randomSeats) {
  const r = rngFrom(seed);
  const ids = Array.from({ length: nPlayers }, (_, i) => 'p' + i);
  const g = new E.Game(ids, r);
  const stats = { events: 0, turns: 0, kinds: {} };
  g.onEvent = (ev) => {
    stats.events++;
    stats.kinds[ev.t + (ev.a ? ':' + ev.a : '')] = 1;
    if (ev.t === 'turn') stats.turns++;
  };
  g.begin();
  checkCards(g, 'after deal');
  let steps = 0;
  while (!g.winner) {
    if (++steps > 20000) return { ...stats, stuck: true };
    const waiting = g.waitingOn();
    if (!waiting.length) throw new Error('nobody to wait on but no winner');
    const pid = waiting[Math.floor(r() * waiting.length)];
    const isRandom = randomSeats.includes(pid);
    let done = false;
    for (let tries = 0; tries < 6 && !done; tries++) {
      const intent = isRandom ? randomIntent(g, pid, r) : bot.decide(g, pid);
      try {
        g.act(pid, intent);
        done = true;
      } catch (e) {
        if (!(e instanceof E.RuleError)) throw e;
        if (!isRandom) throw new Error(`bot made an illegal move: ${e.message} ${JSON.stringify(intent)}`);
      }
    }
    if (!done) g.act(pid, bot.fallback(g, pid));
    checkCards(g, `seed ${seed} step ${steps}`);
    if (steps % 25 === 0) checkView(g);
  }
  if (E.completedChains(g.players[g.winner]).length < E.CHAINS_TO_WIN) throw new Error('winner without three chains');
  return stats;
}

const GAMES = Number(process.argv[2]) || 3000;
let turns = 0, stuck = 0, longest = 0;
const kinds = {};
const started = Date.now();
for (let i = 0; i < GAMES; i++) {
  const n = 2 + (i % 4);
  const mode = i % 3; // all bots / one random seat / all random
  const randomSeats = mode === 0 ? [] : mode === 1 ? ['p0'] : Array.from({ length: n }, (_, k) => 'p' + k);
  const s = playGame(1000 + i, n, randomSeats);
  if (s.stuck) { stuck++; if (mode === 0) { console.error('a bot-only game never finished, seed', 1000 + i); process.exit(1); } continue; }
  turns += s.turns;
  longest = Math.max(longest, s.turns);
  Object.assign(kinds, s.kinds);
}
const perBot = [2, 3, 4, 5].map((n) => {
  let t = 0, c = 0;
  for (let i = 0; i < 200; i++) { const s = playGame(90000 + i * 7 + n, n, []); if (s.stuck) { console.error('a bot-only game never finished'); process.exit(1); } t += s.turns; c++; }
  return `${n} players: ${(t / c / n).toFixed(1)} turns each`;
});
console.log(`${GAMES} games finished in ${Date.now() - started} ms`);
console.log(`cards in deck: ${ALL_IDS.length}`);
console.log(`average turns per game: ${(turns / (GAMES - stuck)).toFixed(1)}, longest: ${longest}, games abandoned (only ones with random players can stall): ${stuck}`);
console.log('bot-only game length ->', perBot.join(' | '));
console.log('event kinds seen:', Object.keys(kinds).sort().join(', '));
console.log('OK');
