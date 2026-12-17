import type { APIRoute, GetStaticPaths } from 'astro';
import { indexCardSlug, indexUrl, postUrl, publishedPosts, ui } from '../../lib';
import { renderCard, type Card } from '../../og';

const site = 'https://mleczakm.github.io';
const display = (path: string) => `${new URL(path, site).host}${path}`;

export const getStaticPaths = (async () => {
  const posts = await publishedPosts();
  const cards: { slug: string; card: Card }[] = posts.map((post) => ({
    slug: post.id,
    card: { kicker: `BLOG · ${post.data.tags.slice(0, 3).join(' · ').toUpperCase()}`, title: post.data.title, url: display(postUrl(post)) },
  }));
  for (const lang of ['pl', 'en'] as const) {
    cards.push({ slug: indexCardSlug(lang), card: { kicker: ui[lang].eyebrow, title: `${ui[lang].heading} ${ui[lang].headingAccent}`, url: display(indexUrl(lang)) } });
  }
  return cards.map(({ slug, card }) => ({ params: { slug }, props: { card } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response(new Uint8Array(await renderCard(props.card as Card)), { headers: { 'Content-Type': 'image/png' } });
