# Build "Dustline": a 4v4 multiplayer FPS that runs as a Telegram Mini App

## Your role
You are the lead engineer and technical artist building a complete, smooth, good-looking first-person shooter that runs inside Telegram as a Mini App. My friends and I (up to 8 people) will play it on our phones, 4 on the Blue team against 4 on the Red team, launched from our Telegram group.

Work on your own through the milestones in section 15. When something is not specified, choose the simplest robust option and write it down in `docs/DECISIONS.md`. Only stop to ask me when you are truly blocked, for example when you need the bot token, a server, or assets that need my account to download. Until then, use placeholders.

- **Game name:** Dustline (working title)
- **Repository name:** `dustline`

## 0. Originality (read first)
Dustline is an **original** game in the mobile team-shooter genre. Popular mobile shooters such as Hazmob FPS and Bullet Force show the quality bar: smooth touch controls, fast matches, clean HUD and solid gunplay. Use them only as a bar for feel and polish.

- Do not copy any existing game's name, logo, maps, map layouts, characters, weapon skins, UI layouts, icons, sounds, music or text.
- Never use assets extracted from another game.
- Every asset must be made by you or come with a licence that allows use in a game (CC0 preferred). Record each one in `CREDITS.md` with its source and licence.
- Weapons may look like real-world types (rifle, SMG, sniper), but give them fictional names and no manufacturer brands.

## 1. The game in short
- **Genre:** fast, arcade-realistic first-person shooter for phones, played in landscape.
- **Main mode (v1):** Team Deathmatch, Blue vs Red, up to 4 vs 4. The first team to 40 kills wins, or the team ahead after 8 minutes. A tie at time-out is a draw.
- **How a session flows:** someone types `/play` in our Telegram group → a lobby opens → friends tap Join and pick Blue or Red → the host starts → we play the match → results are posted in the group → rematch.
- Empty slots can be filled with AI bots, so 2 or 3 friends can still play, or one person can practise alone.

## 2. Reference images in this repo
- `docs/references/01-main-menu.png`, `02-team-lobby.png`, `03-match-hud.png`, `04-match-end.png`: original layout mockups made for Dustline. Follow their layout, HUD components, colours and type, and improve on them freely.
- `docs/references/ui-mockups.html` is their source. Read it for exact colours, fonts and sizes.
- **The 3D scene in `03-match-hud.png` is a flat placeholder.** The real game must be a proper 3D scene (section 5).

## 3. Gameplay rules (v1)
Put every number in this section in one shared config file (`packages/shared/src/config/`) so it can be tuned after playtests.

### Movement
- Walking speed 5.0 m/s, sprint 7.0 m/s (forward only; double-tap or push the joystick to the top to lock sprint), crouch 2.5 m/s, aiming down sights (ADS) ×0.65.
- Jump height 1.1 m, gravity 20 m/s². Small step-up (0.35 m) so stairs and kerbs feel smooth. No fall damage.

### Health and respawn
- 100 HP. After 5 s without taking damage, regenerate 25 HP/s.
- Respawn after 4 s at your team's spawn area. Choose the spawn point furthest from enemies who can see it.
- 2 s spawn protection, which ends early if you fire.

### Weapons
All weapons are hitscan except the grenade. Damage drops off with range down to a minimum percentage. Headshot ×2.0 (except the sniper, see below), limbs ×0.85.

| Weapon | Type | Fire rate | Damage | Falloff | Magazine | Reload |
|---|---|---|---|---|---|---|
| Ranger AR | assault rifle, auto | 600/min | 26 | 25–50 m to 70% | 30 | 2.1 s |
| Wasp | SMG, auto | 850/min | 20 | 12–30 m to 60% | 32 | 1.8 s |
| Longbow | sniper, bolt | 55/min | 90 body, 200 head | none | 5 | 3.0 s |
| Breacher | pump shotgun | 70/min | 8 pellets × 14 | 6–15 m to 30% | 6 | 0.5 s per shell |
| Anvil | LMG, auto | 700/min | 24 | 30–60 m to 70% | 80 | 4.5 s |
| P9 | pistol, semi | 400/min | 28 | 15–35 m to 60% | 12 | 1.4 s |

- **Loadout:** one primary (any of the first five) plus the P9, a knife and 1 frag grenade per life. You choose your loadout before spawning and can change it on the death screen. Everything is unlocked from the start, so it's fair between friends.
- **Frag grenade:** 2.5 s fuse, bounces, 100 damage within 2 m, dropping to 0 at 6 m. Hold to cook, release to throw. Show an arc preview while holding.
- **Knife:** 55 damage, 2 m reach, quick swing. Two hits kill.
- **Gunplay:** each weapon has a recoil pattern (mostly vertical, with small random sideways movement). Hip-fire spread grows while firing and shrinks when you stop. ADS cuts spread and zooms 1.25× (rifles) or 4× (sniper scope). The sniper is accurate only when scoped.
- **Touch aim help (settings, on by default for touch):** aim slows slightly over an enemy, plus gentle pull toward the target. Optional auto-fire, which shoots when the crosshair is on an enemy. Turn all aim help off for mouse users.

### Scoring
- Kill +100, assist +50 (dealt 30+ damage), headshot bonus +25.
- Scoreboard shows kills, deaths, assists, score and ping.
- XP and levels are cosmetic only: the level shows next to your name, and levelling up does nothing else in v1.

## 4. Maps
Build two maps, both original and sized for 4v4 (players should meet within 10 to 15 s of spawning).

1. **Dust Yard** (first map): a sun-baked desert market town at late afternoon.
   - Three lanes: a long open street for snipers, a middle market square with stalls and a two-storey building with stairs and a rooftop, and a tight alley route through buildings for SMGs and shotguns.
   - Playable area about 70 × 70 m.
2. **Rust Harbor** (second map): a container port at dusk, with stacked shipping containers, a warehouse with a catwalk, a crane, and water as the map edge.

For both maps:
- Spawns sit at opposite ends. Add enough cover so nobody can shoot into a spawn from far away.
- Build maps from a **modular kit** (walls, floors, stairs, doors, crates, containers, sandbags, props) placed through a JSON layout file, so maps are easy to edit. Write a small in-browser map viewer or editor in dev mode if it helps.
- Collision geometry is separate and simple: boxes and convex hulls, not render meshes.
- Mark invisible map bounds, out-of-bounds kill zones and camera clipping protection.

## 5. Graphics: the target and how to get there
**Target:** it should look like a good-quality mobile shooter in the same league as the genre's popular games, with its own style. That means realistic PBR materials, warm sunlight with soft shadows, light haze, and convincing guns and soldiers, while still running smoothly on phones.

### Engine and rendering
- Three.js (latest stable) with TypeScript and Vite. WebGL2 is required; if it's missing, show a clear message.
- Rendering:
  - ACES tone mapping and sRGB output.
  - A downscaled HDRI for sky and environment lighting.
  - One directional sun light. Shadows for static geometry are rendered **once** at load and then frozen; players get cheap blob shadows on Low and real shadows on High.
  - Baked ambient occlusion in vertex colours or AO maps.
  - Exponential fog for depth.
- **Weapon view model:** rendered in its own pass with a separate field of view so the gun never clips through walls. Add sway, bob, recoil kick, ADS transition, reload animation, a muzzle flash with a brief point light, and shell ejection on High.
- **Effects:** bullet tracers, impact particles by surface (dust, sparks, wood chips), bullet-hole decals (pooled, max 64), blood puffs (with a setting to turn them off), grenade explosion with a camera shake.
- **Characters:**
  - Original soldiers in two team variants: blue or red armbands, helmet stripe and vest tint on one shared model.
  - Animations: idle, walk, run, strafe, crouch, jump, aim, fire, reload, throw, knife, hit flinch, death (or simple ragdoll).
  - Use the third-person weapon in hand and two levels of detail (LODs).
  - Enemy outlines or name tags show only when they are in direct view and close.

### Performance budgets (smooth is the top priority)
- 60 fps on a mid-range Android phone from about 2021, and at least 30 fps on low-end phones with the Low preset. iPhones should hold 60.
- At most 150 draw calls and 300k triangles on screen. Max texture size 1024 on phones. Keep memory under 400 MB, because iOS web views crash above that.
- **Quality presets:** Low, Medium and High. Auto-pick one on first launch with a 2-second benchmark. Add **dynamic resolution** that adjusts pixel ratio between 0.6 and 1.0 to hold the target frame rate.
- **No garbage-collection hitches:** use object pools for bullets, particles, decals, sounds and network messages, and avoid allocating memory every frame in hot code.
- **Asset pipeline:**
  - glTF/GLB with meshopt compression, and KTX2 (Basis) textures with mipmaps.
  - Merge static meshes by material, and use instancing for repeated props.
  - Write a `scripts/build-assets` step using gltf-transform.
- **Loading:**
  - The lobby opens within 4 s on 4G, and the first download stays under 15 MB.
  - Map assets load in the background while people are in the lobby.
  - Hashed file names with long cache headers make second launches fast.
- **Debug overlay:** FPS, frame time, draw calls, triangles, ping, packet loss, server tick.

### Assets (sources must allow game use)
- **Textures, HDRIs and props:** Poly Haven (CC0), ambientCG (CC0).
- **Characters and animations:** CC0 packs (for example Quaternius), or Mixamo (free with an Adobe account, so ask me to download them and you write the conversion script).
- **Weapons and props:** CC0 models (for example Kenney, Quaternius, Poly Pizza's CC0 filter), or CC-BY with attribution in `CREDITS.md` and an in-game credits screen.
- **Sound:** CC0 or royalty-free packs (for example Kenney audio, Sonniss GDC bundles, freesound CC0).
- **Greybox first:** build gameplay and networking on simple shapes, and swap in art later. Keep large raw source files out of git (use Git LFS or keep them outside the repo) and commit only built assets.

## 6. Controls
### Touch (main)
- Landscape only.
- **Left side:** a floating movement joystick (appears where your thumb lands in the left 40% of the screen), plus an extra fire button above it.
- **Right side:** swipe anywhere to look, with sensitivity and acceleration settings. A big fire button (dragging from it also aims), plus ADS, reload, jump, crouch, grenade and weapon swap buttons.
- **Multi-touch:** moving, looking and firing at the same time must work (3 touches).
- **HUD editor:** drag and resize buttons, save the layout to Telegram CloudStorage, and reset to the default.
- **Haptics:** a vibration when you hit an enemy, kill someone, or take damage.

### Desktop (Telegram Desktop or the web version)
- WASD and mouse, with pointer lock where the platform allows it.
- Rebindable keys.

## 7. Networking (the most important engineering part)
- **The server decides everything.** Node.js (LTS) with TypeScript. Use Colyseus (latest stable) for rooms, matchmaking by room code and reconnection, but send game state as **your own compact binary messages**, not automatic schema sync.
- **Shared simulation:** movement and collision code lives in `packages/shared` and runs on both client and server. Use the same Rapier physics engine (`@dimforge/rapier3d-compat`) and the same kinematic character controller settings.
- **Tick rates:** the server simulates at 60 Hz and sends snapshots at 30 Hz. Clients send inputs every frame, batched 2 at a time.
- **Smoothness techniques:**
  - *Client-side prediction:* your own movement shows instantly.
  - *Server reconciliation:* when a correction arrives, replay unacknowledged inputs, and smooth small errors instead of snapping.
  - *Interpolation:* other players are drawn about 100 ms in the past so they move smoothly.
  - *Lag compensation for hits:* the server rewinds hitboxes to what the shooter saw, capped at 200 ms. Tracers and muzzle flashes show instantly. The hit marker comes when the server confirms.
- **Snapshot format:** delta-compressed. Positions are 16-bit within map bounds, view angles 16-bit. Events: shots, hits, kills, grenades, respawns.
- **Bandwidth:** under 15 KB/s down and 5 KB/s up per player.
- **Basic cheat checks:** the server validates movement speed, fire rate, ammo, reload timing and line of sight for every hit. The client never decides damage. Rate-limit all messages.
- **Playable up to 150 ms round trip.** Show ping on the scoreboard. If a player is above 250 ms for 10 s, show them a warning.
- **Reconnecting:** if Telegram is backgrounded (for example by a phone call), keep the player's slot for 45 s. Their character is removed from the world and they respawn normally when they come back.
- **Transport:** secure WebSocket (wss) for v1. Measure what TCP stalls cost on mobile networks during testing. Only if they clearly hurt, add a WebRTC data-channel transport (for example geckos.io) as an option.

## 8. Telegram integration
- **Bot:** grammY (TypeScript).
  - `/play` in a group creates a room and posts a message with a **Join match** button. In groups this must be a URL button with the direct Mini App link `https://t.me/<bot>/<app>?startapp=<roomCode>`, because `web_app` buttons only work in private chats.
  - The bot edits that message live with both team rosters, for example Blue 3/4 and Red 4/4.
  - After each match the bot posts a **results card image**: winner, final score, MVP and each player's K/D.
  - `/stats`, `/leaderboard` and `/help` work in the group and in private chat.
- **Sign-in:** the client sends `Telegram.WebApp.initData`. The server checks it with the method in Telegram's Mini Apps documentation, rejects data older than 24 h, and uses the Telegram user id as the player id. Never trust `initDataUnsafe`.
- **WebApp API** (check `isVersionAtLeast` before each newer call):
  - Call `ready()` and `expand()`, then `requestFullscreen()`.
  - Show a "rotate your phone" screen until the device is in landscape, then call `lockOrientation()`.
  - `disableVerticalSwipes()` so swiping to look doesn't close the app, and `enableClosingConfirmation()` during a match.
  - Respect `safeAreaInset` and `contentSafeAreaInset` (the notch in landscape).
  - `BackButton` opens a leave-match confirmation. `HapticFeedback` handles vibrations. `CloudStorage` saves settings, HUD layout and graphics preset.
- **Dev mode:** outside Telegram, `?dev=1&user=<n>` gives mock users, enabled only when `NODE_ENV=development` and `DEV_AUTH=true`. It must be possible to fill a whole 8-player match with browser tabs and bots on one computer.

## 9. Lobby, teams and bots
- **Rooms:** up to 8 players. Whoever ran `/play` is the host.
- **Lobby screen** (see `02-team-lobby.png`):
  - Blue and Red columns with 4 slots each. Tap a column to join that team, and use Switch team to move.
  - The host can Shuffle, Balance teams by level, Add bot, kick players, and change map, score limit, time limit, bot difficulty and friendly fire (off by default).
  - Ready toggles. The host can start once at least 2 humans are in.
- **Mid-match joins:** players can join a match already in progress and are placed on the smaller team.
- **AI bots:**
  - Use a navmesh with recast-navigation-js.
  - Behaviour: move between lanes and objectives, take cover, and fight when they see an enemy.
  - Difficulty (Easy, Normal, Hard) sets reaction time, aim error and how they track.
  - Bots run on the server like players do. The same bots are used for automated tests.

## 10. HUD and screens
Follow `docs/references/` for layout and style.

- **In-match HUD (landscape):**
  - *Top centre:* team scores with the match timer.
  - *Top left:* a round minimap that rotates with you. Teammates show as blue arrows. Enemies appear only for 2 s after they fire.
  - *Top right:* kill feed, pause and scoreboard buttons.
  - *Centre:* dynamic crosshair, hit marker (with a different headshot sound), red arcs pointing to where damage came from, a kill banner (+100 and HEADSHOT), and a red vignette at low health.
  - *Bottom:* health bar in the centre, joystick on the left, action buttons on the right, and ammo next to the weapon card.
- **Screens:** main menu, Play with friends, Practice vs bots, loadout (weapon cards with stat bars), settings (sensitivity, aim help, auto-fire, graphics preset, FPS counter, volumes, HUD editor, credits), lobby, death screen ("killed by X with Y from Z m", respawn timer, change loadout), pause, scoreboard, and match end (victory or defeat, MVP, full scoreboard, XP bar, Rematch, Lobby, Share to group).
- **Visual identity:**
  - Sand, slate and signal yellow (#ffd23f), with team blue (#2f8cff) and red (#ff4545).
  - Fonts: Black Ops One for the logo, Rajdhani for the HUD, Inter for body text.
  - Angled corner cuts on buttons.

## 11. Audio
- 3D positional sound with the Web Audio API. Gunshots have near and far versions with an echo tail. Footsteps change with the surface (sand, metal, wood, concrete). Add reload foley, hit and kill confirmation sounds, grenade sounds, UI sounds, wind ambience and short menu music.
- Pool and limit how many sounds play at once.
- Use MP3 or AAC for iOS compatibility. Unlock audio on the first tap (iOS requires it).

## 12. Tech stack and repo layout
- A pnpm monorepo, TypeScript in strict mode everywhere:
  - `apps/client`: Vite + Three.js game.
  - `apps/server`: Colyseus game server and grammY bot. The bot may run as its own process.
  - `packages/shared`: config, protocol, maths, movement and weapons code.
  - `tools/`: asset build, map tools, load testing.
- SQLite (better-sqlite3 with Drizzle) for players, match history, stats and leaderboard.
- Vitest for unit tests and Playwright for smoke tests.
- Docker and docker-compose for deployment.

## 13. Testing
- **Unit tests:** damage and falloff, headshot rules, recoil and spread, grenade falloff, snapshot encode/decode, input replay, team balancing, scoring, and the win and draw rules.
- **Netcode harness:** headless bot clients play full matches under simulated network conditions (for example 100 ± 30 ms with 2% loss and 1% reordering). Assert that corrections stay small and rare, nobody desyncs, and hits are counted correctly.
- **Load test:** 4 rooms × 8 bots on one server process. Report CPU time per room tick.
- **Playwright smoke test:** a dev-mode match loads, a player moves and shoots, and the match ends.
- **Performance:** a scripted camera fly-through of each map that records frame times per preset. Report results in `docs/PERF.md`.
- **Device checklist:** low-end Android, mid-range Android and iPhone in the Telegram app, plus Telegram Desktop. Write what was tested and the results in `docs/DEVICE_TESTS.md`.

## 14. Deployment
- `docker compose up` runs the game server, the bot, and Caddy serving the client over HTTPS with Brotli compression.
- Settings come from `.env`, with a `.env.example` provided: `BOT_TOKEN`, `PUBLIC_URL`, `MINI_APP_SHORT_NAME`, `DATABASE_PATH`, `NODE_ENV`, `DEV_AUTH`.
- **Latency matters:** document running the game server on a small VPS in the region closest to all the players. Static files can sit behind a CDN.
- `README.md` covers BotFather setup (create the bot, create the Mini App, set commands, add the bot to the group), local development, testing and deployment.
- Never commit secrets.

## 15. Milestones
Work in this order. At the end of each one: tests pass, you commit, and you write a short report covering what works, how I can try it on my phone (a URL or QR code), and what's next.

1. **Scaffold:** monorepo, shared package, linting, GitHub Actions CI (type-check, test, build).
2. **Feel first, single player on a greybox map:**
   - Touch and mouse controls, the Rapier character controller, the Ranger AR hitting dummy targets, the basic HUD, the debug overlay.
   - **Exit test:** moving and shooting feel good at 60 fps on a phone. Don't move on until they do.
3. **Multiplayer core:**
   - Rooms, server-side movement with prediction, reconciliation and interpolation, shooting with lag compensation, health, death, respawn, Team Deathmatch scoring.
   - Tested with headless bots and two real browsers.
4. **Telegram:** `/play`, join links, initData sign-in, the team lobby, fullscreen and landscape, CloudStorage settings, the results card.
5. **Weapons:** all six guns plus the grenade and knife, recoil, ADS, the sniper scope, view-model animations (placeholders are fine), aim help and auto-fire, loadout and death screens.
6. **Dust Yard art pass:**
   - The modular kit, PBR materials, lighting, frozen shadows, effects, audio.
   - Quality presets, dynamic resolution, and a performance pass against the section 5 budgets.
7. **Characters:** soldier models with team variants, the animation state machine, hitboxes matched to the animations.
8. **AI bots:** navmesh, Practice mode, filling empty lobby slots.
9. **Rust Harbor and polish:** the second map, match-end screen, stats and leaderboard, HUD editor, kill feed, minimap, final sounds.
10. **Hardening and deployment:** reconnecting, load test, device tests, Docker deployment, README, final checklist.

## 16. Definition of done
- From our Telegram group, `/play` opens a lobby, 8 friends join Blue and Red, and we finish a full Team Deathmatch on Android and iPhone without crashes.
- **Smooth:** 60 fps on a mid-range Android phone with the default preset, no visible rubber-banding on normal 4G, and hits that feel fair up to about 120 ms ping.
- It looks like a polished mobile shooter with its own identity, matching the reference layouts and the section 5 target.
- The results card appears in the group after every match, and `/leaderboard` works.
- Bots fill empty slots, and Practice mode works alone.
- `CREDITS.md` lists every asset with its licence, and nothing is copied from another game.
- A new developer can run it locally and deploy it by following the README.

## 17. Not now
Don't build these yet, but keep the design open to them:
- More modes: Domination with 3 flags, Gun Game, Free-for-all.
- A killcam, a spectator mode, and gyroscope aiming (Telegram's Gyroscope API).
- Ranked matchmaking with strangers, clans, cosmetics, and payments with Telegram Stars.
- In-game voice chat. For now we use a Telegram voice chat alongside the game.
