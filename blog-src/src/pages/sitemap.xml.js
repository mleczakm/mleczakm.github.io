import { articleKey, indexUrl, postUrl, publishedPosts } from '../lib';

/** Blog sitemap, listed next to the hand-maintained root /sitemap.xml in /robots.txt. */
export async function GET(context) {
  const abs = (path) => new URL(path, context.site).href;
  const day = (date) => date.toISOString().slice(0, 10);
  const posts = await publishedPosts();
  const bySlug = new Map();
  for (const post of posts) bySlug.set(articleKey(post), { ...bySlug.get(articleKey(post)), [post.data.lang]: post });
  const latest = (list) => (list.length ? day(list[0].data.updatedDate ?? list[0].data.pubDate) : undefined);
  const links = (map) => Object.entries(map).map(([lang, loc]) => `<xhtml:link rel="alternate" hreflang="${lang}" href="${loc}"/>`).join('');
  const urls = [];
  const en = posts.filter((p) => p.data.lang === 'en');
  urls.push({ loc: abs(indexUrl('pl')), lastmod: latest(posts.filter((p) => p.data.lang === 'pl')), alt: en.length ? { pl: abs(indexUrl('pl')), en: abs(indexUrl('en')), 'x-default': abs(indexUrl('pl')) } : {} });
  if (en.length) urls.push({ loc: abs(indexUrl('en')), lastmod: latest(en), alt: { pl: abs(indexUrl('pl')), en: abs(indexUrl('en')), 'x-default': abs(indexUrl('pl')) } });
  for (const post of posts) {
    const pair = bySlug.get(articleKey(post));
    const alt = pair.pl && pair.en ? { pl: abs(postUrl(pair.pl)), en: abs(postUrl(pair.en)), 'x-default': abs(postUrl(pair.pl)) } : {};
    urls.push({ loc: abs(postUrl(post)), lastmod: day(post.data.updatedDate ?? post.data.pubDate), alt });
  }
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}${links(u.alt)}</url>`).join('\n')}
</urlset>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
}
