import 'zod-openapi';
import * as z from 'zod';
import { LocaleQuery } from './common.js';

// ─── cenário pré-jogo e resumo pós-jogo de IA (docs/05 §3.2, docs/07 §2.3) ───────────────────────

export const EVENT_CONTEXT_KINDS = ['scenario', 'recap'] as const;
export type EventContextKindName = (typeof EVENT_CONTEXT_KINDS)[number];

export const EventContextQuery = LocaleQuery.extend({
  kind: z
    .enum(EVENT_CONTEXT_KINDS)
    .optional()
    .meta({ description: '`scenario` (pre-match) or `recap` (post-match). Default: both.' }),
});
export type EventContextQuery = z.input<typeof EventContextQuery>;

export const EventContextSource = z
  .object({
    kind: z.enum(['core', 'rules', 'knowledge', 'llm']).meta({
      description: 'core (normalized data), rules (regulations), knowledge (semantic database), llm.',
    }),
    ref: z.string().meta({ example: 'core.event' }),
    url: z.string().nullable(),
  })
  .meta({ id: 'EventContextSource' });

export const EventContextText = z
  .object({
    kind: z.enum(EVENT_CONTEXT_KINDS),
    locale: z.string().meta({ example: 'pt-BR' }),
    text: z.string().meta({
      example:
        'O Palmeiras venceu a ida por 2 a 1 e se classifica com qualquer vitória ou empate. O Corinthians precisa vencer por dois gols de diferença para avançar direto.',
    }),
    sentences: z.array(z.string()),
    origin: z.enum(['llm', 'fallback']).meta({
      description:
        '`llm`: written by AI from the facts and approved by the guardrails (numbers, names, terms, ' +
        'length); `fallback`: deterministic text assembled from the facts (regulations/timeline).',
    }),
    model: z.string().meta({ description: 'LLM model, or `template:*` for deterministic text.' }),
    confidence: z.number().min(0).max(1).nullable(),
    review_status: z
      .enum(['auto', 'reviewed'])
      .meta({ description: '`auto` (published by the guardrails) or `reviewed` (checked by a person).' }),
    generated_at: z.string().meta({ description: 'ISO 8601 in the requested time zone (`tz`).' }),
    fits: z
      .object({ tv: z.boolean(), mobile: z.boolean(), web: z.boolean() })
      .meta({ description: 'Surfaces the text fits (TV 320, mobile 600, web 1200 characters).' }),
    sources: z.array(EventContextSource),
  })
  .meta({ id: 'EventContextText' });
export type EventContextText = z.infer<typeof EventContextText>;

export const EventContext = z
  .object({
    event_id: z.uuid(),
    locale: z.string().meta({ example: 'pt-BR' }),
    data: z.array(EventContextText).meta({
      description:
        'Current version of each type in the requested locale (no fallback between locales). Empty ' +
        'until something is generated.',
    }),
  })
  .meta({
    id: 'EventContext',
    description: 'AI-generated pre-match scenario / post-match recap, with sources.',
  });
export type EventContext = z.infer<typeof EventContext>;

/** Resumo do cenário/resumo no detalhe do evento (`GET /v1/events/{id}`), só com o módulo `live_intelligence`. */
export const EventContextBrief = z
  .object({
    text: z.string(),
    origin: z.enum(['llm', 'fallback']),
    generated_at: z.string(),
  })
  .meta({ id: 'EventContextBrief' });

export const EventContextSummary = z
  .object({
    scenario: EventContextBrief.nullable(),
    recap: EventContextBrief.nullable(),
  })
  .meta({
    id: 'EventContextSummary',
    description:
      'Current text in the response locale. Present only in the detail endpoint and for accounts with ' +
      '`live_intelligence`; sources and metadata in `GET /v1/events/{id}/context`.',
  });
export type EventContextSummary = z.infer<typeof EventContextSummary>;
