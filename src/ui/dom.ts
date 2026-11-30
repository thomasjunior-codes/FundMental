/** Tiny DOM helpers. No virtual DOM: screens build real nodes once and are discarded on navigation. */

export type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

function applyProps(el: Element, props: Props): void {
  for (const key in props) {
    const v = props[key];
    if (v == null || v === false) continue;
    if (key === 'text') el.textContent = String(v);
    else if (key.startsWith('on') && typeof v === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), v as EventListener);
    } else el.setAttribute(key === 'className' ? 'class' : key, v === true ? '' : String(v));
  }
}

function appendKids(el: Element, kids: (Child | Child[])[]): void {
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : String(k));
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...kids: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) applyProps(el, props);
  appendKids(el, kids);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function s(tag: string, props?: Props | null, ...kids: (Child | Child[])[]): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  if (props) applyProps(el, props);
  appendKids(el, kids);
  return el as SVGElement;
}
