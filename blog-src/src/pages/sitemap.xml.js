import { publishedPosts } from '../lib';

/** Blog sitemap, listed next to the hand-maintained root /sitemap.xml in /robots.txt. */
export async function GET(context) {
  const base = new URL(import.meta.env.BASE_URL, context.site).href;
  const posts = await publishedPosts();
  const day = (date) => date.toISOString().slice(0, 10);
  const latest = posts.length ? day(posts[0].data.updatedDate ?? posts[0].data.pubDate) : undefined;
  const urls = [
    { loc: base, lastmod: latest },
    ...posts.map((post) => ({ loc: `${base}${post.id}/`, lastmod: day(post.data.updatedDate ?? post.data.pubDate) })),
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
}
