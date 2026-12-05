import '@fontsource/black-ops-one/400.css';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/inter/700.css';
import './styles/base.css';
import './styles/hud.css';
import './styles/screens.css';
import { bootReport, mark } from './platform/boot';
import { settings } from './platform/settings';
import { tg } from './platform/telegram';
import { hasWebGL2 } from './render/Renderer';
import { installIcons } from './ui/icons';
import { stage } from './ui/stage';

mark('code');
const params = new URLSearchParams(location.search);
const canvas = document.getElementById('scene') as HTMLCanvasElement;
const boot = document.getElementById('boot')!;

async function start(): Promise<void> {
  if (!hasWebGL2()) {
    boot.textContent = 'This device does not support WebGL 2, which Dustline needs. Try updating your browser or Telegram.';
    return;
  }
  if (params.has('perf')) {
    // the scripted fly-through behind docs/PERF.md; it needs no server, so it also runs on a phone
    const { startFlythrough } = await import('./dev/flythrough');
    boot.remove();
    await startFlythrough(canvas, params);
    return;
  }
  if (import.meta.env.DEV && params.has('view')) {
    const { startViewer } = await import('./dev/viewer');
    boot.remove();
    await startViewer(canvas, params);
    return;
  }
  settings.loadLocal();
  await tg.init();
  mark('telegram');
  installIcons();
  stage.mount(document.getElementById('ui')!);
  const { App } = await import('./app');
  mark('engine');
  const app = new App(canvas);
  mark('renderer');
  await app.boot(() => {
    boot.remove();
    document.body.dataset.ready = '1';
    mark('menu');
    if (params.has('debug')) setTimeout(() => console.info(`[boot] ${bootReport()}`), 8000);
  });
  if (import.meta.env.DEV) (window as unknown as { __app?: unknown }).__app = app;
  if (import.meta.env.DEV && params.has('autopilot')) {
    // plays the local player through the touch controls, for recording gameplay (pnpm record)
    const { startAutopilot } = await import('./dev/autopilot');
    startAutopilot(params);
  }
}

start().catch((e: unknown) => {
  console.error('[boot]', e);
  boot.textContent = 'Dustline could not start. Close it and open it again.';
});
