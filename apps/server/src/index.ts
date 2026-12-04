/** Game server entry point: rooms and sockets, the HTTP API, the database and (optionally) the bot. */
import { startServer } from './app';
import { envProblems, loadEnv } from './env';

const env = loadEnv();
const problems = envProblems(env);
if (problems.length > 0) {
  for (const p of problems) console.error(`[config] ${p}`);
  process.exit(1);
}

// A rejected promise nobody was waiting on should never end a server full of players: log it and carry on.
// A real uncaught exception leaves the process in an unknown state, so that one does exit, and whatever
// supervises us (Docker's restart policy) starts a clean copy.
process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandled rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[server] uncaught exception, exiting:', err);
  process.exit(1);
});

const running = await startServer(env);

let closing = false;
const shutdown = (signal: string): void => {
  if (closing) return;
  closing = true;
  console.log(`[server] ${signal} received, closing rooms`);
  // give up after ten seconds rather than hang a deploy
  setTimeout(() => process.exit(1), 10_000).unref();
  void running.stop().finally(() => process.exit(0));
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
