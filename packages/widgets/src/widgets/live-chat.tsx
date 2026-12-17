'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  GS_CHAT_REACTIONS,
  GS_CHAT_REACTION_EMOJI,
  PUBLISHABLE_KEY_HEADER,
  chatFeedStep,
  feedCursor,
  chatPollOptionLabel,
  chatRetryMs,
  chatSponsorColor,
  currentChatPoll,
  fillText,
  maxReactionTotals,
  mergeChatMessages,
  mergeChatPolls,
  replaceChatPolls,
  mergeGameMessages,
  parseSse,
  qrMatrix,
  qrPath,
  safeImageUrl,
  type ChatFeedCursor,
  type GsChatFeed,
  safeLink,
  type GsChatGameMessage,
  type GsChatGuidelines,
  type GsChatMessage,
  type GsChatHighlight,
  type GsChatPoll,
  type GsChatReaction,
  type GsChatRoom,
  type GsChatRoomState,
  type GsChatSponsor,
} from '../core/model.js';
import {
  ErrorState,
  FanGate,
  LoadingState,
  WidgetFrame,
  useFanSession,
  useFormatters,
  useGalaxieQuery,
  useFanJson,
  useGalaxieWidget,
  useScreenInactive,
  useReportEmpty,
} from '../core/react.js';

export interface LiveChatProps {
  /** Id do jogo na API Galaxie (a sala é uma por jogo e por cliente). */
  eventId: string;
  /** Altura da lista de mensagens, em px (padrão 420). */
  height?: number | undefined;
  /** Gol, cartão vermelho, VAR, início, intervalo e fim dentro do chat (padrão: sim). */
  showGame?: boolean | undefined;
  /** Reações ao jogo (padrão: sim). */
  showReactions?: boolean | undefined;
  /** Enquete da sala, quando a equipe lança uma (padrão: sim). */
  showPolls?: boolean | undefined;
  /** Onde fica o campo de escrever (padrão: embaixo). */
  inputPosition?: 'bottom' | 'top' | undefined;
  /** Só leitura: sem campo de escrever, nem para quem pode (padrão: não). */
  readOnly?: boolean | undefined;
  /** Faixa e mensagem do patrocinador da sala, quando o cliente configurou (padrão: sim). */
  showSponsor?: boolean | undefined;
  /**
   * Smart TV (#983): faixa só leitura com letras grandes e a margem segura da TV. Sem campo de escrever, botões,
   * denúncia nem voto (controle remoto não digita): lê o feed cacheável sem sessão do torcedor (padrão: não).
   */
  tv?: boolean | undefined;
  /**
   * Na TV: endereço da sala no site ou app do cliente, que vira o QR code "participe pelo celular". `{event}` troca
   * pelo id do jogo. Só http(s); sem ele, a faixa fica sem QR.
   */
  joinUrl?: string | undefined;
}

/** O endereço do QR na TV: `{event}` trocado pelo id do jogo; só http(s). */
export function chatJoinUrl(joinUrl: string | undefined, eventId: string): string | null {
  if (!joinUrl) return null;
  return safeLink(joinUrl.replaceAll('{event}', enc(eventId)));
}

function JoinQr({ url, label }: { url: string; label: string }) {
  const matrix = useMemo(() => qrMatrix(url), [url]);
  if (!matrix) return null;
  const size = matrix.length + 8;
  return (
    <figure className="gs-chat-join" data-gs-join={url}>
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
        <rect width={size} height={size} fill="#fff" />
        <path d={qrPath(matrix)} fill="#000" />
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

const enc = encodeURIComponent;
/** Mensagens guardadas na tela (as mais antigas saem). */
const MAX_MESSAGES = 200;
const HIDDEN_KEY = 'gs-live-chat-hidden';
/** Releitura da sala (estado, fixada) enquanto o stream não manda a mudança: a cada minuto. */
const ROOM_REFRESH_MS = 60_000;
/**
 * Aba escondida por mais que isto fecha o stream do torcedor (#2179): num jogo grande a maior parte das abas fica em
 * segundo plano, e cada stream aberto prende uma conexão longa na origem. Ao voltar, reabre emendando pelo
 * Last-Event-ID. A releitura da sala já para sozinha com a aba escondida (useGalaxieQuery).
 */
export const STREAM_HIDDEN_CLOSE_MS = 45_000;
// o modo multidão dura 60 s depois do último ciclo cheio no servidor
const CROWD_NOTICE_MS = 60_000;
/** Leitor sem login e TV releem o feed cacheável (#978) neste ritmo (o cache guarda 2 s). */
const FEED_POLL_MS = 2_000;
/** Releitura do patrocínio da sala (troca de patrocinador no meio do jogo): a cada 10 minutos. */
const SPONSOR_REFRESH_MS = 600_000;
const sponsorRefreshMs = () => SPONSOR_REFRESH_MS;

type Item =
  | { type: 'message'; at: string; message: GsChatMessage; held: boolean }
  | { type: 'game'; at: string; game: GsChatGameMessage };

function readHidden(): boolean {
  try {
    return globalThis.localStorage?.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

function writeHidden(hidden: boolean): void {
  try {
    if (hidden) globalThis.localStorage?.setItem(HIDDEN_KEY, '1');
    else globalThis.localStorage?.removeItem(HIDDEN_KEY);
  } catch {
    // armazenamento bloqueado: o botão vale só nesta visita
  }
}

/** A aba está escondida há mais de `ms`; volta a falso assim que a aba aparece. */
function useHiddenFor(ms: number): boolean {
  const [asleep, setAsleep] = useState(false);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') timer = setTimeout(() => setAsleep(true), ms);
      else setAsleep(false);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [ms]);
  return asleep;
}

/** Quando reler a sala: na abertura (sala ainda fechada), no fim da janela, ou a cada minuto. */
function roomRefreshMs(body: { data: GsChatRoom }): number | null {
  const room = body.data;
  const now = Date.now();
  const next =
    room.state === 'scheduled'
      ? Date.parse(room.opens_at)
      : room.state === 'closed'
        ? null
        : Math.min(Date.parse(room.closes_at), now + ROOM_REFRESH_MS);
  if (next === null || !Number.isFinite(next)) return room.state === 'closed' ? null : ROOM_REFRESH_MS;
  return Math.min(Math.max(next - now + 1_000, 5_000), ROOM_REFRESH_MS * 5);
}

/**
 * Chat ao vivo da sala do jogo (#976): as mensagens chegam em lotes pelo stream da sala, com o jogo dentro do chat e
 * as reações. Ler não exige login; escrever, o token do torcedor `18plus`; `13_17` lê e reage. Nada da conversa é
 * renderizado no servidor (só depois de montar no navegador), e o torcedor pode esconder o chat.
 */
export function LiveChat(props: LiveChatProps) {
  // outro jogo, outra sala: o estado inteiro recomeça (nada da conversa anterior fica na tela). Virar TV também
  // recomeça: a TV mostra só o que foi ao ar (nem a retida do autor), segue o fim e nunca fica escondida
  return <LiveChatRoom key={`${props.eventId}:${props.tv ? 'tv' : 'web'}`} {...props} />;
}

function LiveChatRoom({
  eventId,
  height = 420,
  showGame = true,
  showReactions = true,
  showPolls = true,
  inputPosition = 'bottom',
  readOnly: readOnlyProp = false,
  showSponsor = true,
  tv = false,
  joinUrl,
}: LiveChatProps) {
  // a TV nunca escreve nem leva o torcedor: só leitura, pelo feed
  const readOnly = readOnlyProp || tv;
  const { texts, locale, baseUrl, publishableKey, fetchImpl, theme } = useGalaxieWidget();
  const T = texts.liveChat;
  const fan = useFanSession();
  const fmt = useFormatters();
  const path = eventId ? `/v1/chat/rooms/${enc(eventId)}` : null;
  const query = useGalaxieQuery<{ data: GsChatRoom }>(path, {}, roomRefreshMs);
  const room = query.data?.data ?? null;

  const [mounted, setMounted] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    setMounted(true);
    // na TV não há o botão de mostrar: o chat esconde só no navegador, e virar TV mostra o chat escondido
    setHidden(tv ? false : readHidden());
  }, [tv]);

  // patrocínio da sala (#985): com login, pela faixa e pelo país do torcedor; sem login, a regra do menor. Só pede
  // com o chat à vista (cada resposta com patrocinador conta uma impressão)
  const sponsorOn = mounted && !hidden && showSponsor && Boolean(path);
  const sponsorAsFan = !tv && fan.status === 'ready';
  const sponsorWaits = !tv && fan.status === 'checking';
  const anonSponsor = useGalaxieQuery<{ data: GsChatSponsor | null }>(
    sponsorOn && !sponsorAsFan && !sponsorWaits ? `${path}/sponsor` : null,
    {},
    sponsorRefreshMs,
  );
  const fanSponsor = useFanJson<GsChatSponsor | null>(
    sponsorOn && sponsorAsFan ? `${path}/sponsor/me` : null,
    SPONSOR_REFRESH_MS,
  );
  const freshSponsor = sponsorAsFan ? fanSponsor.data : (anonSponsor.data?.data ?? null);
  // a sessão relendo o token (checking) não apaga a faixa: fica a última até a resposta nova
  const lastSponsor = useRef<GsChatSponsor | null>(null);
  useEffect(() => {
    if (!sponsorWaits) lastSponsor.current = freshSponsor ?? null;
  }, [sponsorWaits, freshSponsor]);
  const rawSponsor = !sponsorOn ? null : sponsorWaits ? lastSponsor.current : freshSponsor;
  const sponsor = rawSponsor?.sponsor?.name ? rawSponsor : null;

  const [messages, setMessages] = useState<GsChatMessage[]>([]);
  const [held, setHeld] = useState<ReadonlySet<string>>(() => new Set());
  // o stream lê as retidas do autor sem recriar a conexão
  const heldRef = useRef(held);
  heldRef.current = held;
  const [game, setGame] = useState<GsChatGameMessage[]>([]);
  const [reactions, setReactions] = useState<Partial<Record<GsChatReaction, number>>>({});
  const [state, setState] = useState<GsChatRoomState | null>(null);
  const [pinned, setPinned] = useState<GsChatMessage | null>(null);
  const [polls, setPolls] = useState<GsChatPoll[]>([]);
  // destaques do anfitrião (#968): a lista inteira troca a cada aviso
  const [highlights, setHighlights] = useState<GsChatHighlight[]>([]);
  // com o stream entregando destaques, ele manda: a releitura da sala que estava a caminho não volta a lista atrás
  const liveHighlights = useRef(false);
  /** Voto do torcedor por enquete (o stream não traz o voto de ninguém). */
  const [myVotes, setMyVotes] = useState<Readonly<Record<string, string>>>({});
  const [reconnecting, setReconnecting] = useState(false);
  // modo multidão (#979): o último lote da sala veio com só uma seleção
  const [crowd, setCrowd] = useState(false);
  const crowdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // o aviso sai sozinho se a sala esfriar e nenhum lote novo chegar (intervalo, sala congelada)
  const markCrowd = useCallback((on: boolean) => {
    clearTimeout(crowdTimer.current);
    setCrowd(on);
    if (on) crowdTimer.current = setTimeout(() => setCrowd(false), CROWD_NOTICE_MS);
  }, []);
  useEffect(() => () => clearTimeout(crowdTimer.current), []);
  const [unavailable, setUnavailable] = useState(false);
  // numa Screen, a sala que a marca não tem (módulo fora do plano) não ocupa a aba: a aba que ficar vazia some (#2537)
  useReportEmpty(unavailable);

  // a leitura da sala (e a releitura depois de um `chat.reset`) é a base; o stream soma por cima
  useEffect(() => {
    if (!room) return;
    setMessages((cur) => mergeChatMessages(cur, room.messages, MAX_MESSAGES));
    setGame((cur) => mergeGameMessages(cur, room.game_messages));
    setReactions((cur) => maxReactionTotals(cur, room.reactions));
    setState(room.state);
    setPinned(room.pinned ?? null);
    if (!liveHighlights.current && Array.isArray(room.highlights)) setHighlights(room.highlights);
  }, [room]);

  // Quem não escreve (sem login, chave de site, TV em só leitura) lê pelo feed cacheável (#978); quem tem a sessão
  // do torcedor fica no stream. Enquanto a sessão é conferida, nenhum dos dois abre (não abre um para trocar já)
  const feedUrl = room?.feed_url ?? null;
  const roomLoaded = room !== null;
  const viaFeed =
    feedUrl !== null &&
    (readOnly || fan.status === 'none' || fan.status === 'unavailable' || fan.status === 'expired');
  const sessionKnown = fan.status !== 'checking';

  // cursor do stream fora do efeito: esconder e mostrar, ou reconectar, emenda de onde parou
  const lastIdRef = useRef<string | null>(null);
  const connectedOnce = useRef(false);
  const retryRoom = query.retry;
  // aba escondida há um tempo: o stream fecha e reabre ao voltar (o cursor acima emenda)
  const asleep = useHiddenFor(STREAM_HIDDEN_CLOSE_MS);
  // numa aba fechada da Screen o chat não fica conectado (docs/17 §7); abrir a aba reconecta e o cursor emenda
  const offTab = useScreenInactive();

  const feedCursorRef = useRef<ChatFeedCursor | null>(null);
  useEffect(() => {
    if (!mounted || hidden || offTab || !viaFeed || !feedUrl) return;
    const controller = new AbortController();
    const doFetch = fetchImpl ?? globalThis.fetch;
    let failures = 0;
    let retryAfter: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // veio do stream (a sessão caiu): emenda de onde o stream parou
    if (!feedCursorRef.current && lastIdRef.current) feedCursorRef.current = feedCursor(lastIdRef.current);
    // aba em segundo plano não relê: o navegador espaça os timers, cada leitura cairia num buraco e releria a sala
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onVisible);
      void poll();
    };
    const poll = async (): Promise<void> => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        document.addEventListener('visibilitychange', onVisible);
        return;
      }
      try {
        const headers: Record<string, string> = { accept: 'application/json' };
        if (publishableKey) headers[PUBLISHABLE_KEY_HEADER] = publishableKey;
        const res = await doFetch(`${baseUrl}${feedUrl}`, {
          headers,
          signal: controller.signal,
          credentials: 'omit',
        });
        if (res.status === 401 || res.status === 403) return setUnavailable(true);
        // sala que não existe mais: para, como o stream (a leitura da sala mostra o estado)
        if (res.status === 404) return;
        if (!res.ok) {
          retryAfter = res.headers.get('retry-after');
          throw new Error(String(res.status));
        }
        retryAfter = null;
        const feed = ((await res.json()) as { data: GsChatFeed }).data;
        const step = chatFeedStep(feedCursorRef.current, feed.batches);
        feedCursorRef.current = step.last;
        // se o torcedor entrar, o stream emenda daqui (Last-Event-ID) em vez de pular o que veio no meio
        if (step.last) lastIdRef.current = `${step.last.epoch}-${step.last.id}`;
        if (step.reread) retryRoom();
        // tirada do ar depois de entregue (moderação): sai da tela, como o `chat.removed` do stream
        const gone = new Set((feed.removed ?? []).filter((id): id is string => typeof id === 'string'));
        if (gone.size)
          setMessages((cur) => (cur.some((m) => gone.has(m.id)) ? cur.filter((m) => !gone.has(m.id)) : cur));
        if (Array.isArray(feed.polls)) setPolls((cur) => replaceChatPolls(cur, feed.polls!));
        if (Array.isArray(feed.highlights)) setHighlights(feed.highlights);
        if (step.apply.length) {
          const batch = step.apply.flatMap((b) => b.messages);
          setHeld((cur) =>
            batch.some((m) => cur.has(m.id))
              ? new Set([...cur].filter((x) => !batch.some((m) => m.id === x)))
              : cur,
          );
          setMessages((cur) => mergeChatMessages(cur, batch, MAX_MESSAGES));
          markCrowd(step.apply.at(-1)!.crowd === true);
        }
        setState(feed.state);
        setReactions((cur) => maxReactionTotals(cur, feed.reactions));
        setGame(mergeGameMessages([], feed.game_messages));
        setUnavailable(false);
        setReconnecting(false);
        failures = 0;
      } catch {
        if (controller.signal.aborted) return;
        failures += 1;
        if (failures > 1) setReconnecting(true);
      }
      if (!controller.signal.aborted)
        timer = setTimeout(() => void poll(), failures ? chatRetryMs(failures, retryAfter) : FEED_POLL_MS);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
  }, [mounted, hidden, offTab, viaFeed, feedUrl, baseUrl, publishableKey, fetchImpl, retryRoom, markCrowd]);

  useEffect(() => {
    if (!mounted || !path || hidden || asleep || offTab || !roomLoaded || !sessionKnown || viaFeed) return;
    const controller = new AbortController();
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const doFetch = fetchImpl ?? globalThis.fetch;

    const handle = (event: string, data: string, id: string | null) => {
      let payload: unknown;
      try {
        payload = data ? JSON.parse(data) : null;
      } catch {
        return;
      }
      const p = payload as Record<string, unknown> | null;
      if (event === 'chat.batch' && p && Array.isArray(p.messages)) {
        if (id) lastIdRef.current = id;
        const batch = p.messages as GsChatMessage[];
        // a mensagem que a equipe devolveu ao ar chega no lote (`released`, #1705), no lugar da hora original; a do
        // próprio autor deixa de ser "só você vê"
        setHeld((cur) =>
          batch.some((m) => cur.has(m.id))
            ? new Set([...cur].filter((x) => !batch.some((m) => m.id === x)))
            : cur,
        );
        setMessages((cur) => mergeChatMessages(cur, batch, MAX_MESSAGES));
        markCrowd(p.crowd === true);
      } else if (event === 'chat.state' && p && typeof p.state === 'string') {
        setState(p.state as GsChatRoomState);
      } else if (event === 'chat.removed' && p && Array.isArray(p.ids)) {
        // tirada do ar depois de entregue (moderação): sai da tela
        const gone = new Set((p.ids as unknown[]).filter((id): id is string => typeof id === 'string'));
        // `shadow` (reconexão, #2179): só o autor vê; a dele fica na tela como "só você vê"
        const keep = p.shadow === true ? heldRef.current : new Set<string>();
        setMessages((cur) => cur.filter((m) => !gone.has(m.id) || keep.has(m.id)));
      } else if (event === 'chat.game' && p && Array.isArray(p.messages)) {
        const list = p.messages as GsChatGameMessage[];
        // a abertura manda a lista inteira: troca (o lance que saiu da linha do tempo some)
        setGame((cur) => (p.snapshot === true ? mergeGameMessages([], list) : mergeGameMessages(cur, list)));
      } else if (event === 'chat.reactions' && p && p.total && typeof p.total === 'object') {
        setReactions((cur) => maxReactionTotals(cur, p.total as Partial<Record<GsChatReaction, number>>));
      } else if (event === 'chat.polls' && p && Array.isArray(p.polls)) {
        // a abertura manda as enquetes mais novas da sala inteiras: troca
        setPolls((cur) => mergeChatPolls(cur, p.polls as GsChatPoll[], true));
      } else if (event === 'chat.poll' && p && p.poll && typeof p.poll === 'object') {
        setPolls((cur) => mergeChatPolls(cur, [p.poll as GsChatPoll]));
      } else if (event === 'chat.highlights' && p && Array.isArray(p.highlights)) {
        liveHighlights.current = true;
        setHighlights(p.highlights as GsChatHighlight[]);
      } else if (event === 'ready' && p && typeof p.last_event_id === 'string') {
        lastIdRef.current = p.last_event_id || lastIdRef.current;
      } else if (event === 'chat.reset') {
        lastIdRef.current = null;
        markCrowd(false);
        retryRoom();
      }
    };

    const schedule = (retryAfter: string | null) => {
      setReconnecting(true);
      failures += 1;
      timer = setTimeout(() => void connect(), chatRetryMs(failures, retryAfter));
    };

    const connect = async () => {
      try {
        const headers: Record<string, string> = { accept: 'text/event-stream' };
        if (publishableKey) headers[PUBLISHABLE_KEY_HEADER] = publishableKey;
        if (lastIdRef.current) headers['last-event-id'] = lastIdRef.current;
        // sem cursor depois da primeira conexão (ainda sem lote, ou depois de um reset): relê a sala para não perder
        else if (connectedOnce.current) retryRoom();
        const res = await doFetch(`${baseUrl}${path}/stream`, {
          headers,
          signal: controller.signal,
          credentials: 'omit',
        });
        if (res.status >= 500 || res.status === 429) return schedule(res.headers.get('retry-after'));
        // sem stream (prévia com dados de exemplo, chave sem o módulo): fica com a leitura da sala
        if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
          if (res.status === 401 || res.status === 403) setUnavailable(true);
          return;
        }
        connectedOnce.current = true;
        setReconnecting(false);
        setUnavailable(false);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let gotEvent = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parsed = parseSse(buffer);
          buffer = parsed.rest;
          for (const e of parsed.events) {
            if (e.event === 'access_revoked') {
              setUnavailable(true);
              return;
            }
            gotEvent = true;
            handle(e.event, e.data, e.id);
          }
        }
        // a conexão rendeu: a próxima espera recomeça do mínimo
        if (gotEvent) failures = 0;
        // sem stream, a releitura da sala volta a valer para os destaques até a próxima abertura
        liveHighlights.current = false;
        schedule(null);
      } catch {
        if (controller.signal.aborted) return;
        liveHighlights.current = false;
        schedule(null);
      }
    };
    void connect();
    return () => {
      controller.abort();
      clearTimeout(timer);
      liveHighlights.current = false;
      // fechado de propósito (aba escondida, chat recolhido): o aviso de reconexão não fica preso na tela
      setReconnecting(false);
    };
  }, [
    mounted,
    path,
    hidden,
    asleep,
    offTab,
    roomLoaded,
    sessionKnown,
    viaFeed,
    baseUrl,
    publishableKey,
    fetchImpl,
    retryRoom,
    markCrowd,
  ]);

  // rolagem: segue o fim da conversa enquanto a pessoa está lá embaixo
  const logRef = useRef<HTMLDivElement | null>(null);
  const atBottom = useRef(true);
  const items = useMemo<Item[]>(() => {
    const list: Item[] = messages.map((m) => ({
      type: 'message',
      at: m.created_at,
      message: m,
      held: held.has(m.id),
    }));
    if (showGame) for (const g of game) list.push({ type: 'game', at: g.created_at, game: g });
    return list.sort((a, b) => a.at.localeCompare(b.at));
  }, [messages, held, game, showGame]);
  useEffect(() => {
    const el = logRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [items]);

  // envio
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const roomState = state ?? room?.state ?? null;
  useEffect(() => setSendError(null), [roomState]);
  const maxChars = room?.settings.max_chars ?? 280;
  // Diretrizes (#957): a primeira mensagem pede o aceite das regras do chat
  const [guidelines, setGuidelines] = useState<GsChatGuidelines | null>(null);
  const [accepting, setAccepting] = useState(false);
  const guidelinesRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // trocou o torcedor ou a sala mudou de estado: as regras abertas não valem mais
  useEffect(() => setGuidelines(null), [fan.status, roomState]);
  // as regras abertas recebem o foco (quem usa leitor de tela fica sabendo); depois do aceite, volta ao texto
  useEffect(() => {
    if (guidelines) guidelinesRef.current?.focus();
  }, [guidelines]);
  const showGuidelines = useCallback(
    async (detail?: string) => {
      const res = await fan.fetch('/v1/chat/guidelines');
      const json = (await res.json().catch(() => null)) as { data?: GsChatGuidelines } | null;
      if (res.ok && json?.data) setGuidelines(json.data);
      // sem as regras, o aviso da API diz o que falta
      else setSendError(detail ?? T.sendError);
    },
    [fan, T],
  );
  const acceptGuidelines = useCallback(async () => {
    if (!guidelines || accepting) return;
    setAccepting(true);
    try {
      const res = await fan.fetch('/v1/chat/guidelines/accept', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version: guidelines.version }),
      });
      if (res.ok) {
        setGuidelines(null);
        setSendError(null);
        inputRef.current?.focus();
      } else if (res.status === 409) await showGuidelines();
      else setSendError(T.sendError);
    } catch {
      setSendError(T.sendError);
    } finally {
      setAccepting(false);
    }
  }, [guidelines, accepting, fan, showGuidelines, T]);
  // denúncia de mensagem (#971): o motivo e o envio ficam na própria mensagem
  const [reporting, setReporting] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<keyof typeof T.reportReasons>('hate');
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const sendReport = useCallback(
    async (m: GsChatMessage) => {
      try {
        const res = await fan.fetch('/v1/moderation/reports', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            targetType: 'message',
            targetId: m.id,
            targetProfileId: m.author.profile_id,
            module: 'chat',
            ...(room?.room_id ? { room: room.room_id } : {}),
            reason: reportReason,
          }),
        });
        setReportNotice(res.ok ? T.reportSent : T.reportError);
        if (res.ok) setReporting(null);
      } catch {
        setReportNotice(T.reportError);
      }
    },
    [fan, room, reportReason, T],
  );
  const canReport = !tv && fan.status === 'ready' && fan.me !== null;
  const send = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const body = draft.trim();
      if (!body || sending || !path) return;
      setSending(true);
      setSendError(null);
      try {
        const res = await fan.fetch(`${path}/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ body }),
        });
        const json = (await res.json().catch(() => null)) as {
          data?: GsChatMessage & { status?: 'published' | 'held' };
          detail?: string;
          errors?: Array<{ path?: string; message?: string }>;
        } | null;
        if (res.status === 201 && json?.data) {
          const msg = json.data;
          setDraft('');
          // a retida só o autor vê: fica na tela dele, marcada
          if (msg.status === 'held') setHeld((cur) => new Set(cur).add(msg.id));
          setMessages((cur) => mergeChatMessages(cur, [msg], MAX_MESSAGES));
          atBottom.current = true;
          return;
        }
        // sem o aceite das Diretrizes: mostra as regras; o texto fica no rascunho para mandar depois do aceite
        if (
          res.status === 409 &&
          json?.errors?.some((x) => x.path === 'refusal' && x.message === 'guidelines')
        ) {
          await showGuidelines(json.detail);
          return;
        }
        const retry = res.headers.get('retry-after');
        // o aviso do filtro sai no idioma do torcedor em `errors` (o `detail` de algumas recusas é fixo)
        const fieldMessage = json?.errors?.find((x) => x.path === 'body')?.message;
        setSendError(
          // recusa com motivo (anti-flood, robô) traz o próprio aviso; o 429 sem motivo é o modo lento
          res.status === 429 && retry && !json?.errors?.some((x) => x.path === 'refusal')
            ? fillText(T.slowMode, { s: retry })
            : (fieldMessage ?? json?.detail ?? T.sendError),
        );
      } catch {
        setSendError(T.sendError);
      } finally {
        setSending(false);
      }
    },
    [draft, sending, path, fan, T, showGuidelines],
  );

  const react = useCallback(
    (reaction: GsChatReaction) => {
      if (!path) return;
      // a contagem volta pelo stream (uma vez por segundo); recusa e limite por segundo não incomodam ninguém
      void fan
        .fetch(`${path}/reactions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reaction }),
        })
        .catch(() => undefined);
    },
    [path, fan],
  );

  // enquete (#984): a que a sala mostra, o voto do torcedor e o envio
  const poll = showPolls ? currentChatPoll(polls) : null;
  // o destaque mais novo do anfitrião fica no topo da sala
  const highlight = highlights[0] ?? null;
  const [voting, setVoting] = useState(false);
  const [voteError, setVoteError] = useState<{ poll: string; text: string } | null>(null);
  const [voteStatus, setVoteStatus] = useState('');
  const asked = useRef(new Set<string>());
  const pollRef = useRef<HTMLElement>(null);
  const fanReady = !tv && fan.status === 'ready' && fan.can('read');
  // busca o voto do torcedor; uma falha libera nova tentativa
  const fetchMine = useCallback(
    (id: string) => {
      asked.current.add(id);
      void fan
        .fetch(`/v1/polls/${enc(id)}`)
        .then(async (res) => {
          if (!res.ok) {
            asked.current.delete(id);
            return;
          }
          const body = (await res.json().catch(() => null)) as { data?: GsChatPoll } | null;
          const mine = body?.data?.my_option_id;
          if (mine) setMyVotes((cur) => ({ ...cur, [id]: mine }));
        })
        .catch(() => asked.current.delete(id));
    },
    [fan],
  );
  // quem entra já votado: busca o voto dele uma vez por enquete
  useEffect(() => {
    if (!poll || !fanReady || myVotes[poll.id] || asked.current.has(poll.id)) return;
    fetchMine(poll.id);
  }, [poll, fanReady, myVotes, fetchMine]);
  // o prazo da enquete fecha os botões mesmo sem o aviso do stream
  const [now, setNow] = useState(() => Date.now());
  const closesAt = poll?.open && poll.closes_at ? Date.parse(poll.closes_at) : NaN;
  useEffect(() => {
    if (!Number.isFinite(closesAt)) return;
    const wait = closesAt - Date.now();
    if (wait <= 0) return;
    const t = setTimeout(() => setNow(Date.now()), Math.min(wait + 50, 2_147_000_000));
    return () => clearTimeout(t);
  }, [closesAt]);
  const pollOpen = !!poll?.open && !(Number.isFinite(closesAt) && closesAt <= now);
  const voteRef = useRef(false);
  const vote = useCallback(
    async (target: GsChatPoll, optionId: string) => {
      if (voteRef.current) return;
      voteRef.current = true;
      setVoting(true);
      setVoteError(null);
      const fail = (text: string) => setVoteError({ poll: target.id, text });
      try {
        const res = await fan.fetch(`/v1/polls/${enc(target.id)}/votes`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ option_id: optionId }),
        });
        const json = (await res.json().catch(() => null)) as {
          data?: GsChatPoll;
          errors?: Array<{ path?: string; message?: string }>;
        } | null;
        if (res.status === 201 && json?.data) {
          const data = json.data;
          setMyVotes((cur) => ({ ...cur, [target.id]: data.my_option_id ?? optionId }));
          setPolls((cur) => mergeChatPolls(cur, [{ ...data, my_option_id: null }]));
          setVoteStatus(T.poll.voted);
          pollRef.current?.focus();
          return;
        }
        const refusal = json?.errors?.find((x) => x.path === 'refusal')?.message;
        if (refusal === 'already_voted') {
          // votou em outra aba: busca o voto para mostrar o resultado
          fail(T.poll.alreadyVoted);
          fetchMine(target.id);
        } else if (refusal === 'closed') {
          fail(T.poll.closedNow);
          setPolls((cur) => cur.map((x) => (x.id === target.id ? { ...x, open: false } : x)));
        } else if (refusal === 'sanctioned' || res.status === 403) fail(T.poll.notAllowed);
        else fail(T.poll.error);
      } catch {
        fail(T.poll.error);
      } finally {
        voteRef.current = false;
        setVoting(false);
      }
    },
    [fan, T, fetchMine],
  );
  const pollError = voteError && poll && voteError.poll === poll.id ? voteError.text : null;

  const toggleHidden = () => {
    const next = !hidden;
    setHidden(next);
    writeHidden(next);
  };

  if (!eventId || (!room && query.loading) || !mounted)
    return (
      <WidgetFrame kind="live_chat" busy>
        <LoadingState lines={4} />
      </WidgetFrame>
    );
  if (!room) {
    return (
      <WidgetFrame kind="live_chat">
        <ErrorState error={query.error} onRetry={query.retry} />
      </WidgetFrame>
    );
  }

  const header = (
    <div className="gs-header">
      <h3 className="gs-title gs-grow">{T.title}</h3>
      {reconnecting && !hidden ? (
        <span className="gs-small" role="status">
          {T.reconnecting}
        </span>
      ) : null}
      {tv ? null : (
        <button type="button" className="gs-button" onClick={toggleHidden}>
          {hidden ? T.show : T.hide}
        </button>
      )}
    </div>
  );
  if (hidden)
    return (
      <WidgetFrame kind="live_chat">
        {header}
        <p className="gs-chat-note">{T.hidden}</p>
      </WidgetFrame>
    );

  // sem `read`, nem a conversa aparece: o portão diz o motivo (menor de 13, falta a autorização do responsável,
  // com o pedido quando o site ligou, ou falta comprovar a idade) (#1113, #1909)
  if (fan.status === 'ready' && !fan.can('read'))
    return (
      <WidgetFrame kind="live_chat">
        {header}
        <FanGate need="read" />
      </WidgetFrame>
    );

  const current = roomState ?? room.state;
  const notice = unavailable ? T.unavailable : T.states[current];
  const canReact =
    !tv &&
    fan.status === 'ready' &&
    fan.can('read') &&
    current !== 'scheduled' &&
    current !== 'closed' &&
    !unavailable;
  const canWriteHere = current === 'open' && !unavailable;
  // o idioma do provider; francês e locale fora da lista leem os lances em inglês, como `apiLocale` (#2205)
  const lang = locale === 'pt-BR' || locale === 'es' || locale === 'en' ? locale : 'en';

  // a chave presa a um widget lê a sala, mas não leva o torcedor: explica em vez do erro genérico
  const keyHint = !tv && fan.status === 'unavailable' ? <p className="gs-chat-note">{T.siteKey}</p> : null;
  const composer =
    readOnly || !canWriteHere ? null : (
      <>
        {keyHint ?? (
          <FanGate need="write">
            <form className="gs-chat-form" onSubmit={send}>
              <textarea
                ref={inputRef}
                className="gs-chat-input"
                rows={2}
                value={draft}
                maxLength={maxChars}
                placeholder={T.placeholder}
                aria-label={T.placeholder}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <button
                type="submit"
                className="gs-button"
                disabled={sending || !draft.trim() || guidelines !== null}
              >
                {T.send}
              </button>
            </form>
          </FanGate>
        )}
        {guidelines ? (
          <section
            className="gs-chat-guidelines"
            aria-labelledby="gs-chat-guidelines-title"
            tabIndex={-1}
            ref={guidelinesRef}
          >
            <h3 id="gs-chat-guidelines-title">{guidelines.title}</h3>
            <p>{guidelines.intro}</p>
            <p id="gs-chat-guidelines-not-allowed">{guidelines.not_allowed_title}</p>
            <ul aria-labelledby="gs-chat-guidelines-not-allowed">
              {guidelines.not_allowed.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
            <p>{guidelines.who_writes}</p>
            <p>{guidelines.consequences}</p>
            <p>{guidelines.report}</p>
            <button type="button" className="gs-button" disabled={accepting} onClick={acceptGuidelines}>
              {guidelines.accept}
            </button>
          </section>
        ) : null}
        {reportNotice ? (
          <p className="gs-small gs-muted" role="status">
            {reportNotice}
          </p>
        ) : null}
        {sendError ? (
          <p className="gs-chat-error" role="alert">
            {sendError}
          </p>
        ) : null}
      </>
    );

  const brand = chatSponsorColor(sponsor?.brand_color);
  const brandStyle = brand ? ({ '--gs-chat-brand': brand } as CSSProperties) : undefined;
  const sponsorLink = safeLink(sponsor?.sponsor.link_url);
  const sponsorLogo = safeImageUrl(
    theme.mode === 'dark'
      ? (sponsor?.sponsor.logo_dark_url ?? sponsor?.sponsor.logo_light_url)
      : sponsor?.sponsor.logo_light_url,
  );
  const sponsorMark = sponsorLogo ? (
    <img src={sponsorLogo} alt={sponsor?.sponsor.name ?? ''} loading="lazy" referrerPolicy="no-referrer" />
  ) : (
    <span>{sponsor?.sponsor.name}</span>
  );

  const avatar = (url: string | null) => {
    const src = safeImageUrl(url);
    return src ? (
      <img className="gs-chat-avatar" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
    ) : null;
  };

  const join = tv ? chatJoinUrl(joinUrl, eventId) : null;
  const body = (
    <>
      {header}
      <div className="gs-chat">
        {notice ? <p className="gs-chat-note">{notice}</p> : null}
        {inputPosition === 'top' ? composer : null}
        {sponsor ? (
          <div className="gs-chat-sponsor" style={brandStyle}>
            <span className="gs-small gs-muted">{T.sponsoredBy}</span>
            {sponsorLink && !tv ? (
              <a href={sponsorLink} target="_blank" rel="sponsored noopener noreferrer">
                {sponsorMark}
              </a>
            ) : (
              <span>{sponsorMark}</span>
            )}
          </div>
        ) : null}
        {sponsor?.pinned_text ? (
          <div className="gs-chat-pinned gs-chat-sponsor-msg" style={brandStyle}>
            <span className="gs-small gs-muted">{T.sponsorMessage}</span>
            <span className="gs-chat-body">{sponsor.pinned_text}</span>
          </div>
        ) : null}
        {highlight ? (
          <div className="gs-chat-pinned gs-chat-highlight" role="status">
            <span className="gs-small gs-muted">
              {T.host} · {highlight.host_label}
              {highlight.minute !== null ? ` · ${highlight.minute}'` : ''}
            </span>
            <span className="gs-chat-body">{highlight.body}</span>
          </div>
        ) : null}
        {pinned ? (
          <div className="gs-chat-pinned">
            <span className="gs-small gs-muted">{T.pinned}</span>
            <span className="gs-chat-body">
              <span className="gs-chat-author">{pinned.author.nickname ?? T.unknownAuthor}</span>
              {pinned.body}
            </span>
          </div>
        ) : null}
        {crowd ? (
          <p className="gs-small gs-muted" role="status">
            {T.crowd}
          </p>
        ) : null}
        {poll ? (
          <section ref={pollRef} className="gs-chat-poll" aria-labelledby="gs-chat-poll-q" tabIndex={-1}>
            <span className="gs-small gs-muted">
              {T.poll.label}
              {!pollOpen ? ` · ${T.poll.closed}` : ''}
            </span>
            <span id="gs-chat-poll-q" className="gs-chat-poll-q">
              {poll.question ?? (poll.kind === 'man_of_match' ? T.poll.manOfMatch : T.poll.label)}
            </span>
            {pollOpen && !myVotes[poll.id] && fanReady && current !== 'closed' && !unavailable ? (
              <ul className="gs-chat-poll-options">
                {poll.options.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      className="gs-chat-poll-option"
                      disabled={voting}
                      aria-label={fillText(T.poll.voteFor, { option: chatPollOptionLabel(o) })}
                      onClick={() => void vote(poll, o.id)}
                    >
                      {chatPollOptionLabel(o)}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="gs-chat-poll-options">
                {poll.options.map((o) => {
                  const share = `${Math.round(o.share * 100)}%`;
                  const mine = myVotes[poll.id] === o.id;
                  const label = chatPollOptionLabel(o);
                  return (
                    <li key={o.id} className="gs-chat-poll-result" data-gs-mine={mine || undefined}>
                      <span className="gs-sr-only">
                        {fillText(T.poll.result, { option: label, share })}
                        {mine ? ` (${T.poll.yourVote})` : ''}
                      </span>
                      <span className="gs-chat-poll-row" aria-hidden="true">
                        <span>
                          {label}
                          {mine ? ` · ${T.poll.yourVote}` : ''}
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
            {pollOpen && !myVotes[poll.id] && !fanReady && !tv ? (keyHint ?? <FanGate need="read" />) : null}
            <span className="gs-small gs-muted">
              {poll.total_votes === 1
                ? T.poll.oneVote
                : fillText(T.poll.votes, { n: fmt.integer(poll.total_votes) })}
            </span>
            <span className="gs-sr-only" role="status">
              {voteStatus}
            </span>
            {pollError ? (
              <p className="gs-chat-error" role="alert">
                {pollError}
              </p>
            ) : null}
          </section>
        ) : null}
        <div
          ref={logRef}
          className="gs-chat-log"
          role="log"
          aria-live="polite"
          aria-label={T.log}
          // na TV ninguém rola: segue sempre o fim da conversa
          tabIndex={tv ? undefined : 0}
          // na TV a conversa tem altura fixa e corta em cima: as mais novas ficam sempre à vista
          style={tv ? { height } : { maxHeight: height }}
          onScroll={(e) => {
            if (tv) return;
            const el = e.currentTarget;
            atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
        >
          {items.length === 0 ? <p className="gs-chat-note">{T.empty}</p> : null}
          <ol className="gs-chat-list">
            {items.map((item) =>
              item.type === 'game' ? (
                <li
                  key={`g${item.game.id}`}
                  className="gs-chat-game"
                  data-gs-cancelled={item.game.cancelled || undefined}
                >
                  {item.game.minute !== null ? (
                    <span className="gs-small gs-muted">
                      {item.game.minute}
                      {item.game.extra ? `+${item.game.extra}` : ''}&apos;
                    </span>
                  ) : null}
                  <span className="gs-chat-body">{item.game.text[lang]}</span>
                  {item.game.cancelled ? <span className="gs-small gs-muted">{T.cancelled}</span> : null}
                </li>
              ) : (
                <li key={item.message.id} className="gs-chat-msg" data-gs-held={item.held || undefined}>
                  {avatar(item.message.author.avatar_url)}
                  <span className="gs-chat-body">
                    <span className="gs-chat-author">{item.message.author.nickname ?? T.unknownAuthor}</span>
                    {item.message.body}
                    <span className="gs-small gs-muted">
                      {' · '}
                      <time dateTime={item.message.created_at}>{fmt.time(item.message.created_at)}</time>
                      {item.held ? ` · ${T.onlyYou}` : ''}
                    </span>
                    {canReport && item.message.author.profile_id !== fan.me?.profile_id ? (
                      <button
                        type="button"
                        className="gs-chat-report"
                        aria-label={fillText(T.reportLabel, {
                          name: item.message.author.nickname ?? T.unknownAuthor,
                        })}
                        aria-expanded={reporting === item.message.id}
                        onClick={() => {
                          setReportNotice(null);
                          setReporting((cur) => (cur === item.message.id ? null : item.message.id));
                        }}
                      >
                        {T.report}
                      </button>
                    ) : null}
                    {reporting === item.message.id ? (
                      <span className="gs-chat-report-form">
                        <label>
                          {T.reportReason}{' '}
                          <select
                            value={reportReason}
                            onChange={(e) => setReportReason(e.target.value as keyof typeof T.reportReasons)}
                          >
                            {(Object.keys(T.reportReasons) as (keyof typeof T.reportReasons)[]).map((r) => (
                              <option key={r} value={r}>
                                {T.reportReasons[r]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          className="gs-button"
                          onClick={() => void sendReport(item.message)}
                        >
                          {T.reportSend}
                        </button>
                        <button type="button" className="gs-chat-report" onClick={() => setReporting(null)}>
                          {T.reportCancel}
                        </button>
                      </span>
                    ) : null}
                  </span>
                </li>
              ),
            )}
          </ol>
        </div>
        {showReactions ? (
          <div className="gs-chat-reactions" role="group" aria-label={T.reactionsLabel}>
            {GS_CHAT_REACTIONS.map((r) =>
              tv ? (
                // na TV a contagem não é botão (o controle remoto não reage)
                <span
                  key={r}
                  className="gs-chat-reaction"
                  data-gs-static=""
                  role="img"
                  aria-label={fillText(T.reactionCount, {
                    reaction: T.reactions[r],
                    n: fmt.integer(reactions[r] ?? 0),
                  })}
                >
                  <span aria-hidden="true">{GS_CHAT_REACTION_EMOJI[r]}</span>
                  <span aria-hidden="true">{fmt.integer(reactions[r] ?? 0)}</span>
                </span>
              ) : (
                <button
                  key={r}
                  type="button"
                  className="gs-chat-reaction"
                  disabled={!canReact}
                  aria-label={fillText(T.reactionCount, {
                    reaction: T.reactions[r],
                    n: fmt.integer(reactions[r] ?? 0),
                  })}
                  onClick={() => react(r)}
                >
                  <span aria-hidden="true">{GS_CHAT_REACTION_EMOJI[r]}</span>
                  <span aria-hidden="true">{fmt.integer(reactions[r] ?? 0)}</span>
                </button>
              ),
            )}
          </div>
        ) : null}
        {inputPosition === 'bottom' ? composer : null}
      </div>
      {join ? <JoinQr url={join} label={T.tvJoin} /> : null}
    </>
  );
  return <WidgetFrame kind="live_chat">{tv ? <div className="gs-chat-tv">{body}</div> : body}</WidgetFrame>;
}
