// Run from blog-src with node scripts/social-cards.mjs after npm ci.
// Use the portfolio's real portrait, mark and Manrope type, with no system fonts.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const assets = new URL('../../assets/', import.meta.url);
const read = file => readFileSync(new URL(file, assets));
const fonts = [600, 800].flatMap(weight =>
  [['Manrope', 'latin'], ['ManropeExt', 'latin-ext']].map(([name, subset]) => ({
    name, weight, style: 'normal',
    data: readFileSync(require.resolve(`@fontsource/manrope/files/manrope-${subset}-${weight}-normal.woff`)),
  })));
const logo = 'data:image/svg+xml;base64,' + read('favicon.svg').toString('base64');
const portrait = 'data:image/png;base64,' + (await sharp(read('michal.webp')).png().toBuffer()).toString('base64');
const navy = '#0f172a', green = '#0d5336', amber = '#d97706', paper = '#f8fafc';
const box = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } });
const img = (src, size, style = {}) => ({ type: 'img', props: { src, width: size, height: size, style } });
const panel = `<svg xmlns="http://www.w3.org/2000/svg" width="492" height="620">
  <rect width="492" height="620" fill="${green}"/>
  <path d="M0 0H190L42 620H0Z" fill="${navy}"/>
  <path d="M450 0H492V620H302Z" fill="${amber}"/>
  ${[210,261,312].map(r => `<circle cx="246" cy="310" r="${r}" fill="none" stroke="white" stroke-opacity=".28" stroke-width="2"/>`).join('')}
  <circle cx="246" cy="100" r="9" fill="#fde047"/><circle cx="246" cy="520" r="9" fill="#fde047"/>
  <circle cx="246" cy="310" r="174" fill="white"/>
</svg>`;
const copy = {
  en: ['AI agents for', 'everyday work', 'Orders, payments and bookings'],
  pl: ['Agenci AI', 'w Twojej firmie', 'Zamówienia, płatności i rezerwacje'],
};
for (const [lang, [line1, line2, detail]] of Object.entries(copy)) {
  const tree = box({ width: 1200, height: 630, background: paper, color: navy, fontFamily: 'Manrope, ManropeExt', fontWeight: 800 }, [
    box({ position: 'absolute', left: 0, top: 0, width: 1200, height: 10 },
      [navy, green, amber].map(background => box({ flex: 1, background }))),
    box({ flexDirection: 'column', justifyContent: 'space-between', padding: '72px 0 70px 66px', width: 708 }, [
      box({ alignItems: 'center', gap: 18, fontSize: 36, letterSpacing: -1 }, [img(logo, 60), 'Michał Mleczko']),
      box({ flexDirection: 'column', fontSize: 84, letterSpacing: -4, lineHeight: 1.08 }, [
        box({}, line1), box({ color: green }, line2),
        box({ marginTop: 26, fontSize: 31, fontWeight: 600, letterSpacing: -0.6, color: '#475569' }, detail),
      ]),
      box({ fontSize: 24, color: green }, lang === 'en' ? 'mleczakm.github.io/en/' : 'mleczakm.github.io'),
    ]),
    box({ position: 'absolute', top: 10, left: 708, width: 492, height: 620,
      backgroundImage: 'url(data:image/svg+xml;base64,' + Buffer.from(panel).toString('base64') + ')',
      alignItems: 'center', justifyContent: 'center' }, [
      img(portrait, 332, { borderRadius: '50%' }),
    ]),
  ]);
  const svg = await satori(tree, { width: 1200, height: 630, fonts });
  const png = new Resvg(svg).render().asPng();
  writeFileSync(new URL(`social-${lang}.png`, assets), await sharp(png).png({ compressionLevel: 9 }).toBuffer());
}
