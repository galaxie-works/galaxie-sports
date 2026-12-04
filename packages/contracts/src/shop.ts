import 'zod-openapi';
import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { getOp } from './openapi-ops.js';

// ─── Shopping: produtos oficiais das entidades da página (épico #909, vitrine #921) ─────────────────

/** De onde vem a entidade: `participant` (time, seleção, atleta, piloto), `competition` ou `person`. */
export const SHOP_ENTITY_KINDS = ['competition', 'participant', 'person'] as const;

export const ShopParams = z.object({
  kind: z.enum(SHOP_ENTITY_KINDS),
  id: z.uuid(),
});

export const ShopQuery = z.object({
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/)
    .optional()
    .meta({ description: 'Store country (ISO alpha-2). Without it, all enabled stores.' }),
  event: z
    .uuid()
    .optional()
    .meta({ description: 'Match of the page: goes into the purchase link to measure the click.' }),
  origin: z
    .enum(['site', 'app'])
    .default('site')
    .meta({ description: 'Where the button appears (site or app).' }),
  lang: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Z]{2}|-\d{3})?$/)
    .optional()
    .meta({ description: 'Page language: goes into the purchase link for the click report.' }),
});

const ShopProduct = z.object({
  id: z.uuid(),
  product_type: z.string().meta({ description: 'home_kit, away_kit, cap, mug, commemorative, champion…' }),
  title: z.string(),
  season: z.string().nullable(),
  price: z
    .number()
    .nullable()
    .meta({ description: 'null in curated link mode (the store does not provide a price).' }),
  currency: z.string().nullable(),
  image_url: z.string().nullable().meta({ description: 'Image served by the store itself (never copied).' }),
  fetched_at: z.string().nullable().meta({
    description: 'When the store was checked; show it next to the price (cached for at most 24 h).',
  }),
  source: z.enum(['curated', 'live']),
  buy_url: z.string().meta({
    description:
      'Link for the "Buy" button: goes through click tracking and opens the store outside the app.',
  }),
});

export const ShopEntity = z.object({
  entity: z.object({ kind: z.enum(SHOP_ENTITY_KINDS), id: z.uuid() }),
  stores: z.array(
    z.object({
      store: z.object({ id: z.string(), name: z.string(), country: z.string() }),
      display: z
        .enum(['link', 'qr'])
        .optional()
        .meta({ description: "Your widget: `qr` on TV (only the store's QR code, no button)." }),
      products: z.array(ShopProduct),
    }),
  ),
  disclosure: z.literal('affiliate').meta({
    description: 'The links are affiliate links: the "we may earn a commission" notice is mandatory.',
  }),
});
export type ShopEntity = z.infer<typeof ShopEntity>;

export const WidgetShopParams = z.object({ id: z.uuid() });

export const WidgetShopQuery = z.object({
  kind: z.enum(SHOP_ENTITY_KINDS).meta({ description: "Where the page's entity comes from." }),
  entity: z
    .uuid()
    .meta({ description: 'ID of the team, national team, competition, athlete or driver of the page.' }),
  event: z.uuid().optional().meta({ description: 'Match of the page, for your click report.' }),
  lang: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Z]{2}|-\d{3})?$/)
    .optional(),
});

export function shopPaths(): ZodOpenApiPathsObject {
  const e404 = [400, 401, 403, 404, 429, 503] as (400 | 401 | 403 | 404 | 429 | 503)[];
  return {
    '/v1/widgets/{id}/shop': {
      get: {
        ...getOp(
          "Shopping in your widget: the entity's products in the stores you enabled",
          'Fan',
          ShopEntity,
          { path: WidgetShopParams, query: WidgetShopQuery },
          e404,
        ),
        description:
          'Shopping module, tied to a `shop_the_game` widget of your own account. Only the stores you ' +
          "enabled in the Builder, in your order, with each store's path (your own code or pass-through " +
          'via Galaxie) and the destination check confirmed under the current version of the rules; ' +
          'without it, the list is empty. The Galaxie affiliate code never goes into these links.',
      },
    },
    '/v1/shop/{kind}/{id}': {
      get: {
        ...getOp(
          'Shopping: official products of a team, national team, competition, athlete or driver',
          'Fan',
          ShopEntity,
          { path: ShopParams, query: ShopQuery },
          e404,
        ),
        description:
          "Shopping module. Products curated by Galaxie, per affiliate store, with the store's price and " +
          'stock (cached for at most 24 h). With no products, the list is empty and the block should not ' +
          'be shown. Links carry the affiliate code only for the destination enabled for the account; ' +
          'customers use the Builder widget route instead. For customer accounts, the response is always ' +
          '200 with an empty list (even without any setup).',
      },
    },
  };
}
