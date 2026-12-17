// @ts-check
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';

// The blog is one section of the static site. Astro writes into ../blog (git-ignored); the
// Pages workflow (.github/workflows/pages.yml) builds it next to the Python-generated portfolio
// pages and deploys both. Shared styles, fonts and photos stay in the root /assets.
const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.js': 'text/javascript' };

/** In `astro dev`, serve the site's root /assets so the blog renders with the shared design. */
const sharedAssets = {
  name: 'shared-root-assets',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = (req.url ?? '').split('?')[0];
      if (!path.startsWith('/assets/')) return next();
      const file = normalize(join(root, decodeURIComponent(path)));
      if (!file.startsWith(join(root, 'assets')) || !existsSync(file) || !statSync(file).isFile()) return next();
      res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
      createReadStream(file).pipe(res);
    });
  },
};

export default defineConfig({
  site: 'https://mleczakm.github.io',
  base: '/blog',
  outDir: '../blog',
  trailingSlash: 'always',
  build: { format: 'directory' },
  markdown: {
    shikiConfig: { theme: 'github-dark-dimmed', wrap: false },
  },
  vite: { plugins: [sharedAssets] },
});
