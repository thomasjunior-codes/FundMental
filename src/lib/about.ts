/** Words whose full stop doesn't end a sentence ("Infosys Ltd. provides…"). */
const ABBREVIATION = /\b(ltd|co|inc|pvt|corp|no|st|dr|mr|mrs|ms|rs|u\.s|e\.g|i\.e|vs)$/i;
export const ABOUT_MAX = 320;

/** The first sentence or two of a company description, within about ABOUT_MAX characters. */
export function shortAbout(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= ABOUT_MAX) return t;
  let cut = -1;
  for (const m of t.matchAll(/\.\s+(?=[A-Z])/g)) {
    if (m.index > ABOUT_MAX) break;
    if (!ABBREVIATION.test(t.slice(0, m.index))) cut = m.index + 1;
  }
  return cut > 60 ? t.slice(0, cut) : `${t.slice(0, ABOUT_MAX - 20).replace(/\s+\S*$/, '')}…`;
}
