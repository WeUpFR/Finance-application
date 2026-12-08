# Doubloon Bay

An online card game for 2 to 5 players. Collect chains of islands, charge your
rivals tolls, raid them, and block them with a well-timed Parley!. First to
hold 3 complete chains rules the bay.

It is an original game: its own cards, names, art and rules. It is built for
people who like fast set-collecting card games with stealing and blocking, so
it is quick to pick up.

Everyone plays in a web browser (phone, tablet or computer). Nobody installs
anything or makes an account. One person opens a table and sends the others a
link.

## How to play

**Goal:** be the first to hold 3 complete island chains, each a different colour.

**On your turn**

1. You draw 2 cards (5 if your hand was empty).
2. Play up to 3 cards. Each of these is one play:
   - put an island on the table,
   - stow a coin or an action card in your hold as money,
   - play an action card for its effect.
3. End your turn. If you hold more than 7 cards, discard down to 7.

**Paying:** tolls and tributes are paid from your hold and from the islands on
your table, never from your hand. No change is given. If you cannot cover it,
you hand over everything. Islands you pay with go onto the other player's table.

**The action cards**

| Card | What it does |
| --- | --- |
| Toll | Every rival pays your toll for one of the two chains on the card. |
| Royal Toll | One rival pays your toll for any chain you hold. |
| Tribute | One rival pays you 4. |
| Feast Day | Every rival pays you 2. |
| Fair Winds | Draw 2 cards. |
| Second Wind | Play 2 more cards this turn. |
| Spyglass | Look at the top 3 cards of the deck and keep 1. |
| Salvage | Take the top card of the discard pile. |
| Raid | Steal 1 island from a rival. Complete chains are safe. |
| Barter | Swap one of your islands for one of a rival's. Complete chains are safe. |
| Mutiny | Steal a whole complete chain. A Fortress stops it. |
| Kraken | Sink a rival's Fortress, or one of their islands that is not in a complete chain. |
| Fortress | Put on a complete chain: +3 toll, and Mutiny cannot take it. |
| Parley! | Play when a rival plays a card against you: it does nothing to you. They may answer with their own Parley!. |

Uncharted Isles can join either of two chains. Drifting Isles can join any
chain. On your turn, tap one of your own on the table to move it. That is free.

The full rules are also in the game, behind the **Rules** button.

## Try it on your own computer

You need [Node.js](https://nodejs.org) (version 18 or newer). Then, in a
terminal, inside this `doubloon-bay` folder:

```bash
npm install
```

```bash
npm start
```

Open <http://localhost:3000>. To test alone, start a table and press
**Add a bot**. This only works on your own computer or your home wifi. For
family in other houses, put it online (next section).

## Put it online so the family can play

The game needs a small server that is always reachable. [Render](https://render.com)
runs one for free. It takes about ten minutes, once.

1. Make a free account at <https://render.com> and choose to sign in with GitHub.
2. In Render, click **New**, then **Web Service**.
3. Pick this GitHub repository. If Render asks which repositories it may see,
   allow this one.
4. Fill in the form:
   - **Branch:** the branch this folder is on
   - **Root Directory:** `doubloon-bay`
   - **Language / Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
5. Click **Deploy Web Service** and wait until it says **Live**.
6. Render shows a web address near the top, something like
   `https://doubloon-bay-xxxx.onrender.com`. That is your game.

To play: open that address, type your name, press **Start a new table**, and
send the invite link to everyone (there is a **Copy link** button).

### Things to know about the free server

- **It sleeps.** After 15 minutes with nobody on the page, Render switches the
  free server off. The next person to open the link waits about a minute while
  it wakes up. Open the link a couple of minutes before game night.
- **Tables are kept in memory.** If the server sleeps or restarts, tables that
  were open are gone. A game in progress is safe as long as at least one
  player keeps the page open.
- **Losing connection is fine.** If someone's phone locks or their wifi drops,
  they reopen the same link on the same device and are put back in their seat.
  Meanwhile the host can let a bot play for them.

## What is in this folder

| File | What it is |
| --- | --- |
| `server.js` | The server: hands out the web page, keeps the tables, passes moves between players. |
| `game/cards.js` | Every card in the deck. Change numbers here to rebalance the game. |
| `game/engine.js` | The rules. The server runs them, so nobody can cheat from their browser. |
| `game/bot.js` | The computer players. |
| `public/` | What the browser shows: the page, the styling, the animations and sounds. |
| `test/sim.js` | Plays thousands of games with random and bot players to check the rules never break. Run it with `npm test`. |

## Credits

Fonts: IM Fell English SC and Alegreya Sans, both under the SIL Open Font
License (copies in `public/fonts/`). Everything else was made for this game.
