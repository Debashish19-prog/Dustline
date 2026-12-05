# Milestone 4: Telegram

**State: built and unit-tested. Never run against real Telegram.**

Everything here needs a bot token from BotFather and an `https` address, and the project has neither.
The code follows Telegram's documentation and is tested against stand-ins, which is not the same as
having seen it work. Expect to find something when it first meets the real thing.

## What works (in tests)

- **Sign-in.** The client sends Telegram's signed launch data; the server checks the signature with the
  bot token, rejects data older than 24 hours, and uses the Telegram user id as the player. Tested
  against correctly signed, wrongly signed, tampered, expired and malformed data. The unsigned copy of
  the data is used for two things only: the name shown before sign-in finishes, and the room code a
  Join link carries. Neither is trusted for anything; the server decides who the player is and whether
  they may enter the room.
- **The bot.** `/play` opens a room for the chat with the sender as host. `/stats`, `/leaderboard` and
  `/help` answer in groups and in private. Tested by feeding the bot the updates Telegram would send.
- **The lobby message.** Posted to the chat with a **Join match** button that is a plain link to the
  Mini App (`https://t.me/<bot>/<app>?startapp=<code>`), since `web_app` buttons do not work in groups.
  It is edited as people join, at most once every 2.5 seconds.
- **The results card.** A 1200×675 picture with the winner, the score, the MVP and everyone's kills,
  deaths and assists, posted with a Rematch link. If the picture cannot be sent, a text version is.
- **In the Mini App:** `ready`, `expand`, fullscreen, the rotate-your-phone screen and orientation lock,
  vertical swipes disabled, closing confirmation during a match, safe-area insets, the back button,
  haptics, and settings saved in CloudStorage. Each call checks the Telegram version first.
- **Test players.** `?dev=1&user=<n>` signs in without Telegram, only when the server has both
  `NODE_ENV=development` and `DEV_AUTH=true`.

## How to try it

Follow "Set up the Telegram bot" in [docs/DEVELOPMENT.md](../DEVELOPMENT.md), with a tunnel address as the Mini App's URL. Then, in a
group with the bot: `/play`, tap **Join match**, and work through the first two sections of
`docs/DEVICE_TESTS.md`.

## Not done

- Any run against Telegram. This needs you: the token, the Mini App registration, and a group.

## Next

Milestone 5: the rest of the weapons.
