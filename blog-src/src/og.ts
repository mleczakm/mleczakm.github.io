import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const require = createRequire(import.meta.url);
const font = (file: string) => readFileSync(require.resolve(`@fontsource/manrope/files/${file}`));

// satori reads woff/ttf, not woff2, so the card uses @fontsource's woff files. Polish letters live in the latin-ext
// subset, which satori only reaches through a font-family fallback list (same-name fonts are not merged per glyph).
const subsets = { Manrope: 'latin', ManropeExt: 'latin-ext' } as const;
const fonts = ([500, 800] as const).flatMap((weight) =>
  Object.entries(subsets).map(([name, subset]) => ({ name, data: font(`manrope-${subset}-${weight}-normal.woff`), weight, style: 'normal' as const })),
);
const family = 'Manrope, ManropeExt';

export interface Card {
  /** Small line above the title, e.g. "BLOG · PHP · Symfony". */
  kicker: string;
  title: string;
  /** The page's address as shown to people, without the scheme: "mleczakm.github.io/blog/…/". */
  url: string;
}

const h = (type: string, style: Record<string, unknown>, children?: unknown) => ({ type, props: { style: { display: 'flex', ...style }, children } });

/** Longer titles get a smaller size so they stay within ~4 lines. */
const titleSize = (title: string) => (title.length > 110 ? 46 : title.length > 80 ? 54 : title.length > 50 ? 62 : 72);

export async function renderCard({ kicker, title, url }: Card): Promise<Buffer> {
  const tree = h('div', { width: 1200, height: 630, boxSizing: 'border-box', flexDirection: 'column', justifyContent: 'space-between', background: '#f8fafc', padding: '56px 72px', fontFamily: family, color: '#0f172a' }, [
    h('div', { alignItems: 'center', gap: 18 }, [
      h('div', { width: 56, height: 56, borderRadius: 14, background: '#0d5336', color: '#fde047', fontSize: 38, fontWeight: 800, alignItems: 'center', justifyContent: 'center', paddingBottom: 4 }, 'm.'),
      h('div', { flexDirection: 'column' }, [
        h('div', { fontSize: 26, fontWeight: 800 }, 'Michał Mleczko'),
        h('div', { fontSize: 14, fontWeight: 500, letterSpacing: 2, color: '#0d5336' }, 'ENGINEER & BUILDER'),
      ]),
    ]),
    h('div', { flexDirection: 'column', gap: 22, width: 1056 }, [
      h('div', { fontSize: 22, fontWeight: 800, letterSpacing: 2, color: '#0d5336' }, kicker),
      h('div', { width: 1056, fontSize: titleSize(title), fontWeight: 800, lineHeight: 1.12, letterSpacing: -1.5 }, title),
    ]),
    h('div', { alignItems: 'center', width: 1056, justifyContent: 'flex-start', borderTop: '2px solid #e2e8f0', paddingTop: 26 }, [
      h('div', { fontSize: url.length > 62 ? 24 : url.length > 45 ? 27 : 30, fontWeight: 800, color: '#0d5336', whiteSpace: 'nowrap' }, url),
    ]),
  ]);
  const svg = await satori(tree as never, { width: 1200, height: 630, fonts });
  return Buffer.from(new Resvg(svg).render().asPng());
}
