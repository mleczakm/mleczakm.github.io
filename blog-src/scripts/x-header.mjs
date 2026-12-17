// Renders the X (Twitter) profile header, 1500×500, into /assets/x-header.png.
// Run from blog-src: node scripts/x-header.mjs   (uses the blog's satori + resvg + Manrope).
// Mirrors the portfolio hero: light page, tri-colour rule, the "Idea → working system" panel and the brand mark.
// X draws the avatar over the lower-left and crops the sides on phones, so the copy sits in the centre.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const require = createRequire(import.meta.url);
const font = (f) => readFileSync(require.resolve(`@fontsource/manrope/files/${f}`));
const fonts = [500, 600, 800].flatMap((weight) =>
  [['Manrope', 'latin'], ['ManropeExt', 'latin-ext']].map(([name, subset]) => ({ name, data: font(`manrope-${subset}-${weight}-normal.woff`), weight, style: 'normal' })));
const uri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

const W = 1500, H = 500;
const INK = '#0f172a', GREEN = '#0d5336', AMBER = '#d97706', LIME = '#fde047';
const h = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } });
const img = (src, w, h2, style = {}) => ({ type: 'img', props: { src, width: w, height: h2, style } });

// Brand mark (same artwork as /assets/favicon.svg).
const logo = uri(readFileSync(fileURLToPath(new URL('../../assets/favicon.svg', import.meta.url)), 'utf8'));

// The panel: navy / green / amber slashes (the logo's geometry scaled up), orbit rings, flow lines.
const PX = 900, PY = 44, PW = 560, PH = 412;           // panel box
const c = [PW / 2 + 10, PH / 2 + 12];                  // hub, slightly right of centre like on the site
const node = { data: [92, 96], ai: [452, 92], mcp: [92, 318], out: [458, 322] };
const flow = Object.values(node).map(([x, y]) => `<line x1="${c[0]}" y1="${c[1]}" x2="${x}" y2="${y}" stroke="#fff" stroke-opacity=".3" stroke-width="1.5"/>`).join('');
const panel = `<svg xmlns="http://www.w3.org/2000/svg" width="${PW}" height="${PH}"><defs><clipPath id="r"><rect width="${PW}" height="${PH}" rx="22"/></clipPath></defs><g clip-path="url(#r)">
<rect width="${PW}" height="${PH}" fill="${GREEN}"/>
<path d="M0 0h${PW * 13 / 32}L${PW * 6 / 32} ${PH}H0z" fill="${INK}"/><path d="M${PW * 26 / 32} 0h${PW * 6 / 32}V${PH}H${PW * 19 / 32}z" fill="${AMBER}"/>
<circle cx="${c[0]}" cy="${c[1]}" r="88" fill="none" stroke="#fff" stroke-opacity=".2"/><circle cx="${c[0]}" cy="${c[1]}" r="140" fill="none" stroke="#fff" stroke-opacity=".16"/><circle cx="${c[0]}" cy="${c[1]}" r="195" fill="none" stroke="#fff" stroke-opacity=".14" stroke-dasharray="5 7"/>
${flow}<line x1="${c[0]}" y1="${c[1]}" x2="${node.ai[0]}" y2="${node.ai[1]}" stroke="${LIME}" stroke-width="3" stroke-linecap="round" stroke-dasharray="30 400"/>
<circle cx="${PW * 0.5}" cy="64" r="5" fill="${LIME}"/><circle cx="${PW * 0.7}" cy="${PH - 40}" r="5" fill="${LIME}"/></g></svg>`;

const chip = (label, [x, y], w) => h({ position: 'absolute', left: PX + x - w / 2, top: PY + y - 25, width: w, height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: 11, background: '#fff', border: '1px solid #d5deea', color: INK, fontSize: 19, fontWeight: 800, boxShadow: '0 6px 16px rgba(15,23,42,.2)' }, label);

const tree = h({ width: W, height: H, position: 'relative', background: '#f8fafc', fontFamily: 'Manrope, ManropeExt', color: INK }, [
  // Same tri-colour rule as the site header.
  h({ position: 'absolute', left: 0, top: 0, width: W, height: 6 }, [h({ flex: 1, background: INK }), h({ flex: 1, background: GREEN }), h({ flex: 1, background: AMBER })]),
  // Copy.
  h({ position: 'absolute', left: 330, top: 100, width: 560, flexDirection: 'column' }, [
    h({ alignItems: 'center', gap: 12, fontSize: 17, fontWeight: 800, letterSpacing: 3, color: GREEN }, [
      h({ width: 9, height: 9, borderRadius: 5, background: AMBER, boxShadow: '0 0 0 5px rgba(217,119,6,.15)' }),
      'ENGINEER & BUILDER',
    ]),
    h({ flexDirection: 'column', marginTop: 22, fontSize: 70, fontWeight: 600, lineHeight: 1.06, letterSpacing: -3.4 }, [
      h({}, 'Good ideas.'),
      h({ color: GREEN }, 'Working systems.'),
    ]),
    h({ marginTop: 26, fontSize: 21, fontWeight: 500, color: '#475569' }, 'PHP · Symfony · Swoole · AI agents · MCP · BLIK'),
    h({ alignItems: 'center', gap: 14, marginTop: 22 }, [
      img(logo, 40, 40),
      h({ flexDirection: 'column', lineHeight: 1.2 }, [h({ fontSize: 19, fontWeight: 800 }, 'Michał Mleczko'), h({ fontSize: 17, fontWeight: 800, color: GREEN }, 'mleczakm.github.io')]),
    ]),
  ]),
  // Panel.
  img(uri(panel), PW, PH, { position: 'absolute', left: PX, top: PY }),
  h({ position: 'absolute', left: PX + 28, top: PY + 24, alignItems: 'center', gap: 10, fontSize: 13, fontWeight: 800, letterSpacing: 2, color: '#fff' }, [
    h({ width: 8, height: 8, borderRadius: 4, background: AMBER }), 'IDEA  /  WORKING SYSTEM',
  ]),
  chip('Your data', node.data, 124), chip('AI agent', node.ai, 124), chip('MCP / API', node.mcp, 128), chip('Outcome', node.out, 120),
  h({ position: 'absolute', left: PX + c[0] - 50, top: PY + c[1] - 50, width: 100, height: 100, borderRadius: 26, background: '#fff', alignItems: 'center', justifyContent: 'center', boxShadow: '0 10px 28px rgba(0,0,0,.3)' }, [img(logo, 76, 76)]),
]);

const out = await satori(tree, { width: W, height: H, fonts });
const file = fileURLToPath(new URL('../../assets/x-header.png', import.meta.url));
writeFileSync(file, new Resvg(out).render().asPng());
console.log('Saved', file);
