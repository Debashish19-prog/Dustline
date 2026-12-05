# Milestone 8: AI bots

**State: done.**

## What works

- Bots run on the server and send the same inputs a player does. They have no knowledge a player lacks:
  a field of view, a view distance, a clear line of sight, a reaction delay and imperfect aim.
- They find their way with a navigation mesh built from each map's collision (recast-navigation), move
  between the map's hotspots lane by lane, strafe, fire in bursts, reload, and sometimes throw a
  grenade.
- **Cover.** A bot that is badly hurt, or caught in a fight with an empty magazine, looks for the
  nearest spot within 8 m that the enemy cannot see, backs into it while still facing them, crouches if
  the cover is low, reloads, and stays long enough for its health to start coming back. A test puts a
  hurt bot in front of an enemy in 14 places on each map: after four seconds it is
  out of the enemy's sight in 13 of them on Dust Yard and all 14 on Rust Harbor. A healthy bot in the
  same places is still out in the open fighting in 13 and 12 of them.
- Three difficulties, Easy, Normal and Hard, which change reaction time, aim error, tracking speed,
  burst length, how far they see, and how readily they take cover.
- **Practice** starts a private match against bots for one player, with a choice of map, skill and kills
  to win.
- Empty places in a lobby are filled with bots when the match starts (the host can switch that off or
  add bots by hand). A person who joins a full room takes a bot's place, and a bot takes over for a
  person who leaves mid-match.
- The same bots play the automated tests: a full bot match to a result is one of the unit tests, and the
  browser test plays a practice match to the results screen.

## How to try it

Menu → **Practice vs bots**. Try Hard on Rust Harbor.

## Next

Milestone 9: the second map and the rest of the screens.
