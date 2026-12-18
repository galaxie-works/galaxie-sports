'use client';

import { useEffect, useRef, useState } from 'react';
import {
  GS_STEP_COLORS,
  albumTotals,
  buildAlbum,
  buildCollectionAlbum,
  fillText,
  gameText,
  isCardRarity,
  isBackKey,
  stepName,
  type GsAchievementCatalogEntry,
  type GsAlbumCard,
  type GsCardArt,
  type GsFanCard,
  type GsFanCollection,
  type GsFanCosmetic,
} from '../core/model.js';
import {
  CardFrame,
  ErrorState,
  FanGate,
  LoadingState,
  WidgetFrame,
  useFanJson,
  useFormatters,
  useGalaxieWidget,
} from '../core/react.js';

export interface CardAlbumProps {
  /** Só as Cartas das Conquistas deste esporte e das comuns a todos (padrão: o Catálogo inteiro do programa). */
  sport?: string | undefined;
  /** O que mostrar ao abrir: todas, só as que o torcedor tem ou só as que faltam (padrão: todas). */
  show?: 'all' | 'owned' | 'missing' | undefined;
}

const enc = encodeURIComponent;
/** As Cartas saem com o Degrau, no resultado definitivo do jogo: reler a cada 5 min com a aba visível basta. */
const ALBUM_REFRESH_MS = 5 * 60_000;
const FILTERS = ['all', 'owned', 'missing'] as const;

/**
 * Álbum de Cartas do torcedor (#926, #922): as Cartas do Catálogo ativo por Coleção, com o progresso e o cosmético
 * do Perfil que completar destrava, e as que não estão em Coleção nenhuma por família de Conquista. Mostra as que ele
 * tem, as que faltam e como ganhar cada uma. Só mostra: nada consome Carta, sem sorteio, compra ou troca (decisão de
 * 19/11). Precisa do token do torcedor; 13 anos ou mais lê.
 */
export function CardAlbum(props: CardAlbumProps) {
  const { texts } = useGalaxieWidget();
  return (
    <WidgetFrame kind="fan_cards">
      <div className="gs-header">
        <h3 className="gs-title gs-grow">{texts.album.title}</h3>
      </div>
      <FanGate need="read">
        <AlbumBody {...props} />
      </FanGate>
    </WidgetFrame>
  );
}

function AlbumBody({ sport, show = 'all' }: CardAlbumProps) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.album;
  const fmt = useFormatters();
  const catalog = useFanJson<{ achievements: GsAchievementCatalogEntry[] }>(
    `/v1/achievements${sport ? `?sport=${enc(sport)}` : ''}`,
  );
  const cards = useFanJson<{ cards: GsFanCard[] }>('/v1/fans/me/cards', ALBUM_REFRESH_MS);
  // Coleções e o nome do cosmético que cada uma destrava (#922); sem elas (API antiga ou falha), o álbum por família
  const collections = useFanJson<{ collections: GsFanCollection[] }>(
    `/v1/fans/me/collections${sport ? `?sport=${enc(sport)}` : ''}`,
    ALBUM_REFRESH_MS,
  );
  const cosmetics = useFanJson<{ cosmetics: GsFanCosmetic[] }>('/v1/fans/me/cosmetics');
  const [filter, setFilterState] = useState(show);
  const [open, setOpen] = useState<string | null>(null);
  const setFilter = (next: typeof show) => {
    setFilterState(next);
    setOpen(null);
  };
  useEffect(() => setFilterState(show), [show]);
  const gridRef = useRef<HTMLDivElement>(null);
  const lastOpen = useRef<string | null>(null);
  // fechar o detalhe devolve o foco à Carta que o abriu
  useEffect(() => {
    if (open) {
      lastOpen.current = open;
      return;
    }
    const key = lastOpen.current;
    if (!key) return;
    lastOpen.current = null;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-gs-card="${CSS.escape(key)}"]`)?.focus();
  }, [open]);

  if (catalog.loading || cards.loading || collections.loading) return <LoadingState lines={4} />;
  const entries = catalog.data?.achievements;
  const mine = cards.data?.cards;
  if (catalog.error || cards.error || !entries || !mine)
    return (
      <ErrorState
        error={null}
        onRetry={() => {
          catalog.reload();
          cards.reload();
        }}
      />
    );

  const groups = buildAlbum(entries, mine, { show: filter, locale });
  // o álbum inteiro (sem filtro): totais por família e o detalhe aberto, que não some quando a Carta muda de grupo
  const everything = buildAlbum(entries, mine, { locale });
  const familyTotal = new Map(everything.map((g) => [g.family, g.cards.length]));
  const totals = albumTotals(entries, mine);
  const selected = open ? everything.flatMap((g) => g.cards).find((c) => c.cardKey === open) : undefined;
  const cols = collections.data?.collections ?? [];
  const byCollection = cols.length
    ? buildCollectionAlbum(cols, entries, mine, { show: filter, locale })
    : null;
  const names = new Map((cosmetics.data?.cosmetics ?? []).map((c) => [c.id, c.name]));
  const tile = (c: GsAlbumCard) => (
    <li key={c.cardKey}>
      <CardTile card={c} onOpen={() => setOpen(c.cardKey)} />
    </li>
  );
  const empty = byCollection
    ? byCollection.collections.length === 0 && byCollection.loose.length === 0
    : groups.length === 0;

  return (
    <div className="gs-group" ref={gridRef}>
      <div className="gs-ach-top">
        <span className="gs-small gs-muted">
          {fillText(T.count, { n: fmt.integer(totals.owned), total: fmt.integer(totals.total) })}
        </span>
        <span className="gs-seg" role="group" aria-label={T.filterLabel}>
          {FILTERS.map((k) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {T.filters[k]}
            </button>
          ))}
        </span>
      </div>
      {selected ? (
        <CardDetail card={selected} onClose={() => setOpen(null)} />
      ) : empty ? (
        <p className="gs-chat-note">{T.empty}</p>
      ) : byCollection ? (
        <>
          {byCollection.collections.map((g) => {
            const col = g.collection;
            const name = gameText(col.name, locale);
            const description = gameText(col.description, locale);
            const reward = {
              kind: T.cosmeticKinds[col.unlock.kind],
              name: gameText(names.get(col.unlock.id) ?? {}, locale),
            };
            return (
              <section key={col.collection_id} aria-label={name} data-gs-collection={col.collection_id}>
                <h4 className="gs-ach-family">
                  {name}{' '}
                  <span className="gs-muted">
                    ·{' '}
                    {fillText(T.familyCount, {
                      n: fmt.integer(col.cards_owned),
                      total: fmt.integer(col.cards_total),
                    })}
                  </span>
                </h4>
                {description ? <p className="gs-small gs-muted">{description}</p> : null}
                <p className="gs-small">
                  {col.completed_at
                    ? fillText(T.rewardDone, { ...reward, date: fmt.date(col.completed_at) }).trim()
                    : col.completable
                      ? fillText(T.reward, reward).trim()
                      : T.paused}
                </p>
                <ul className="gs-album-grid">
                  {g.cards.map(tile)}
                  {Array.from({ length: g.unavailable }, (_, i) => (
                    <li key={`unavailable-${i}`}>
                      <span
                        className="gs-album-card"
                        role="img"
                        data-missing
                        data-unavailable
                        aria-label={T.unavailable}
                      >
                        <span>{T.unavailable}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {byCollection.loose.length > 0 ? (
            <section aria-label={T.otherCards}>
              <h4 className="gs-ach-family">{T.otherCards}</h4>
              <ul className="gs-album-grid">{byCollection.loose.flatMap((g) => g.cards).map(tile)}</ul>
            </section>
          ) : null}
        </>
      ) : (
        groups.map((g) => {
          const family = texts.achievements.families[g.family as keyof typeof texts.achievements.families];
          const label = family ?? texts.achievements.otherFamily;
          return (
            <section key={g.family} aria-label={label}>
              <h4 className="gs-ach-family">
                {label}{' '}
                <span className="gs-muted">
                  ·{' '}
                  {fillText(T.familyCount, {
                    n: fmt.integer(g.owned),
                    total: fmt.integer(familyTotal.get(g.family) ?? g.cards.length),
                  })}
                </span>
              </h4>
              <ul className="gs-album-grid">{g.cards.map(tile)}</ul>
            </section>
          );
        })
      )}
      <p className="gs-small gs-muted">{T.note}</p>
    </div>
  );
}

function cardColor(step: number): string {
  return GS_STEP_COLORS[stepName(step) ?? 'bronze'];
}

function CardTile({ card, onOpen }: { card: GsAlbumCard; onOpen: () => void }) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.album;
  const name = gameText(card.achievement.name, locale);
  const metal = stepName(card.step);
  const stepLabel =
    card.achievement.stepped && metal ? texts.achievements.steps[metal] : texts.achievements.unique;
  const owned = card.copies > 0;
  const art = owned ? card.art : null;
  const frame = owned && isCardRarity(card.rarity) ? card.rarity : null;
  return (
    <button
      type="button"
      className="gs-album-card"
      data-gs-card={card.cardKey}
      data-missing={owned ? undefined : true}
      data-art={art ? true : undefined}
      data-frame={frame ?? undefined}
      style={{ ['--gs-ach-color' as string]: cardColor(card.step) }}
      onClick={onOpen}
      aria-label={[
        fillText(T.cardLabel, { name, step: stepLabel }),
        frame ? T.rarities[frame] : null,
        owned ? null : T.missing,
        card.copies > 1 ? fillText(T.copies, { n: card.copies }) : null,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      {art ? (
        <CardArtImage art={art} sizes="(min-width: 600px) 160px, 33vw" className="gs-album-art" />
      ) : null}
      {frame ? <CardFrame rarity={frame} /> : null}
      {card.copies > 1 ? (
        <span className="gs-album-copies" aria-hidden="true">
          {fillText(T.copies, { n: card.copies })}
        </span>
      ) : null}
      <strong>{name}</strong>
      <span>{owned ? stepLabel : `${stepLabel} · ${T.missing}`}</span>
    </button>
  );
}

function CardDetail({ card, onClose }: { card: GsAlbumCard; onClose: () => void }) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.album;
  const fmt = useFormatters();
  const name = gameText(card.achievement.name, locale);
  const description = gameText(card.achievement.description, locale);
  const metal = stepName(card.step);
  const stepLabel =
    card.achievement.stepped && metal ? texts.achievements.steps[metal] : texts.achievements.unique;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus(), []);
  return (
    <div
      className="gs-ach-detail"
      role="region"
      aria-label={name}
      style={{ ['--gs-ach-color' as string]: cardColor(card.step) }}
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
          {card.step}
        </span>
        <h4 className="gs-title gs-grow">{name}</h4>
        <button ref={closeRef} type="button" className="gs-button" onClick={onClose}>
          {T.close}
        </button>
      </div>
      {card.copies > 0 && card.art ? (
        isCardRarity(card.rarity) ? (
          <div className="gs-album-detail-card" data-frame={card.rarity}>
            <CardArtImage art={card.art} sizes="300px" className="gs-album-detail-art" />
            <CardFrame rarity={card.rarity} plate={false} />
          </div>
        ) : (
          <CardArtImage art={card.art} sizes="300px" className="gs-album-detail-art" />
        )
      ) : null}
      <p className="gs-small">
        {stepLabel}
        {isCardRarity(card.rarity) ? ` · ${T.rarities[card.rarity]}` : ''}
      </p>
      {description ? <p className="gs-small gs-muted">{description}</p> : null}
      {card.firstAt ? (
        <p className="gs-small">
          {fillText(T.earnedOn, { date: fmt.date(card.firstAt) })}
          {card.copies > 1 ? ` · ${fillText(T.copies, { n: card.copies })}` : ''}
        </p>
      ) : (
        <p className="gs-small">
          {fillText(T.howTo, { step: stepLabel, name, threshold: fmt.integer(card.threshold) })}
        </p>
      )}
    </div>
  );
}

/**
 * Arte da Carta (#1838): o WebP na largura que a tela pede (120, 300 ou 600 px), o PNG mestre na falta do WebP.
 * Decorativa (`alt` vazio): o nome da Carta já está no rótulo do botão. A moldura vetor (#1822) vai por cima.
 */
function CardArtImage({ art, sizes, className }: { art: GsCardArt; sizes: string; className: string }) {
  const srcSet = (
    [
      [art.webp_120, 120],
      [art.webp_300, 300],
      [art.webp_600, 600],
    ] as const
  )
    .filter(([url]) => url)
    .map(([url, w]) => `${url} ${w}w`)
    .join(', ');
  return (
    <img
      className={className}
      src={art.webp_300 ?? art.webp_600 ?? art.png}
      srcSet={srcSet || undefined}
      sizes={srcSet ? sizes : undefined}
      alt=""
      loading="lazy"
      decoding="async"
    />
  );
}
