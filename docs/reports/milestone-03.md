# Milestone 3: Multiplayer core

**State: done.**

## What works

- Rooms of up to eight on a Colyseus server. The server runs the match at 60 ticks a second and is the
  only authority: clients send inputs and draw what they are told.
- The client predicts its own movement and shooting with the same code the server runs, and replays its
  unconfirmed inputs when a correction arrives. Other players are drawn slightly in the past, between
  two snapshots.
- Shots are checked on the server against where targets were when the shooter fired (lag compensation),
  up to 200 ms back.
- Health, death, respawn with a choice of the safest spawn point, spawn protection, health
  regeneration, and Team Deathmatch scoring with kills, assists and head-shots.
- Snapshots are delta-compressed: about 3.7 KB/s down and 0.9 KB/s up per player.

## How it was tested

- **Headless clients over a bad network.** `pnpm harness` plays a match with four scripted clients (up
  to eight, as an option) at 100 ms ping with ±20 ms of jitter and 2% of packets lost. It fails if a
  client's prediction is corrected other than around its respawns, if a snapshot cannot be decoded, if
  traffic goes over the budget, if no shot registers as a hit, or if anyone is disconnected. It is run
  by hand; it is not part of `pnpm test`.
- **The same clients in the unit tests.** One test in `pnpm test` plays two headless clients from
  `/play` to the results over a clean connection and checks prediction and traffic the same way.
- **Two real browsers.** The Playwright test puts two players in one lobby and checks that each sees
  the other in the match.
- 32 unit tests on the simulation alone, including input replay and lag-compensation history.

## How to try it

On one computer: `pnpm dev`, then open `http://localhost:5173/?dev=1&user=1` and, in a second tab,
`…?dev=1&user=2`. Create a room in the first (*Play with friends*), join by code in the second, start.

With a phone as the second player: use the tunnel address on the phone with `?dev=1&user=2&room=<code>`.

## Not done

- Nobody has played it over a real mobile connection. The simulated one is harsher than normal 4G, but
  it is still a simulation.

## Next

Milestone 4: Telegram.
