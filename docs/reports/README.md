# Milestone reports

One short report for each milestone in the brief: what works, how to try it, what is not done.

| # | Milestone | State |
|---|---|---|
| [1](milestone-01.md) | Scaffold | Done |
| [2](milestone-02.md) | Feel first | Built. **The exit test (60 fps and good feel on a phone) has not been run: no phone was available** |
| [3](milestone-03.md) | Multiplayer core | Done |
| [4](milestone-04.md) | Telegram | Built and unit-tested. **Never run against real Telegram: needs a bot token** |
| [5](milestone-05.md) | Weapons | Done |
| [6](milestone-06.md) | Dust Yard art pass | Done with generated art. Performance measured on a laptop only |
| [7](milestone-07.md) | Characters | Done with generated models |
| [8](milestone-08.md) | AI bots | Done |
| [9](milestone-09.md) | Rust Harbor and polish | Done |
| [10](milestone-10.md) | Hardening and deployment | Done except device tests and a real deployment, which need a phone, a token and a server |

## Trying it on your phone

The brief asks for a URL or a QR code with each report. There is neither, because nothing is hosted: the
project has no server and no bot token yet. Until it does, the way onto a phone is a tunnel from your
computer, which takes two commands:

```sh
pnpm dev
cloudflared tunnel --url http://localhost:5173
```

Open the `https://…` address it prints, with `/?dev=1&user=1` added, on the phone, and turn it sideways.
[docs/DEVELOPMENT.md](../DEVELOPMENT.md) has the details and the Telegram set-up. Each report below says what to look at once it is open.

## Where the code for each milestone is

The work was not committed one milestone at a time. The server side of milestones 3, 4 and 8 is in
commit `42e911e`, the whole browser client (milestones 2, 5, 6 and 7) is in `809d73c`, milestone 9 is in
`72f1fb6`, and milestone 10 is in `1757996` and the commit after it (which also adds the bots' cover
behaviour, part of milestone 8). Milestone 1 is `379ee44`.
