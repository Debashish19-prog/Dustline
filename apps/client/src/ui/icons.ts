/** The game's line icons, drawn for this project. One hidden sprite sheet; `icon()` references it. */

const NS = 'http://www.w3.org/2000/svg';

const SYMBOLS: Record<string, [viewBox: string, body: string]> = {
  gun: ['0 0 56 24', '<path d="M2 9h30l3-3h8v3h11v4H43l-2 2h-6l-3 8h-6l2-8H14l-3 5H4l2-6H2z"/>'],
  head: ['0 0 24 24', '<circle cx="12" cy="9" r="6"/><path d="M8 21v-4h8v4"/>'],
  crown: ['0 0 24 24', '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>'],
  gear: ['0 0 24 24', '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>'],
  back: ['0 0 24 24', '<path d="M15 5l-7 7 7 7"/>'],
  pause: ['0 0 24 24', '<path d="M9 5v14M15 5v14"/>'],
  list: ['0 0 24 24', '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'],
  bullet: ['0 0 24 24', '<path d="M9 21V10c0-4 3-7 3-7s3 3 3 7v11z"/><path d="M9 16h6"/>'],
  scope: ['0 0 24 24', '<circle cx="12" cy="12" r="8"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="1"/>'],
  reload: ['0 0 24 24', '<path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/>'],
  up: ['0 0 24 24', '<path d="M6 14l6-6 6 6M6 19l6-6 6 6"/>'],
  crouch: ['0 0 24 24', '<path d="M6 8l6 6 6-6M5 19h14"/>'],
  nade: ['0 0 24 24', '<circle cx="11" cy="14" r="6.5"/><path d="M11 7.5V5h4l3 3M15 5l-1-2"/>'],
  swap: ['0 0 24 24', '<path d="M4 8h14l-3-3M20 16H6l3 3"/>'],
  bot: ['0 0 24 24', '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01"/>'],
  users: ['0 0 24 24', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.8a3.3 3.3 0 010 6.4M18 14.8c2 .7 3.2 2.4 3.5 5.2"/>'],
  share: ['0 0 24 24', '<path d="M12 15V3M7.5 7.5L12 3l4.5 4.5M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7"/>'],
  cross: ['0 0 24 24', '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>'],
  knife: ['0 0 24 24', '<path d="M4 20l4-4M7 17l-2-2L17 3c2 2 3 5 2 8L9 19z"/>'],
  target: ['0 0 24 24', '<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>'],
  play: ['0 0 24 24', '<path d="M7 4l13 8-13 8z"/>'],
  trophy: ['0 0 24 24', '<path d="M7 4h10v5a5 5 0 01-10 0zM7 6H4c0 3 1 4 3 4.5M17 6h3c0 3-1 4-3 4.5M12 14v4M8 21h8M9 18h6"/>'],
  x: ['0 0 24 24', '<path d="M6 6l12 12M18 6L6 18"/>'],
  check: ['0 0 24 24', '<path d="M5 12.5l4.5 4.5L19 7.5"/>'],
  copy: ['0 0 24 24', '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>'],
  rotate: ['0 0 24 24', '<rect x="8" y="3" width="8" height="14" rx="2"/><path d="M3 15c0 3 2.5 6 7 6M10 21l-2.5-2M10 21l-2 2.5M21 9c0-3-2.5-6-5-6"/>'],
  wifi: ['0 0 24 24', '<path d="M2.5 9a15 15 0 0119 0M5.5 12.5a10 10 0 0113 0M8.5 16a5.5 5.5 0 017 0M12 19.5h.01"/>'],
  skull: ['0 0 24 24', '<path d="M5 11a7 7 0 0114 0v3l-2 2v3H7v-3l-2-2zM9.5 12h.01M14.5 12h.01M10 19v-2M14 19v-2"/>'],
  plus: ['0 0 24 24', '<path d="M12 5v14M5 12h14"/>'],
  balance: ['0 0 24 24', '<path d="M12 4v16M7 20h10M5 7h14M7 7l-3 6.5a3 3 0 0 0 6 0zM17 7l-3 6.5a3 3 0 0 0 6 0z"/>'],
  shuffle: ['0 0 24 24', '<path d="M3 7h3c5 0 7 10 12 10h3M3 17h3c2 0 3.2-1.6 4.4-3.6M21 7h-3c-1.6 0-2.8 1-3.8 2.4M18 4l3 3-3 3M18 14l3 3-3 3"/>'],
};

let installed = false;

/** Adds the sprite sheet to the page. Safe to call more than once. */
export function installIcons(): void {
  if (installed) return;
  installed = true;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  svg.innerHTML = Object.entries(SYMBOLS)
    .map(([id, [vb, body]]) => `<symbol id="i-${id}" viewBox="${vb}">${body}</symbol>`)
    .join('');
  document.body.prepend(svg);
}

/** An icon element. `filled` icons (the gun, the head) are solid shapes; the rest are strokes. */
export function icon(name: string, cls = 'i'): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', cls);
  const sym = SYMBOLS[name];
  if (sym) svg.setAttribute('viewBox', sym[0]);
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.appendChild(use);
  return svg;
}
