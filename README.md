# Michał Mleczko — portfolio

Static Polish/English portfolio and blog: business AI implementation, MCP integrations, commerce and WordPress-to-static migrations. Built and published to GitHub Pages by GitHub Actions.

- `/` — Polish portfolio.
- `/en/` — complete English portfolio; language switching preserves the section.
- `/platnosci-blik/` — BLIK landing page in the same design system, with its permanent URL preserved. Includes BezReszty and its phone + mObywatel organizer verification process.
- `/aplikacje/szkatulka-bajek/` — Android closed testing instructions. “Zostań testerem” opens the instructions directly without collecting an email address. Google Groups and Google Play handle enrollment. The separate contact and bug form at the bottom uses Formspree (`xaejlvrw`) through `@formspree/ajax` from unpkg, with a native POST fallback. The [manual invitation template](templates/szkatulka-bajek.eml) stays outside the Pages build.
- `/aplikacje/szkatulka-bajek/en/` — English version of the page above. The app and its stories are in Polish, and the page says so. It is a separate static file that shares styles, script and images with the Polish page; `scripts/check.py` requires both to keep the same IDs, links and form. Change both files together. `karta-en.jpg` is its share image.
- `/aplikacje/audioahoy/` and `/aplikacje/grajtam/` — English and Polish distributions. Each has a local landing page, artwork and icons. Edit the shared player, demo and style sources in `templates/audio/`. The portfolio build renders both editions with `scripts/audio_pages.py`. Increase the service worker cache version if its asset list changes.
- Each edition has a browser player under `app/`. The offline language selector uses `templates/audio/languages.json`. A saved choice takes priority over the QR language hint and the brand default. Keep locale codes in sync with the native catalog. The desktop QR fragment stays in the browser. Preserve the shared WebRTC identifier when editing [the native app](https://github.com/mleczakm/audioahoy). Old SoundFerry links redirect with their fragments intact.
- `/blog/` — Polish blog built with [Astro](https://astro.build) from `blog-src/`, with RSS (`/blog/rss.xml`) and its own sitemap (`/blog/sitemap.xml`, listed in `robots.txt`).

## Blog

Posts are Markdown files in `blog-src/src/content/posts/` (front matter: `title`, `description`, `pubDate`, optional `updatedDate`, `tags`, `draft`). The file name is the URL slug.

```sh
cd blog-src
npm ci
npm run dev      # http://localhost:4321/blog/ — root /assets are served by a dev middleware
npm run build    # writes ../blog/ (git-ignored; CI builds it on deploy)
```

The `blog/` output is built in CI and git-ignored. The blog reuses `assets/site.css` (tokens, header, footer, buttons, Manrope); blog-only styles live in `blog-src/src/styles/blog.css`. Run `python3 scripts/check.py` afterwards: it also checks blog links, canonical URLs, JSON-LD, RSS and sitemap.

## Develop

```sh
python3 scripts/build.py
(cd blog-src && npm ci && npm run build)
python3 scripts/check.py
python3 -m http.server 4173 --bind 127.0.0.1
```

Visit `http://127.0.0.1:4173/`. `scripts/build.py` (Python standard library) is the source for both language pages; edit copy and markup there. Its output (`index.html`, `en/index.html`) and the blog output (`blog/`) are generated, not committed. Styling and behavior are shared in `assets/site.css` and `assets/site.js`.

## Deploy

GitHub Actions builds and publishes the site (`.github/workflows/pages.yml`; repository Settings → Pages → Source: **GitHub Actions**). Every push to `main` runs `scripts/build.py`, the Astro blog build and `scripts/check.py`, then `scripts/assemble.sh` copies only the publishable files into `_site/`, which is deployed to Pages. Pull requests run the same build and checks without deploying. A failed check blocks the deploy, so the live site keeps the previous version.

The BLIK landing page is maintained directly in `platnosci-blik/index.html`. It uses the shared `assets/site.css` design system plus page-specific `assets/blik.css` and `assets/blik.js` (mobile menu, 2% commission calculator, consultation scheduler, Formspree form with validation and timeout); no Tailwind or external CDN. Its pricing applies to the commerce offering; BezReszty's separate 0% application commission is explicitly distinguished.

## Interactions and verification

- Consultation CTAs: `BOOKING_URL` in `scripts/build.py` (Cal.com / Calendly). While empty, the header and hero CTAs lead to the contact form, which asks for a preferred consultation time.
- Testimonials: `TESTIMONIALS` in `scripts/build.py`. The section renders only when the list is not empty; add real quotes approved by the client, never placeholders.
- Case studies follow Problem → Solution → Outcome. Each `kpi` states only a figure that is true for that project; replace it with a measured client result (hours saved, cost change) once confirmed.
- The website cost calculator ends with a free cost-audit CTA that names the visitor's own annual difference and preselects the audit topic in the form.
- AI workflow examples switch between sales, operations and engineering. They are clearly labeled illustrations and never call live business tools.
- The cost calculator uses visitor-entered monthly costs, handles empty/invalid values and additional costs, and excludes one-time migration. Defaults are examples, not quotes or measured performance.
- Contact: existing Formspree endpoint, native POST fallback, HTML validation, honeypot, 15-second request timeout, success/failure status and preserved input after errors. Preferred call time is optional and explicitly in Europe/Warsaw.
- Forms must be tested with a mocked HTTP response, without submitting test enquiries to the live inbox.
- Navigation, language links, project links and FAQs work without JavaScript. Motion respects `prefers-reduced-motion`.
- `scripts/check.py` checks internal files/fragments, duplicate IDs, PL/EN parity, canonical/hreflang, BLIK URL, form destination, structured data, assets and JavaScript syntax.

## Design references

Original lightweight HTML/CSS/JS adaptations of the requested interaction patterns; no React runtime or proprietary source is bundled:

- [21st.dev](https://21st.dev/community/components): split hero, project cards, compact navigation and CTA composition.
- [React Bits Spotlight Card](https://reactbits.dev/components/spotlight-card): pointer-following spotlight, implemented locally with CSS custom properties.
- [Magic UI Animated Beam](https://magicui.design/docs/components/animated-beam): connected nodes and animated SVG beam, reimplemented without React/Motion.
- [Uiverse buttons](https://uiverse.io/buttons): hover/arrow feedback and clear interactive states.
- [Mobbin](https://mobbin.com/): restrained hierarchy, segmented controls and progressive disclosure. Used as a public design reference, not as a component library.

Branding follows [mleczki.pl](https://mleczki.pl): navy `#0f172a`, cargo green `#0d5336`, amber `#d97706`, and the three-slanted-bands "m" mark (inline SVG `mark` in `scripts/build.py`, mirrored in `assets/favicon.svg` and the BLIK page header/footer). Tokens live in `:root` of `assets/site.css`; the "Brand layer" block at the end of that file holds the mark, hero portrait, about photo and navy contact section. `assets/michal.webp` (hero, contact, JSON-LD `image`) and `assets/michal-bike.webp` (about) are the owner's photos, re-encoded without metadata. Both portfolio previews use the same portrait, logo and palette.

Manrope is self-hosted under SIL OFL; see `assets/Manrope-OFL.txt`. Project artwork uses the owner's Ceramiza mark and cargo product photo, the public SprintSpaces demo screenshot, and original CSS compositions. The screenshot shows sample data. Project descriptions are grounded in the existing portfolio and corresponding project documentation. Verification copy follows BezReszty's `docs/VERIFICATION.md`: operator-controlled checking, not automated KYC.

After installing the blog dependencies, run `(cd blog-src && node scripts/social-cards.mjs)` to regenerate the two 1200×630 portfolio previews. Commit both PNGs. Keep the localized image descriptions and preview URL version in `scripts/build.py` in sync. When portfolio images change, update their entries in `sitemap.xml`.
