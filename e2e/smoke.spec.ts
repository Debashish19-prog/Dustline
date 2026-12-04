import { expect, test, type Page } from '@playwright/test';

/** What the dev build exposes for tests. */
interface GameProbe {
  session: {
    alive: boolean;
    ready: boolean;
    predictor: { state: { x: number; y: number; z: number; mag0: number } };
  };
  characters: { list: { slot: number; present: boolean; name: string }[] };
}

const probe = <T>(page: Page, fn: (g: GameProbe) => T): Promise<T> =>
  page.evaluate(`(${fn.toString()})(window.__game)`) as Promise<T>;

/** A fresh browser has no settings: skip the first-launch speed test and use the cheapest preset. */
async function open(page: Page, user: number, room = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!localStorage.getItem('dustline.settings.v1'))
      localStorage.setItem('dustline.settings.v1', JSON.stringify({ measured: 'low', quality: 'low' }));
  });
  await page.goto(`/?dev=1&user=${user}&desktop=1${room ? `&room=${room}` : ''}`);
  // opened with a room code the game goes straight to that lobby, without stopping at the menu
  if (room) await expect(page.locator('.lob')).toBeVisible({ timeout: 60_000 });
  else await expect(page.locator('.online')).toContainText('Signed in', { timeout: 60_000 });
}

async function waitAlive(page: Page): Promise<void> {
  await expect(page.locator('.hud')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate('Boolean(window.__game && window.__game.session.alive)'), { timeout: 60_000 }).toBe(true);
}

test('the menu loads and signs the test player in', async ({ page }) => {
  await open(page, 11);
  await expect(page.locator('.logo')).toHaveText('DUSTLINE');
  await expect(page.locator('.menu').getByText('Practice vs bots')).toBeEnabled();
  await page.getByText('Loadout', { exact: true }).click();
  await page.getByText('Wasp', { exact: true }).click();
  await expect(page.locator('.winfo h3')).toHaveText('Wasp');
  await page.locator('.stop .chip').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByText('Graphics', { exact: true }).click();
  await expect(page.getByText('Performance readout')).toBeVisible();
});

test('a practice match starts, and the player can move and shoot', async ({ page }) => {
  await open(page, 12);
  await page.locator('.menu').getByText('Practice vs bots').click();
  await page.getByText('Start', { exact: true }).click();
  await waitAlive(page);
  // wait out the countdown
  await page.waitForTimeout(3500);
  const before = await probe(page, (g) => ({ ...g.session.predictor.state }));

  await page.locator('.hud').click({ position: { x: 420, y: 200 } });
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyS');
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();

  const after = await probe(page, (g) => ({ ...g.session.predictor.state }));
  const moved = Math.hypot(after.x - before.x, after.z - before.z);
  expect(moved).toBeGreaterThan(0.5);
  expect(after.mag0).toBeLessThan(before.mag0);
  await expect(page.locator('.score')).toBeVisible();
});

test('a practice match plays through to the results screen', async ({ page }) => {
  // the shortest match there is: first to 20 against hard bots, who do most of the scoring
  test.setTimeout(480_000);
  await open(page, 13);
  await page.locator('.menu').getByText('Practice vs bots').click();
  await page.getByText('Hard', { exact: true }).click();
  await page.getByText('20', { exact: true }).click();
  await page.getByText('Start', { exact: true }).click();
  await waitAlive(page);

  await expect(page.locator('.end')).toBeVisible({ timeout: 420_000 });
  await expect(page.locator('.vic h2')).toHaveText(/VICTORY|DEFEAT|DRAW/);
  // all eight players are on the scoreboard, and one side reached the limit
  await expect(page.locator('.end .sb tbody tr:not(.gap)')).toHaveCount(8);
  const line = (await page.locator('.vic p').textContent()) ?? '';
  expect(line).toMatch(/\b20\b/);
  await expect(page.locator('.ebot').getByText('Rematch', { exact: true })).toBeVisible();
});

test('two players meet in a lobby and enter the same match', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await open(a, 21);
  await a.getByText('Play with friends').click();
  await a.getByText('Create a room').click();
  await expect(a.locator('.lob')).toBeVisible();
  const title = (await a.locator('.ltop h2').textContent()) ?? '';
  const code = title.replace('ROOM', '').trim();
  expect(code).toMatch(/^[A-Z0-9]{3,8}$/);

  await open(b, 22, code);
  await expect(a.locator('.slot:not(.empty)')).toHaveCount(2);
  await expect(b.locator('.slot.me')).toHaveCount(1);

  await b.getByText('Ready', { exact: true }).click();
  await expect(a.locator('.rdy')).toHaveText('2 of 2 ready');
  await a.getByText('Start match').click();

  await waitAlive(a);
  await waitAlive(b);
  // each sees the other as a player in the world
  for (const page of [a, b]) {
    await expect
      .poll(() => probe(page, (g) => g.characters.list.filter((c) => c.present).length), { timeout: 30_000 })
      .toBeGreaterThanOrEqual(7);
  }
  await a.context().close();
  await b.context().close();
});
