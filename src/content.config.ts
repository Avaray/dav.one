import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

const articles = defineCollection({
  loader: glob({
    base: "./src/articles",
    pattern: "**/*.{md,mdx}",
  }),
  schema: ({ image }) =>
    z.object({
      author: z.string().optional(),
      created: z.coerce.date(),
      description: z.string(),
      draft: z.boolean().optional(),
      genre: z.string().optional(),
      icon: z.string(),
      image: image().optional(),
      imageAlt: z.string().optional(),
      tags: z.array(z.string()).optional(),
      title: z.string(),
      updated: z.coerce.date().optional(),
    }),
});

const projects = defineCollection({
  loader: glob({
    base: "./src/projects",
    pattern: "**/*.{md,mdx}",
  }),
  schema: z.object({
    created: z.coerce.date(),
    description: z.string(),
    icon: z.string().optional(),
    title: z.string(),
    updated: z.coerce.date().optional(),
  }),
});

export const collections = { articles, projects };
