/** Filters of a list are the last part of its path. Changing one stays on the same page. */
const FILTER_RE = /\/(done|pending|failed|unscored|completed)$/;

export const isSamePage = (from: string, to: string): boolean =>
  from.replace(FILTER_RE, '') === to.replace(FILTER_RE, '');

/** "/teacher/labs/5" is inside "/teacher/labs". Nothing counts as inside a dashboard. */
const isInside = (path: string, parent: string): boolean =>
  parent.split('/').length > 2 && path.startsWith(`${parent}/`);

/**
 * Runs `update`, which must show the new page at once, with a short fade. A page inside the
 * old one comes from the right and its parent from the left. The styles are in index.css.
 */
export const changePage = (from: string, to: string, update: () => void): void => {
  const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || isReduced) {
    update();
    return;
  }
  const shift = isInside(to, from) ? '16px' : isInside(from, to) ? '-16px' : '0px';
  document.documentElement.style.setProperty('--page-shift', shift);
  // A transition that is skipped, for example by the next click, still runs the update.
  document.startViewTransition(update).ready.catch(() => undefined);
};

const RESTORE_MS = 5000;
const USER_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
let stopRestoring = (): void => undefined;

/**
 * Scrolls the new page. When its rows are still loading it is too short to scroll that far,
 * so this tries again as the page grows, until the person does something.
 */
export const scrollPageTo = (top: number): void => {
  stopRestoring();
  const reached = (): boolean => {
    window.scrollTo(0, top);
    return window.scrollY >= top - 1;
  };
  if (reached()) return;

  const observer = new ResizeObserver(() => {
    if (reached()) stopRestoring();
  });
  const timer = window.setTimeout(() => stopRestoring(), RESTORE_MS);
  stopRestoring = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    USER_EVENTS.forEach((name) => window.removeEventListener(name, stopRestoring));
    stopRestoring = () => undefined;
  };
  USER_EVENTS.forEach((name) => window.addEventListener(name, stopRestoring, { passive: true }));
  observer.observe(document.body);
};
