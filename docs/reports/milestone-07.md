# Milestone 7: Characters

**State: done, with generated models.**

## What works

- A soldier model in Blue and Red variants, built and skinned in code, with a simpler version at
  distance.
- Animation without clips: eleven bones are posed every frame from what the server reports, blending
  standing, running, sprinting, strafing, crouching, being in the air, aiming, reloading, a knife swing
  and falling dead. A footstep sound plays when a foot comes down.
- The weapon each player holds is shown in their hands.
- Enemies in plain sight get a thin red outline. Name tags show over team-mates within 70 m and over
  enemies in sight within 32 m.
- Three hit zones (head, torso, limbs) that follow the stance, standing or crouched. The drawn model is
  posed to stay inside them, so a shot that looks like a head-shot is one.

## How to try it

Play a practice match and watch the bots move. Or, on a computer with `pnpm dev` running, open
`http://localhost:5173/?view=1&chars=1` for a row of soldiers in every pose.

## Notes

- The models are simple shapes, like the rest of the generated art.
- Hit zones follow stance, not individual animation frames: a soldier leaning in an animation is still
  hit where the server's capsule is. How far the drawn model can stray from it has not been measured.

## Next

Milestone 8: bots.
