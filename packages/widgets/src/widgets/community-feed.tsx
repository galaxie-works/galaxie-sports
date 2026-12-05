'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { fillText, safeImageUrl, type WidgetLocale } from '../core/model.js';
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

export interface CommunityFeedProps {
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
  /** Altura da lista de posts, em px (padrão 560). */
  height?: number | undefined;
  /** Campo de publicar (padrão: sim, para quem pode). */
  showComposer?: boolean | undefined;
}

type AnchorType = 'sport' | 'competition' | 'participant' | 'person';

interface Community {
  id: string;
  name: string | null;
  anchor: { type: AnchorType; id: string; sport: string | null };
  join_mode: 'open' | 'approval' | 'closed';
  members: number;
  terms_version: number | null;
  me: {
    membership: 'active' | 'left' | 'removed' | null;
    pending_request: boolean;
    accepted_terms_version: number | null;
    needs_acceptance: boolean;
  };
  features?: { member_posts: boolean; chat: boolean; member_photos: boolean };
}

interface Author {
  kind?: 'system' | 'staff' | 'member';
  profile_id: string | null;
  nickname: string | null;
  avatar_url: string | null;
}

interface Post {
  id: string;
  author: Author & { kind: 'system' | 'staff' | 'member' };
  body: string | null;
  auto: { kind: string; data: Record<string, unknown> } | null;
  photo_url: string | null;
  pinned: boolean;
  status: 'published' | 'held';
  likes: number;
  comments: number;
  liked_by_me: boolean;
  created_at: string;
}

interface Comment {
  id: string;
  author: Author;
  body: string;
  status: 'published' | 'held';
  created_at: string;
}

interface ModerationMe {
  role: string | null;
  hide: boolean;
  mute_max_minutes: number | null;
}

interface Problem {
  detail?: string;
  errors?: Array<{ path?: string; message?: string }>;
}

const enc = encodeURIComponent;
const PAGE = 20;
/** Durações do silêncio pelo widget, em minutos (a API recusa acima do teto do cargo). */
const MUTE_MINUTES = [5, 15, 30, 60] as const;
const REPORT_REASONS = [
  'hate',
  'harassment',
  'threat',
  'sexual',
  'spam',
  'betting',
  'personal_data',
  'other',
] as const;
type ReportReason = (typeof REPORT_REASONS)[number];

const refusalOf = (p: Problem | null) => p?.errors?.find((e) => e.path === 'refusal')?.message ?? null;
const readProblem = async (res: Response) => (await res.json().catch(() => null)) as Problem | null;

/** O texto pronto do post automático no idioma de quem lê. */
function autoText(post: Post, locale: WidgetLocale): string | null {
  const text = post.auto?.data.text;
  if (!text || typeof text !== 'object') return null;
  const t = text as Record<string, unknown>;
  // a API ainda não manda o francês: o widget em francês lê o inglês (#1113)
  const v = t[locale] ?? (locale === 'fr' ? t.en : undefined) ?? t['pt-BR'];
  return typeof v === 'string' ? v : null;
}

/** A Âncora pedida pelas props, na ordem: time, atleta, campeonato, esporte. */
function wantedAnchor(p: CommunityFeedProps): { type: AnchorType; id: string } | null {
  if (p.teamId) return { type: 'participant', id: p.teamId };
  if (p.personId) return { type: 'person', id: p.personId };
  if (p.competitionId) return { type: 'competition', id: p.competitionId };
  if (p.sport) return { type: 'sport', id: p.sport };
  return null;
}

/**
 * Feed da Comunidade (#939 e #946): o torcedor entra (com o Aceite dos termos), lê o Feed, publica, curte, comenta
 * e denuncia. O Voluntário com a Comunidade no escopo esconde posts e comentários de membros e silencia por até 1 h
 * (#951). Tudo com o token do torcedor: sem login, "entre para participar"; 13 a 17 lê e curte; menor de 13, nada.
 */
export function CommunityFeed(props: CommunityFeedProps) {
  const fan = useFanSession();
  const anchor = wantedAnchor(props);
  // sem id, a lista das Comunidades acha a da Âncora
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
      <WidgetFrame kind="community_feed">
        <FanGate need="read" />
      </WidgetFrame>
    );
  if (!found) {
    if (anchor && list.loading)
      return (
        <WidgetFrame kind="community_feed" busy>
          <LoadingState lines={4} />
        </WidgetFrame>
      );
    return (
      <WidgetFrame kind="community_feed">
        <NotFound />
      </WidgetFrame>
    );
  }
  // outra Comunidade: o estado inteiro recomeça
  return <CommunityView key={found} {...props} communityId={found} />;
}

function NotFound() {
  const { texts } = useGalaxieWidget();
  return <p className="gs-chat-note">{texts.communityFeed.notFound}</p>;
}

function CommunityView({
  communityId,
  height = 560,
  showComposer = true,
}: CommunityFeedProps & { communityId: string }) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.communityFeed;
  const fan = useFanSession();
  const fmt = useFormatters();
  const base = `/v1/communities/${enc(communityId)}`;
  const detail = useFanJson<Community>(base);
  const community = detail.data;
  const member = community?.me.membership === 'active';
  const mod = useFanJson<ModerationMe>(member ? `${base}/moderation/me` : null);

  const [posts, setPosts] = useState<Post[]>([]);
  const [pinned, setPinned] = useState<Post[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [feedError, setFeedError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadFeed = useCallback(
    async (before: string | null) => {
      setLoadingFeed(true);
      setFeedError(false);
      try {
        const res = await fan.fetch(`${base}/posts?limit=${PAGE}${before ? `&before=${enc(before)}` : ''}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { data: { pinned: Post[]; posts: Post[] }; next: string | null };
        if (!before) setPinned(body.data.pinned);
        setPosts((cur) => {
          const list = before ? [...cur] : [];
          for (const p of body.data.posts) if (!list.some((x) => x.id === p.id)) list.push(p);
          return list;
        });
        setNext(body.next);
      } catch {
        setFeedError(true);
      } finally {
        setLoadingFeed(false);
      }
    },
    [fan, base],
  );
  useEffect(() => {
    if (member) void loadFeed(null);
  }, [member, loadFeed]);

  // entrar, com os termos quando houver
  const [terms, setTerms] = useState<{ version: number; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const termsRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (terms) termsRef.current?.focus();
  }, [terms]);
  const openTerms = useCallback(async () => {
    if (!community?.terms_version) return null;
    const res = await fan.fetch(`${base}/terms/${community.terms_version}`);
    const json = (await res.json().catch(() => null)) as { data?: { version: number; text: string } } | null;
    if (res.ok && json?.data) {
      setTerms({ version: json.data.version, text: json.data.text });
      return json.data;
    }
    setNotice(T.error);
    return null;
  }, [community, fan, base, T]);
  const join = useCallback(
    async (acceptedVersion: number | null) => {
      if (!community || busy) return;
      if (community.terms_version && acceptedVersion === null) {
        await openTerms();
        return;
      }
      setBusy(true);
      setNotice(null);
      try {
        const res = await fan.fetch(`${base}/join`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(acceptedVersion ? { accepted_terms_version: acceptedVersion } : {}),
        });
        const json = (await res.json().catch(() => null)) as ({ data?: { result: string } } & Problem) | null;
        if (res.ok && json?.data) {
          setTerms(null);
          if (json.data.result === 'requested' || json.data.result === 'already_requested')
            setNotice(T.requested);
          detail.reload();
          return;
        }
        const refusal = refusalOf(json);
        setNotice(
          refusal === 'invite_required' || refusal === 'invite_invalid'
            ? T.inviteOnly
            : refusal === 'removed'
              ? T.removed
              : (json?.detail ?? T.error),
        );
        if (refusal === 'terms_required') await openTerms();
      } catch {
        setNotice(T.error);
      } finally {
        setBusy(false);
      }
    },
    [community, busy, fan, base, T, openTerms, detail],
  );
  const accept = useCallback(
    async (version: number) => {
      setBusy(true);
      try {
        const res = await fan.fetch(`${base}/accept`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ version }),
        });
        if (res.ok) {
          setTerms(null);
          setNotice(null);
          detail.reload();
        } else setNotice((await readProblem(res))?.detail ?? T.error);
      } catch {
        setNotice(T.error);
      } finally {
        setBusy(false);
      }
    },
    [fan, base, T, detail],
  );

  // publicar
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const writeError = useCallback(
    (res: Response, json: Problem | null) => {
      const refusal = refusalOf(json);
      if (refusal === 'terms_required') return T.termsRequired;
      if (refusal === 'sanctioned') return T.sanctioned;
      if (res.status === 429) return T.slowDown;
      return json?.errors?.find((e) => e.path === 'body')?.message ?? json?.detail ?? T.error;
    },
    [T],
  );
  const publish = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const body = draft.trim();
      if (!body || sending) return;
      setSending(true);
      setSendError(null);
      try {
        const res = await fan.fetch(`${base}/posts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ body }),
        });
        const json = (await res.json().catch(() => null)) as ({ data?: Post } & Problem) | null;
        if (res.status === 201 && json?.data) {
          const post = json.data;
          setDraft('');
          setPosts((cur) => [post, ...cur.filter((p) => p.id !== post.id)]);
          return;
        }
        setSendError(writeError(res, json));
      } catch {
        setSendError(T.error);
      } finally {
        setSending(false);
      }
    },
    [draft, sending, fan, base, writeError, T],
  );

  const replacePost = (id: string, patch: Partial<Post>) => {
    const apply = (list: Post[]) => list.map((p) => (p.id === id ? { ...p, ...patch } : p));
    setPosts(apply);
    setPinned(apply);
  };
  const removePost = (id: string) => {
    setPosts((cur) => cur.filter((p) => p.id !== id));
    setPinned((cur) => cur.filter((p) => p.id !== id));
  };

  const like = useCallback(
    async (post: Post) => {
      const on = !post.liked_by_me;
      replacePost(post.id, { liked_by_me: on, likes: Math.max(0, post.likes + (on ? 1 : -1)) });
      try {
        const res = await fan.fetch(`/v1/posts/${enc(post.id)}/like`, { method: on ? 'PUT' : 'DELETE' });
        const json = (await res.json().catch(() => null)) as {
          data?: { liked: boolean; likes: number };
        } | null;
        if (res.ok && json?.data)
          replacePost(post.id, { liked_by_me: json.data.liked, likes: json.data.likes });
        else replacePost(post.id, { liked_by_me: post.liked_by_me, likes: post.likes });
      } catch {
        replacePost(post.id, { liked_by_me: post.liked_by_me, likes: post.likes });
      }
    },
    [fan],
  );

  // Voluntário (#951)
  const canHide = mod.data?.hide === true;
  const muteMax = mod.data?.mute_max_minutes ?? null;
  const hidePost = useCallback(
    async (post: Post) => {
      try {
        const res = await fan.fetch(`/v1/posts/${enc(post.id)}/hide`, { method: 'POST' });
        if (res.ok) {
          removePost(post.id);
          setNotice(T.hidden);
        } else setNotice((await readProblem(res))?.detail ?? T.error);
      } catch {
        setNotice(T.error);
      }
    },
    [fan, T],
  );
  const mute = useCallback(
    async (profileId: string, minutes: number) => {
      try {
        const res = await fan.fetch(`${base}/members/${enc(profileId)}/mute`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ minutes }),
        });
        setNotice(res.ok ? fillText(T.muted, { n: minutes }) : ((await readProblem(res))?.detail ?? T.error));
      } catch {
        setNotice(T.error);
      }
    },
    [fan, base, T],
  );

  // denúncia (#971): post ou comentário, módulo das Comunidades
  const report = useCallback(
    async (
      target: { type: 'post' | 'comment'; id: string; profileId: string | null },
      reason: ReportReason,
    ) => {
      try {
        const res = await fan.fetch('/v1/moderation/reports', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            targetType: target.type,
            targetId: target.id,
            ...(target.profileId ? { targetProfileId: target.profileId } : {}),
            module: 'communities',
            community: communityId,
            reason,
          }),
        });
        setNotice(res.ok ? T.reportSent : T.reportError);
        return res.ok;
      } catch {
        setNotice(T.reportError);
        return false;
      }
    },
    [fan, communityId, T],
  );

  const items = useMemo(
    () => [...pinned, ...posts.filter((p) => !pinned.some((x) => x.id === p.id))],
    [pinned, posts],
  );

  if (!community && detail.loading)
    return (
      <WidgetFrame kind="community_feed" busy>
        <LoadingState lines={4} />
      </WidgetFrame>
    );
  if (!community)
    return (
      <WidgetFrame kind="community_feed">
        <ErrorState error={null} onRetry={detail.reload} />
      </WidgetFrame>
    );

  const me = fan.me?.profile_id ?? null;
  const header = (
    <div className="gs-header">
      <h3 className="gs-title gs-grow">{community.name ?? T.title}</h3>
      <span className="gs-small gs-muted">{fillText(T.members, { n: fmt.integer(community.members) })}</span>
    </div>
  );

  const termsBox = terms ? (
    <section className="gs-chat-guidelines" aria-labelledby="gs-com-terms-title" tabIndex={-1} ref={termsRef}>
      <h3 id="gs-com-terms-title">{T.termsTitle}</h3>
      <p className="gs-com-terms">{terms.text}</p>
      <button
        type="button"
        className="gs-button"
        disabled={busy}
        onClick={() => void (member ? accept(terms.version) : join(terms.version))}
      >
        {member ? T.accept : T.acceptAndJoin}
      </button>
    </section>
  ) : null;
  const noticeLine = notice ? (
    <p className="gs-chat-note" role="status">
      {notice}
    </p>
  ) : null;

  if (!member) {
    const pending = community.me.pending_request;
    return (
      <WidgetFrame kind="community_feed">
        {header}
        <div className="gs-chat">
          <p className="gs-chat-note">{community.join_mode === 'closed' ? T.inviteOnly : T.joinHint}</p>
          {community.join_mode !== 'closed' && !pending && !terms ? (
            <FanGate need="read">
              <button type="button" className="gs-button" disabled={busy} onClick={() => void join(null)}>
                {community.join_mode === 'approval' ? T.request : T.join}
              </button>
            </FanGate>
          ) : null}
          {pending ? <p className="gs-chat-note">{T.requested}</p> : null}
          {termsBox}
          {noticeLine}
        </div>
      </WidgetFrame>
    );
  }

  const canPost = showComposer && community.features?.member_posts !== false;
  // termos novos para aceitar: o aviso vale para publicar e comentar, então aparece mesmo sem o campo de post
  const termsPrompt =
    community.me.needs_acceptance && !terms ? (
      <FanGate need="write">
        <p className="gs-chat-note">
          {T.termsRequired}{' '}
          <button type="button" className="gs-chat-report" onClick={() => void openTerms()}>
            {T.readTerms}
          </button>
        </p>
      </FanGate>
    ) : null;
  const composer =
    canPost && !termsPrompt ? (
      <FanGate need="write">
        <form className="gs-chat-form" onSubmit={publish}>
          <textarea
            className="gs-chat-input"
            rows={2}
            value={draft}
            maxLength={5000}
            placeholder={T.placeholder}
            aria-label={T.placeholder}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="gs-button" disabled={sending || !draft.trim()}>
            {T.publish}
          </button>
        </form>
      </FanGate>
    ) : null;

  return (
    <WidgetFrame kind="community_feed">
      {header}
      <div className="gs-chat">
        {termsPrompt}
        {composer}
        {termsBox}
        {sendError ? (
          <p className="gs-chat-error" role="alert">
            {sendError}
          </p>
        ) : null}
        {noticeLine}
        <div
          className="gs-chat-log"
          style={{ maxHeight: height }}
          aria-label={T.feed}
          role="feed"
          tabIndex={0}
        >
          {items.length === 0 && !loadingFeed ? (
            <p className="gs-chat-note">{feedError ? T.error : T.empty}</p>
          ) : null}
          <ol className="gs-chat-list">
            {items.map((post) => (
              <PostItem
                key={post.id}
                post={post}
                locale={locale}
                me={me}
                canHide={canHide}
                muteMax={muteMax}
                canComment={fan.can('write') && !community.me.needs_acceptance}
                onLike={() => void like(post)}
                onHide={() => void hidePost(post)}
                onMute={(profileId, minutes) => void mute(profileId, minutes)}
                onReport={report}
                onCountChange={(n) => replacePost(post.id, { comments: n })}
                writeError={writeError}
                onNotice={setNotice}
              />
            ))}
          </ol>
          {next ? (
            <button
              type="button"
              className="gs-button"
              disabled={loadingFeed}
              onClick={() => void loadFeed(next)}
            >
              {T.more}
            </button>
          ) : null}
        </div>
      </div>
    </WidgetFrame>
  );
}

interface PostItemProps {
  post: Post;
  locale: WidgetLocale;
  me: string | null;
  canHide: boolean;
  muteMax: number | null;
  canComment: boolean;
  onLike: () => void;
  onHide: () => void;
  onMute: (profileId: string, minutes: number) => void;
  onReport: (
    target: { type: 'post' | 'comment'; id: string; profileId: string | null },
    reason: ReportReason,
  ) => Promise<boolean>;
  onCountChange: (n: number) => void;
  writeError: (res: Response, json: Problem | null) => string;
  onNotice: (text: string | null) => void;
}

function Avatar({ url }: { url: string | null }) {
  const src = safeImageUrl(url);
  return src ? (
    <img className="gs-chat-avatar" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
  ) : null;
}

/** Denunciar (e, para o Voluntário, silenciar o autor): o formulário abre na própria linha. */
function ItemTools({
  label,
  target,
  me,
  muteMax,
  onReport,
  onMute,
  onHide,
}: {
  label: string;
  target: { type: 'post' | 'comment'; id: string; profileId: string | null };
  me: string | null;
  muteMax: number | null;
  onReport: PostItemProps['onReport'];
  onMute: PostItemProps['onMute'];
  onHide: (() => void) | null;
}) {
  const { texts } = useGalaxieWidget();
  const T = texts.communityFeed;
  const R = texts.liveChat.reportReasons;
  const [open, setOpen] = useState<'report' | 'mute' | null>(null);
  const [reason, setReason] = useState<ReportReason>('hate');
  const [minutes, setMinutes] = useState<number>(MUTE_MINUTES[0]);
  const mine = target.profileId !== null && target.profileId === me;
  const options = muteMax === null ? [] : MUTE_MINUTES.filter((m) => m <= muteMax);
  if (mine) return null;
  return (
    <>
      <button
        type="button"
        className="gs-chat-report"
        aria-expanded={open === 'report'}
        aria-label={fillText(T.reportLabel, { name: label })}
        onClick={() => setOpen((cur) => (cur === 'report' ? null : 'report'))}
      >
        {T.report}
      </button>
      {onHide ? (
        <button type="button" className="gs-chat-report" onClick={onHide}>
          {T.hide}
        </button>
      ) : null}
      {target.profileId && options.length ? (
        <button
          type="button"
          className="gs-chat-report"
          aria-expanded={open === 'mute'}
          onClick={() => setOpen((cur) => (cur === 'mute' ? null : 'mute'))}
        >
          {T.mute}
        </button>
      ) : null}
      {open === 'report' ? (
        <span className="gs-chat-report-form">
          <label>
            {T.reportReason}{' '}
            <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
              {REPORT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {R[r]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="gs-button"
            onClick={() => void onReport(target, reason).then((ok) => ok && setOpen(null))}
          >
            {T.reportSend}
          </button>
        </span>
      ) : null}
      {open === 'mute' && target.profileId ? (
        <span className="gs-chat-report-form">
          <label>
            {T.muteFor}{' '}
            <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {options.map((m) => (
                <option key={m} value={m}>
                  {fillText(T.minutes, { n: m })}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="gs-button"
            onClick={() => {
              onMute(target.profileId!, minutes);
              setOpen(null);
            }}
          >
            {T.mute}
          </button>
        </span>
      ) : null}
    </>
  );
}

function PostItem(p: PostItemProps) {
  const { texts } = useGalaxieWidget();
  const T = texts.communityFeed;
  const fan = useFanSession();
  const fmt = useFormatters();
  const { post } = p;
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [commentsNext, setCommentsNext] = useState<string | null>(null);
  const [loadingComments, setLoadingComments] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const author = post.author.kind === 'member' ? (post.author.nickname ?? T.unknownAuthor) : T.team;
  const text = post.body ?? autoText(post, p.locale) ?? '';
  const photo = safeImageUrl(post.photo_url);

  // os comentários vêm do mais antigo para o mais novo, 100 por página; `after` segue o `next` da página anterior
  const loadComments = useCallback(
    async (after?: string) => {
      setLoadingComments(true);
      try {
        const res = await fan.fetch(
          `/v1/posts/${enc(post.id)}/comments?limit=100${after ? `&after=${enc(after)}` : ''}`,
        );
        const json = (await res.json().catch(() => null)) as {
          data?: Comment[];
          next?: string | null;
        } | null;
        if (res.ok && json?.data) {
          const page = json.data;
          setComments((prev) =>
            after && prev ? [...prev, ...page.filter((c) => !prev.some((x) => x.id === c.id))] : page,
          );
          setCommentsNext(json.next ?? null);
        } else setError(T.error);
      } catch {
        setError(T.error);
      } finally {
        setLoadingComments(false);
      }
    },
    [fan, post.id, T],
  );
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && comments === null) void loadComments();
  };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fan.fetch(`/v1/posts/${enc(post.id)}/comments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const json = (await res.json().catch(() => null)) as ({ data?: Comment } & Problem) | null;
      if (res.status === 201 && json?.data) {
        const c = json.data;
        setDraft('');
        setComments((cur) => [...(cur ?? []), c]);
        p.onCountChange(post.comments + 1);
      } else setError(p.writeError(res, json));
    } catch {
      setError(T.error);
    } finally {
      setSending(false);
    }
  };
  const hideComment = async (c: Comment) => {
    try {
      const res = await fan.fetch(`/v1/comments/${enc(c.id)}/hide`, { method: 'POST' });
      if (res.ok) {
        setComments((cur) => (cur ?? []).filter((x) => x.id !== c.id));
        p.onCountChange(Math.max(0, post.comments - 1));
        p.onNotice(T.hidden);
      } else p.onNotice((await readProblem(res))?.detail ?? T.error);
    } catch {
      p.onNotice(T.error);
    }
  };

  return (
    <li className="gs-com-post" data-gs-held={post.status === 'held' || undefined} aria-label={author}>
      <div className="gs-chat-msg">
        <Avatar url={post.author.avatar_url} />
        <span className="gs-chat-body">
          <span className="gs-chat-author">{author}</span>
          {post.pinned ? <span className="gs-small gs-muted">{T.pinned} · </span> : null}
          <span className="gs-small gs-muted">
            <time dateTime={post.created_at}>{fmt.dateTime(post.created_at)}</time>
            {post.status === 'held' ? ` · ${T.onlyYou}` : ''}
          </span>
          <span className="gs-com-text">{text}</span>
          {photo ? (
            <img className="gs-com-photo" src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" />
          ) : null}
        </span>
      </div>
      <div className="gs-com-actions">
        <button
          type="button"
          className="gs-chat-reaction"
          aria-pressed={post.liked_by_me}
          disabled={post.status === 'held'}
          aria-label={fillText(T.likeLabel, { n: fmt.integer(post.likes) })}
          onClick={p.onLike}
        >
          <span aria-hidden="true">♥</span>
          <span aria-hidden="true">{fmt.integer(post.likes)}</span>
        </button>
        <button type="button" className="gs-chat-report" aria-expanded={open} onClick={toggle}>
          {fillText(T.comments, { n: fmt.integer(post.comments) })}
        </button>
        {post.author.kind === 'member' ? (
          <ItemTools
            label={author}
            target={{ type: 'post', id: post.id, profileId: post.author.profile_id }}
            me={p.me}
            muteMax={p.muteMax}
            onReport={p.onReport}
            onMute={p.onMute}
            onHide={p.canHide ? p.onHide : null}
          />
        ) : null}
      </div>
      {open ? (
        <div className="gs-com-comments">
          {comments === null && !error ? <p className="gs-chat-note">{texts.loading}</p> : null}
          <ul className="gs-chat-list">
            {(comments ?? []).map((c) => (
              <li key={c.id} className="gs-chat-msg" data-gs-held={c.status === 'held' || undefined}>
                <Avatar url={c.author.avatar_url} />
                <span className="gs-chat-body">
                  <span className="gs-chat-author">{c.author.nickname ?? T.unknownAuthor}</span>
                  {c.body}
                  <span className="gs-small gs-muted">
                    {' · '}
                    <time dateTime={c.created_at}>{fmt.dateTime(c.created_at)}</time>
                    {c.status === 'held' ? ` · ${T.onlyYou}` : ''}
                  </span>
                  <ItemTools
                    label={c.author.nickname ?? T.unknownAuthor}
                    target={{ type: 'comment', id: c.id, profileId: c.author.profile_id }}
                    me={p.me}
                    muteMax={p.muteMax}
                    onReport={p.onReport}
                    onMute={p.onMute}
                    onHide={p.canHide ? () => void hideComment(c) : null}
                  />
                </span>
              </li>
            ))}
          </ul>
          {commentsNext ? (
            <button
              type="button"
              className="gs-button"
              disabled={loadingComments}
              onClick={() => void loadComments(commentsNext)}
            >
              {T.more}
            </button>
          ) : null}
          {p.canComment && post.status === 'published' ? (
            <form className="gs-chat-form" onSubmit={send}>
              <textarea
                className="gs-chat-input"
                rows={1}
                value={draft}
                maxLength={2000}
                placeholder={T.commentPlaceholder}
                aria-label={T.commentPlaceholder}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button type="submit" className="gs-button" disabled={sending || !draft.trim()}>
                {T.comment}
              </button>
            </form>
          ) : null}
          {error ? (
            <p className="gs-chat-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
