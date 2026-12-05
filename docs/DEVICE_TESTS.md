# Device tests

**Status on 5 December 2026: no real phone and no real Telegram client has been tested.** The game has
only been run in desktop Chrome on the development laptop, by automated scripts. Testing in Telegram
needs a bot token and an `https` address, which this project does not have yet.

This document is the checklist to run once it does, with a table to fill in for each device.

## What has been tested, and how

| Where | How | Result |
|---|---|---|
| Desktop Chrome, mouse and keyboard | Playwright smoke test (`pnpm e2e`) and scripted play: menus, practice match to the results screen, rematch, two players in one lobby and match, reconnect after a reload and after a network drop | Works |
| Desktop Chrome pretending to be a touch phone (844×390, touch events) | Scripted taps and drags: joystick, look, fire, HUD editor | Works. This checks the code paths, not how the controls feel under a thumb |
| Desktop Chrome on the laptop's GPU | Fly-through and a practice match | 60 fps on all presets (`docs/PERF.md`) |
| Sign-in with Telegram's launch data | Unit tests against the signing method in Telegram's documentation, including expired, tampered and wrongly signed data | Works. Never run against a real Telegram client |
| The bot's commands, the live lobby message and the results card | Unit tests that feed the bot the updates Telegram would send and record every call it makes back; the card is drawn and checked to be a picture | Works. Never sent to a real chat |

## Devices to cover

At least one of each. The brief names these four.

| | Device, OS and Telegram version | Tester | Date |
|---|---|---|---|
| Low-end Android (2–3 GB RAM, for example a Snapdragon 4-series or Helio G-series phone) | | | |
| Mid-range Android from about 2021 (for example Snapdragon 7-series) | | | |
| iPhone | | | |
| Telegram Desktop (Windows, macOS or Linux) | | | |

## Checklist

Mark each line **pass**, **fail** (with a note) or **n/a**, once per device.

### Opening the game

- [ ] `/play` in the group posts a message with a **Join match** button.
- [ ] The button opens the game and lands in that room's lobby, without a sign-in step.
- [ ] The lobby is on screen within 4 seconds on mobile data.
- [ ] The lobby message in the chat updates as people join and switch teams.
- [ ] Opening the bot's own Mini App link (no room) lands on the main menu, signed in with the right name.

### Screen and system

- [ ] In portrait, the "rotate your phone" screen shows; turning the phone removes it.
- [ ] The game goes fullscreen and stays in landscape (Telegram 8.0 or newer).
- [ ] Nothing important sits under the notch, the camera cut-out or the home bar. Check both landscape
      directions.
- [ ] Swiping down while looking around does not start closing the game.
- [ ] Telegram's back button during a match asks before leaving.
- [ ] Closing the game during a match asks for confirmation.
- [ ] Sound starts after the first tap. On iPhone, also check with the ring/silent switch in both
      positions and note what happens.
- [ ] Vibration fires on button presses, hits and kills, and stops when switched off in Settings. (In a
      plain browser outside Telegram an iPhone cannot vibrate from a web page; that is expected.)

### Controls

- [ ] The left thumb moves, the right thumb looks, and both work at the same time.
- [ ] Fire, aim, reload, jump, crouch, grenade (hold to cook), knife and weapon swap all respond.
- [ ] Pushing the stick far forward sprints.
- [ ] Aim help (Light, Full) and auto-fire can be switched in Settings and behave as described there.
- [ ] The HUD editor moves and resizes controls, and the layout is still there after closing and
      reopening the game, and on a second device with the same Telegram account.
- [ ] Telegram Desktop: mouse capture, all keys, and rebinding a key in Settings.

### A full match

- [ ] Eight people (or people plus bots) play a full match to the score limit without a crash or a reload.
- [ ] Movement feels immediate; there is no rubber-banding on Wi-Fi or on mobile data.
- [ ] Hits register where they were aimed at up to about 120 ms ping (the readout shows ping).
- [ ] Switching from Wi-Fi to mobile data mid-match shows "reconnecting" and returns to the match with
      score and team kept.
- [ ] Locking the phone for ten seconds and unlocking returns to the match.
- [ ] The results screen appears for everyone, Rematch and Lobby work, and **Share to group** opens
      Telegram's share sheet.
- [ ] The results card is posted to the chat with the right winner, score, MVP and K/D.
- [ ] `/stats` and `/leaderboard` reflect the match.

### Performance

Run the fly-through on each device: open the game's address with `/?perf=1` added, hold the phone in
landscape and wait about three minutes. Paste the table it shows here.

- [ ] Mid-range Android and iPhone: 60 fps on the preset the game chose by itself.
- [ ] Low-end Android: at least 30 fps on Low.
- [ ] "Lowest resolution scale" is not stuck at 0.60 on the chosen preset.
- [ ] After two matches in a row the game has not been reloaded or closed by the system (memory).
      On iPhone, Safari's Web Inspector (Timelines → Memory) should stay under 400 MB.
- [ ] The phone is warm at most, not hot, after a ten-minute match.

## Results

Copy this block for each device.

```
Device:
OS / Telegram version:
Connection:
Preset the game chose:

Fly-through table:

Checklist failures and notes:
```

*No results yet.*
