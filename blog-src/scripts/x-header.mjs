// Renders the X (Twitter) profile header, 1500×500, into /assets/x-header.png.
// Run from blog-src: node scripts/x-header.mjs   (uses the blog's satori + resvg + Manrope).
// X draws the avatar over the lower-left and crops the sides on phones, so the copy sits in the centre.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const require = createRequire(import.meta.url);
const font = (f) => readFileSync(require.resolve(`@fontsource/manrope/files/${f}`));
const fonts = [500, 800].flatMap((weight) =>
  [['Manrope', 'latin'], ['ManropeExt', 'latin-ext']].map(([name, subset]) => ({ name, data: font(`manrope-${subset}-${weight}-normal.woff`), weight, style: 'normal' })));

const W = 1500, H = 500;
const GREEN = '#0d5336', LIME = '#fde047';
const h = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } });

// Background: dot grid, orbit rings and the flow between nodes (labels are drawn as HTML on top).
const nodes = { idea: [1130, 120], ai: [1385, 150], tools: [1105, 380], ship: [1390, 365] };
const hub = [1250, 250];
const lines = Object.values(nodes).map(([x, y]) => `<line x1="${hub[0]}" y1="${hub[1]}" x2="${x}" y2="${y}" stroke="#ffffff" stroke-opacity=".28" stroke-width="1.5"/>`).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<defs><pattern id="d" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#ffffff" fill-opacity=".13"/></pattern>
<radialGradient id="g" cx="82%" cy="50%" r="55%"><stop offset="0" stop-color="#17744d"/><stop offset="1" stop-color="${GREEN}"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="url(#g)"/><rect width="${W}" height="${H}" fill="url(#d)"/>
<circle cx="${hub[0]}" cy="${hub[1]}" r="130" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="1.5"/>
<circle cx="${hub[0]}" cy="${hub[1]}" r="215" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="1.5" stroke-dasharray="6 9"/>
${lines}
<line x1="${hub[0]}" y1="${hub[1]}" x2="${nodes.ai[0]}" y2="${nodes.ai[1]}" stroke="${LIME}" stroke-width="3" stroke-linecap="round" stroke-dasharray="26 400"/>
<circle cx="${hub[0]}" cy="${hub[1]}" r="9" fill="${LIME}"/></svg>`;

const chip = (label, [x, y]) => h({ position: 'absolute', left: x - 62, top: y - 24, width: 124, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, background: '#ffffff', color: '#0f172a', fontSize: 19, fontWeight: 800, boxShadow: '0 6px 18px rgba(0,0,0,.18)' }, label);

const tree = h({ width: W, height: H, position: 'relative', fontFamily: 'Manrope, ManropeExt', color: '#fff' }, [
  { type: 'img', props: { src: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`, width: W, height: H, style: { position: 'absolute', left: 0, top: 0 } } },
  h({ position: 'absolute', left: 340, top: 96, width: 700, flexDirection: 'column' }, [
    h({ alignItems: 'center', gap: 14, fontSize: 18, fontWeight: 800, letterSpacing: 3, color: LIME }, [
      h({ width: 38, height: 38, borderRadius: 10, background: LIME, color: GREEN, fontSize: 25, alignItems: 'center', justifyContent: 'center', paddingBottom: 3 }, 'm.'),
      'MICHAŁ MLECZKO · ENGINEER & BUILDER',
    ]),
    h({ flexDirection: 'column', marginTop: 24, fontSize: 74, fontWeight: 800, lineHeight: 1.04, letterSpacing: -3 }, [
      h({}, 'Good ideas.'),
      h({ color: LIME }, 'Working systems.'),
    ]),
    h({ marginTop: 28, fontSize: 22, fontWeight: 500, color: '#c5dacf', letterSpacing: 0.3 }, 'PHP · Symfony · Swoole · AI agents · MCP · BLIK'),
    h({ marginTop: 14, fontSize: 24, fontWeight: 800, color: '#ffffff' }, 'mleczakm.github.io'),
  ]),
  chip('Idea', nodes.idea), chip('AI agent', nodes.ai), chip('Tools · MCP', nodes.tools), chip('Production', nodes.ship),
]);

const out = await satori(tree, { width: W, height: H, fonts });
const file = fileURLToPath(new URL('../../assets/x-header.png', import.meta.url));
writeFileSync(file, new Resvg(out).render().asPng());
console.log('Saved', file);
