'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { fillText, type WidgetLocale } from '../core/model.js';
import {
  ErrorState,
  FanGate,
  LoadingState,
  WidgetFrame,
  useFanJson,
  useFanSession,
  useFormatters,
  useGalaxieWidget,
} from '../core/react.js';

export interface CommunityPlayProps {
  /** Id da Comunidade. Sem ele, o widget acha a Comunidade da Âncora (time, campeonato, atleta ou esporte). */
  communityId?: string | undefined;
  /** Time da página: a Comunidade ancorada nele. */
  teamId?: string | undefined;
  /** Campeonato da página. */
  competitionId?: string | undefined;
  /** Atleta da página. */
  personId?: string | undefined;
  /** Esporte (slug): a Comunidade do esporte, quando não há outra Âncora. */
  sport?: string | undefined;
  /** O que mostrar (padrão: enquetes e trivia). */
  show?: 'all' | 'polls' | 'trivia' | undefined;
}

type AnchorType = 'sport' | 'competition' | 'participant' | 'person';

interface Community {
  id: string;
  name: string | null;
  anchor: { type: AnchorType; id: string; sport: string | null };
  join_mode: 'open' | 'approval' | 'closed';
  me: { membership: 'active' | 'left' | 'removed' | null };
}

interface PollOption {
  id: string;
  label: string | null;
  person: { id: string; name: string | null } | null;
  team: { id: string; name: string | null } | null;
  votes: number;
  share: number;
}

interface Poll {
  id: string;
  kind: 'free' | 'man_of_match';
  question: string | null;
  question_i18n: Record<'pt-BR' | 'es' | 'en', string> | null;
  open: boolean;
  closes_at: string | null;
  total_votes: number;
  my_option_id: string | null;
  options: PollOption[];
  created_at: string;
}

interface Trivia {
  id: string;
  question: string;
  options: string[];
  open: boolean;
  closes_at: string | null;
  total_answers: number;
  correct_answers: number;
  my_option_index: number | null;
  correct_index: number | null;
  explanation: string | null;
  created_at: string;
}

interface Problem {
  detail?: string;
  errors?: Array<{ path?: string; message?: string }>;
}

const enc = encodeURIComponent;
const PAGE = 10;

const refusalOf = (p: Problem | null) => p?.errors?.find((e) => e.path === 'refusal')?.message ?? null;

/** A Âncora pedida pelas props, na ordem: time, atleta, campeonato, esporte (a mesma do Feed). */
function wantedAnchor(p: CommunityPlayProps): { type: AnchorType; id: string } | null {
  if (p.teamId) return { type: 'participant', id: p.teamId };
  if (p.personId) return { type: 'person', id: p.personId };
  if (p.competitionId) return { type: 'competition', id: p.competitionId };
  if (p.sport) return { type: 'sport', id: p.sport };
  return null;
}

/**
 * O enunciado da enquete: na automática do jogo, o texto no idioma de quem lê (o francês lê o inglês; a gravada é a
 * de pt-BR, #2094); na da equipe, o texto dela.
 */
function pollQuestion(poll: Poll, locale: WidgetLocale, fallback: string): string {
  const i18n = poll.question_i18n;
  if (i18n) return i18n[locale === 'fr' ? 'en' : locale] ?? poll.question ?? i18n['pt-BR'];
  return poll.question ?? fallback;
}

const optionLabel = (o: PollOption) => o.label ?? o.person?.name ?? o.team?.name ?? '?';

/** Fechou pelo relógio, mesmo antes de a API dizer. */
const isOpen = (item: { open: boolean; closes_at: string | null }, now: number) => {
  const closes = item.closes_at ? Date.parse(item.closes_at) : NaN;
  return item.open && !(Number.isFinite(closes) && closes <= now);
};

/** Relê um item (`{ data }`) e o põe no lugar; falha fica com o que já está na tela. */
function useReload() {
  const fan = useFanSession();
  return async <T,>(path: string, onChange: (item: T) => void) => {
    try {
      const res = await fan.fetch(path);
      if (!res.ok) return;
      const body = (await res.json()) as { data?: T };
      if (body.data) onChange(body.data);
    } catch {
      // fica o que já está na tela
    }
  };
}

/** Lista paginada de uma Comunidade (`data` + `next`), com "Ver mais". */
function usePaged<T extends { id: string }>(path: string | null) {
  const fan = useFanSession();
  // a sessão muda de objeto a cada renovação do token: a lista não recomeça (nem perde o "Ver mais") por isso
  const fetchRef = useRef(fan.fetch);
  fetchRef.current = fan.fetch;
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(
    async (before: string | null) => {
      if (!path) return;
      setLoading(true);
      setFailed(false);
      try {
        const res = await fetchRef.current(`${path}?limit=${PAGE}${before ? `&before=${enc(before)}` : ''}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { data: T[]; next: string | null };
        setItems((cur) => {
          const list = before ? [...cur] : [];
          for (const x of body.data) if (!list.some((y) => y.id === x.id)) list.push(x);
          return list;
        });
        setNext(body.next);
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    [path],
  );
  useEffect(() => {
    void load(null);
  }, [load]);
  const replace = useCallback(
    (item: T) => setItems((cur) => cur.map((x) => (x.id === item.id ? item : x))),
    [],
  );
  return { items, next, loading, failed, load, replace };
}

/**
 * Enquetes e trivia da Comunidade (#1936): o torcedor membro vota e responde com o token dele. Depois do voto, o
 * resultado; depois da resposta, a certa e a explicação. Uma vez só, sem trocar. 13 a 17 joga com a autorização de
 * leitura (a rota é `age: 'react'`, como a reação do Feed e a enquete da Sala); menor de 13, nada. Rascunhos da equipe (e as sugestões da Cosmos ainda não aprovadas) nunca aparecem aqui.
 */
export function CommunityPlay(props: CommunityPlayProps) {
  const fan = useFanSession();
  const anchor = wantedAnchor(props);
  const list = useFanJson<Community[]>(
    !props.communityId && anchor && fan.status === 'ready' ? '/v1/communities' : null,
  );
  const found = props.communityId
    ? props.communityId
    : anchor && list.data
      ? (list.data.find((c) => c.anchor.type === anchor.type && c.anchor.id === anchor.id)?.id ?? null)
      : null;
  if (fan.status !== 'ready' || !fan.can('read'))
    return (
      <WidgetFrame kind="community_play">
        <FanGate need="read" />
      </WidgetFrame>
    );
  if (!found) {
    if (anchor && list.loading)
      return (
        <WidgetFrame kind="community_play" busy>
          <LoadingState lines={4} />
        </WidgetFrame>
      );
    return (
      <WidgetFrame kind="community_play">
        <NotFound />
      </WidgetFrame>
    );
  }
  // outra Comunidade: o estado inteiro recomeça
  return <PlayView key={found} {...props} communityId={found} />;
}

function NotFound() {
  const { texts } = useGalaxieWidget();
  return <p className="gs-chat-note">{texts.communityPlay.notFound}</p>;
}

function PlayView({ communityId, show = 'all' }: CommunityPlayProps & { communityId: string }) {
  const { texts } = useGalaxieWidget();
  const T = texts.communityPlay;
  const base = `/v1/communities/${enc(communityId)}`;
  const detail = useFanJson<Community>(base);
  const community = detail.data;
  const member = community?.me.membership === 'active';

  if (!community && detail.loading)
    return (
      <WidgetFrame kind="community_play" busy>
        <LoadingState lines={4} />
      </WidgetFrame>
    );
  if (!community)
    return (
      <WidgetFrame kind="community_play">
        <ErrorState error={null} onRetry={detail.reload} />
      </WidgetFrame>
    );

  return (
    <WidgetFrame kind="community_play">
      <div className="gs-header">
        <h3 className="gs-title gs-grow">
          {community.name ? fillText(T.titleOf, { name: community.name }) : T.title}
        </h3>
      </div>
      {member ? (
        <div className="gs-chat">
          {show !== 'trivia' ? <PollSection path={`${base}/polls`} /> : null}
          {show !== 'polls' ? <TriviaSection path={`${base}/trivia`} /> : null}
        </div>
      ) : (
        <p className="gs-chat-note">{community.join_mode === 'closed' ? T.inviteOnly : T.joinHint}</p>
      )}
    </WidgetFrame>
  );
}

function PollSection({ path }: { path: string }) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.communityPlay;
  const polls = usePaged<Poll>(path);
  return (
    <section aria-labelledby="gs-play-polls">
      <h4 id="gs-play-polls" className="gs-small gs-muted">
        {T.polls}
      </h4>
      {polls.failed && !polls.items.length ? (
        <ErrorState error={null} onRetry={() => void polls.load(null)} />
      ) : polls.loading && !polls.items.length ? (
        <LoadingState lines={2} />
      ) : !polls.items.length ? (
        <p className="gs-chat-note">{T.emptyPolls}</p>
      ) : (
        polls.items.map((p) => <PollCard key={p.id} poll={p} locale={locale} onChange={polls.replace} />)
      )}
      {polls.next ? (
        <button
          type="button"
          className="gs-button"
          disabled={polls.loading}
          onClick={() => void polls.load(polls.next)}
        >
          {T.more}
        </button>
      ) : null}
    </section>
  );
}

function PollCard({
  poll,
  locale,
  onChange,
}: {
  poll: Poll;
  locale: WidgetLocale;
  onChange: (p: Poll) => void;
}) {
  const { texts } = useGalaxieWidget();
  const T = texts.communityPlay;
  const fan = useFanSession();
  const fmt = useFormatters();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const open = isOpen(poll, Date.now());
  const voted = poll.my_option_id !== null;
  const canVote = fan.can('read');
  const reload = useReload();
  const qid = `gs-play-poll-${poll.id}`;

  const vote = async (optionId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fan.fetch(`/v1/polls/${enc(poll.id)}/votes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ option_id: optionId }),
      });
      const json = (await res.json().catch(() => null)) as ({ data?: Poll } & Problem) | null;
      if (res.ok && json?.data) {
        // a API devolve o resultado com o voto; garante a marca mesmo se ela não vier
        onChange({ ...json.data, my_option_id: json.data.my_option_id ?? optionId });
        setStatus(T.voted);
        return;
      }
      const refusal = refusalOf(json);
      if (refusal === 'closed' || refusal === 'already_voted') {
        // fechou ou votou em outra tela: relê a enquete para mostrar o resultado (e o voto) de agora
        onChange({ ...poll, open: false });
        setError(refusal === 'closed' ? T.closedNow : T.alreadyVoted);
        await reload(`/v1/polls/${enc(poll.id)}`, onChange);
      } else if (refusal === 'not_member') setError(T.joinHint);
      else if (refusal === 'sanctioned' || res.status === 403) setError(T.notAllowed);
      else if (res.status === 429) setError(T.slowDown);
      else setError(T.error);
    } catch {
      setError(T.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="gs-chat-poll" aria-labelledby={qid}>
      <span className="gs-small gs-muted">
        {T.poll}
        {!open ? ` · ${T.closed}` : ''}
      </span>
      <span id={qid} className="gs-chat-poll-q">
        {pollQuestion(poll, locale, poll.kind === 'man_of_match' ? T.manOfMatch : T.poll)}
      </span>
      {open && !voted && canVote ? (
        <ul className="gs-chat-poll-options">
          {poll.options.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className="gs-chat-poll-option"
                disabled={busy}
                aria-label={fillText(T.voteFor, { option: optionLabel(o) })}
                onClick={() => void vote(o.id)}
              >
                {optionLabel(o)}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="gs-chat-poll-options">
          {poll.options.map((o) => {
            const share = `${Math.round(o.share * 100)}%`;
            const mine = poll.my_option_id === o.id;
            const label = optionLabel(o);
            return (
              <li key={o.id} className="gs-chat-poll-result" data-gs-mine={mine || undefined}>
                <span className="gs-sr-only">
                  {fillText(T.result, { option: label, share })}
                  {mine ? ` (${T.yourVote})` : ''}
                </span>
                <span className="gs-chat-poll-row" aria-hidden="true">
                  <span>
                    {label}
                    {mine ? ` · ${T.yourVote}` : ''}
                  </span>
                  <span>{share}</span>
                </span>
                <span className="gs-chat-poll-bar" aria-hidden="true">
                  <span className="gs-chat-poll-fill" style={{ width: share }} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {open && !voted && !canVote ? <FanGate need="read" /> : null}
      <span className="gs-small gs-muted">
        {poll.total_votes === 1 ? T.oneVote : fillText(T.votes, { n: fmt.integer(poll.total_votes) })}
      </span>
      <span className="gs-sr-only" role="status">
        {status}
      </span>
      {error ? (
        <p className="gs-chat-error" role="alert">
          {error}
        </p>
      ) : null}
    </article>
  );
}

function TriviaSection({ path }: { path: string }) {
  const { texts } = useGalaxieWidget();
  const T = texts.communityPlay;
  const trivia = usePaged<Trivia>(path);
  return (
    <section aria-labelledby="gs-play-trivia">
      <h4 id="gs-play-trivia" className="gs-small gs-muted">
        {T.trivia}
      </h4>
      {trivia.failed && !trivia.items.length ? (
        <ErrorState error={null} onRetry={() => void trivia.load(null)} />
      ) : trivia.loading && !trivia.items.length ? (
        <LoadingState lines={2} />
      ) : !trivia.items.length ? (
        <p className="gs-chat-note">{T.emptyTrivia}</p>
      ) : (
        trivia.items.map((q) => <TriviaCard key={q.id} question={q} onChange={trivia.replace} />)
      )}
      {trivia.next ? (
        <button
          type="button"
          className="gs-button"
          disabled={trivia.loading}
          onClick={() => void trivia.load(trivia.next)}
        >
          {T.more}
        </button>
      ) : null}
    </section>
  );
}

function TriviaCard({ question, onChange }: { question: Trivia; onChange: (q: Trivia) => void }) {
  const { texts } = useGalaxieWidget();
  const T = texts.communityPlay;
  const fan = useFanSession();
  const fmt = useFormatters();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const open = isOpen(question, Date.now());
  const answered = question.my_option_index !== null;
  const canAnswer = fan.can('read');
  const reload = useReload();
  const qid = `gs-play-trivia-${question.id}`;

  const answer = async (index: number) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fan.fetch(`/v1/trivia/${enc(question.id)}/answers`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ option_index: index }),
      });
      const json = (await res.json().catch(() => null)) as
        | ({
            data?: { correct: boolean; correct_index: number; explanation: string | null; question: Trivia };
          } & Problem)
        | null;
      if (res.ok && json?.data) {
        const d = json.data;
        onChange({
          ...d.question,
          my_option_index: d.question.my_option_index ?? index,
          correct_index: d.correct_index,
          explanation: d.explanation,
        });
        setVerdict(d.correct);
        return;
      }
      const refusal = refusalOf(json);
      if (refusal === 'closed' || refusal === 'already_answered') {
        // a lista veio sem a certa (ainda aberta e sem resposta): relê a pergunta, que agora mostra a certa e a
        // explicação
        onChange({ ...question, open: false });
        setError(refusal === 'closed' ? T.closedNow : T.alreadyAnswered);
        await reload(`/v1/trivia/${enc(question.id)}`, onChange);
      } else if (refusal === 'not_member') setError(T.joinHint);
      else if (refusal === 'sanctioned' || res.status === 403) setError(T.notAllowed);
      else if (res.status === 429) setError(T.slowDown);
      else setError(T.error);
    } catch {
      setError(T.error);
    } finally {
      setBusy(false);
    }
  };

  const reveal = question.correct_index !== null;
  return (
    <article className="gs-chat-poll" aria-labelledby={qid}>
      <span className="gs-small gs-muted">
        {T.trivia}
        {!open ? ` · ${T.closed}` : ''}
      </span>
      <span id={qid} className="gs-chat-poll-q">
        {question.question}
      </span>
      {open && !answered && canAnswer ? (
        <ul className="gs-chat-poll-options">
          {question.options.map((o, i) => (
            <li key={i}>
              <button
                type="button"
                className="gs-chat-poll-option"
                disabled={busy}
                aria-label={fillText(T.answerWith, { option: o })}
                onClick={() => void answer(i)}
              >
                {o}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="gs-chat-poll-options">
          {question.options.map((o, i) => {
            const mine = question.my_option_index === i;
            const right = reveal && question.correct_index === i;
            const tags = [right ? T.correct : null, mine ? T.yourAnswer : null].filter(Boolean).join(' · ');
            return (
              <li
                key={i}
                className="gs-chat-poll-result"
                data-gs-mine={mine || undefined}
                data-gs-correct={right || undefined}
              >
                <span className="gs-chat-poll-row">
                  <span>
                    {o}
                    {tags ? ` · ${tags}` : ''}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {open && !answered && !canAnswer ? <FanGate need="read" /> : null}
      {verdict !== null ? (
        <p className="gs-chat-note" role="status">
          {verdict ? T.right : T.wrong}
        </p>
      ) : null}
      {reveal && question.explanation ? <p className="gs-small">{question.explanation}</p> : null}
      <span className="gs-small gs-muted">
        {fillText(T.answers, {
          n: fmt.integer(question.total_answers),
          c: fmt.integer(question.correct_answers),
        })}
      </span>
      {error ? (
        <p className="gs-chat-error" role="alert">
          {error}
        </p>
      ) : null}
    </article>
  );
}
