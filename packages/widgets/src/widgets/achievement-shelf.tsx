'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GS_STEP_COLORS,
  achievementShareSvg,
  buildShelf,
  fillText,
  gameText,
  newlyReached,
  isBackKey,
  rarityPercent,
  shelfEarned,
  shelfProgress,
  shelfSeasons,
  stepName,
  moveShowcase,
  showcaseChoices,
  type GsAchievementCatalogEntry,
  type GsAchievementEarners,
  type GsCosmeticKind,
  type GsFanCollection,
  type GsFanCosmetic,
  type GsShowcase,
  type GsShowcaseChoice,
  type GsFanAchievement,
  type GsMyRanking,
  type GsRanking,
  type GsShelfItem,
} from '../core/model.js';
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

export interface AchievementShelfProps {
  /** O que mostrar: a estante, o Ranking, o Perfil (cosméticos e Vitrine, #922) ou tudo em abas (padrão). */
  view?: 'both' | 'shelf' | 'ranking' | 'profile' | undefined;
  /** Só as Conquistas deste esporte e as comuns a todos (padrão: o Catálogo inteiro do programa). */
  sport?: string | undefined;
  /** Mostra também as que o torcedor ainda não ganhou (padrão: sim). */
  showLocked?: boolean | undefined;
  /** Período do Ranking: o mês ou o ano corrente (padrão: o mês). */
  rankingPeriod?: 'month' | 'year' | undefined;
  /** Quantos aparecem no Ranking (padrão 10). */
  rankingSize?: number | undefined;
}

const enc = encodeURIComponent;
const TABS = ['shelf', 'ranking', 'profile'] as const;
type Tab = (typeof TABS)[number];
/**
 * Releitura da estante (aviso de Degrau novo) e do Ranking: a cada 5 min com a aba visível, e quando a aba volta a
 * ficar visível. A Conquista só conta no resultado definitivo do jogo, então não há o que ganhar mais rápido que isso.
 */
const SHELF_REFRESH_MS = 5 * 60_000;
/** Quanto o aviso de Degrau novo fica na tela. */
const TOAST_MS = 6_000;

/**
 * Estante de Conquistas e Ranking do torcedor (#919): as Conquistas ganhas e bloqueadas por família, o Degrau em
 * metal (Bronze a Lendário), a barra até o próximo, a raridade e "quem já ganhou"; o Ranking do programa com o
 * torcedor destacado. Precisa do token do torcedor; a faixa etária segue a da API (13 anos ou mais lê).
 */
export function AchievementShelf(props: AchievementShelfProps) {
  const { texts } = useGalaxieWidget();
  const T = texts.achievements;
  return (
    <WidgetFrame kind="fan_achievements">
      <div className="gs-header">
        <h3 className="gs-title gs-grow">{T.title}</h3>
      </div>
      <FanGate need="read">
        <ShelfBody {...props} />
      </FanGate>
    </WidgetFrame>
  );
}

function ShelfBody({
  view = 'both',
  sport,
  showLocked = true,
  rankingPeriod = 'month',
  rankingSize = 10,
}: AchievementShelfProps) {
  const { texts } = useGalaxieWidget();
  const T = texts.achievements;
  const [tab, setTab] = useState<Tab>(view === 'both' ? 'shelf' : view);
  useEffect(() => {
    if (view !== 'both') setTab(view);
  }, [view]);
  const show = view === 'both' ? tab : view;
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <div className="gs-group">
      <div aria-live="polite" role="status">
        {toast ? <div className="gs-ach-toast">{toast}</div> : null}
      </div>
      {view === 'both' ? (
        <span className="gs-seg" role="group" aria-label={T.title}>
          {TABS.map((k) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
              {k === 'shelf' ? T.tabShelf : k === 'ranking' ? T.tabRanking : T.tabProfile}
            </button>
          ))}
        </span>
      ) : null}
      {/* com as duas abas, a estante fica montada na do Ranking para o aviso de Degrau novo continuar valendo;
          só o Ranking, a estante nem monta (nada de reler Conquistas que ninguém vê) */}
      {view === 'ranking' || view === 'profile' ? null : (
        <div hidden={show !== 'shelf'}>
          <Shelf sport={sport} showLocked={showLocked} onReached={setToast} />
        </div>
      )}
      {show === 'ranking' ? <Ranking period={rankingPeriod} size={rankingSize} /> : null}
      {show === 'profile' ? <FanProfilePanel sport={sport} /> : null}
    </div>
  );
}

function Shelf({
  sport,
  showLocked,
  onReached,
}: {
  sport: string | undefined;
  showLocked: boolean;
  onReached: (message: string) => void;
}) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.achievements;
  const fmt = useFormatters();
  // relê junto com o progresso: o aviso de saída de uma Conquista (#1726) aparece e some sem remontar
  const catalog = useFanJson<{ achievements: GsAchievementCatalogEntry[] }>(
    `/v1/achievements${sport ? `?sport=${enc(sport)}` : ''}`,
    SHELF_REFRESH_MS,
  );
  const mine = useFanJson<{ achievements: GsFanAchievement[] }>('/v1/fans/me/achievements', SHELF_REFRESH_MS);
  const [season, setSeason] = useState('all');
  const [open, setOpen] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const lastOpen = useRef<string | null>(null);
  // fechar o detalhe devolve o foco à Conquista que o abriu
  useEffect(() => {
    if (open) {
      lastOpen.current = open;
      return;
    }
    const id = lastOpen.current;
    if (!id) return;
    lastOpen.current = null;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-gs-ach="${CSS.escape(id)}"]`)?.focus();
  }, [open]);

  const rows = mine.data?.achievements;
  const entries = catalog.data?.achievements;
  const byId = useMemo(() => new Map((entries ?? []).map((a) => [a.id, a])), [entries]);

  // Degrau novo entre duas leituras: aviso na tela (e para o leitor de tela), uma Conquista por vez
  const previous = useRef<GsFanAchievement[] | null>(null);
  useEffect(() => {
    // sem o Catálogo ainda, a leitura não vira base: o Degrau novo é comparado quando os nomes chegarem
    if (!rows || !entries) return;
    const before = previous.current;
    previous.current = rows;
    if (!before) return;
    const reached = newlyReached(before, rows).find((r) => byId.has(r.achievementId));
    if (!reached) return;
    const name = gameText(byId.get(reached.achievementId)?.name, locale);
    const step = stepName(reached.step);
    onReached(fillText(T.reached, { step: step ? T.steps[step] : String(reached.step), name }));
  }, [rows, entries, byId, locale, T, onReached]);

  if (catalog.loading || mine.loading) return <LoadingState lines={4} />;
  if (catalog.error || mine.error || !entries || !rows)
    return (
      <ErrorState
        error={null}
        onRetry={() => {
          catalog.reload();
          mine.reload();
        }}
      />
    );

  const seasons = shelfSeasons(rows);
  const groups = buildShelf(entries, rows, season, { showLocked, locale });
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const earned = shelfEarned(groups);
  const selected = open ? groups.flatMap((g) => g.items).find((i) => i.achievement.id === open) : undefined;

  return (
    <div className="gs-group" ref={gridRef}>
      <div className="gs-ach-top">
        <span className="gs-small gs-muted">
          {fillText(T.earned, { n: fmt.integer(earned), total: fmt.integer(total) })}
        </span>
        {seasons.length > 1 ? (
          <label className="gs-small gs-muted">
            {T.seasonLabel}{' '}
            <select value={season} onChange={(e) => setSeason(e.target.value)}>
              {seasons.map((s) => (
                <option key={s} value={s}>
                  {s === 'all' ? T.lifetime : fillText(T.season, { season: s })}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {earned === 0 && season === 'all' ? <p className="gs-chat-note">{T.empty}</p> : null}
      {selected ? (
        <Detail item={selected} season={season} onClose={() => setOpen(null)} />
      ) : (
        groups.map((g) => (
          <section key={g.family} aria-label={familyLabel(g.family, T)}>
            <h4 className="gs-ach-family">{familyLabel(g.family, T)}</h4>
            <ul className="gs-ach-grid">
              {g.items.map((item) => (
                <li key={item.achievement.id}>
                  <ShelfTile item={item} onOpen={() => setOpen(item.achievement.id)} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function familyLabel(family: string, T: { families: Record<string, string>; otherFamily: string }): string {
  return T.families[family] ?? T.otherFamily;
}

function stepColor(steps: number): string | undefined {
  const name = stepName(steps);
  return name ? GS_STEP_COLORS[name] : undefined;
}

function ShelfTile({ item, onOpen }: { item: GsShelfItem; onOpen: () => void }) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.achievements;
  const fmt = useFormatters();
  const name = gameText(item.achievement.name, locale);
  const metal = stepName(item.steps);
  const status = metal ? T.steps[metal] : T.locked;
  const pct = rarityPercent(item.rarity);
  const color = stepColor(item.steps) ?? stepColor(1);
  const progress =
    item.next !== null && item.achievement.stepped
      ? fillText(T.progress, { count: fmt.integer(item.count), next: fmt.integer(item.next) })
      : item.next === null
        ? T.complete
        : null;
  const rarity = pct && item.steps > 0 ? fillText(T.rarity, { pct }) : null;
  const ends = item.achievement.ends_at
    ? fillText(T.endsAt, { date: fmt.date(item.achievement.ends_at) })
    : null;
  return (
    <button
      type="button"
      className="gs-ach-item"
      data-locked={item.steps === 0 || undefined}
      style={{ ['--gs-ach-color' as string]: color }}
      onClick={onOpen}
      data-gs-ach={item.achievement.id}
      aria-label={[name, status, progress, rarity, ends].filter(Boolean).join(', ')}
    >
      <span className="gs-ach-medal" aria-hidden="true">
        {item.steps > 0 ? item.steps : '?'}
      </span>
      <span className="gs-ach-name">{name}</span>
      <span className="gs-small gs-muted">{status}</span>
      {item.next !== null && item.achievement.stepped ? (
        <>
          <span className="gs-ach-bar" aria-hidden="true">
            <span style={{ width: `${Math.round(shelfProgress(item) * 100)}%` }} />
          </span>
          <span className="gs-small gs-muted">
            {fillText(T.progress, { count: fmt.integer(item.count), next: fmt.integer(item.next) })}
          </span>
        </>
      ) : item.next === null ? (
        <span className="gs-small">{T.complete}</span>
      ) : null}
      {pct && item.steps > 0 ? (
        <span className="gs-small gs-muted">{fillText(T.rarity, { pct })}</span>
      ) : null}
      {ends ? (
        <span className="gs-small" data-gs-ach-ends="">
          {ends}
        </span>
      ) : null}
    </button>
  );
}

function Detail({ item, season, onClose }: { item: GsShelfItem; season: string; onClose: () => void }) {
  const { texts, locale } = useGalaxieWidget();
  const fan = useFanSession();
  const T = texts.achievements;
  const fmt = useFormatters();
  const a = item.achievement;
  const name = gameText(a.name, locale);
  const description = gameText(a.description, locale);
  const earners = useFanJson<GsAchievementEarners>(
    `/v1/achievements/${enc(a.id)}/earners?season=${enc(season)}&limit=12`,
  );
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus(), []);
  const metal = stepName(item.steps);

  const share = async () => {
    const svg = achievementShareSvg({
      name,
      stepLabel: metal ? T.steps[metal] : T.locked,
      step: item.steps,
      nickname: fan.me?.nickname ?? null,
      caption: T.shareCaption,
    });
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const fileName = `${a.id.replace(/\./g, '-')}.svg`;
    try {
      const file = new File([blob], fileName, { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        return;
      }
    } catch {
      // compartilhar recusado ou indisponível: cai no download
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  return (
    <div
      className="gs-ach-detail"
      role="region"
      aria-label={name}
      style={{ ['--gs-ach-color' as string]: stepColor(item.steps) ?? stepColor(1) }}
      onKeyDown={(e) => {
        // voltar do controle fecha o detalhe, sem chegar ao app (#698)
        if (isBackKey(e)) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="gs-header">
        <span className="gs-ach-medal" aria-hidden="true">
          {item.steps > 0 ? item.steps : '?'}
        </span>
        <h4 className="gs-title gs-grow">{name}</h4>
        <button ref={closeRef} type="button" className="gs-button" onClick={onClose}>
          {T.close}
        </button>
      </div>
      {description ? <p className="gs-small">{description}</p> : null}
      {a.ends_at ? (
        <p className="gs-small" data-gs-ach-ends="">
          {fillText(T.endsAt, { date: fmt.date(a.ends_at) })}
        </p>
      ) : null}
      {a.stepped ? (
        <ol className="gs-ach-steps">
          {a.steps.map((s) => {
            const n = stepName(s.step);
            return (
              <li key={s.step} data-done={s.step <= item.steps || undefined}>
                {fillText(T.stepLine, {
                  step: n ? T.steps[n] : String(s.step),
                  threshold: fmt.integer(s.threshold),
                })}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="gs-small gs-muted">{T.unique}</p>
      )}
      <div className="gs-group">
        <strong className="gs-small">{T.earners}</strong>
        {earners.loading ? (
          <LoadingState lines={1} />
        ) : earners.data ? (
          earners.data.total === 0 ? (
            <p className="gs-small gs-muted">{T.earnersNone}</p>
          ) : (
            <>
              <p className="gs-small gs-muted">
                {fillText(T.earnersTotal, { n: fmt.integer(earners.data.total) })}
              </p>
              {earners.data.earners.length ? (
                <ul className="gs-ach-earners">
                  {earners.data.earners.map((e) => (
                    <li key={e.profile_id} className="gs-chip">
                      {e.nickname ?? T.anonymous}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )
        ) : null}
      </div>
      {item.steps > 0 ? (
        <div>
          <button type="button" className="gs-button" onClick={() => void share()}>
            {T.share}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Ranking({ period, size }: { period: 'month' | 'year'; size: number }) {
  const { texts } = useGalaxieWidget();
  const fan = useFanSession();
  const T = texts.achievements;
  const fmt = useFormatters();
  const [kind, setKind] = useState(period);
  useEffect(() => setKind(period), [period]);
  // o período corrente é resolvido pela API no fuso do programa (a virada do mês vale lá, não no navegador)
  const key = kind === 'year' ? 'current-year' : 'current-month';
  const limit = Math.min(Math.max(Math.round(size) || 10, 3), 100);
  const list = useFanJson<GsRanking>(`/v1/rankings/${enc(key)}?limit=${limit}`, SHELF_REFRESH_MS);
  const me = useFanJson<GsMyRanking>(`/v1/rankings/${enc(key)}/me`, SHELF_REFRESH_MS);
  const myId = fan.me?.profile_id;

  const segment = (
    <span className="gs-seg" role="group" aria-label={T.tabRanking}>
      {(['month', 'year'] as const).map((k) => (
        <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
          {k === 'month' ? T.rankingMonth : T.rankingYear}
        </button>
      ))}
    </span>
  );

  if (list.loading) return <LoadingState lines={5} />;
  if (list.error || !list.data) return <ErrorState error={null} onRetry={list.reload} />;
  const entries = list.data.entries;
  const isMe = (e: GsRanking['entries'][number]) => e.is_me ?? e.profile_id === myId;
  const inList = entries.some(isMe);

  return (
    <div className="gs-group">
      {segment}
      {entries.length === 0 ? (
        <p className="gs-chat-note">{T.rankingEmpty}</p>
      ) : (
        <ol className="gs-list" aria-label={T.tabRanking}>
          {entries.map((e) => (
            <li key={`${e.position}-${e.profile_id}`} className="gs-rank-row" data-me={isMe(e) || undefined}>
              <span className="gs-rank-pos">{e.position}</span>
              <span>
                {e.nickname ?? T.anonymous}
                {isMe(e) ? <span className="gs-small gs-muted"> ({T.you})</span> : null}
              </span>
              <span>{fillText(T.points, { n: fmt.integer(e.points) })}</span>
            </li>
          ))}
        </ol>
      )}
      {!inList && me.data ? (
        me.data.position === null ? (
          <p className="gs-small gs-muted">{T.noPosition}</p>
        ) : (
          <div className="gs-rank-row" data-me>
            <span className="gs-rank-pos">{me.data.position}</span>
            <span>{fillText(T.yourPosition, { position: fmt.integer(me.data.position) })}</span>
            <span>{fillText(T.points, { n: fmt.integer(me.data.points) })}</span>
          </div>
        )
      ) : null}
    </div>
  );
}

// ─── aba Perfil (#922) ───

const KINDS: readonly GsCosmeticKind[] = ['frame', 'background', 'title'];
type Equipped = Record<GsCosmeticKind, string | null>;

/**
 * Aba Perfil da estante (#922): o torcedor equipa a moldura, o fundo e o título que destravou (Nível, Conquista ou
 * Coleção; nada é vendido) e arruma a Vitrine com as Conquistas e as Coleções completas, até os espaços do Nível.
 * Equipar e arrumar não publicam nada novo, então 13 a 17 anos também mexem (D1 do #904).
 */
function FanProfilePanel({ sport }: { sport: string | undefined }) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.achievements.profile;
  const cosmetics = useFanJson<{ equipped: Equipped; cosmetics: GsFanCosmetic[] }>('/v1/fans/me/cosmetics');
  const showcase = useFanJson<GsShowcase>('/v1/fans/me/showcase');
  const collections = useFanJson<{ collections: GsFanCollection[] }>('/v1/fans/me/collections');
  const catalog = useFanJson<{ achievements: GsAchievementCatalogEntry[] }>(
    `/v1/achievements${sport ? `?sport=${encodeURIComponent(sport)}` : ''}`,
  );
  const mine = useFanJson<{ achievements: GsFanAchievement[] }>('/v1/fans/me/achievements');
  const [notice, setNotice] = useState<string | null>(null);

  if (cosmetics.loading || showcase.loading) return <LoadingState lines={4} />;
  if (!cosmetics.data || !showcase.data)
    return (
      <ErrorState
        error={null}
        onRetry={() => {
          cosmetics.reload();
          showcase.reload();
        }}
      />
    );
  return (
    <div className="gs-group">
      <div aria-live="polite" role="status" className="gs-small" data-gs-profile-status="">
        {notice}
      </div>
      <Cosmetics
        equipped={cosmetics.data.equipped}
        list={cosmetics.data.cosmetics}
        collections={collections.data?.collections ?? []}
        catalog={catalog.data?.achievements ?? []}
        onNotice={setNotice}
      />
      <Showcase
        showcase={showcase.data}
        choices={(taken) =>
          showcaseChoices(
            catalog.data?.achievements ?? [],
            mine.data?.achievements ?? [],
            collections.data?.collections ?? [],
            taken,
            locale,
          )
        }
        onNotice={setNotice}
      />
      <p className="gs-small gs-muted">{T.note}</p>
    </div>
  );
}

function Cosmetics({
  equipped: initial,
  list,
  collections,
  catalog,
  onNotice,
}: {
  equipped: Equipped;
  list: GsFanCosmetic[];
  collections: GsFanCollection[];
  catalog: GsAchievementCatalogEntry[];
  onNotice: (message: string | null) => void;
}) {
  const { texts, locale } = useGalaxieWidget();
  const fan = useFanSession();
  const T = texts.achievements.profile;
  const kinds = texts.album.cosmeticKinds;
  const [equipped, setEquipped] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setEquipped(initial), [initial]);

  const howTo = (c: GsFanCosmetic): string => {
    if (c.unlock.kind === 'level') return fillText(T.unlockLevel, { level: c.unlock.ref });
    if (c.unlock.kind === 'collection') {
      const col = collections.find((x) => x.collection_id === c.unlock.ref);
      return fillText(T.unlockCollection, { name: col ? gameText(col.name, locale) : '' }).trim();
    }
    const a = catalog.find((x) => x.id === c.unlock.ref);
    const metal = stepName(c.unlock.step ?? 1);
    return fillText(T.unlockAchievement, {
      step: metal ? texts.achievements.steps[metal] : '',
      name: a ? gameText(a.name, locale) : '',
    }).trim();
  };

  const equip = async (kind: GsCosmeticKind, id: string | null) => {
    if (busy || equipped[kind] === id) return;
    setBusy(true);
    onNotice(null);
    try {
      const res = await fan.fetch('/v1/fans/me/profile/cosmetics', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [kind]: id }),
      });
      const json = (await res.json().catch(() => null)) as { data?: { equipped?: Equipped } } | null;
      if (!res.ok || !json?.data?.equipped) throw new Error(`HTTP ${res.status}`);
      setEquipped(json.data.equipped);
      onNotice(T.saved);
    } catch {
      onNotice(T.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={T.cosmeticsTitle}>
      <h4 className="gs-ach-family">{T.cosmeticsTitle}</h4>
      <ul className="gs-list">
        {KINDS.map((kind) => {
          const options = list.filter((c) => c.kind === kind);
          return (
            <li key={kind} className="gs-profile-row">
              <strong className="gs-small" id={`gs-cosmetic-${kind}`}>
                {kinds[kind]}
              </strong>
              <span className="gs-profile-opts" role="radiogroup" aria-labelledby={`gs-cosmetic-${kind}`}>
                <button
                  type="button"
                  className="gs-button"
                  role="radio"
                  aria-checked={equipped[kind] === null}
                  disabled={busy}
                  onClick={() => void equip(kind, null)}
                >
                  {T.none}
                </button>
                {options.map((c) => {
                  const name = gameText(c.name, locale);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="gs-button"
                      role="radio"
                      aria-checked={equipped[kind] === c.id}
                      aria-description={c.owned ? (c.animated ? T.animated : undefined) : howTo(c)}
                      title={c.owned ? undefined : howTo(c)}
                      // travado fica focável (aria-disabled), para o teclado e o leitor de tela chegarem ao "como destravar"
                      aria-disabled={c.owned ? undefined : true}
                      disabled={busy}
                      onClick={() => {
                        if (c.owned) void equip(kind, c.id);
                      }}
                    >
                      {name}
                    </button>
                  );
                })}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Showcase({
  showcase,
  choices,
  onNotice,
}: {
  showcase: GsShowcase;
  choices: (taken: string[]) => GsShowcaseChoice[];
  onNotice: (message: string | null) => void;
}) {
  const { texts, locale } = useGalaxieWidget();
  const fan = useFanSession();
  const T = texts.achievements.profile;
  const [state, setState] = useState(showcase);
  const [pieces, setPieces] = useState<GsShowcaseChoice[]>(() => fromShowcase(showcase));
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setState(showcase);
    setPieces(fromShowcase(showcase));
  }, [showcase]);

  const refs = pieces.map((p) => p.ref);
  const pool = choices(refs);
  const full = pieces.length >= state.slots;
  const dirty = !state.custom || refs.join('|') !== state.items.map((i) => i.ref).join('|');
  const stepLabel = (step: number | null) => {
    const metal = step ? stepName(step) : null;
    return metal ? texts.achievements.steps[metal] : null;
  };

  const save = async (showcaseRefs: string[] | null) => {
    setBusy(true);
    onNotice(null);
    try {
      const res = await fan.fetch('/v1/fans/me/profile/showcase', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ showcase: showcaseRefs }),
      });
      const json = (await res.json().catch(() => null)) as { data?: GsShowcase } | null;
      if (!res.ok || !json?.data?.items) throw new Error(`HTTP ${res.status}`);
      setState(json.data);
      setPieces(fromShowcase(json.data));
      onNotice(T.saved);
    } catch {
      onNotice(T.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={T.showcaseTitle}>
      <h4 className="gs-ach-family">
        {T.showcaseTitle}{' '}
        <span className="gs-muted">
          · {fillText(T.showcaseSlots, { n: pieces.length, slots: state.slots, level: state.level })}
        </span>
      </h4>
      {state.custom ? null : <p className="gs-small gs-muted">{T.showcaseAuto}</p>}
      {pieces.length === 0 && pool.length === 0 ? (
        <p className="gs-chat-note">{T.showcaseEmpty}</p>
      ) : (
        <ol className="gs-list">
          {pieces.map((p, i) => {
            const name = gameText(p.name, locale);
            const step = stepLabel(p.step);
            return (
              <li key={p.ref} className="gs-profile-row" data-gs-piece={p.ref}>
                <span className="gs-small gs-grow">
                  {name}
                  {step ? <span className="gs-muted"> · {step}</span> : null}
                </span>
                <button
                  type="button"
                  className="gs-button"
                  aria-label={`${T.up}: ${name}`}
                  disabled={busy || i === 0}
                  onClick={() => setPieces((list) => moveShowcase(list, i, -1))}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="gs-button"
                  aria-label={`${T.down}: ${name}`}
                  disabled={busy || i === pieces.length - 1}
                  onClick={() => setPieces((list) => moveShowcase(list, i, 1))}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="gs-button"
                  aria-label={`${T.remove}: ${name}`}
                  disabled={busy}
                  onClick={() => setPieces((list) => list.filter((x) => x.ref !== p.ref))}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <div className="gs-ach-top">
        {pool.length > 0 && !full ? (
          <span className="gs-profile-opts">
            <label className="gs-small gs-muted">
              {T.addLabel}{' '}
              <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={busy}>
                <option value="" />
                {pool.map((c) => (
                  <option key={c.ref} value={c.ref}>
                    {gameText(c.name, locale)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="gs-button"
              disabled={busy || !pick}
              onClick={() => {
                const chosen = pool.find((c) => c.ref === pick);
                if (chosen) setPieces((list) => [...list, chosen]);
                setPick('');
              }}
            >
              {T.add}
            </button>
          </span>
        ) : null}
        <span className="gs-profile-opts">
          {state.custom ? (
            <button type="button" className="gs-button" disabled={busy} onClick={() => void save(null)}>
              {T.reset}
            </button>
          ) : null}
          <button
            type="button"
            className="gs-button"
            disabled={busy || !dirty}
            onClick={() => void save(refs)}
          >
            {T.save}
          </button>
        </span>
      </div>
    </section>
  );
}

const fromShowcase = (s: GsShowcase): GsShowcaseChoice[] =>
  s.items.map((i) => ({ ref: i.ref, name: i.name, step: i.step }));
