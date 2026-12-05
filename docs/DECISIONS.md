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
  from the `#s3` section of `ui-mockups.html`, which is the source of that image, and the image has
  since been regenerated from that section. The three files named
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

## Art and audio

- **Everything is generated in code, and nothing is downloaded.** The brief allows placeholders until
  real assets are available, and assets from a store need the owner's account. Rather than grey boxes,
  the maps, soldiers, weapons, textures, effects, sounds and music are built by the client when it
  starts. They are the project's own work (see `CREDITS.md`), the first download is about 2 MB, and
  there is no loading screen between the menu and a match.
- **Sound is synthesised with the Web Audio API** instead of shipped as MP3 or AAC files. The brief asks
  for those formats so that iOS can play them; synthesised buffers play on every browser that has Web
  Audio, iOS included, and audio is still unlocked on the first tap. When recorded sound replaces the
  synthesiser, MP3 or AAC files go through `pnpm build-assets`.
- **WebP and meshopt, not KTX2 and Basis**, in the asset build. KTX2 needs an encoder program outside
  `pnpm install`; WebP and meshopt come with packages already in the lockfile and keep CI simple. With
  no texture above 1024 px the memory difference does not threaten the 400 MB budget. KTX2 can be added
  to the same tool when there is art to justify it.
- **Weapon names are invented** (Ranger, Wasp, Longbow, Breacher, Anvil, P9) and so are their shapes.

## Rendering and performance

- **Map geometry is merged, not instanced.** Everything in a map that shares a material becomes one
  mesh, with contact shading baked into the geometry. A match with eight soldiers in view peaks at
  about 50 draw calls on Low and Medium and 85 on High, against a budget of 150 (`docs/PERF.md`).
- **Three presets.** Low: 256 px textures, no normal maps, no sky lighting, simple (Lambert) shading,
  device pixel ratio 1. Medium: 512 px, normal maps, sky lighting, ratio up to 1.5. High: 1024 px,
  ratio up to 2, and live shadows that include the soldiers. Low and Medium draw the map's shadows once
  and keep them; soldiers get a soft blob underneath.
- **The first launch measures the phone** for two seconds behind the menu and picks the preset: under
  6.5 ms a frame is High, under 14 ms is Medium, anything slower is Low. The player can change it.
- **Dynamic resolution** drops the pixel count (never below 60%) when half a second averages worse than
  60 fps, and wins it back slowly, waiting longer after each failed attempt so the picture does not pump.
- **Antialiasing is on for desktop only.** On a phone the pixels are small and the fill cost is not.
- **The performance fly-through is part of the production build** (`/?perf=1`). It needs no server and
  no sign-in, so the same script that fills `docs/PERF.md` can be run on any phone, inside Telegram.

## Client

- **The interface is plain DOM**, with no framework: a handful of screens and one HUD do not need one,
  and it keeps the download small. Everything is laid out for a 390-unit-high landscape stage and scaled
  to the screen, so the HUD looks the same on every phone; safe-area insets move it clear of notches.
- **There is no offline mode.** Practice opens a private room on the server, like any other match. One
  code path is exercised by every match, and bots, scoring and the end screen cannot drift apart.
- **Practice asks three things** before it starts: map, bot skill and kills to win. The choice is
  remembered on the device.
- **Grenades in flight are drawn from what the server sends**, not predicted. A thrown grenade appears
  a moment late for the thrower at high ping; in return it is never somewhere the server says it is not.
- **Pause does not stop the match**: it is a multiplayer game. The pause menu holds Resume, Settings and
  Leave, and the weapon choice for the next spawn, because on desktop the mouse is captured and the
  death screen's button cannot be clicked.
- **A new weapon choice takes effect at the next spawn**, never mid-life.
- **Aim help is touch-only and never acts through walls.** Near an enemy in plain sight the view turns
  up to half as fast, and it drifts toward them only while the player is already steering. Off, Light
  and Full are the choices. **Auto-fire** (touch-only, off unless chosen) shoots after the crosshair has
  rested on an enemy for 0.1 s (0.28 s and fully scoped for the sniper rifle) and holds fire beyond a
  weapon's useful range.
- **The HUD editor** moves and resizes each control (60% to 160%). The layout is saved with the other
  settings in Telegram's CloudStorage, so it follows the player to another phone.
- **The "loss" figure in the network readout counts late snapshots.** A WebSocket never loses data, it
  delays it, so late arrival is what the player actually feels.
- **A dropped connection rejoins by itself.** The client retries every 1.5 s for as long as the server
  holds the seat, showing a banner over the match meanwhile. Being kicked, replaced by another device,
  or leaving on purpose does not retry.
- **Desktop is a first-class way to play** (mouse capture, rebindable keys), because Telegram Desktop
  opens Mini Apps too and it makes testing with several players on one computer possible.

## Bots

- **The navigation mesh is built on the server from the map's collision** when the first room on that
  map starts, and shared by every room after it. Nothing is baked into the repository, so a map edit
  cannot leave a stale mesh behind.
- **Bots send the same inputs a player does** and are simulated by the same code. They have no knowledge
  a player lacks: they see within a field of view and a distance, need a clear line, react after a
  delay, and aim with an error that is re-rolled several times a second.
- **Difficulty** changes reaction time (0.55, 0.32, 0.18 s), aim error, how fast aim closes on a target,
  burst length, how far they notice enemies, how often they strafe and throw grenades, and how readily
  they take cover. The numbers
  are in `packages/shared/src/config/bots.ts`.
- **Taking cover.** The brief says bots take cover and does not say when. A bot looks for cover in two
  cases: its health is below a threshold (25, 40, 50 by difficulty), or its magazine is empty while an
  enemy is in view or was a moment ago. It then acts on that with a probability (0.3, 0.7, 0.95), rolled
  again every 1.5 s while the reason lasts, so Easy bots are slow to hide and Hard bots do it at once. Cover is the nearest spot within
  8 m that it can walk to and where the enemy's eye cannot see any of the width of a body, standing if
  there is such a spot and crouched otherwise. The bot backs into it facing the enemy, reloads, and
  stays 6.5 s when hurt (health starts to come back after 5 s) or 3.2 s when only reloading; it does not
  look for cover again for 5 s after leaving. Cover is judged against where the enemy is at that moment:
  an enemy who walks round the corner finds the bot there, and the bot fights from where it stands.
- **Bot names are invented call-signs**, and bots are marked with an icon in the lobby and on the
  scoreboard.

## Maps

- **Both maps are mirrored** across the centre line, so neither side has the better half. A piece marked
  `once` is the exception, for things that sit on the line.
- **Dust Yard** is a sun-baked market town in the late afternoon: a long street to the west, the
  market square in the middle and tight alleys to the east, with a rooftop route.
- **Rust Harbor** is a container port at dusk: a quay with cranes on the west, a centre of stacked
  containers with a tunnel through the middle and catwalks over it, and a warehouse on the east. It
  plays longer-ranged on the quay and close inside the warehouse.
- **A row of buildings shields each spawn**, and the map tests check that there is no long sightline
  from one team's spawn area into the other's.

## Build and deployment

- **The server ships as a bundle** made by tsup. The shared package and Rapier are bundled in; packages
  with native code (SQLite, the canvas library) and the web framework stay as normal dependencies.
- **Compression happens at build time.** `pnpm build` leaves a Brotli and a gzip copy beside each script
  and style sheet. Caddy sends those as they are, and so does the game server when it serves the client
  by itself, so both ways of deploying get the same small download and no request is compressed twice.
- **One Docker image runs both the game server and the bot**, with a different command. Caddy is a
  second image that contains the built client. Caddy serves any request that matches a file and passes
  everything else to the game server, because the game's WebSocket paths start with a generated id and
  cannot be listed.
- **The Docker files have not been run.** The development machine has no Docker. The same steps were
  run by hand (production-only install, built server, built client, in the image's folder layout) and
  work; the Caddy configuration was reviewed but not executed.
- **The browser test uses software rendering**, so it runs on CI machines without a GPU. It checks that
  the game works, not how fast it is; `pnpm perf --gpu` and `/?perf=1` on a phone are for that.
