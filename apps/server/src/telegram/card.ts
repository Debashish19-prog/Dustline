/** Draws the results card that is posted to the chat after a match. */
import { MAP_NAMES, Team, type ScoreRow } from '@dustline/shared';
import { GlobalFonts, createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import { createRequire } from 'node:module';
import type { MatchSummary } from '../services/notifier';
import { byScore, clock } from './text';

const W = 1200;
const H = 675;
const BLUE = '#2f8cff';
const RED = '#ff4545';
const GOLD = '#ffd23f';
const INK = '#f4f6f8';
const MUTE = '#aab4be';
const DISPLAY = '"Black Ops One", Rajdhani, sans-serif';
const HEAD = 'Rajdhani, Inter, sans-serif';

let fontsReady = false;

/** Registers the bundled fonts once. Missing files only cost us the look, never the card. */
function ensureFonts(): void {
  if (fontsReady) return;
  fontsReady = true;
  const require = createRequire(import.meta.url);
  const files: [string, string][] = [
    ['@fontsource/black-ops-one/files/black-ops-one-latin-400-normal.woff2', 'Black Ops One'],
    ['@fontsource/rajdhani/files/rajdhani-latin-600-normal.woff2', 'Rajdhani'],
    ['@fontsource/rajdhani/files/rajdhani-latin-700-normal.woff2', 'Rajdhani'],
    ['@fontsource/rajdhani/files/rajdhani-latin-ext-600-normal.woff2', 'Rajdhani'],
    ['@fontsource/rajdhani/files/rajdhani-latin-ext-700-normal.woff2', 'Rajdhani'],
    ['@fontsource/rajdhani/files/rajdhani-devanagari-600-normal.woff2', 'Rajdhani'],
    ['@fontsource/rajdhani/files/rajdhani-devanagari-700-normal.woff2', 'Rajdhani'],
    ['@fontsource/inter/files/inter-latin-600-normal.woff2', 'Inter'],
    ['@fontsource/inter/files/inter-cyrillic-600-normal.woff2', 'Inter'],
    ['@fontsource/inter/files/inter-greek-600-normal.woff2', 'Inter'],
  ];
  for (const [file, family] of files) {
    try {
      GlobalFonts.registerFromPath(require.resolve(file), family);
    } catch {
      // that subset is not installed; the fallback font is used for those letters
    }
  }
}

/** The angled corner cut used across the game's UI. */
function cutPath(g: SKRSContext2D, x: number, y: number, w: number, h: number, c: number): void {
  g.beginPath();
  g.moveTo(x + c, y);
  g.lineTo(x + w, y);
  g.lineTo(x + w, y + h - c);
  g.lineTo(x + w - c, y + h);
  g.lineTo(x, y + h);
  g.lineTo(x, y + c);
  g.closePath();
}

function fit(g: SKRSContext2D, text: string, maxWidth: number): string {
  if (g.measureText(text).width <= maxWidth) return text;
  const chars = [...text];
  while (chars.length > 1 && g.measureText(chars.join('') + '…').width > maxWidth) chars.pop();
  return chars.join('') + '…';
}

function drawTeam(
  g: SKRSContext2D,
  rows: ScoreRow[],
  x: number,
  y: number,
  w: number,
  color: string,
  label: string,
  score: number,
  mvp: number,
): void {
  // header
  cutPath(g, x, y, w, 58, 14);
  g.fillStyle = color;
  g.fill();
  g.fillStyle = '#0b0f14';
  g.font = `700 34px ${HEAD}`;
  g.textAlign = 'left';
  g.fillText(label, x + 22, y + 41);
  g.textAlign = 'right';
  g.font = `44px ${DISPLAY}`;
  g.fillText(String(score), x + w - 20, y + 45);

  // column titles
  const top = y + 58;
  g.font = `600 20px ${HEAD}`;
  g.fillStyle = MUTE;
  g.textAlign = 'right';
  g.fillText('K', x + w - 150, top + 30);
  g.fillText('D', x + w - 90, top + 30);
  g.fillText('A', x + w - 30, top + 30);

  const rowH = 62;
  rows.slice(0, 4).forEach((r, i) => {
    const ry = top + 42 + i * rowH;
    cutPath(g, x, ry, w, rowH - 8, 10);
    g.fillStyle = r.id === mvp ? 'rgba(255,210,63,0.16)' : 'rgba(255,255,255,0.07)';
    g.fill();
    g.fillStyle = color;
    g.fillRect(x, ry + 10, 5, rowH - 28);

    g.textAlign = 'left';
    g.font = `700 30px ${HEAD}`;
    g.fillStyle = r.isBot ? MUTE : INK;
    const name = fit(g, r.isBot ? `${r.name} (bot)` : r.name, w - 260);
    g.fillText(name, x + 22, ry + 37);
    if (r.id === mvp) {
      const nw = g.measureText(name).width;
      g.font = `700 18px ${HEAD}`;
      g.fillStyle = GOLD;
      g.fillText('MVP', x + 32 + nw, ry + 34);
    }
    g.textAlign = 'right';
    g.font = `700 30px ${HEAD}`;
    g.fillStyle = INK;
    g.fillText(String(r.kills), x + w - 150, ry + 37);
    g.fillStyle = MUTE;
    g.fillText(String(r.deaths), x + w - 90, ry + 37);
    g.fillText(String(r.assists), x + w - 30, ry + 37);
  });
}

/** Renders the card as a PNG. */
export function renderResultCard(m: MatchSummary): Buffer {
  ensureFonts();
  const canvas = createCanvas(W, H);
  const g = canvas.getContext('2d');

  // backdrop: dusk sky over sand, with a dark wash so the text reads
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#1b2733');
  sky.addColorStop(0.55, '#3a3327');
  sky.addColorStop(1, '#15110c');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // a skyline of plain blocks, far off
  g.fillStyle = 'rgba(243,217,164,0.07)';
  const blocks = [60, 110, 80, 150, 95, 130, 70, 120, 100, 160, 85, 125];
  blocks.forEach((h, i) => g.fillRect(i * 100, 250 - h, 92, h + 40));
  const tint = m.winner === null ? GOLD : m.winner === Team.Blue ? BLUE : RED;
  const glow = g.createRadialGradient(W / 2, 110, 10, W / 2, 110, 620);
  glow.addColorStop(0, `${tint}55`);
  glow.addColorStop(1, `${tint}00`);
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  // top line
  g.textAlign = 'left';
  g.font = `34px ${DISPLAY}`;
  g.fillStyle = GOLD;
  g.fillText('DUSTLINE', 48, 62);
  g.textAlign = 'right';
  g.font = `600 24px ${HEAD}`;
  g.fillStyle = MUTE;
  g.fillText(`${MAP_NAMES[m.map] ?? m.map}  ·  TEAM DEATHMATCH  ·  ${clock(m.durationSec)}`, W - 48, 60);

  // result
  const title = m.winner === null ? 'DRAW' : m.winner === Team.Blue ? 'BLUE WINS' : 'RED WINS';
  g.textAlign = 'center';
  g.font = `86px ${DISPLAY}`;
  g.fillStyle = tint;
  g.fillText(title, W / 2, 168);

  g.font = `78px ${DISPLAY}`;
  g.fillStyle = INK;
  g.fillText(':', W / 2, 254);
  g.textAlign = 'right';
  g.fillStyle = BLUE;
  g.fillText(String(m.scoreBlue), W / 2 - 34, 258);
  g.textAlign = 'left';
  g.fillStyle = RED;
  g.fillText(String(m.scoreRed), W / 2 + 34, 258);

  const mvp = m.rows.find((r) => r.id === m.mvp);
  if (mvp) {
    g.textAlign = 'center';
    g.font = `700 28px ${HEAD}`;
    g.fillStyle = GOLD;
    const text = fit(g, `MVP  ${mvp.name}  ·  ${mvp.kills} kills  ·  ${mvp.score} pts`, W - 200);
    g.fillText(text, W / 2, 304);
  }

  const blue = m.rows.filter((r) => r.team === Team.Blue).sort(byScore);
  const red = m.rows.filter((r) => r.team === Team.Red).sort(byScore);
  const colW = 536;
  drawTeam(g, blue, 48, 330, colW, BLUE, 'BLUE', m.scoreBlue, m.mvp);
  drawTeam(g, red, W - 48 - colW, 330, colW, RED, 'RED', m.scoreRed, m.mvp);

  return canvas.toBuffer('image/png');
}
