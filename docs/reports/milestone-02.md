# Milestone 2: Feel first

**State: built. The exit test has not been run.**

The brief says not to move on until moving and shooting feel good at 60 fps on a phone. No phone was
available to the build, so that judgement has not been made by anyone. Work continued past this point on
the strength of desktop testing. **This is the first thing to check on a real phone**, and anything that
feels wrong here outranks everything in the later milestones.

## What works

- Touch controls: a floating joystick on the left, swipe to look on the right, with separate buttons for
  fire, aim, reload, jump, crouch, grenade, knife and weapon swap. Two thumbs work at once.
- Mouse and keyboard, with mouse capture and rebindable keys.
- Movement on Rapier's character controller: walk, sprint, crouch, jump, step-up, slopes. It runs at a
  fixed 60 steps a second whatever the frame rate.
- The Ranger rifle with recoil, spread that grows with sustained fire, and aiming down sights.
- A HUD with crosshair, hit marker, health and ammunition, and a debug readout: fps, frame time, draw
  calls, triangles, ping, late snapshots, server tick.

The greybox map and the dummy targets of this milestone were replaced by the real map and by bots in
later milestones; they are not in the repository any more.

## How to try it

Open the game on the phone (see the [reports index](README.md)), choose **Practice vs bots**, pick
*Easy*, and play a few minutes. Things to judge:

- Does the view follow the thumb exactly, with no lag and no sudden jumps?
- Is the look speed right? Settings → Controls has sensitivity and swipe acceleration.
- Does walking start and stop when the thumb does?
- Is the frame counter at 60? Settings → Graphics → *Performance readout* shows it.

For numbers instead of feel, open the address with `/?perf=1` (see `docs/PERF.md`).

## Not done

- The phone test itself.

## Next

Milestone 3: the same movement, but decided by a server.
