import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    tags: z.array(z.string()).default([]),
    lang: z.enum(['pl', 'en']).default('pl'),
    /** On a translation: the id (file name) of the Polish original, e.g. 'kiddo-swoole-scheduler-coroutines'. */
    translationOf: z.string().optional(),
    draft: z.boolean().default(false),
    /** Shown first in the portfolio's "Blog" section, ahead of newer posts. */
    featured: z.boolean().default(false),
  }),
});

export const collections = { posts };
