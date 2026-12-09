import { h, type Child } from './dom.ts';

/** `code`, **bold** and [text](https://link) inside a line. Only web links become links; anything else stays text. */
function inline(text: string): Child[] {
  const out: Child[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('`')) out.push(h('code', { text: tok.slice(1, -1) }));
    else if (tok.startsWith('**')) out.push(h('strong', null, ...inline(tok.slice(2, -2))));
    else {
      const [, label, href] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok)!;
      out.push(/^https?:\/\//.test(href) ? h('a', { href, target: '_blank', rel: 'noopener', text: label }) : label);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

/**
 * A small Markdown reader for the app's own guides: headings, paragraphs, bullet and numbered lists, fenced code,
 * tables, and the inline marks above. Built from DOM nodes (never innerHTML), so the text can't inject markup.
 */
export function markdown(src: string): HTMLElement {
  const root = h('div', { className: 'md' });
  const lines = src.replace(/\r/g, '').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      i++;
      root.append(h('pre', null, h('code', { text: code.join('\n') })));
      continue;
    }
    const head = /^(#{1,4})\s+(.*)$/.exec(line);
    if (head) {
      root.append(h(`h${Math.min(4, head[1].length + 1)}` as 'h2', null, ...inline(head[2])));
      i++;
      continue;
    }
    if (line.trim().startsWith('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      const header = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(cells(lines[i]));
      root.append(h('div', { className: 'md-scroll' }, h('table', null, h('thead', null, h('tr', null, ...header.map((c) => h('th', null, ...inline(c))))), h('tbody', null, ...rows.map((r) => h('tr', null, ...r.map((c) => h('td', null, ...inline(c)))))))));
      continue;
    }
    const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]);
      const list = h(ordered ? 'ol' : 'ul');
      while (i < lines.length) {
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (m) {
          list.append(h('li', null, ...inline(m[3])));
          i++;
        } else if (/^\s{2,}\S/.test(lines[i]) && list.lastElementChild) {
          list.lastElementChild.append(` ${lines[i].trim()}`);
          i++;
        } else break;
      }
      root.append(list);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*([-*]|\d+\.)\s)/.test(lines[i])) para.push(lines[i++].trim());
    root.append(h('p', null, ...inline(para.join(' '))));
  }
  return root;
}
