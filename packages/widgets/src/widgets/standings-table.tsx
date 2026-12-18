'use client';

import { Fragment, type CSSProperties } from 'react';

import type {
  GsCompetitionContext,
  GsStandingRow,
  GsStandings,
  SportProfile,
  StandingsColumns,
  StandingsZoneColors,
  WidgetTexts,
} from '../core/model.js';
import {
  STANDINGS_REFRESH_MS,
  gamesBehind,
  raceStandingsGroups,
  sliceGroups,
  TV_TABLE_PAGE_SIZE,
  standingPercentage,
  standingsForm,
  standingsGroupTitle,
  standingsCut,
  standingsView,
  standingsZoneColor,
  standingsZoneLabel,
  standingsZoneTone,
} from '../core/model.js';
import {
  CompetitionSituation,
  Crest,
  TvPaged,
  EmptyState,
  ErrorState,
  LoadingState,
  WidgetFrame,
  useGalaxieQuery,
  useGalaxieWidget,
  nameShown,
} from '../core/react.js';

export interface StandingsTableProps {
  /** UUID ou slug da competição. */
  competitionId: string;
  /** Ano da temporada; padrão: a atual. */
  season?: number | 'current' | undefined;
  /** Mostra só as primeiras N linhas de cada grupo. */
  limit?: number | undefined;
  /** Legenda das zonas (Libertadores, rebaixamento…) embaixo da tabela. Padrão: true. */
  showLegend?: boolean | undefined;
  /** Cor de cada faixa (`#rrggbb`); o que faltar usa a padrão (vaga direta = cor primária do tema). */
  zoneColors?: StandingsZoneColors | undefined;
  /** Qual tabela mostrar quando a temporada tem várias: `all` (padrão), `phase`, `annual`, `relegation_average`. */
  table?: 'all' | 'phase' | 'annual' | 'relegation_average' | undefined;
  /** Coluna de gols (pontos, corridas, sets) pró (padrão: não). */
  showGoalsFor?: boolean | undefined;
  /** Coluna de gols (pontos, corridas, sets) contra (padrão: não). */
  showGoalsAgainst?: boolean | undefined;
  /** Coluna de saldo (padrão: sim). */
  showGoalDiff?: boolean | undefined;
  /** Forma recente, os últimos 5 jogos (padrão: não). */
  showForm?: boolean | undefined;
  /**
   * Aproveitamento: % dos pontos disputados; % de vitórias no basquete, beisebol e futebol americano; o
   * percentual pró ÷ contra na AFL. Padrão: não. Onde a tabela é por vitórias e na AFL, sempre aparece.
   */
  showPercentage?: boolean | undefined;
  /** UUID de um time para destacar a linha (o clube do portal, por exemplo). */
  highlightTeamId?: string | undefined;
  /** Líder e próximos jogos decisivos embaixo da tabela (padrão: não). */
  showDecisive?: boolean | undefined;
  /** F1: campeonato de pilotos, de construtores ou os dois (padrão). */
  raceTable?: 'drivers' | 'constructors' | 'all' | undefined;
}

/** Cor da faixa na variável `--gs-zone` (a borda do # e o ponto da legenda leem dela). */
const zoneStyle = (color: string) => ({ '--gs-zone': color }) as CSSProperties;

/**
 * Classificação da competição (um bloco por grupo), com cada zona numa cor (vaga direta, fase prévia,
 * segunda e terceira copa, playoff e rebaixamento) e a legenda embaixo.
 */
export function StandingsTable({
  competitionId,
  season,
  limit,
  showLegend = true,
  zoneColors,
  table = 'all',
  showGoalsFor = false,
  showGoalsAgainst = false,
  showGoalDiff = true,
  showForm = false,
  showPercentage,
  highlightTeamId,
  showDecisive = false,
  raceTable = 'all',
}: StandingsTableProps) {
  const { texts } = useGalaxieWidget();
  const query = useGalaxieQuery<GsStandings>(
    competitionId
      ? `/v1/competitions/${encodeURIComponent(competitionId)}/seasons/${season ?? 'current'}/standings`
      : null,
    {},
    () => STANDINGS_REFRESH_MS,
  );
  const context = useGalaxieQuery<GsCompetitionContext>(
    competitionId && showDecisive ? `/v1/competitions/${encodeURIComponent(competitionId)}/context` : null,
    {},
    () => STANDINGS_REFRESH_MS,
  );

  if (!query.data) {
    return (
      <WidgetFrame kind="standings" busy={query.loading}>
        <h3 className="gs-title">{texts.standings}</h3>
        {query.loading ? (
          <LoadingState lines={6} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  if (query.data.sport === 'formula-1') {
    return (
      <RaceStandings
        data={query.data}
        table={raceTable}
        limit={limit}
        highlightTeamId={highlightTeamId}
        texts={texts}
      />
    );
  }

  const {
    groups,
    cols,
    profile,
    units: u,
    pctLabel,
    cut,
    legend,
  } = standingsView(
    query.data,
    {
      limit,
      showLegend,
      zoneColors,
      table,
      showGoalsFor,
      showGoalsAgainst,
      showGoalDiff,
      showForm,
      showPercentage,
      highlightTeamId,
    },
    texts,
  );
  const c = texts.columns;
  const ct = texts.columnTitles;
  const ut = ct.units[profile.unit];
  const pctTitle =
    profile.percentage === 'wins' ? ct.winPct : profile.percentage === 'ratio' ? ct.ratio : ct.percentage;
  // #, time, J, V e D sempre; o resto conforme as colunas da tabela
  const columnCount = 5 + Object.values(cols).filter(Boolean).length;
  const abbr = (short: string, full: string) => (short === full ? short : <abbr title={full}>{short}</abbr>);
  const x = texts.extra;
  return (
    <WidgetFrame kind="standings">
      <header className="gs-header">
        <h3 className="gs-title">{texts.standings}</h3>
        <span className="gs-spacer" />
        <span>{query.data.season.label}</span>
      </header>
      {groups.length === 0 ? (
        <EmptyState>{texts.emptyStandings}</EmptyState>
      ) : (
        <TvPaged
          total={groups.reduce((n, g) => n + cut(g.rows).rows.length, 0)}
          size={TV_TABLE_PAGE_SIZE}
          resetKey={`${competitionId ?? ''}|${season ?? ''}|${table ?? ''}`}
        >
          {(start, end) =>
            sliceGroups(groups, (g) => cut(g.rows).rows, start, end).map(({ group, items, offset }, i) => (
              <div key={group.name ?? i} className="gs-group">
                {standingsGroupTitle(group, groups.length) ? (
                  <div className="gs-group-title">{standingsGroupTitle(group, groups.length)}</div>
                ) : null}
                <div className="gs-scroll">
                  <table className="gs-table">
                    <thead>
                      <tr>
                        <th className="gs-left" scope="col" aria-label={ct.rank}>
                          {abbr('#', ct.rank)}
                        </th>
                        <th className="gs-left" scope="col">
                          {c.team}
                        </th>
                        {cols.points ? (
                          <th scope="col" aria-label={ct.points}>
                            {abbr(c.points, ct.points)}
                          </th>
                        ) : null}
                        <th scope="col" aria-label={ct.played}>
                          {abbr(c.played, ct.played)}
                        </th>
                        <th scope="col" aria-label={ct.won}>
                          {abbr(c.won, ct.won)}
                        </th>
                        {cols.drawn ? (
                          <th scope="col" aria-label={ct.drawn}>
                            {abbr(c.drawn, ct.drawn)}
                          </th>
                        ) : null}
                        <th scope="col" aria-label={ct.lost}>
                          {abbr(c.lost, ct.lost)}
                        </th>
                        {cols.otLosses ? (
                          <th scope="col" aria-label={ct.otLosses}>
                            {abbr(texts.sport.otLosses, ct.otLosses)}
                          </th>
                        ) : null}
                        {cols.goalsFor ? (
                          <th scope="col" aria-label={ut.for}>
                            {abbr(u.for, ut.for)}
                          </th>
                        ) : null}
                        {cols.goalsAgainst ? (
                          <th scope="col" aria-label={ut.against}>
                            {abbr(u.against, ut.against)}
                          </th>
                        ) : null}
                        {cols.goalDiff ? (
                          <th scope="col" aria-label={ut.diff}>
                            {abbr(u.diff, ut.diff)}
                          </th>
                        ) : null}
                        {cols.bonus ? (
                          <th scope="col" aria-label={ct.bonusPoints}>
                            {abbr(texts.sport.bonusPoints, ct.bonusPoints)}
                          </th>
                        ) : null}
                        {cols.percentage ? (
                          <th scope="col" aria-label={pctTitle}>
                            {abbr(pctLabel, pctTitle)}
                          </th>
                        ) : null}
                        {cols.gamesBehind ? (
                          <th scope="col" aria-label={ct.gamesBehind}>
                            {abbr(texts.sport.gamesBehind, ct.gamesBehind)}
                          </th>
                        ) : null}
                        {cols.form ? <th scope="col">{x.form}</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        const view = cut(group.rows);
                        return items.map((row, idx) => (
                          <Fragment key={row.participant.id}>
                            {idx + offset === view.gapBefore ? (
                              <GapRow label={texts.standingsGap} columns={columnCount} />
                            ) : null}
                            <Row
                              row={row}
                              texts={texts}
                              zoneColors={zoneColors}
                              cols={cols}
                              profile={profile}
                              leader={group.rows[0]}
                              highlight={!!highlightTeamId && row.participant.id === highlightTeamId}
                            />
                          </Fragment>
                        ));
                      })()}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          }
        </TvPaged>
      )}
      {legend.length > 0 ? (
        <ul className="gs-legend">
          {legend.map(([label, color]) => (
            <li key={label}>
              <span className="gs-legend-dot" style={zoneStyle(color)} />
              {label}
            </li>
          ))}
        </ul>
      ) : null}
      {showDecisive && context.data ? <CompetitionSituation context={context.data} /> : null}
    </WidgetFrame>
  );
}

/** Reticências entre o corte do `limit` e a linha do time destacado. */
function GapRow({ label, columns }: { label: string; columns: number }) {
  return (
    <tr className="gs-gap">
      <td colSpan={columns}>
        <span aria-hidden="true">…</span>
        <span className="gs-sr-only">{label}</span>
      </td>
    </tr>
  );
}

function Row({
  row,
  texts,
  zoneColors,
  cols,
  profile,
  leader,
  highlight,
}: {
  row: GsStandingRow;
  texts: WidgetTexts;
  zoneColors: StandingsZoneColors | undefined;
  cols: StandingsColumns;
  profile: SportProfile;
  leader: GsStandingRow | undefined;
  highlight: boolean;
}) {
  const zone = row.description?.trim() ? row.description : null;
  const form = standingsForm(row);
  return (
    <tr className={highlight ? 'gs-highlight' : undefined}>
      <td
        className="gs-left gs-rank"
        data-zone={zone ? '' : undefined}
        style={zone ? zoneStyle(standingsZoneColor(standingsZoneTone(zone), zoneColors)) : undefined}
        title={(zone && standingsZoneLabel(zone, texts.zones)) || undefined}
      >
        {row.rank}
      </td>
      <td className="gs-left">
        <div className="gs-line">
          <Crest
            decorative={nameShown(row.participant)}
            src={row.participant.logo}
            name={row.participant.name}
            size="sm"
          />
          <span className="gs-truncate">{row.participant.short_name ?? row.participant.name}</span>
        </div>
      </td>
      {cols.points ? <td className="gs-strong">{row.points}</td> : null}
      <td>{row.played}</td>
      <td className={cols.points ? undefined : 'gs-strong'}>{row.won}</td>
      {cols.drawn ? <td>{row.drawn}</td> : null}
      <td>{row.lost}</td>
      {cols.otLosses ? <td>{row.ot_lost ?? '–'}</td> : null}
      {cols.goalsFor ? <td>{row.goals_for ?? '–'}</td> : null}
      {cols.goalsAgainst ? <td>{row.goals_against ?? '–'}</td> : null}
      {cols.goalDiff ? <td>{row.goal_diff > 0 ? `+${row.goal_diff}` : row.goal_diff}</td> : null}
      {cols.bonus ? <td>{row.bonus_points ?? '–'}</td> : null}
      {cols.percentage ? <td>{standingPercentage(row, profile) ?? '–'}</td> : null}
      {cols.gamesBehind ? <td>{gamesBehind(row, leader)}</td> : null}
      {cols.form ? (
        <td>
          <span className="gs-form">
            {form.map((r, i) => (
              <span key={i} className="gs-result" data-r={r}>
                {texts.schedule.result[r]}
              </span>
            ))}
          </span>
        </td>
      ) : null}
    </tr>
  );
}

/**
 * F1: campeonato de pilotos (com o retrato e a equipe da temporada, na cor da pintura) e de construtores:
 * posição, pontos, vitórias e pódios.
 */
function RaceStandings({
  data,
  table,
  limit,
  highlightTeamId,
  texts,
}: {
  data: GsStandings;
  table: 'drivers' | 'constructors' | 'all';
  limit: number | undefined;
  highlightTeamId: string | undefined;
  texts: WidgetTexts;
}) {
  const t = texts.racing;
  const groups = raceStandingsGroups(data, table, texts).map((g) => ({
    ...g,
    rows: standingsCut(g.group.rows, limit, highlightTeamId).rows,
  }));
  return (
    <WidgetFrame kind="standings">
      <header className="gs-header">
        <h3 className="gs-title">{texts.standings}</h3>
        <span className="gs-spacer" />
        <span>{data.season.label}</span>
      </header>
      {groups.length === 0 ? (
        <EmptyState>{texts.emptyStandings}</EmptyState>
      ) : (
        <TvPaged
          total={groups.reduce((n, g) => n + g.rows.length, 0)}
          size={TV_TABLE_PAGE_SIZE}
          resetKey={`${data.competition_id}|${data.season.year}|${table}`}
        >
          {(start, end) =>
            sliceGroups(groups, (g) => g.rows, start, end).map(({ group: shown, items, offset }, i) => {
              const { group: g, title, podiums, rows } = shown;
              return (
                <div key={g.name ?? i} className="gs-group">
                  <div className="gs-group-title">{title}</div>
                  <div className="gs-scroll">
                    <table className="gs-table" data-gs-race-standings={g.name ?? ''}>
                      <thead>
                        <tr>
                          <th className="gs-left" scope="col">
                            #
                          </th>
                          <th className="gs-left" scope="col">
                            {g.name === 'constructors' ? t.team : t.driver}
                          </th>
                          <th scope="col">{t.points}</th>
                          <th scope="col">{t.wins}</th>
                          {podiums ? <th scope="col">{t.podiums}</th> : null}
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((row, idx) => {
                          const color = row.season_team?.livery?.primary;
                          // a posição na tabela inteira, não na página
                          const at = offset + idx;
                          const gap = !!limit && at === limit && at === rows.length - 1;
                          return (
                            <Fragment key={row.participant.id}>
                              {gap ? <GapRow label={texts.standingsGap} columns={podiums ? 5 : 4} /> : null}
                              <tr
                                className={
                                  highlightTeamId === row.participant.id ? 'gs-highlight' : undefined
                                }
                              >
                                <td
                                  className="gs-left gs-rank"
                                  data-zone={color ? '' : undefined}
                                  style={color ? zoneStyle(color) : undefined}
                                >
                                  {row.rank}
                                </td>
                                <td className="gs-left">
                                  <div className="gs-line">
                                    <Crest
                                      src={row.photo?.url ?? row.participant.logo}
                                      name={row.participant.name}
                                      size="sm"
                                    />
                                    <span className="gs-truncate">{row.participant.name}</span>
                                    {g.name !== 'constructors' && row.season_team ? (
                                      <span className="gs-truncate gs-muted gs-small">
                                        {row.season_team.name}
                                      </span>
                                    ) : null}
                                  </div>
                                </td>
                                <td className="gs-strong">{row.points}</td>
                                <td>{row.won}</td>
                                {podiums ? <td>{row.podiums ?? '–'}</td> : null}
                              </tr>
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })
          }
        </TvPaged>
      )}
    </WidgetFrame>
  );
}
