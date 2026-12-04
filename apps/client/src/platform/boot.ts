/**
 * Start-up timing. Each stage leaves a mark that the browser's performance tools show, and `bootReport()`
 * turns them into one line: milliseconds since the page began loading. Open the game with ?debug to have
 * the line logged, which is how the load-time figures in docs/PERF.md were taken.
 */
const PREFIX = 'dustline:';

export function mark(stage: string): void {
  // only the first time a stage is reached counts
  if (performance.getEntriesByName(PREFIX + stage).length === 0) performance.mark(PREFIX + stage);
}

export function bootReport(): string {
  return performance
    .getEntriesByType('mark')
    .filter((m) => m.name.startsWith(PREFIX))
    .map((m) => `${m.name.slice(PREFIX.length)} ${Math.round(m.startTime)}`)
    .join(' · ');
}
