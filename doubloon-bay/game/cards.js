'use strict';
// Every card in Doubloon Bay is defined here. Change numbers in this file to
// rebalance the game; the server sends this catalog to the browser, so the
// two never disagree.

// The eight island chains. `tolls[n-1]` is what rivals pay when you hold n
// islands of the chain. `value` is what one island is worth as payment.
const CHAINS = {
  coral:    { name: 'Coral Keys',       short: 'Coral',    color: '#e4708b', size: 2, tolls: [1, 3],       value: 1 },
  mangrove: { name: 'Mangrove Narrows', short: 'Mangrove', color: '#71843a', size: 2, tolls: [2, 4],       value: 2 },
  jade:     { name: 'Jade Atolls',      short: 'Jade',     color: '#259a78', size: 3, tolls: [1, 2, 4],    value: 2 },
  ember:    { name: 'Ember Isles',      short: 'Ember',    color: '#d0501f', size: 3, tolls: [2, 3, 5],    value: 3 },
  fog:      { name: 'Fog Banks',        short: 'Fog',      color: '#8a84ab', size: 3, tolls: [2, 4, 6],    value: 3 },
  sapphire: { name: 'Sapphire Deeps',   short: 'Sapphire', color: '#2a6cc2', size: 3, tolls: [3, 5, 7],    value: 4 },
  golden:   { name: 'Golden Shoals',    short: 'Golden',   color: '#d89c1c', size: 4, tolls: [1, 2, 4, 6], value: 2 },
  storm:    { name: 'Storm Reach',      short: 'Storm',    color: '#423c7a', size: 4, tolls: [2, 3, 5, 8], value: 3 },
};

const ISLAND_NAMES = {
  coral:    ['Parrot Cay', 'Conch Point'],
  mangrove: ['Heron Creek', 'Tangleroot'],
  jade:     ['Emerald Ring', 'Turtle Lagoon', 'Palm Sister'],
  ember:    ['Smoke Rock', 'Cinder Cove', 'Mount Kettle'],
  fog:      ['Whisper Shoal', 'Lost Lantern', 'Grey Maiden'],
  sapphire: ['Pearl Trench', 'Bluewater Hold', "Siren's Rest"],
  golden:   ['Sunbar', 'Honey Reef', 'Gilded Spit', 'Saffron Flats'],
  storm:    ['Thunder Gate', "Wreckers' Teeth", 'Gale Hook', 'Black Squall'],
};

// Uncharted Isles count as either of two chains: [chains, copies, value].
const UNCHARTED = [
  [['coral', 'mangrove'], 1, 1],
  [['jade', 'ember'], 2, 2],
  [['fog', 'sapphire'], 1, 3],
  [['golden', 'storm'], 1, 2],
  [['jade', 'golden'], 1, 2],
  [['ember', 'fog'], 1, 3],
  [['sapphire', 'storm'], 1, 3],
];
const DRIFTING_COPIES = 2; // Drifting Isles count as any chain and are worth 0.

// Coin cards: [value, copies].
const COINS = [[1, 5], [2, 5], [3, 4], [4, 3], [5, 2], [8, 1]];

// Action cards. `value` is what the card is worth if stowed as coins instead.
const ACTIONS = {
  toll:       { name: 'Toll',        value: 1, copies: 0, text: 'Every rival pays your toll for one of these chains.' },
  royaltoll:  { name: 'Royal Toll',  value: 3, copies: 3, text: 'One rival pays your toll for any chain you hold.' },
  tribute:    { name: 'Tribute',     value: 3, copies: 3, text: 'One rival pays you 4.' },
  feast:      { name: 'Feast Day',   value: 2, copies: 2, text: 'Every rival pays you 2.' },
  fairwinds:  { name: 'Fair Winds',  value: 1, copies: 8, text: 'Draw 2 cards.' },
  secondwind: { name: 'Second Wind', value: 2, copies: 2, text: 'Play 2 more cards this turn.' },
  spyglass:   { name: 'Spyglass',    value: 1, copies: 3, text: 'Look at the top 3 cards of the deck. Keep 1. The rest go to the bottom.' },
  salvage:    { name: 'Salvage',     value: 2, copies: 2, text: 'Take the top card of the discard pile into your hand.' },
  raid:       { name: 'Raid',        value: 3, copies: 3, text: 'Steal 1 island from a rival. Complete chains are safe.' },
  barter:     { name: 'Barter',      value: 3, copies: 3, text: "Swap 1 of your islands for 1 of a rival's. Complete chains are safe." },
  mutiny:     { name: 'Mutiny',      value: 5, copies: 2, text: 'Steal a complete chain from a rival. A Fortress stops it.' },
  kraken:     { name: 'Kraken',      value: 2, copies: 2, text: "Sink a rival's Fortress, or 1 island that is not in a complete chain." },
  fortress:   { name: 'Fortress',    value: 3, copies: 3, text: 'Build on a complete chain. Its toll rises by 3 and Mutiny cannot take it.' },
  parley:     { name: 'Parley!',     value: 4, copies: 4, text: 'Play when a rival plays a card against you. It does nothing to you. They may answer with a Parley! of their own.' },
};
// Toll cards come in chain pairs: [chains, copies].
const TOLL_PAIRS = [
  [['coral', 'mangrove'], 2],
  [['jade', 'ember'], 2],
  [['fog', 'sapphire'], 2],
  [['golden', 'storm'], 2],
];

// Build the catalog: id -> card definition.
const CATALOG = {};
let n = 0;
const add = (card) => { const id = 'k' + (++n); CATALOG[id] = { id, ...card }; };

for (const chain of Object.keys(CHAINS)) {
  for (const name of ISLAND_NAMES[chain]) add({ kind: 'island', chain, name, value: CHAINS[chain].value });
}
for (const [chains, copies, value] of UNCHARTED) {
  for (let i = 0; i < copies; i++) add({ kind: 'wild', chains, name: 'Uncharted Isle', value });
}
for (let i = 0; i < DRIFTING_COPIES; i++) add({ kind: 'wild', chains: 'any', name: 'Drifting Isle', value: 0 });
for (const [value, copies] of COINS) {
  for (let i = 0; i < copies; i++) add({ kind: 'coin', name: 'Doubloons', value });
}
for (const [chains, copies] of TOLL_PAIRS) {
  for (let i = 0; i < copies; i++) add({ kind: 'action', action: 'toll', chains, name: ACTIONS.toll.name, value: ACTIONS.toll.value, text: ACTIONS.toll.text });
}
for (const [action, def] of Object.entries(ACTIONS)) {
  for (let i = 0; i < def.copies; i++) add({ kind: 'action', action, name: def.name, value: def.value, text: def.text });
}

const ALL_IDS = Object.keys(CATALOG);

module.exports = { CHAINS, CATALOG, ALL_IDS, ACTIONS };
