/**
 * Column names that stay in view while a long table scrolls. On a phone the table also scrolls sideways in its
 * own box, and CSS sticky can't pin a heading to the page from inside a sideways scroller, so this keeps a copy of
 * the heading row fixed just under the page header whenever the real one has scrolled up out of sight. The copy
 * follows the table's sideways scroll, and a tap on one of its sort buttons presses the real one. Screen readers
 * get the real heading row; the copy is hidden from them.
 */
import { h } from './dom.ts';

const headerHeight = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--head-h')) || 61;

export function stickyHead(scroll: HTMLElement, table: HTMLTableElement): HTMLElement {
  const copy = h('table', { className: table.className });
  const float = h('div', { className: 'thead-float', 'aria-hidden': 'true', hidden: true }, copy);

  /** Copies the heading row, cell widths and all, after the table redraws (sorting rebuilds it). */
  const rebuild = () => {
    const head = table.tHead;
    if (!head) return copy.replaceChildren();
    const clone = head.cloneNode(true) as HTMLTableSectionElement;
    clone.querySelectorAll('button').forEach((b) => b.setAttribute('tabindex', '-1'));
    copy.replaceChildren(clone);
    place();
  };

  /** Shows the copy while the real heading is above the page header and some of the table is still on screen. */
  const place = () => {
    const head = table.tHead;
    if (!head || !table.isConnected) {
      float.hidden = true;
      return;
    }
    const top = headerHeight();
    const hr = head.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    const show = hr.top < top && tr.bottom > top + hr.height * 2;
    float.hidden = !show;
    if (!show) return;
    const sr = scroll.getBoundingClientRect();
    const cs = getComputedStyle(scroll);
    // As wide as the box; where the box doesn't scroll sideways and the table spills past it by a few pixels
    // (a wide screen), as wide as the table.
    const scrolls = scroll.scrollWidth > scroll.clientWidth + 1 && getComputedStyle(scroll).overflowX !== 'visible';
    const width = scrolls ? sr.width : Math.max(sr.width, tr.right - sr.left + parseFloat(cs.paddingRight));
    Object.assign(float.style, { top: `${top}px`, left: `${sr.left}px`, width: `${width}px`, paddingLeft: cs.paddingLeft, paddingRight: cs.paddingRight });
    copy.style.width = `${tr.width}px`;
    copy.style.minWidth = `${tr.width}px`;
    // Same widths as the real cells, so the columns line up exactly.
    const real = head.querySelectorAll('th');
    copy.querySelectorAll('th').forEach((th, i) => {
      const w = `${real[i]?.getBoundingClientRect().width ?? 0}px`;
      Object.assign((th as HTMLElement).style, { width: w, minWidth: w, maxWidth: w });
    });
    float.scrollLeft = scroll.scrollLeft;
  };

  float.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest('button');
    if (!btn) return;
    const i = [...copy.querySelectorAll('button')].indexOf(btn);
    table.tHead?.querySelectorAll('button')[i]?.click();
  });
  new MutationObserver(rebuild).observe(table, { childList: true });
  scroll.addEventListener('scroll', () => (float.scrollLeft = scroll.scrollLeft), { passive: true });
  const onScroll = () => {
    if (!table.isConnected) return window.removeEventListener('scroll', onScroll), window.removeEventListener('resize', onScroll);
    place();
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  rebuild();
  return float;
}
