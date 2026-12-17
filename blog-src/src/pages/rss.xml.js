import rss from '@astrojs/rss';
import { publishedPosts } from '../lib';

export async function GET(context) {
  const posts = await publishedPosts();
  return rss({
    title: 'Michał Mleczko — blog',
    description: 'Notatki z produkcji: architektura, PHP i Symfony na Swoole, płatności BLIK, AI i MCP.',
    site: new URL(import.meta.env.BASE_URL, context.site).href,
    trailingSlash: true,
    customData: '<language>pl-pl</language>',
    items: posts.map((post) => ({
      title: post.data.title,
      description: post.data.description,
      pubDate: post.data.pubDate,
      categories: post.data.tags,
      link: `${import.meta.env.BASE_URL}${post.id}/`,
    })),
  });
}
