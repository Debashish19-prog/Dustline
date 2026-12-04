/** True on phones and tablets: the game shows touch controls and asks for landscape. */
export const isTouch: boolean =
  typeof window !== 'undefined' &&
  (window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1) &&
  !new URLSearchParams(location.search).has('desktop');

export function isPortrait(): boolean {
  return window.innerHeight > window.innerWidth;
}

/** Dev helpers are only reachable on a dev build or a server with test sign-in on. */
export const urlParams = new URLSearchParams(location.search);
