'use client';

import { aiContextView, useGalaxieQuery, type GsEvent, type GsEventContext } from '@galaxie/widgets';

import { useTv } from './parts';

const STORY_MS = 5 * 60_000;

/** O texto da IA que vale agora: o pré-jogo até o apito final, o pós-jogo depois. */
export function useStory(event: GsEvent | null | undefined, enabled = true) {
  const query = useGalaxieQuery<GsEventContext>(
    enabled && event ? `/v1/events/${encodeURIComponent(event.id)}/context` : null,
    {},
    () => STORY_MS,
  );
  const current =
    event && query.data?.event_id === event.id
      ? aiContextView(query.data, event, 'auto', null).current
      : null;
  // jogo encerrado ainda sem o pós: o texto de antes da partida não serve mais
  const story = event?.status === 'finished' && current?.kind === 'scenario' ? null : current;
  return { story, loading: query.loading && !query.data };
}

export function Story({ event }: { event: GsEvent }) {
  const { t } = useTv();
  const { story } = useStory(event);
  if (!story) return null;
  return (
    <section>
      <h2 className="tv-label">{story.kind === 'recap' ? t.postGame : t.preGame}</h2>
      <p className="tv-story-text">{story.text}</p>
      {story.origin === 'llm' ? <small className="tv-mut">{t.aiText}</small> : null}
    </section>
  );
}
