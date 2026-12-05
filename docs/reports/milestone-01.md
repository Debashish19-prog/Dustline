# Milestone 1: Scaffold

**State: done.**

## What works

- A pnpm monorepo in strict TypeScript: `apps/client`, `apps/server`, `packages/shared`, `tools`.
- The shared package is used as TypeScript source by everything, so there is no build order and no
  stale output.
- ESLint, Prettier, Vitest, and a GitHub Actions workflow that lints, type-checks, tests and builds on
  every push, then runs the browser test.
- `.env.example` with every setting, and a `.gitignore` that keeps `.env`, databases and raw art out.

## How to try it

```sh
pnpm install
pnpm check      # lint, type-check, tests, build
```

Nothing to see on a phone at this stage.

## Notes

- The brief names the repository `/Dustline`. That path does not exist; the project is the `Dustline`
  folder that already held the brief.
- TypeScript is 6.0 rather than 7 because the lint tooling does not support 7 yet.

## Next

Milestone 2: movement and shooting on a greybox map.
