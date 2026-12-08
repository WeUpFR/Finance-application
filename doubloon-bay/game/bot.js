'use strict';
// A simple computer player. It only looks at its own hand and at what every
// player can see on the table. It is meant to be a fair sparring partner, not
// a champion.

const { CHAINS, CATALOG } = require('./cards');
const E = require('./engine');

const val = (id) => CATALOG[id].value;
const isParley = (id) => CATALOG[id].action === 'parley';

// How close is this player to finishing the open group of a chain? 0..1
function progress(p, chain) {
  const size = CHAINS[chain].size;
  return (E.cardsIn(p, chain).length % size) / size;
}

function looseCards(p) {
  const out = [];
  for (const ch of Object.keys(p.table)) for (const id of p.table[ch]) if (E.isLoose(p, id)) out.push({ id, chain: ch });
  return out;
}

// What the bot does when the game is waiting on it. Always returns an intent.
function decide(game, pid) {
  const me = game.players[pid];
  const pd = game.pending;
  if (pd && pd.kind === 'spyglass') return spy(game, me);
  if (pd && pd.kind === 'action') {
    const mine = pd.targets[pid];
    if (mine && mine.stage === 'respond') return answer(game, me, pd);
    if (pd.by === pid) return counter(game, me, pd);
  }
  return takeTurn(game, me);
}

function spy(game, me) {
  const cards = game.pending.cards;
  const score = (id) => {
    const c = CATALOG[id];
    if (c.kind === 'island') return 10 + progress(me, c.chain) * 10;
    if (c.kind === 'wild') return 14;
    if (c.action === 'parley' || c.action === 'mutiny') return 12;
    return c.value;
  };
  return { type: 'spyglass', card: cards.slice().sort((a, b) => score(b) - score(a))[0] };
}

function answer(game, me, pd) {
  const parley = me.hand.find(isParley);
  if (E.PAY_ACTIONS.has(pd.a)) {
    if (parley && pd.amount >= 4 && E.wealth(me) > 0) return { type: 'respond', parley };
    return { type: 'pay', cards: choosePayment(me, pd.amount) };
  }
  if (parley) {
    if (pd.a === 'mutiny') return { type: 'respond', parley };
    const hit = pd.targetCard && E.chainOfCard(me, pd.targetCard);
    if (hit && progress(me, hit) >= 0.5) return { type: 'respond', parley };
  }
  return { type: 'respond' };
}

function counter(game, me, pd) {
  const target = Object.keys(pd.targets).find((id) => pd.targets[id].stage === 'counter');
  const parley = me.hand.find(isParley);
  if (parley && (pd.a === 'mutiny' || (pd.amount || 0) >= 5)) return { type: 'counter', target, parley };
  return { type: 'counter', target };
}

// Pay with what hurts least: small coins first, islands from the weakest chains last.
function choosePayment(me, amount) {
  const pain = (x) => {
    if (me.hold.includes(x.id)) return x.value;
    const ch = E.chainOfCard(me, x.id);
    return 100 + (E.isLoose(me, x.id) ? progress(me, ch) * 50 : 200) + x.value;
  };
  const all = E.payables(me).sort((a, b) => pain(a) - pain(b));
  const picked = [];
  let sum = 0;
  for (const x of all) {
    if (sum >= amount) break;
    picked.push(x);
    sum += x.value;
  }
  // Drop anything that turned out to be unnecessary, cheapest first.
  for (const x of picked.slice()) {
    if (sum - x.value >= amount) {
      picked.splice(picked.indexOf(x), 1);
      sum -= x.value;
    }
  }
  return picked.map((x) => x.id);
}

function takeTurn(game, me) {
  const rivals = game.order.filter((id) => id !== me.id).map((id) => game.players[id]);
  const hand = me.hand.map((id) => CATALOG[id]);
  const find = (action) => hand.find((c) => c.action === action);
  const play = (c, extra) => ({ type: 'play', card: c.id, as: 'action', ...extra });

  // The cap stops a bot looping forever when a tiny deck keeps handing back
  // the same Fair Winds and Second Wind cards.
  if (game.playsLeft > 0 && hand.length && game.playsMade < 10) {
    // 1. Islands always go down.
    const island = hand.find((c) => c.kind === 'island');
    if (island) return { type: 'play', card: island.id, as: 'island' };
    const wild = hand.find((c) => c.kind === 'wild');
    if (wild) return { type: 'play', card: wild.id, as: 'island', chain: E.bestChainFor(me, wild, null) };

    // 2. Cards that give more cards or more plays.
    const cardsLeft = game.deck.length + game.discard.length > 0;
    if (find('secondwind')) return play(find('secondwind'));
    if (cardsLeft) for (const a of ['fairwinds', 'spyglass']) if (find(a)) return play(find(a));

    // 3. Protect a finished chain.
    if (find('fortress')) {
      const chain = E.completedChains(me).find((ch) => E.completeCount(me, ch) > E.fortsOn(me, ch).length);
      if (chain) return play(find('fortress'), { chain });
    }

    // 4. Steal a whole chain.
    if (find('mutiny')) {
      for (const r of rivals) {
        const chain = E.completedChains(r).find((ch) => E.completeCount(r, ch) > E.fortsOn(r, ch).length);
        if (chain) return play(find('mutiny'), { target: r.id, chain });
      }
    }

    // 5. Raid the island that helps most.
    if (find('raid')) {
      let best = null;
      for (const r of rivals) {
        for (const l of looseCards(r)) {
          const score = progress(me, l.chain) * 10 + val(l.id);
          if (!best || score > best.score) best = { score, target: r.id, targetCard: l.id };
        }
      }
      if (best) return play(find('raid'), { target: best.target, targetCard: best.targetCard });
    }

    // 5b. Barter a spare island for one that finishes a chain.
    if (find('barter')) {
      const mine = looseCards(me);
      for (const r of rivals) {
        for (const l of looseCards(r)) {
          const size = CHAINS[l.chain].size;
          const finishes = E.cardsIn(me, l.chain).length % size === size - 1;
          const give = mine.filter((m) => m.chain !== l.chain).sort((a, b) => progress(me, a.chain) - progress(me, b.chain))[0];
          if (finishes && give) return play(find('barter'), { target: r.id, targetCard: l.id, myCard: give.id });
        }
      }
    }

    // 6. Sink a Fortress standing in the way.
    if (find('kraken')) {
      for (const r of rivals) {
        const chain = Object.keys(r.forts)[0];
        if (chain) return play(find('kraken'), { target: r.id, chain, fort: true });
      }
    }

    // 7. Collect money.
    const richest = rivals.slice().sort((a, b) => E.wealth(b) - E.wealth(a))[0];
    const anyoneRich = richest && E.wealth(richest) > 0;
    if (anyoneRich) {
      const toll = hand.filter((c) => c.action === 'toll')
        .map((c) => ({ c, chain: c.chains.slice().sort((a, b) => E.tollOf(me, b) - E.tollOf(me, a))[0] }))
        .sort((a, b) => E.tollOf(me, b.chain) - E.tollOf(me, a.chain))[0];
      if (toll && E.tollOf(me, toll.chain) >= 2) return play(toll.c, { chain: toll.chain });
      if (find('royaltoll')) {
        const chain = Object.keys(me.table).sort((a, b) => E.tollOf(me, b) - E.tollOf(me, a))[0];
        if (chain && E.tollOf(me, chain) >= 3) return play(find('royaltoll'), { chain, target: richest.id });
      }
      if (find('tribute')) return play(find('tribute'), { target: richest.id });
      if (find('feast')) return play(find('feast'));
    }

    // 8. Fish something good out of the discard pile.
    if (find('salvage') && game.discard.length) {
      const top = CATALOG[game.discard[game.discard.length - 1]];
      if (top.kind !== 'coin' && top.value >= 3) return play(find('salvage'));
    }

    // 9. Stow coins, biggest first.
    const coin = hand.filter((c) => c.kind === 'coin').sort((a, b) => b.value - a.value)[0];
    if (coin) return { type: 'play', card: coin.id, as: 'bank' };

    // 10. Stow cards that are no use right now, so the hand does not clog up.
    const dead = hand.find((c) => c.action === 'toll' && !c.chains.some((ch) => E.tollOf(me, ch)))
      || (hand.length > 5 && find('barter'));
    if (dead) return { type: 'play', card: dead.id, as: 'bank' };

    // 11. With too many cards, stow spare actions instead of throwing them away.
    if (hand.length > E.HAND_LIMIT) {
      const spare = hand.filter((c) => c.kind === 'action' && c.action !== 'parley').sort((a, b) => b.value - a.value)[0]
        || hand.find((c) => c.kind === 'action');
      if (spare) return { type: 'play', card: spare.id, as: 'bank' };
    }
  }

  // End the turn, discarding the least useful cards if over the limit.
  const excess = Math.max(0, me.hand.length - E.HAND_LIMIT);
  const keepScore = (id) => (isParley(id) ? 100 : val(id));
  const discard = me.hand.slice().sort((a, b) => keepScore(a) - keepScore(b)).slice(0, excess);
  return { type: 'endTurn', discard };
}

// A move that is always legal. Used if the bot's first choice is refused, so
// a bug in the bot can never freeze a game.
function fallback(game, pid) {
  const me = game.players[pid];
  const pd = game.pending;
  if (pd && pd.kind === 'spyglass') return { type: 'spyglass', card: pd.cards[0] };
  if (pd && pd.kind === 'action') {
    const mine = pd.targets[pid];
    if (mine && mine.stage === 'respond') {
      return E.PAY_ACTIONS.has(pd.a) ? { type: 'pay', cards: E.payables(me).map((x) => x.id) } : { type: 'respond' };
    }
    return { type: 'counter', target: Object.keys(pd.targets).find((id) => pd.targets[id].stage === 'counter') };
  }
  return { type: 'endTurn', discard: me.hand.slice(0, Math.max(0, me.hand.length - E.HAND_LIMIT)) };
}

module.exports = { decide, fallback, choosePayment };
