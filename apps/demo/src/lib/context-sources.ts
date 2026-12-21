import type { EventContextText } from '@galaxie/contracts';

export type ContextSourceKey =
  'event' | 'incidents' | 'statistics' | 'standings' | 'titles' | 'records' | 'rules' | 'knowledge';

/** Referência gravada pelos agentes (services/ai-agents) → nome da fonte para gente; o prefixo mais longo vem antes. */
const CORE: [prefix: string, key: ContextSourceKey][] = [
  ['core.event_incident', 'incidents'],
  ['core.event', 'event'],
  ['core.football_fixture', 'statistics'],
  ['core.standing', 'standings'],
  ['core.competition_title', 'titles'],
  ['raw.api_response:/fighters/records', 'records'],
];

function keyOf(source: EventContextText['sources'][number]): ContextSourceKey | null {
  if (source.kind === 'rules' || source.kind === 'knowledge') return source.kind;
  return CORE.find(([prefix]) => source.ref.startsWith(prefix))?.[1] ?? null;
}

/**
 * Fontes do texto de IA para o cartão (#67): cada uma uma vez, com os links públicos que ela tiver. Referência
 * interna sem nome conhecido fica de fora, em vez de aparecer como nome de tabela.
 */
export function contextSources(
  sources: EventContextText['sources'],
): { key: ContextSourceKey; urls: string[] }[] {
  const byKey = new Map<ContextSourceKey, string[]>();
  for (const s of sources) {
    const key = keyOf(s);
    if (!key) continue;
    const urls = byKey.get(key) ?? [];
    if (s.url && !urls.includes(s.url)) urls.push(s.url);
    byKey.set(key, urls);
  }
  return [...byKey].map(([key, urls]) => ({ key, urls }));
}
