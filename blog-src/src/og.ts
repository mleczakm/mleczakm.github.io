import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const require = createRequire(import.meta.url);
const font = (file: string) => readFileSync(require.resolve(`@fontsource/manrope/files/${file}`));

// satori reads woff/ttf, not woff2, so the card uses @fontsource's woff files. Polish letters live in the latin-ext
// subset, which satori only reaches through a font-family fallback list (same-name fonts are not merged per glyph).
const subsets = { Manrope: 'latin', ManropeExt: 'latin-ext' } as const;
const fonts = ([500, 600, 800] as const).flatMap((weight) =>
  Object.entries(subsets).map(([name, subset]) => ({ name, data: font(`manrope-${subset}-${weight}-normal.woff`), weight, style: 'normal' as const })),
);
const family = 'Manrope, ManropeExt';

// Brand mark, same artwork as /assets/favicon.svg and components/Mark.astro (keep in sync).
const logoSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><clipPath id="c"><rect width="32" height="32" rx="8"/></clipPath><g clip-path="url(#c)"><rect width="32" height="32" fill="#0d5336"/><path d="M0 0h13L6 32H0z" fill="#0f172a"/><path d="M26 0h6v32H19z" fill="#d97706"/><path d="M8 23v-9.5a3.75 3.75 0 0 1 7.5 0V23m0-9.5a3.75 3.75 0 0 1 7.5 0V23" fill="none" stroke="#fff" stroke-width="2.9" stroke-linecap="round"/><circle cx="26.6" cy="22.4" r="1.9" fill="#fde047"/></g></svg>';
const logo = `data:image/svg+xml;base64,${Buffer.from(logoSvg).toString('base64')}`;

export interface Card {
  /** Small line above the title, e.g. "BLOG · PHP · Symfony". */
  kicker: string;
  title: string;
  /** The page's address as shown to people, without the scheme: "mleczakm.github.io/blog/…/". */
  url: string;
}

const h = (type: string, style: Record<string, unknown>, children?: unknown) => ({ type, props: { style: { display: 'flex', ...style }, children } });
const img = (src: string, size: number) => ({ type: 'img', props: { src, width: size, height: size } });

/** Longer titles get a smaller size so they stay within ~4 lines. */
const titleSize = (title: string) => (title.length > 110 ? 46 : title.length > 80 ? 54 : title.length > 50 ? 62 : 72);

export async function renderCard({ kicker, title, url }: Card): Promise<Buffer> {
  const tree = h('div', { width: 1200, height: 630, boxSizing: 'border-box', flexDirection: 'column', background: '#f8fafc', fontFamily: family, color: '#0f172a' }, [
    // The site's tri-colour top rule: navy / green / amber.
    h('div', { width: 1200, height: 6 }, [h('div', { flex: 1, background: '#0f172a' }), h('div', { flex: 1, background: '#0d5336' }), h('div', { flex: 1, background: '#d97706' })]),
    h('div', { flex: 1, flexDirection: 'column', justifyContent: 'space-between', padding: '46px 72px 52px' }, [
      h('div', { alignItems: 'center', gap: 16 }, [
        img(logo, 60),
        h('div', { flexDirection: 'column' }, [
          h('div', { fontSize: 25, fontWeight: 800 }, 'Michał Mleczko'),
          h('div', { fontSize: 13, fontWeight: 600, letterSpacing: 2, color: '#475569' }, 'ENGINEER & BUILDER'),
        ]),
      ]),
      h('div', { flexDirection: 'column', gap: 22, width: 1056 }, [
        h('div', { alignItems: 'center', gap: 12, fontSize: 21, fontWeight: 800, letterSpacing: 2, color: '#0d5336' }, [
          h('div', { width: 9, height: 9, borderRadius: 5, background: '#d97706', boxShadow: '0 0 0 5px rgba(217,119,6,.15)' }),
          kicker,
        ]),
        h('div', { width: 1056, fontSize: titleSize(title), fontWeight: 600, lineHeight: 1.1, letterSpacing: -2 }, title),
      ]),
      h('div', { width: 1056, alignItems: 'center', gap: 14, borderTop: '2px solid #e2e8f0', paddingTop: 24 }, [
        h('div', { fontSize: url.length > 62 ? 24 : url.length > 45 ? 27 : 30, fontWeight: 800, color: '#0d5336', whiteSpace: 'nowrap' }, url),
      ]),
    ]),
  ]);
  const svg = await satori(tree as never, { width: 1200, height: 630, fonts });
  return Buffer.from(new Resvg(svg).render().asPng());
}
