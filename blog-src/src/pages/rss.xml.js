import rss from '@astrojs/rss';
import { feedUrl, indexUrl, postUrl, publishedPosts, ui } from '../lib';

export async function GET(context) {
  const posts = await publishedPosts('pl');
  return rss({
    title: ui.pl.rss,
    description: 'Notatki z produkcji: architektura, PHP i Symfony na Swoole, płatności BLIK, AI i MCP.',
    site: new URL(indexUrl('pl'), context.site).href,
    trailingSlash: true,
    customData: '<language>pl-pl</language>',
    items: posts.map((post) => ({ title: post.data.title, description: post.data.description, pubDate: post.data.pubDate, categories: post.data.tags, link: postUrl(post) })),
  });
}
