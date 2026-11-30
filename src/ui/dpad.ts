/**
 * TV remotes (and game pads, keyboards) send arrow keys. In the app, an arrow moves focus to the nearest button,
 * link or chart in that direction, and scrolls it clear of the sticky header. Enter then presses it, as usual.
 * Charts keep left/right for moving along the line, so only up/down leave them.
 */

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';
type Dir = 'up' | 'down' | 'left' | 'right';
const KEYS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

// The rules below follow Android's own FocusFinder, so the page moves the way native TV apps do.

/** `b` lies beyond `a` in `dir`. */
function isCandidate(a: DOMRect, b: DOMRect, dir: Dir): boolean {
  if (dir === 'down') return (a.bottom <= b.top || a.top < b.top) && a.bottom < b.bottom;
  if (dir === 'up') return (a.top >= b.bottom || a.bottom > b.bottom) && a.top > b.top;
  if (dir === 'right') return (a.right <= b.left || a.left < b.left) && a.right < b.right;
  return (a.left >= b.right || a.right > b.right) && a.left > b.left;
}

/** `b` is straight ahead: it overlaps `a` across the direction of travel. */
const inBeam = (a: DOMRect, b: DOMRect, dir: Dir) =>
  dir === 'up' || dir === 'down' ? b.right > a.left && b.left < a.right : b.bottom > a.top && b.top < a.bottom;

/** Gap from `a`'s leading edge to `b`'s near edge, and to its far edge. */
function major(a: DOMRect, b: DOMRect, dir: Dir): number {
  if (dir === 'down') return Math.max(0, b.top - a.bottom);
  if (dir === 'up') return Math.max(0, a.top - b.bottom);
  if (dir === 'right') return Math.max(0, b.left - a.right);
  return Math.max(0, a.left - b.right);
}
function farEdge(a: DOMRect, b: DOMRect, dir: Dir): number {
  if (dir === 'down') return Math.max(1, b.bottom - a.bottom);
  if (dir === 'up') return Math.max(1, a.top - b.top);
  if (dir === 'right') return Math.max(1, b.right - a.right);
  return Math.max(1, a.left - b.left);
}

/** Centre-to-centre offset across the direction of travel. */
const minor = (a: DOMRect, b: DOMRect, dir: Dir) =>
  dir === 'up' || dir === 'down' ? Math.abs(b.left + b.width / 2 - (a.left + a.width / 2)) : Math.abs(b.top + b.height / 2 - (a.top + a.height / 2));

/** Distance with the forward gap counting 13 times the sideways one, as Android weighs it. */
const weighted = (a: DOMRect, b: DOMRect, dir: Dir) => 13 * major(a, b, dir) ** 2 + minor(a, b, dir) ** 2;

/** Whether `r1` is a better next stop than `r2`: straight ahead wins, unless the other is clearly nearer. */
function better(a: DOMRect, r1: DOMRect, r2: DOMRect, dir: Dir): boolean {
  const b1 = inBeam(a, r1, dir);
  const b2 = inBeam(a, r2, dir);
  const beats = (x: DOMRect, y: DOMRect) => dir === 'left' || dir === 'right' || major(a, x, dir) < farEdge(a, y, dir);
  if (b1 && !b2 && beats(r1, r2)) return true;
  if (b2 && !b1 && beats(r2, r1)) return false;
  return weighted(a, r1, dir) < weighted(a, r2, dir);
}

/** The focusable element to move to from `from` in `dir`, or null at the edge. */
function nearest(from: HTMLElement, dir: Dir): HTMLElement | null {
  const a = from.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let bestRect: DOMRect | null = null;
  for (const el of document.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el === from || from.contains(el) || !visible(el) || el.closest('.co-tip')) continue;
    const b = el.getBoundingClientRect();
    if (!isCandidate(a, b, dir)) continue;
    if (!bestRect || better(a, b, bestRect, dir)) {
      best = el;
      bestRect = b;
    }
  }
  return best;
}

/** Brings `el` into view below the sticky header, with a little room. */
function reveal(el: HTMLElement): void {
  const float = document.querySelector<HTMLElement>('.thead-float:not([hidden])');
  const header = float && el.closest('tbody') ? float.getBoundingClientRect().bottom : document.querySelector('.top')?.getBoundingClientRect().bottom ?? 0;
  const r = el.getBoundingClientRect();
  if (r.top < header + 12) window.scrollBy({ top: r.top - header - 24 });
  else if (r.bottom > window.innerHeight - 12) window.scrollBy({ top: r.bottom - window.innerHeight + 48 });
  el.closest<HTMLElement>('.table-scroll')?.scrollTo({ left: Math.max(0, el.offsetLeft - 160) });
}

export function initDpad(): void {
  document.addEventListener('keydown', (e) => {
    const dir = KEYS[e.key];
    if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    // Typing in the search box: left and right move the cursor.
    if (current?.matches('input, textarea, select') && (dir === 'left' || dir === 'right')) return;
    if (current?.classList.contains('chart') && (dir === 'left' || dir === 'right')) return;
    const next = current ? nearest(current, dir) : [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].find(visible) ?? null;
    if (!next) return;
    e.preventDefault();
    next.focus({ preventScroll: true });
    reveal(next);
  });
}
