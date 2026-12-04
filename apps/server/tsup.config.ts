import { defineConfig } from 'tsup';

/**
 * Two programs come out of the server package: the game server and the stand-alone bot. The shared
 * simulation is TypeScript source and the physics library belongs to it, so both are bundled in;
 * everything else (native modules included) stays in node_modules.
 */
export default defineConfig({
  entry: { index: 'src/index.ts', bot: 'src/bot/main.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  splitting: true,
  sourcemap: true,
  minify: false,
  noExternal: [/^@dustline\//, '@dimforge/rapier3d-compat'],
  // CommonJS packages bundled into an ES module still expect require() to exist
  banner: {
    js: "import { createRequire as __dustlineRequire } from 'node:module'; const require = __dustlineRequire(import.meta.url);",
  },
});
