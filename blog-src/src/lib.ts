import { getCollection, type CollectionEntry } from 'astro:content';

export type Post = CollectionEntry<'posts'>;
export type Lang = 'pl' | 'en';

export async function publishedPosts(lang?: Lang): Promise<Post[]> {
  const posts = await getCollection('posts', ({ data }) => !data.draft && (!lang || data.lang === lang));
  return posts.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf() || a.id.localeCompare(b.id));
}

const base = import.meta.env.BASE_URL;

/** Polish posts live at /blog/<slug>/, English translations at /blog/en/<english-slug>/ (frontmatter `translationOf` names the original). */
export const postUrl = (post: Post) => `${base}${post.id}/`;
export const indexUrl = (lang: Lang) => (lang === 'pl' ? base : `${base}en/`);
/** Social image (1200×630, generated at build time by pages/og/) — path under /blog/og/, so a post's card is /blog/og/<post id>.png. */
export const indexCardSlug = (lang: Lang) => (lang === 'pl' ? 'index' : 'en/index');
export const cardUrl = (slug: string) => `${base}og/${slug}.png`;
export const feedUrl = (lang: Lang) => `${indexUrl(lang)}rss.xml`;
export const homeUrl = (lang: Lang) => (lang === 'pl' ? '/' : '/en/');
/** Groups an article with its translations: the Polish original's id. */
export const articleKey = (post: Post) => post.data.translationOf ?? post.id;

/** The same article in the other language, when it has been translated. */
export async function translationOf(post: Post): Promise<Post | undefined> {
  return (await publishedPosts()).find((p) => p.id !== post.id && articleKey(p) === articleKey(post));
}

export const formatDate = (date: Date, lang: Lang = 'pl') =>
  date.toLocaleDateString(lang === 'pl' ? 'pl-PL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Warsaw' });

/** ~200 words per minute of technical reading; code blocks count as text, figures (SVG, images) do not. */
export const readingMinutes = (body = '') =>
  Math.max(1, Math.round(body.replace(/<figure[\s\S]*?<\/figure>/g, ' ').split(/\s+/).filter(Boolean).length / 200));

export const ui = {
  pl: {
    htmlLang: 'pl', locale: 'pl_PL', rss: 'Michał Mleczko — blog',
    skip: 'Przejdź do treści', home: 'strona główna', nav: 'Nawigacja główna', portfolio: 'Portfolio', blog: 'Blog', consult: 'Umów konsultację',
    tagline: 'DOBRE POMYSŁY. DZIAŁAJĄCE SYSTEMY.',
    eyebrow: 'BLOG · NOTATKI Z PRODUKCJI',
    heading: 'Systemy, które działają.', headingAccent: 'I to, co je psuło po drodze.',
    lead: 'Notatki z produkcji: architektura, PHP i Symfony na Swoole, płatności BLIK, AI i MCP. Konkretne problemy, logi i commity, nie teoria.',
    posts: 'Wpisy', read: 'Czytaj wpis', readLabel: 'Czytaj', minutes: 'min czytania', updated: 'aktualizacja',
    toc: 'Spis treści', otherLang: 'Ten wpis jest też po angielsku', otherLangLink: 'Read in English',
    moreOtherLang: '', moreOtherLangLink: '',
    ctaEyebrow: 'WSPÓŁPRACA', ctaHeading: 'Masz proces albo aplikację,', ctaAccent: 'która mogłaby działać lepiej?',
    ctaText: 'Projektuję i buduję systemy, które zastępują ręczną pracę: płatności BLIK bez operatora, rezerwacje, automatyzacje i agentów AI. Pomagam też porządkować istniejące aplikacje: wydajność, wycieki pamięci, kolejki i obserwowalność.',
    ctaButton: 'Umów bezpłatną konsultację',
  },
  en: {
    htmlLang: 'en', locale: 'en_GB', rss: 'Michał Mleczko — blog (English)',
    skip: 'Skip to content', home: 'home', nav: 'Main navigation', portfolio: 'Portfolio', blog: 'Blog', consult: 'Book a consultation',
    tagline: 'GOOD IDEAS. WORKING SYSTEMS.',
    eyebrow: 'BLOG · NOTES FROM PRODUCTION',
    heading: 'Systems that work.', headingAccent: 'And what broke them along the way.',
    lead: 'Notes from production: architecture, PHP and Symfony on Swoole, BLIK payments, AI and MCP. Concrete problems, logs and commits, not theory.',
    posts: 'Posts', read: 'Read the post', readLabel: 'Read', minutes: 'min read', updated: 'updated',
    toc: 'Table of contents', otherLang: 'Ten wpis jest też po polsku', otherLangLink: 'Czytaj po polsku',
    moreOtherLang: 'More posts are available in Polish.', moreOtherLangLink: 'See all Polish posts',
    ctaEyebrow: 'WORK WITH ME', ctaHeading: 'Have a process or an application', ctaAccent: 'that could work better?',
    ctaText: 'I design and build systems that replace manual work: BLIK payments without a provider, bookings, automation and AI agents. I also help clean up existing applications: performance, memory leaks, queues and observability.',
    ctaButton: 'Book a free consultation',
  },
} as const;
