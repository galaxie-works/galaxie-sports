import 'zod-openapi';
import * as z from 'zod';
import { LocaleQuery } from './common.js';
import { Event, isCalendarDate } from './events.js';

/**
 * Grade de esportes nos canais do cliente (widget `channel_guide`, issue #834): o que passa no dia, hora a
 * hora, nos canais da lista confirmada do tenant (`/v1/channel-list`), cruzada com o onde assistir de cada
 * jogo. A rota fica presa a um widget salvo no Builder: o filtro de canais escolhido lá é aplicado no
 * servidor e a resposta só traz os canais que têm jogo no dia, nunca a lista inteira.
 */

export const ChannelGuideParams = z.object({
  id: z.uuid().meta({ description: 'ID of the "Channel guide" widget saved in the Builder.' }),
});

export const ChannelGuideQuery = LocaleQuery.extend({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD')
    .refine(isCalendarDate, 'data inexistente')
    .optional()
    .meta({ description: 'Calendar day in the `tz` time zone. Default: today.', example: '2026-11-08' }),
  sport: z
    .string()
    .max(400)
    .regex(/^[a-z0-9-]+(,[a-z0-9-]+)*$/, 'esportes separados por vírgula')
    .optional()
    .meta({
      description: 'Only these sports (comma-separated). Default: the sport saved in the widget, or all.',
      example: 'football,basketball',
    }),
});
export type ChannelGuideQuery = z.infer<typeof ChannelGuideQuery>;

export const ChannelGuideEntry = z
  .object({
    event: Event,
    channels: z
      .array(z.string())
      .meta({ description: 'Channels from your channel list that carry the match (names as in the list).' }),
  })
  .meta({ id: 'ChannelGuideEntry' });

export const ChannelGuide = z
  .object({
    widget_id: z.uuid(),
    date: z.string().meta({ description: 'Calendar day of the guide (YYYY-MM-DD) in the `tz` time zone.' }),
    country: z.string().meta({ description: 'Widget country (ISO 3166-1 alpha-2).', example: 'BR' }),
    status: z.enum(['ok', 'no_channel_list']).meta({
      description: '`no_channel_list` = you have not confirmed your channel list yet (empty guide).',
    }),
    channels: z.array(z.string()).meta({
      description:
        'Channels with at least one match that day, in alphabetical order (only these; never the full ' +
        'list).',
    }),
    entries: z.array(ChannelGuideEntry).meta({ description: 'Matches of the day, by start time.' }),
  })
  .meta({ id: 'ChannelGuide' });
export type ChannelGuide = z.infer<typeof ChannelGuide>;
export type ChannelGuideEntry = z.infer<typeof ChannelGuideEntry>;
