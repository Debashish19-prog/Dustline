# Performance

What was measured, on what, and how to repeat it. Measured on 5 December 2026.

**The one thing to know first:** no phone has been measured yet. Everything below comes from a laptop
(integrated AMD Radeon graphics, driven through headless Chrome). Counts that do not depend on the
machine (draw calls, triangles, download size, texture sizes) are settled. Frame rate and memory on real
phones are not, and the last section says how to settle them in about three minutes per phone.

## Against the budgets

| Budget | Measured | Status |
|---|---|---|
| At most 150 draw calls on screen | 84 at the worst moment (High preset, Dust Yard, eight soldiers in view) | Met |
| At most 300k triangles on screen | 47k at the worst moment | Met |
| Textures no larger than 1024 px | 256 px on Low, 512 px on Medium, 1024 px on High | Met |
| Memory under 400 MB | Game tab 204–235 MB on the laptop, of which the JavaScript heap is 30–34 MB | Met on the laptop; **not measured on a phone** |
| First download under 15 MB | 1.48 MB | Met |
| Lobby within 4 s on 4G | 1.0–1.6 s from a Join link, on a simulated slow phone | Met in simulation; **not measured on a phone** |
| 60 fps on a mid-range 2021 Android phone | 60 fps on the laptop on every preset; one frame costs 1.5–5.4 ms of the 16.7 ms available | **Not measured on a phone** |
| At least 30 fps on low-end phones on Low | — | **Not measured on a phone** |
| Server: four rooms of eight on one process | 0.8–0.9 ms per tick for all four rooms together (5% of the tick), with eight people a room or with one person and seven bots | Met |
| Network: at most 15 KB/s down, 5 KB/s up per player | 3.5–3.9 KB/s down, 0.9 KB/s up | Met |

## Frame times: the fly-through

`/?perf=1` flies a camera through each map on each preset. It stands at six of the map's hotspots at eye
height, turns a full circle at each, and glides over the rooftops to the next. Eight soldiers stand
around the route and a rifle is held in view, so the scene carries what a match carries, apart from
gunfire effects. Every frame's time is recorded.

Laptop, integrated AMD Radeon graphics (Renoir), headless Chrome with the GPU, canvas 844×390 CSS pixels
at device pixel ratio 2, `pnpm perf --gpu`:

| Map | Preset | fps | Average ms | 95% ms | 99% ms | Worst ms | Cost ms | Draw calls | Triangles | Lowest resolution scale |
|---|---|---|---|---|---|---|---|---|---|---|
| Dust Yard | Low | 60 | 16.7 | 16.8 | 16.8 | 17 | 1.6 | 49 | 31,876 | 1.00 |
| Dust Yard | Medium | 60 | 16.7 | 16.7 | 16.8 | 17 | 3.8 | 51 | 33,048 | 1.00 |
| Dust Yard | High | 60 | 16.7 | 16.7 | 16.8 | 17 | 5.4 | 84 | 47,240 | 1.00 |
| Rust Harbor | Low | 60 | 16.7 | 16.7 | 16.8 | 17 | 1.5 | 44 | 15,376 | 1.00 |
| Rust Harbor | Medium | 60 | 16.7 | 16.7 | 16.8 | 17 | 2.8 | 46 | 16,476 | 1.00 |
| Rust Harbor | High | 60 | 16.7 | 16.7 | 16.8 | 17 | 5.1 | 77 | 29,136 | 1.00 |

- **fps, average, 95%, 99%, worst** are frame times as the display saw them. The display refreshes at
  60 Hz, so 16.7 ms is the floor; these columns show that no frame was late.
- **Cost** is what one frame takes with the refresh limit removed (the scene is drawn several times in
  a row and timed). It is the number that says how much room is left: Low uses about a tenth of a frame
  on this machine, High about a third.
- **Lowest resolution scale** is how far dynamic resolution had to drop the pixel count. 1.00 means it
  never had to.
- Draw calls and triangles are the highest seen during the run. High is higher because it draws live
  shadows, soldiers included.

A practice match played on the same machine (twelve readings a minute apart from the in-game counter)
stayed at 60 fps on Medium in Dust Yard and on High in Rust Harbor, with one reading of 58.

**What this does and does not show.** A laptop's integrated GPU is several times faster than the
graphics chip of a mid-range 2021 phone, so 60 fps here is not 60 fps there. What it shows is the
margin: on a GPU four times slower, Low would cost about 6 ms and Medium about 15 ms of the 16.7 ms
frame, and dynamic resolution takes up the difference when a scene is heavier than that. On first launch
the game times its own scene and picks the preset, so a slower phone starts on Low without being asked.
That is an expectation, not a measurement.

## Memory

Measured during a practice match on the laptop, from the operating system's figure for the processes
(resident memory), with Chrome's own JavaScript heap figure beside it:

| | Game tab | JavaScript heap | GPU process |
|---|---|---|---|
| Medium, Dust Yard | 204 MB | 30 MB | 224 MB |
| High, Rust Harbor | 235 MB | 34 MB | 159 MB |
| An empty page, for comparison | 70–125 MB | — | about 197 MB |

Chrome's GPU process holds about 197 MB before the game has loaded anything, and the game moves that
figure by tens of megabytes at most, so the tab is the meaningful number: about 100–130 MB above an
empty page. The iOS limit the 400 MB budget comes from applies to the web view's own process, which is
measured differently, so this needs checking on an iPhone (Safari's Web Inspector, Timelines → Memory).

Effects, decals and sounds come from fixed-size pools, so memory should not grow during a match. That
has not been watched over a long session on a phone; it is on the device checklist.

## Download and start-up

`pnpm build` output, and what a first visit really fetches (Chrome, cache off):

| | Size |
|---|---|
| Scripts and styles, uncompressed | 5.09 MB |
| The same with Brotli (what Caddy and the game server send) | 1.37 MB |
| The same with gzip | 1.84 MB |
| **A first visit, everything included** | **1.48 MB** in 18 files |
| Of which needed before the first screen | 0.34 MB |
| Of which the physics library, fetched behind the first screen | about 1.17 MB |

There are no images, models or sound files to download: the game generates them when it starts.

Time from tapping a Join link to the lobby being on screen, best of three, in Chrome with its network and
CPU limits switched on to stand in for a phone:

| Connection | CPU | Lobby on screen | Able to start a match |
|---|---|---|---|
| 4 Mbit/s, 100 ms round trip | 4× slower | 1.6 s | 4.1 s |
| 9 Mbit/s, 80 ms round trip | 4× slower | 1.1 s | 3.4 s |
| 9 Mbit/s, 80 ms round trip | 2× slower | 1.0 s | 2.3 s |
| No limits | Laptop speed | 0.3 s | 0.8 s |

"Able to start a match" is when the physics library has arrived and the map has been built. Nobody waits
for it: people spend that time in the lobby choosing teams. Before the start-up was reordered, the lobby
itself took 4.1 s, 3.3 s, 2.2 s and 0.8 s under the same four conditions, because the physics library
and the 3D backdrop were loaded first.

Open the game with `?debug` and it logs one line of start-up timings to the console after eight seconds
(`[boot] code 340 · engine 560 · menu 660 · …`, in milliseconds).

## Server

`pnpm loadtest --seconds 40` (four rooms, eight connected players each, the server as its own process):

| | |
|---|---|
| Average tick, all four rooms together | 0.82 ms (4.9% of the 16.7 ms tick) |
| Worst single tick | 1.69 ms |
| CPU | 9.5% of one core |
| Memory | 230 MB |
| Download per player | 3.94 KB/s |
| Players disconnected | 0 |

With eight connected players the server runs no bots of its own. The other extreme is
`pnpm loadtest --players 1 --seconds 40`: four practice rooms, each with one connected player and seven
Hard bots that the server has to think for.

| | |
|---|---|
| Average tick, all four rooms together | 0.88 ms (5.3% of the tick) |
| Worst single tick | 3.73 ms |
| CPU | 8.4% of one core |
| Memory | 231 MB |

The netcode harness (`pnpm harness`, run by hand) plays a match with four headless clients over a
simulated connection of 100 ms ping, ±20 ms of jitter and 2% of packets lost, and measures 3.5–3.8 KB/s
down and 0.9 KB/s up per player.

## Measuring on a phone

1. Get the game onto an `https` address the phone can reach ([DEVELOPMENT.md](DEVELOPMENT.md), "Try it on a phone").
2. Open that address with `/?perf=1` added. It needs no sign-in and works inside Telegram or in the
   phone's browser. Turn the phone sideways and leave it alone for about three minutes.
3. The table that appears is the one above. Copy it into `docs/DEVICE_TESTS.md` with the phone's name.
   `?perf=1&q=low` runs one preset and `&map=dust-yard` one map, for a shorter run.

What to look for: **fps** at 60 (or 30 on a low-end phone on Low), **99%** close to the average (no
hitching), and **lowest resolution scale** not pinned at 0.60 (which would mean the preset is too heavy
for that phone and the next one down should be its default).

During a real match, Settings → Graphics → *Performance readout* shows fps, frame time, draw calls and
triangles in the corner, and `&debug` adds ping and the network readout.

## Repeating these numbers

| Command | Gives |
|---|---|
| `pnpm perf --gpu` | The fly-through table, on this machine's GPU. Needs the game running (`pnpm dev`). |
| `pnpm perf` | The same with software rendering. Draw calls and triangles are right; frame times mean nothing. |
| `pnpm build` | The download sizes, printed by the compression step. |
| `pnpm loadtest --seconds 40` | The server table. Add `--players 1` for the rooms full of bots. |
| `pnpm harness` | The network figures, with the connection quality as options. |
