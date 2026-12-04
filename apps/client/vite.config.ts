import { defineConfig } from 'vite';

const GAME_SERVER = process.env.GAME_SERVER_URL ?? 'http://127.0.0.1:2567';

export default defineConfig({
  // relative asset paths, so the build works from any path a host serves it at
  base: './',
  server: {
    host: true,
    port: 5173,
    // tunnels used for testing on a phone (cloudflared, ngrok) come with their own host names
    allowedHosts: true,
    proxy: {
      // one origin for everything in development: /gs/... is the game server, HTTP and sockets alike
      '/gs': {
        target: GAME_SERVER,
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/gs/, ''),
      },
    },
  },
  preview: { host: true, port: 4173 },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 4600,
    rollupOptions: {
      output: {
        // the engine and the physics library change rarely: separate files stay cached across releases
        manualChunks(id: string) {
          if (id.includes('node_modules/three/')) return 'three';
          if (id.includes('@dimforge/rapier3d-compat')) return 'physics';
          if (id.includes('@colyseus/') || id.includes('msgpackr')) return 'net';
          return undefined;
        },
      },
    },
  },
});
