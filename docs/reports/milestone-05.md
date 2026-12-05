# Milestone 5: Weapons

**State: done.**

## What works

- Six guns with invented names: **Ranger** (rifle), **Wasp** (submachine gun), **Longbow** (sniper
  rifle), **Breacher** (shotgun), **Anvil** (machine gun), and the **P9** sidearm everyone carries.
  Each has its own damage, range falloff, fire rate, recoil pattern, spread, magazine, reload time and
  movement speed. All the numbers are in `packages/shared/src/config/weapons.ts`.
- A grenade (hold to cook, release to throw, a preview arc while held) and a quick knife.
- Aiming down sights on every gun, and a scope overlay on the Longbow.
- First-person weapon models with animation for firing, reloading, swapping, sprinting, aiming, the
  knife and the throw.
- Aim help and auto-fire for touch (off, light, full; never through walls, never with a mouse).
- The loadout screen with stat bars, and the death screen: who killed you, with what, from how far, a
  respawn countdown and a weapon choice for the next life.

## How to try it

In a practice match, try each gun from the loadout screen (menu, or the death screen, or the pause menu
on desktop). On a phone, switch aim help between Off, Light and Full in Settings → Controls and see
which feels fair.

## Notes

- The weapon models and their animations are generated in code. They read clearly but are simple.
- 11 unit tests cover damage, falloff, head-shots and grenade falloff; the weapon handling is in the 32
  simulation tests.

## Next

Milestone 6: making Dust Yard look like a place.
