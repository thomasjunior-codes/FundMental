import { setSystemBars } from '../native.ts';
import { h, s } from './dom.ts';

export type ThemeChoice = 'system' | 'light' | 'dark';

/** Also read by the inline script in index.html, which sets the theme before the page draws. */
const KEY = 'fm.theme';
const darkQuery = matchMedia('(prefers-color-scheme: dark)');

function saved(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch {
    /* storage blocked: follow the system */
  }
  return 'system';
}

let choice: ThemeChoice = saved();

function apply(): void {
  const dark = choice === 'dark' || (choice === 'system' && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  setSystemBars(dark);
}

darkQuery.addEventListener('change', apply);
apply();

const icon = (...paths: string[]) =>
  s(
    'svg',
    { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    paths.map((d) => s('path', { d })),
  );

const OPTIONS: { value: ThemeChoice; label: string; icon: () => SVGElement }[] = [
  { value: 'system', label: 'Match system', icon: () => icon('M3 5h18v11H3z', 'M8 20h8', 'M12 16v4') },
  { value: 'light', label: 'Light', icon: () => icon('M12 4V2', 'M12 22v-2', 'M4 12H2', 'M22 12h-2', 'M5.6 5.6 4.2 4.2', 'M19.8 19.8l-1.4-1.4', 'M5.6 18.4l-1.4 1.4', 'M19.8 4.2l-1.4 1.4', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z') },
  { value: 'dark', label: 'Dark', icon: () => icon('M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z') },
];

/** System / Light / Dark buttons for the header. */
export function themeSwitch(): HTMLElement {
  const buttons = OPTIONS.map((o) =>
    h('button', { type: 'button', title: o.label, 'aria-label': o.label, 'aria-pressed': String(o.value === choice) }, o.icon()),
  );
  buttons.forEach((b, i) =>
    b.addEventListener('click', () => {
      choice = OPTIONS[i].value;
      try {
        if (choice === 'system') localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, choice);
      } catch {
        /* not remembered; fine */
      }
      buttons.forEach((o, j) => o.setAttribute('aria-pressed', String(i === j)));
      apply();
    }),
  );
  return h('div', { className: 'seg seg-icons', role: 'group', 'aria-label': 'Theme' }, buttons);
}
