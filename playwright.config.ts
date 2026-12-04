import { defineConfig } from '@playwright/test';

/**
 * Browser smoke test. It starts the game server with test sign-in and the Vite dev server, then plays
 * through the menus and into a match. Rendering uses the software GL fallback so it runs on machines
 * and CI runners without a GPU; set PW_CHROME_PATH to use an installed Chrome instead of Playwright's.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 844, height: 390 },
    launchOptions: {
      executablePath: process.env.PW_CHROME_PATH || undefined,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
    },
  },
  webServer: [
    {
      command: 'pnpm --filter @dustline/server exec tsx src/index.ts',
      url: 'http://127.0.0.1:2567/api/config',
      reuseExistingServer: true,
      timeout: 60_000,
      env: {
        NODE_ENV: 'development',
        DEV_AUTH: 'true',
        PORT: '2567',
        BOT_TOKEN: '',
        DATABASE_PATH: './test-results/e2e.sqlite',
      },
    },
    {
      command: 'pnpm --filter @dustline/client exec vite --port 5173 --strictPort',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
