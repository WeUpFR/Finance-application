'use strict';
// The rules of Doubloon Bay. This file knows nothing about networking: the
// server feeds it "intents" (what a player wants to do) and it either changes
// the game or throws a RuleError explaining why the move is not allowed.

const { CHAINS, CATALOG, ALL_IDS } = require('./cards');

const HAND_LIMIT = 7;
const PLAYS_PER_TURN = 3;
const CHAINS_TO_WIN = 3;
const FORT_BONUS = 3;
const OPENING_HAND = 5;
const PAY_ACTIONS = new Set(['toll', 'royaltoll', 'tribute', 'feast']);

class RuleError extends Error {}
const fail = (msg) => { throw new RuleError(msg); };

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------------------
// Table helpers. A player's islands live in `table[chain]`, an ordered list.
// The first `size` cards of that list form the first group, the next `size`
// the second, and so on. Only a full group is "complete"; cards in the
// unfinished tail are "loose" and can be raided, bartered or sunk.
// ---------------------------------------------------------------------------
const cardsIn = (p, chain) => p.table[chain] || [];
const fortsOn = (p, chain) => p.forts[chain] || [];
const completeCount = (p, chain) => Math.floor(cardsIn(p, chain).length / CHAINS[chain].size);
const completedChains = (p) => Object.keys(p.table).filter((ch) => completeCount(p, ch) > 0);

function tollOf(p, chain) {
  const def = CHAINS[chain];
  const n = cardsIn(p, chain).length;
  if (!def || !n) return 0;
  let amount = def.tolls[Math.min(n, def.size) - 1];
  if (n >= def.size && fortsOn(p, chain).length) amount += FORT_BONUS;
  return amount;
}

function chainOfCard(p, cid) {
  for (const ch of Object.keys(p.table)) if (p.table[ch].includes(cid)) return ch;
  return null;
}

function isLoose(p, cid) {
  const ch = chainOfCard(p, cid);
  if (!ch) return false;
  return p.table[ch].indexOf(cid) >= completeCount(p, ch) * CHAINS[ch].size;
}

// Everything a player could hand over as payment: [{ id, value }].
function payables(p) {
  const out = p.hold.map((id) => ({ id, value: CATALOG[id].value }));
  for (const ch of Object.keys(p.table)) {
    for (const id of p.table[ch]) if (CATALOG[id].value > 0) out.push({ id, value: CATALOG[id].value });
  }
  return out;
}
const wealth = (p) => payables(p).reduce((sum, x) => sum + x.value, 0);

// Which chain should an island join when it lands on `p`'s table?
function bestChainFor(p, card, current) {
  if (card.kind === 'island') return card.chain;
  const options = card.chains === 'any' ? Object.keys(CHAINS) : card.chains;
  let best = options[0];
  let bestScore = 0;
  for (const ch of options) {
    const size = CHAINS[ch].size;
    const score = (cardsIn(p, ch).length % size) / size; // progress of the open group
    if (score > bestScore) { best = ch; bestScore = score; }
  }
  if (bestScore === 0 && current && options.includes(current)) return current;
  return best;
}

class Game {
  constructor(playerIds, rng = Math.random) {
    this.rng = rng;
    this.order = playerIds.slice();
    this.players = {};
    for (const id of this.order) this.players[id] = { id, hand: [], hold: [], table: {}, forts: {} };
    this.deck = shuffle(ALL_IDS.slice(), rng);
    this.discard = [];
    this.turn = Math.floor(rng() * this.order.length);
    this.playsLeft = 0;
    this.playsMade = 0;
    this.pending = null; // a card waiting on someone's answer
    this.winner = null;
    this.onEvent = () => {}; // the server listens here to tell the browsers what happened
  }

  get current() { return this.order[this.turn]; }
  emit(ev) {
    if (this.reshuffled) { ev.reshuffled = true; this.reshuffled = false; }
    this.onEvent(ev);
  }

  begin() {
    for (const id of this.order) this.drawCards(id, OPENING_HAND);
    this.emit({ t: 'deal' });
    this.startTurn();
  }

  drawCards(pid, n) {
    const p = this.players[pid];
    const got = [];
    for (let i = 0; i < n; i++) {
      const c = this.takeTop();
      if (!c) break;
      p.hand.push(c);
      got.push(c);
    }
    return got;
  }

  // Top card of the deck, reshuffling the discard pile into a new deck if needed.
  takeTop() {
    if (!this.deck.length) {
      if (!this.discard.length) return null;
      this.deck = shuffle(this.discard, this.rng);
      this.discard = [];
      this.reshuffled = true;
    }
    return this.deck.pop();
  }

  startTurn() {
    const p = this.players[this.current];
    this.playsLeft = PLAYS_PER_TURN;
    this.playsMade = 0;
    const got = this.drawCards(p.id, p.hand.length === 0 ? OPENING_HAND : 2);
    this.emit({ t: 'turn', p: p.id, drew: got.length });
  }

  // Who the game is waiting on right now.
  waitingOn() {
    if (this.winner) return [];
    const pd = this.pending;
    if (!pd) return [this.current];
    if (pd.kind === 'spyglass') return [pd.by];
    const out = new Set();
    for (const [id, t] of Object.entries(pd.targets)) {
      if (t.stage === 'respond') out.add(id);
      else if (t.stage === 'counter') out.add(pd.by);
    }
    return [...out];
  }

  // ------------------------------------------------------------------ intents
  act(pid, intent) {
    if (this.winner) fail('The game is over.');
    const p = this.players[pid];
    if (!p) fail('You are not in this game.');
    if (!intent || typeof intent !== 'object') fail('Unknown move.');
    switch (intent.type) {
      case 'play': return this.play(p, intent);
      case 'move': return this.moveWild(p, intent);
      case 'respond': return this.respond(p, intent);
      case 'pay': return this.pay(p, intent);
      case 'counter': return this.counter(p, intent);
      case 'spyglass': return this.spyPick(p, intent);
      case 'endTurn': return this.endTurn(p, intent);
      default: return fail('Unknown move.');
    }
  }

  requireTurn(p) {
    if (this.pending) fail('Wait for the card in play to be settled.');
    if (this.current !== p.id) fail('It is not your turn.');
  }

  rival(p, id) {
    const t = this.players[id];
    if (!t || t.id === p.id) fail('Choose a rival.');
    return t;
  }

  play(p, it) {
    this.requireTurn(p);
    if (this.playsLeft <= 0) fail('You have no plays left this turn.');
    const cid = it.card;
    if (!p.hand.includes(cid)) fail('That card is not in your hand.');
    const c = CATALOG[cid];

    if (it.as === 'bank') {
      if (c.kind === 'island' || c.kind === 'wild') fail('Islands cannot be stowed in your hold.');
      this.spend(p, cid, null);
      p.hold.push(cid);
      this.emit({ t: 'bank', p: p.id, card: cid });
      return;
    }

    if (it.as === 'island') {
      if (c.kind !== 'island' && c.kind !== 'wild') fail('That card is not an island.');
      let chain = c.chain;
      if (c.kind === 'wild') {
        chain = it.chain;
        const ok = CHAINS[chain] && (c.chains === 'any' || c.chains.includes(chain));
        if (!ok) fail('Choose which chain this island joins.');
      }
      this.spend(p, cid, null);
      this.place(p, cid, chain);
      this.emit({ t: 'place', p: p.id, card: cid, chain });
      this.checkWin();
      return;
    }

    if (it.as !== 'action' || c.kind !== 'action') fail('That card cannot be played that way.');
    this.playAction(p, c, it);
  }

  // Remove a card from hand and use up one play. `to` is where it goes.
  spend(p, cid, to) {
    p.hand.splice(p.hand.indexOf(cid), 1);
    if (to) to.push(cid);
    this.playsLeft--;
    this.playsMade++;
  }

  place(p, cid, chain) {
    (p.table[chain] = p.table[chain] || []).push(cid);
  }

  playAction(p, c, it) {
    const cid = c.id;
    const rivals = this.order.filter((id) => id !== p.id);
    const base = { by: p.id, card: cid, a: c.action };

    switch (c.action) {
      case 'fairwinds': {
        this.spend(p, cid, this.discard);
        const got = this.drawCards(p.id, 2);
        this.emit({ t: 'action', ...base, drew: got.length });
        return;
      }
      case 'secondwind': {
        this.spend(p, cid, this.discard);
        this.playsLeft += 2;
        this.emit({ t: 'action', ...base });
        return;
      }
      case 'salvage': {
        if (!this.discard.length) fail('The discard pile is empty.');
        const took = this.discard.pop();
        this.spend(p, cid, this.discard);
        p.hand.push(took);
        this.emit({ t: 'action', ...base, took });
        return;
      }
      case 'spyglass': {
        if (this.deck.length + this.discard.length === 0) fail('There are no cards left to look at.');
        this.spend(p, cid, this.discard);
        const seen = [];
        for (let i = 0; i < 3; i++) { const top = this.takeTop(); if (top) seen.push(top); }
        this.pending = { kind: 'spyglass', by: p.id, cards: seen };
        this.emit({ t: 'action', ...base });
        return;
      }
      case 'fortress': {
        const chain = it.chain;
        if (!CHAINS[chain] || completeCount(p, chain) <= fortsOn(p, chain).length) {
          fail('A Fortress needs a complete chain that does not have one yet.');
        }
        this.spend(p, cid, null);
        (p.forts[chain] = p.forts[chain] || []).push(cid);
        this.emit({ t: 'action', ...base, chain });
        return;
      }
      case 'toll': {
        const chain = it.chain;
        if (!c.chains.includes(chain)) fail('This Toll card does not cover that chain.');
        const amount = tollOf(p, chain);
        if (!amount) fail('You hold no islands in that chain.');
        this.spend(p, cid, this.discard);
        return this.startAction({ ...base, chain, amount }, rivals);
      }
      case 'royaltoll': {
        const chain = it.chain;
        const amount = CHAINS[chain] ? tollOf(p, chain) : 0;
        if (!amount) fail('Choose a chain you hold islands in.');
        const t = this.rival(p, it.target);
        this.spend(p, cid, this.discard);
        return this.startAction({ ...base, chain, amount }, [t.id]);
      }
      case 'tribute': {
        const t = this.rival(p, it.target);
        this.spend(p, cid, this.discard);
        return this.startAction({ ...base, amount: 4 }, [t.id]);
      }
      case 'feast': {
        this.spend(p, cid, this.discard);
        return this.startAction({ ...base, amount: 2 }, rivals);
      }
      case 'raid': {
        const t = this.rival(p, it.target);
        if (!isLoose(t, it.targetCard)) fail('You can only raid an island that is not in a complete chain.');
        this.spend(p, cid, this.discard);
        return this.startAction({ ...base, targetCard: it.targetCard }, [t.id]);
      }
      case 'barter': {
        const t = this.rival(p, it.target);
        if (!isLoose(t, it.targetCard)) fail('You can only take an island that is not in a complete chain.');
        if (!isLoose(p, it.myCard)) fail('You can only offer an island that is not in a complete chain.');
        this.spend(p, cid, this.discard);
        return this.startAction({ ...base, targetCard: it.targetCard, myCard: it.myCard }, [t.id]);
      }
      case 'mutiny': {
        const t = this.rival(p, it.target);
        const chain = it.chain;
        if (!CHAINS[chain] || completeCount(t, chain) <= fortsOn(t, chain).length) {
          fail('Mutiny needs a complete chain with no Fortress on it.');
        }
        this.spend(p, cid, this.discard);
        return this.startAction({ ...base, chain }, [t.id]);
      }
      case 'kraken': {
        const t = this.rival(p, it.target);
        if (it.fort) {
          if (!CHAINS[it.chain] || !fortsOn(t, it.chain).length) fail('There is no Fortress there to sink.');
          this.spend(p, cid, this.discard);
          return this.startAction({ ...base, chain: it.chain, fort: true }, [t.id]);
        }
        if (!isLoose(t, it.targetCard)) fail('The Kraken can only sink an island that is not in a complete chain.');
        this.spend(p, cid, this.discard);
        return this.startAction({ ...base, targetCard: it.targetCard }, [t.id]);
      }
      case 'parley':
        return fail('Parley! is played in reply to a card a rival plays against you.');
      default:
        return fail('That card cannot be played.');
    }
  }

  // A card that needs answers from one or more rivals.
  startAction(info, targetIds) {
    this.pending = { kind: 'action', ...info, targets: {} };
    for (const id of targetIds) this.pending.targets[id] = { stage: 'respond' };
    // marked before anyone is told, so nobody is shown a question that is about to answer itself
    for (const id of targetIds) if (this.noChoice(id)) this.pending.targets[id].stage = 'auto';
    this.emit({ t: 'action', ...info, targets: targetIds });
    for (const id of targetIds) this.autoSettle(id);
    this.finishIfDone();
  }

  hasParley(p) { return p.hand.some((id) => CATALOG[id].action === 'parley'); }

  // True when the target has no real choice: they owe money, hold no Parley!,
  // and cannot cover the bill (so everything they have goes).
  noChoice(tid) {
    const pd = this.pending;
    if (!pd || pd.kind !== 'action' || !PAY_ACTIONS.has(pd.a)) return false;
    const p = this.players[tid];
    if (this.hasParley(p)) return false;
    return payables(p).reduce((s, x) => s + x.value, 0) <= pd.amount;
  }

  // Pays for a target marked 'auto', without asking them.
  autoSettle(tid) {
    const pd = this.pending;
    const t = pd && pd.kind === 'action' ? pd.targets[tid] : null;
    if (!t || t.stage !== 'auto') return;
    const p = this.players[tid];
    t.stage = 'done';
    this.transfer(p, this.players[pd.by], payables(p).map((x) => x.id));
  }

  pendingTarget(p) {
    const pd = this.pending;
    if (!pd || pd.kind !== 'action') fail('There is nothing to answer right now.');
    const t = pd.targets[p.id];
    if (!t || t.stage !== 'respond') fail('The game is not waiting on you.');
    return { pd, t };
  }

  spendParley(p, cid) {
    if (!p.hand.includes(cid) || CATALOG[cid].action !== 'parley') fail('You need a Parley! card for that.');
    p.hand.splice(p.hand.indexOf(cid), 1);
    this.discard.push(cid);
  }

  respond(p, it) {
    const { pd, t } = this.pendingTarget(p);
    if (it.parley) {
      this.spendParley(p, it.parley);
      t.stage = 'counter';
      this.emit({ t: 'parley', p: p.id, vs: pd.by, card: it.parley });
      return;
    }
    if (PAY_ACTIONS.has(pd.a)) fail('Choose the cards you will pay with.');
    t.stage = 'done';
    this.applyEffect(pd, p);
    this.finishIfDone();
  }

  // The player who played the card answers a rival's Parley!.
  counter(p, it) {
    const pd = this.pending;
    if (!pd || pd.kind !== 'action' || pd.by !== p.id) fail('There is nothing to answer right now.');
    const t = pd.targets[it.target];
    if (!t || t.stage !== 'counter') fail('That rival has not played Parley!.');
    if (it.parley) {
      this.spendParley(p, it.parley);
      t.stage = 'respond';
      if (this.noChoice(it.target)) t.stage = 'auto';
      this.emit({ t: 'parley', p: p.id, vs: it.target, card: it.parley, counter: true });
      this.autoSettle(it.target);
    } else {
      t.stage = 'done';
      this.emit({ t: 'blocked', p: it.target, by: p.id, card: pd.card });
    }
    this.finishIfDone();
  }

  pay(p, it) {
    const { pd, t } = this.pendingTarget(p);
    if (!PAY_ACTIONS.has(pd.a)) fail('This card does not ask for payment.');
    const chosen = [...new Set(Array.isArray(it.cards) ? it.cards : [])];
    const all = payables(p);
    const byId = new Map(all.map((x) => [x.id, x.value]));
    let sum = 0;
    for (const id of chosen) {
      if (!byId.has(id)) fail('You cannot pay with that card.');
      sum += byId.get(id);
    }
    if (sum < pd.amount && chosen.length < all.length) {
      fail(`You owe ${pd.amount}. Choose more cards, or everything you have.`);
    }
    t.stage = 'done';
    this.transfer(p, this.players[pd.by], chosen);
    this.finishIfDone();
  }

  // Move payment cards from one player to another.
  transfer(from, to, ids) {
    for (const id of ids) {
      const h = from.hold.indexOf(id);
      if (h >= 0) {
        from.hold.splice(h, 1);
        to.hold.push(id);
      } else {
        const ch = chainOfCard(from, id);
        from.table[ch].splice(from.table[ch].indexOf(id), 1);
        this.place(to, id, bestChainFor(to, CATALOG[id], ch));
      }
    }
    const fell = [...this.tidy(from), ...this.tidy(to)];
    const amount = ids.reduce((s, id) => s + CATALOG[id].value, 0);
    this.emit({ t: 'pay', from: from.id, to: to.id, cards: ids, amount, owed: this.pending ? this.pending.amount : amount, fell });
    this.checkWin();
  }

  // Keep a table consistent after cards leave it: drop empty chains, and move
  // any Fortress whose chain is no longer complete into the owner's hold.
  tidy(p) {
    const fell = [];
    for (const ch of Object.keys(p.table)) if (!p.table[ch].length) delete p.table[ch];
    for (const ch of Object.keys(p.forts)) {
      while (p.forts[ch].length > completeCount(p, ch)) {
        const f = p.forts[ch].pop();
        p.hold.push(f);
        fell.push({ p: p.id, chain: ch, card: f });
      }
      if (!p.forts[ch].length) delete p.forts[ch];
    }
    return fell;
  }

  applyEffect(pd, target) {
    const actor = this.players[pd.by];
    const ev = { t: 'effect', a: pd.a, by: actor.id, target: target.id, card: pd.card };
    const take = (owner, cid) => {
      const ch = chainOfCard(owner, cid);
      owner.table[ch].splice(owner.table[ch].indexOf(cid), 1);
      return ch;
    };

    if (pd.a === 'raid') {
      const from = take(target, pd.targetCard);
      this.place(actor, pd.targetCard, bestChainFor(actor, CATALOG[pd.targetCard], from));
      ev.cards = [pd.targetCard];
    } else if (pd.a === 'barter') {
      const theirs = take(target, pd.targetCard);
      const mine = take(actor, pd.myCard);
      this.place(actor, pd.targetCard, bestChainFor(actor, CATALOG[pd.targetCard], theirs));
      this.place(target, pd.myCard, bestChainFor(target, CATALOG[pd.myCard], mine));
      ev.cards = [pd.targetCard, pd.myCard];
    } else if (pd.a === 'mutiny') {
      const size = CHAINS[pd.chain].size;
      const idx = completeCount(target, pd.chain) - 1; // the last complete group has no Fortress
      const group = target.table[pd.chain].splice(idx * size, size);
      for (const cid of group) this.place(actor, cid, pd.chain);
      ev.cards = group;
      ev.chain = pd.chain;
    } else if (pd.a === 'kraken') {
      if (pd.fort) {
        const f = target.forts[pd.chain].pop();
        this.discard.push(f);
        ev.cards = [f];
        ev.chain = pd.chain;
        ev.fort = true;
      } else {
        take(target, pd.targetCard);
        this.discard.push(pd.targetCard);
        ev.cards = [pd.targetCard];
      }
    }
    ev.fell = [...this.tidy(target), ...this.tidy(actor)];
    this.emit(ev);
    this.checkWin();
  }

  finishIfDone() {
    const pd = this.pending;
    if (!pd || pd.kind !== 'action') return;
    if (Object.values(pd.targets).every((t) => t.stage === 'done')) {
      this.pending = null;
      this.emit({ t: 'settled' });
    }
  }

  // Free move on your own turn: slide an Uncharted or Drifting Isle to another chain.
  moveWild(p, it) {
    this.requireTurn(p);
    const c = CATALOG[it.card];
    const from = chainOfCard(p, it.card);
    if (!from || !c || c.kind !== 'wild') fail('Only your Uncharted and Drifting Isles can be moved.');
    const to = it.chain;
    const ok = CHAINS[to] && to !== from && (c.chains === 'any' || c.chains.includes(to));
    if (!ok) fail('That island cannot join that chain.');
    p.table[from].splice(p.table[from].indexOf(it.card), 1);
    this.place(p, it.card, to);
    const fell = this.tidy(p);
    this.emit({ t: 'move', p: p.id, card: it.card, chain: to, fell });
    this.checkWin();
  }

  spyPick(p, it) {
    const pd = this.pending;
    if (!pd || pd.kind !== 'spyglass' || pd.by !== p.id) fail('You are not looking through the Spyglass.');
    if (!pd.cards.includes(it.card)) fail('Choose one of the cards shown.');
    p.hand.push(it.card);
    for (const cid of pd.cards) if (cid !== it.card) this.deck.unshift(cid);
    this.pending = null;
    this.emit({ t: 'spypick', p: p.id });
  }

  endTurn(p, it) {
    this.requireTurn(p);
    const excess = Math.max(0, p.hand.length - HAND_LIMIT);
    const drop = [...new Set(Array.isArray(it.discard) ? it.discard : [])];
    if (drop.length !== excess) {
      fail(excess ? `Discard ${excess} card${excess > 1 ? 's' : ''} to end your turn.` : 'You do not need to discard.');
    }
    for (const cid of drop) if (!p.hand.includes(cid)) fail('That card is not in your hand.');
    for (const cid of drop) {
      p.hand.splice(p.hand.indexOf(cid), 1);
      this.discard.push(cid);
    }
    if (drop.length) this.emit({ t: 'discard', p: p.id, cards: drop });
    this.turn = (this.turn + 1) % this.order.length;
    this.startTurn();
  }

  checkWin() {
    if (this.winner) return;
    for (let i = 0; i < this.order.length; i++) {
      const id = this.order[(this.turn + i) % this.order.length];
      if (completedChains(this.players[id]).length >= CHAINS_TO_WIN) {
        this.winner = id;
        this.pending = null;
        this.emit({ t: 'win', p: id });
        return;
      }
    }
  }

  // What one player is allowed to see.
  view(pid) {
    const pd = this.pending;
    let pending = null;
    if (pd && pd.kind === 'spyglass') {
      pending = { kind: 'spyglass', by: pd.by, cards: pd.by === pid ? pd.cards : null };
    } else if (pd) {
      pending = { ...pd, targets: {} };
      for (const [id, t] of Object.entries(pd.targets)) pending.targets[id] = { stage: t.stage };
    }
    return {
      turn: this.current,
      playsLeft: this.playsLeft,
      deckCount: this.deck.length,
      discardCount: this.discard.length,
      discardTop: this.discard.slice(-2).reverse(),
      winner: this.winner,
      waiting: this.waitingOn(),
      pending,
      players: this.order.map((id) => {
        const p = this.players[id];
        return {
          id,
          handCount: p.hand.length,
          hand: id === pid ? p.hand.slice() : null,
          hold: p.hold.slice(),
          table: Object.fromEntries(Object.entries(p.table).map(([ch, list]) => [ch, list.slice()])),
          forts: Object.fromEntries(Object.entries(p.forts).map(([ch, list]) => [ch, list.slice()])),
        };
      }),
    };
  }
}

module.exports = {
  Game, RuleError, HAND_LIMIT, PLAYS_PER_TURN, CHAINS_TO_WIN, FORT_BONUS, PAY_ACTIONS,
  cardsIn, fortsOn, completeCount, completedChains, tollOf, chainOfCard, isLoose, payables, wealth, bestChainFor,
};
