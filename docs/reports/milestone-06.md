# Milestone 6: Dust Yard art pass

**State: done, with generated art. Performance measured on a laptop only.**

## What works

- **Dust Yard**: a market town in late-afternoon sun, built from a kit of about twenty piece types
  (walls, stairs, crates, stalls, awnings, a truck and more). A long street on the west, the market
  square in the middle, tight alleys on the east, and a rooftop route. See `docs/maps/dust-yard.png`.
- Materials with colour and normal maps, all drawn by code (no normal maps on Low). A sky, sunlight, sky lighting,
  shadows that are drawn once and kept, and contact shading baked into the geometry.
- Effects: muzzle flashes, tracers, impacts that differ by surface, bullet holes, blood, explosions,
  spent cases and grenades in flight.
- Sound, all synthesised: gunshots near and far with an echo tail, footsteps by surface, reloads, hit
  and kill confirmations, grenades, interface clicks, wind, and menu music. Positional, pooled, and
  unlocked on the first tap.
- Three graphics presets, a first-launch speed test that picks one, and dynamic resolution.

## Against the budget

At most 84 draw calls and 47k triangles, against 150 and 300k. Textures are 256, 512 or 1024 px by
preset. 60 fps on all presets on a laptop's integrated GPU. `docs/PERF.md` has the tables.

## How to try it

Practice on Dust Yard. For the performance numbers on your phone, open the address with `/?perf=1` and
wait three minutes.

## Notes

- There is no bought or downloaded art or sound (the three fonts are open-licensed, see `CREDITS.md`).
  Getting some needs your account and your choice; when there are any, `pnpm build-assets` is ready for
  them and `CREDITS.md` has the table to fill in.
- The generated art has its own look (flat, clean, sand and slate) but it is not the work of an artist.
  Whether it meets "looks like a polished mobile shooter" is your call to make on a phone.

## Next

Milestone 7: soldiers.
