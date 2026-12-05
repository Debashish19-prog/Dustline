# Dustline

An original 4v4 team shooter that runs as a Telegram Mini App. Blue against Red, up to eight people from
one group chat, with bots filling the empty places. First team to the kill limit wins.

- `/play` in a group opens a lobby and posts a **Join match** button.
- Everyone picks a side, the host starts, and the match runs in landscape inside Telegram.
- A results card is posted to the group when it ends. `/stats` and `/leaderboard` keep score.
- Practice against bots works alone, without a group.

Two maps (Dust Yard and Rust Harbor), six guns, a grenade and a knife. All art and sound are generated
in code; see [CREDITS.md](CREDITS.md).

| Dust Yard | Rust Harbor |
|---|---|
| ![Plan of Dust Yard](docs/maps/dust-yard.png) | ![Plan of Rust Harbor](docs/maps/rust-harbor.png) |

## Contents

- [Run it on your computer](#run-it-on-your-computer)
- [Try it on a phone](#try-it-on-a-phone)
- [Set up the Telegram bot](#set-up-the-telegram-bot)
- [Deploy](#deploy)
- [Settings](#settings)
- [Tests and tools](#tests-and-tools)
- [How the code is laid out](#how-the-code-is-laid-out)
- [More documents](#more-documents)

## Run it on your computer

You need Node 22.12 or newer and pnpm 12 (`corepack enable` gives you the right pnpm).

```sh
pnpm install
cp .env.example .env      # the defaults are right for local play; no bot token is needed yet
pnpm dev
```

`pnpm dev` starts the game server on port 2567 and the client on port 5173. Open:

```
http://localhost:5173/?dev=1&user=1
```

`?dev=1&user=<n>` signs you in as test player *n*. It only works because `.env` has
`NODE_ENV=development` and `DEV_AUTH=true`; a production server ignores it.

- **Play alone:** choose *Practice vs bots*.
- **Fill a match on one computer:** open the same address in more tabs with `user=2`, `user=3` and so on.
  In the first tab choose *Play with friends* and *Create a room*; in the others add `&room=<code>` to
  the address, or type the code under *Play with friends*. Bots take whatever places are left.
- **Desktop controls:** click the game to capture the mouse. `W A S D` move, mouse looks, left button
  fires, right button aims, `Shift` sprints, `Space` jumps, `C` crouches, `R` reloads, `Q` or `1`/`2`
  swaps weapon, `G` throws a grenade (hold to cook), `V` knifes, `Tab` shows the scoreboard, `Esc` opens
  the pause menu. Keys can be changed in Settings.
- **Useful address options:** `&desktop=1` forces mouse and keyboard on a touch laptop, `&debug` shows
  the frame and network readout, `?view=1&map=rust-harbor` is a free-flying map viewer (development
  only), and `?perf=1` runs the performance fly-through.

## Try it on a phone

The phone needs an `https` address. The quickest way is a tunnel to the client's port; the client
forwards everything the game server needs, so one tunnel is enough:

```sh
pnpm dev
cloudflared tunnel --url http://localhost:5173      # or: ngrok http 5173
```

Open the `https://…` address the tunnel prints on the phone, with `/?dev=1&user=1` added, and turn the
phone sideways. That is the game in the phone's browser, without Telegram.

To open it **inside Telegram**, set up the bot as described next, with the tunnel address as the Mini
App's URL. A tunnel address changes every time you start it, so for anything longer than a test session
use a real server ([Deploy](#deploy)).

## Set up the Telegram bot

All of this happens in a chat with [@BotFather](https://t.me/BotFather).

1. **Create the bot.** Send `/newbot`, choose a name and a username. BotFather replies with a token.
   Put it in `.env` as `BOT_TOKEN`. Never commit it.
2. **Create the Mini App.** Send `/newapp`, pick the bot, and give a title, a short description and a
   640×360 picture. When asked for the **Web App URL**, give the address the game is served from (your
   `PUBLIC_URL`, or the tunnel address while testing). When asked for a **short name**, use `play`, or
   put whatever you choose in `.env` as `MINI_APP_SHORT_NAME`. The game's direct link is then
   `https://t.me/<bot username>/<short name>`.
3. **Let the bot into groups.** `/setjoingroups` → *Enable*. Leave group privacy on; the bot only needs
   to see commands.
4. **Commands.** The bot registers `/play`, `/stats`, `/leaderboard` and `/help` by itself when it
   starts. Nothing to do in BotFather.
5. **Start the server** (`pnpm dev`, or the deployment below) and check the log for
   `[bot] @<your bot> is listening`.
6. **Add the bot to your group** and send `/play`. The message that appears has a **Join match** button;
   it shows both teams filling up as people join.

`BOT_TOKEN` also switches on real sign-in: the server checks Telegram's signed launch data on every
connection and rejects anything older than 24 hours.

## Deploy

**Where:** put the game server close to the players. It is a real-time game, and every 50 ms of distance
is felt. A small VPS (1 vCPU, 1 GB) in the region nearest your group is plenty: four full matches at once
use about a tenth of one core. The client's files never change once built, so they can sit behind a CDN
if you like.

**With Docker** (the game server, the bot and Caddy with automatic HTTPS):

```sh
cp .env.example .env
# edit .env: BOT_TOKEN, PUBLIC_URL=https://your.domain, MINI_APP_SHORT_NAME,
#            INTERNAL_API_SECRET=<any long random text>
docker compose up -d --build
```

Point your domain's DNS at the machine and open ports 80 and 443. Caddy gets the certificate by itself.
The database lives in the `data` volume; back that up.

| Service | What it does |
|---|---|
| `game` | Rooms, the simulation, the HTTP API, the database. Sends the lobby message and the results card. |
| `bot` | Receives Telegram commands and asks `game` to open rooms. |
| `caddy` | HTTPS. Serves the client (Brotli copies are made at build time) and passes the API and the game's WebSockets to `game`. |

> The Docker files were written and reviewed but **not run**: the machine this was built on has no
> Docker. What was run is the same thing by hand — a production-only install, the built server and the
> built client in the image's folder layout — and that works. Treat the first `docker compose up` as a
> test and read its log.

**Without Docker** the game server can do everything alone, including serving the client and running the
bot. Put any HTTPS reverse proxy that passes WebSockets in front of it:

```sh
pnpm install
pnpm build
NODE_ENV=production BOT_TOKEN=… PUBLIC_URL=https://your.domain node apps/server/dist/index.js
```

`GET /health` reports rooms, players, tick cost and memory.

## Settings

Everything comes from `.env` (see `.env.example`).

| Name | Meaning |
|---|---|
| `BOT_TOKEN` | Token from BotFather. Without it there is no Telegram sign-in and no chat messages. |
| `PUBLIC_URL` | The `https` address the game is served from. Required in production. |
| `MINI_APP_SHORT_NAME` | The Mini App's short name from `/newapp`. Default `play`. |
| `DATABASE_PATH` | SQLite file. Default `./data/dustline.sqlite`. |
| `NODE_ENV` | `development` or `production`. Anything else counts as production. |
| `DEV_AUTH` | `true` allows `?dev=1&user=<n>` test players, and only together with `NODE_ENV=development`. |
| `PORT` | Game server port. Default 2567. |
| `INTERNAL_API_SECRET` | Shared by the bot and the game server when they run as separate processes. |
| `GAME_SERVER_URL` | Where the separate bot process reaches the game server. |
| `BOT_IN_PROCESS` | `false` keeps the bot out of the game server process (Docker runs it separately). |

## Tests and tools

| Command | What it does |
|---|---|
| `pnpm check` | Lint, type-check, unit tests and a production build. Run this before committing. |
| `pnpm test` | Unit tests: damage, recoil, snapshots, input replay, scoring, maps, bots, rooms, sign-in, the Telegram bot, and whole matches played by bots and by headless clients. |
| `pnpm e2e` | Browser smoke test: menus, a practice match played to the results screen, two players in one lobby. Uses software rendering, so it runs without a GPU. Set `PW_CHROME_PATH` to use an installed Chrome. |
| `pnpm harness` | The netcode harness: a match played by headless clients over a simulated bad connection (100 ms ping, 20 ms jitter, 2% loss unless told otherwise). |
| `pnpm loadtest` | Fills four rooms with eight players each and reports the cost of a server tick. `--players 1` fills them with bots instead. |
| `pnpm perf` | Runs the camera fly-through of every map on every graphics preset in headless Chrome and prints frame times, draw calls and triangles. `--gpu` uses the machine's GPU. |
| `pnpm maps` | Prints what each map contains and redraws the plans in `docs/maps/`. |
| `pnpm build-assets` | Builds art from `assets-src/` into the client (WebP textures, compressed models). There is nothing to build today: everything is generated in code. |

CI (`.github/workflows/ci.yml`) runs `pnpm check` and the browser test on every push.

## How the code is laid out

```
apps/client        the game in the browser: Vite, three.js, the HUD and menus (plain DOM)
apps/server        Colyseus rooms, the HTTP API, SQLite, the Telegram bot and the results card
packages/shared    everything both sides must agree on: weapons, movement, physics, netcode,
                   message formats, maps, match rules, and the bots' brains
tools              load test, netcode harness, performance run, map and asset tools
e2e                Playwright smoke test
docker             Dockerfile and Caddy configuration
docs               decisions, performance, device tests, milestone reports, reference mock-ups
```

Three things are worth knowing before changing anything:

- **One simulation.** `packages/shared/src/sim` is run by the server, by the client's prediction, by the
  bots and by the tests. A weapon or movement number is changed once, in `packages/shared/src/config`.
- **The server decides.** Clients send inputs and draw what the server says. Shots are checked on the
  server against where targets were when the shooter fired.
- **Maps are data.** A map is a JSON list of kit pieces in `packages/shared/src/maps`. Collision, meshes,
  the bots' navigation and the tests are all built from that list.

## More documents

- [docs/DECISIONS.md](docs/DECISIONS.md): what the brief left open, and what was chosen.
- [docs/PERF.md](docs/PERF.md): measured frame times, draw calls, download size, memory, server cost.
- [docs/DEVICE_TESTS.md](docs/DEVICE_TESTS.md): the device checklist and what has been tested so far.
- [docs/reports/](docs/reports/): a short report for each milestone.
- [CREDITS.md](CREDITS.md): every asset and library, with its licence.
