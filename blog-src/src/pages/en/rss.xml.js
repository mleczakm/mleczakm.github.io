import rss from '@astrojs/rss';
import { indexUrl, postUrl, publishedPosts, ui } from '../../lib';

export async function GET(context) {
  const posts = await publishedPosts('en');
  return rss({
    title: ui.en.rss,
    description: 'Notes from production: architecture, PHP and Symfony on Swoole, BLIK payments, AI and MCP.',
    site: new URL(indexUrl('en'), context.site).href,
    trailingSlash: true,
    customData: '<language>en-gb</language>',
    items: posts.map((post) => ({ title: post.data.title, description: post.data.description, pubDate: post.data.pubDate, categories: post.data.tags, link: postUrl(post) })),
  });
}
