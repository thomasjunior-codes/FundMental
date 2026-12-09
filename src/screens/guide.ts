import { LockedError } from '../data.ts';
import { readVault } from '../lib/vault.ts';
import { h } from '../ui/dom.ts';
import { markdown } from '../ui/markdown.ts';

interface Docs {
  readme: string;
  invest: string;
}

/**
 * The guide: the project's README files, shown inside the app instead of in the (public) repository. They are
 * sealed with the app's login (scripts/docs.ts), so only the unlocked app can read them.
 */
export function guideScreen(): HTMLElement {
  const root = h('section', { className: 'screen guide' }, h('p', { className: 'boot', text: 'Loading the guide…' }));
  readVault<Docs>('docs')
    .then((d) => {
      if (!d) {
        root.replaceChildren(h('div', { className: 'card notice' }, h('h2', { text: 'No guide in this build' }), h('p', { text: 'Run npm run docs to add the README files to the app, then rebuild.' })));
        return;
      }
      const pages: [string, string][] = [['FundMental', d.readme], ['investMental', d.invest]];
      const body = h('article', { className: 'card md-card' });
      const buttons = pages.map(([label]) => h('button', { type: 'button', 'aria-pressed': 'false', text: label }));
      const show = (k: number) => {
        body.replaceChildren(markdown(pages[k][1]));
        buttons.forEach((b, j) => b.setAttribute('aria-pressed', String(j === k)));
        window.scrollTo(0, 0);
      };
      buttons.forEach((b, j) => b.addEventListener('click', () => show(j)));
      root.replaceChildren(h('div', { className: 'section-head' }, h('h2', { text: 'Guide' }), h('div', { className: 'seg seg-sm', role: 'group', 'aria-label': 'Which guide' }, buttons)), body);
      show(0);
    })
    .catch((e: Error) => root.replaceChildren(h('div', { className: 'card notice' }, h('h2', { text: e instanceof LockedError ? 'Locked' : 'Could not load the guide' }), h('p', { text: e instanceof LockedError ? 'Unlock the app to read the guide.' : e.message }))));
  return root;
}
