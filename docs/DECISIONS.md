# Decisions

Things the brief left open, and what was chosen. Newest sections are at the bottom. Every gameplay number
mentioned here lives in `packages/shared/src/config/`, so changing one is a one-line edit.

## Project and tooling

- **Location.** The brief says "the `/Dustline` repo". There is no `/Dustline`; the project is the
  `Dustline` folder that already held `FABLE_PROMPT.md` and `docs/references/`.
- **TypeScript 6.0, not 7.** `typescript-eslint` does not support TypeScript 7 yet. Everything else is on
  its current stable release.
- **The shared package is consumed as TypeScript source**, not built. Vite, tsx, tsup and Vitest all read
  it directly, so there is no build order to get wrong and no stale `dist` to debug.
- **Express** is a direct dependency of the server. Colyseus's WebSocket transport imports it anyway, and
  it is the supported way to add HTTP routes next to the game sockets.
- **Database migrations are plain SQL inside `apps/server/src/db/index.ts`**, applied at start-up and
  tracked with SQLite's `user_version`. Drizzle is used for every query. This avoids a separate migration
  step at deploy time for a schema of three tables.
- **Reference images.** `docs/references/03-match-hud.png` was missing from the folder; the HUD was built
  from the `#s3` section of `ui-mockups.html`, which is the source of that image. The three files named
  `image.png`, `image copy.png` and `image copy 2.png` in that folder are screenshots of an existing
  commercial game. They were not used for layout, art or anything else, and can be deleted.

## Simulation

- **One simulation, shared.** Movement, weapons, recoil, spread and grenades are a single TypeScript
  module run by the server, the client's prediction, the bots and the tests. It uses its own `sin`/`cos`
  and rounds stored values to 32-bit floats, so client and server get bit-identical results and prediction
  is only ever corrected by things the client could not know (being shot, respawning).
- **Rapier's character controller is used statelessly.** A single capsule is moved to the player's
  position for each query. This makes rewinding and replaying inputs free of hidden state.
- **No downward push while standing on the ground.** With gravity applied every tick the controller sank
  slightly into the floor and lost 3–5% of its speed. Grounded players move horizontally and rely on
  snap-to-ground; gravity is integrated exactly while airborne.
- **Players do not collide with each other.** They pass through team-mates and enemies. This removes
  body-blocking in doorways, removes a whole class of prediction errors, and is normal for mobile shooters.
- **Sprint, crouch and jump numbers** the brief did not give: sprint needs the stick pushed at least 60%
  forward; crouch takes 0.15 s; step-up height is 0.35 m; slopes up to 50° are walkable.
- **Reserve ammunition** (not in the brief): Ranger 90, Wasp 128, Longbow 25, Breacher 30, Anvil 160,
  P9 48. Roughly three to five spare magazines; respawning refills everything.
- **The knife is a quick-melee button**, not a weapon slot. It hits 0.1 s into a 0.45 s swing, reaches
  2 m in a 0.5 rad cone, and can be used with any gun in hand.
- **Grenades:** one per life. Holding the button cooks it (the 2.5 s fuse keeps running); releasing
  throws. Your own grenade always hurts you; a team-mate's only with friendly fire on. The blast needs a
  clear line to the chest or the head, so cover works.
- **Spawn protection ends the moment you fire, throw or swing.**
- **Health regeneration** is 25 HP per second after the 5 s delay.
- **Bloom** (spread growing with sustained fire) starts to recover 8 ticks after the last shot.

## Match rules

- **Countdown.** A match starts with a 3 s countdown during which players can look around but not move
  or shoot. The clock starts when it ends.
- **The countdown waits for everyone's map to load**, up to 10 s, so nobody starts behind.
- **Score.** Kill 100, assist 50 (for 30 or more damage to the victim), head-shot bonus 25. Team score is
  kills. Suicides and environment deaths score nothing for anyone.
- **Draws.** If time runs out with the scores level the match is a draw; there is no overtime.
- **XP** is the match score plus 250 for a win, 125 for a draw, 75 for a loss. Level n to n+1 costs
  600 + 150 × (n − 1) XP.
- **Practice earns no XP** and is not recorded: a match counts for stats and the leaderboard only when at
  least two people played in a room that was not opened as Practice.
- **Spawns.** A respawn picks the team spawn point furthest from the enemies who can see it; a point no
  enemy can see beats any that one can.

## Rooms and lobby

- **Room codes** are four characters from an alphabet without 0/O and 1/I/L, as in the lobby mock-up.
- **Only the server creates rooms.** Clients may join by code or reconnect. Colyseus's `create` and
  `joinOrCreate` are switched off, because a client-made room could carry any options it liked.
- **Host.** Whoever ran `/play` is host from the moment they join; until then the first person in holds
  the role. If the host leaves, the longest-seated connected player takes over.
- **The host can start whenever there are enough players**; "ready" is a signal to the host, not a lock.
  A friends match needs two people. Practice needs one.
- **Bots.** With "fill with bots" on (the default) empty places are filled when the match starts. A person
  joining a full room takes a bot's place, on the side with fewer people. If a person leaves mid-match a
  bot takes over their place so the teams stay even. All bots in a room share one difficulty.
- **No team switching during a match.**
- **Late joiners** go to the smaller team and spawn after a second.
- **One seat per person.** Joining again from another device (or after a reload that lost its reconnect
  token) takes over the same seat and closes the older connection.
- **Kicked players cannot rejoin** that room.
- **Reconnection.** A dropped player's place, score and team are held for 45 s. Their character leaves
  the world meanwhile. Leaving on purpose gives the place up at once.
- **Rematch.** On the results screen the host's Rematch restarts with the same teams. Anyone else's
  Rematch is a vote the host can see. After 30 s the room returns to the lobby by itself.
- **Idle rooms close:** 30 minutes if nobody ever joined, 10 minutes after the last person leaves (so the
  Join button in the chat still works for a rematch), 5 seconds for an empty Practice room.
- **Limits:** 40 rooms per server, and one new room per player every 3 seconds.

## Netcode

- **WebSocket, with messages we encode ourselves.** Inputs are 8 bytes each, two per message. Snapshots
  are delta-compressed against the last snapshot the client confirmed, with 16-bit positions and angles.
  Measured with the harness at 100 ms ping and 2% loss: about 3.7 KB/s down and 0.9 KB/s up per player,
  against budgets of 15 and 5.
- **Lag compensation rewinds to the time the shooter was actually looking at**, sent with each input,
  capped at 200 ms. A client cannot claim more than the cap.
- **Input rate is enforced by an allowance** that refills at one input per tick and holds at most half a
  second. A client that sends inputs faster than real time gains nothing.
- **Events ride inside snapshots** (shots, hits, kills, grenades, spawns). The socket is reliable and
  ordered, so each event is delivered exactly once without acknowledgements.
- **During the countdown the client freezes its own prediction** the same way the server does. The switch
  can be off by the one-way latency, which shows up as at most one small, blended correction at "GO".

## Telegram

- **Long polling, not a webhook.** One less thing to configure, and the bot handles a handful of commands
  a minute.
- **The game server sends every Telegram message itself** (the live lobby message, the results card). The
  bot only receives commands. By default the bot runs inside the game server process; `BOT_IN_PROCESS=false`
  and `pnpm --filter @dustline/server bot` run it separately, talking to the server over an internal HTTP
  API protected by `INTERNAL_API_SECRET`.
- **One room per chat.** `/play` while the chat's room is still open posts its lobby message again
  instead of opening a second room.
- **The lobby message is edited at most once every 2.5 s**, to stay inside Telegram's limits.
- **Join buttons are always URL buttons** with the direct Mini App link, in private chats too, so one code
  path covers both.
- **`/leaderboard` in a group ranks by XP earned in matches opened from that group**; in a private chat,
  and in a group with no matches yet, it shows the overall table.
- **Sign-in data never reaches the logs.** Colyseus attaches a client's join options to errors raised
  while joining; the room logs only the underlying error.
- **Names** are shown as Telegram first names, cut to 16 characters, with control and
  direction-override characters removed.
- **The results card** uses the game's fonts for Latin, Devanagari, Cyrillic and Greek. Names in other
  scripts fall back to whatever the host system provides.
