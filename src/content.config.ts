import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const localPath = z.string().regex(/^\/(?!\/)[\w./-]+$/);
const words = z.string().trim().min(1);

const rooms = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/rooms' }),
  schema: z.object({
    model: localPath.nullable(),
    spawn: z.tuple([z.number(), z.number()]),
    bounds: z.object({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }).refine(
      ({ minX, maxX, minZ, maxZ }) => minX < maxX && minZ < maxZ,
      'Room bounds must have a positive width and depth.',
    ),
    videoLinks: z.array(z.object({
      title: words,
      // Equirectangular MP4: file name under PUBLIC_VIDEO_BASE or a full https URL.
      // Mientras no haya video, deja el texto «Colocar enlace del video».
      video: z.union([z.literal('Colocar enlace del video'), z.string().regex(/^(?:https:\/\/\S+|[\w.-]+\.mp4)$/)]),
      image: localPath,
      screen: z.object({
        position: z.tuple([z.number(), z.number(), z.number()]),
        rotationY: z.number(),
        width: z.number().positive(),
        height: z.number().positive(),
      }),
    })),
  }),
});

export const collections = { rooms };
