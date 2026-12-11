import { Fragment } from 'react';
import { ScrollView, View } from 'react-native';

import {
  STANDINGS_REFRESH_MS,
  raceStandingsGroups,
  standingsCells,
  standingsForm,
  standingsGroupTitle,
  standingsCut,
  standingsView,
  standingsZoneColor,
  standingsZoneLabel,
  standingsZoneTone,
  type GsCompetitionContext,
  type GsStandingRow,
  type GsStandings,
  type StandingsCell,
  type StandingsViewOptions,
} from '@galaxie/widgets/model';

import { Focusable } from '../focus.js';
import { useGalaxieNative } from '../provider.js';
import { useGalaxieQuery } from '../query.js';
import { Crest, EmptyState, ErrorState, LoadingState, Row, T, WidgetFrame } from '../ui.js';
import { CompetitionSituation, ResultBadge } from './shared.js';

/** As mesmas opções do `StandingsTable` do web (`WIDGET_OPTIONS.standings`), mais as ações do app. */
export interface StandingsTableProps extends StandingsViewOptions {
  /** UUID ou slug da competição. */
  competitionId: string;
  /** Ano da temporada; padrão: a atual. */
  season?: number | 'current' | undefined;
  /** UUID de um time para destacar a linha (o clube do app, por exemplo). */
  highlightTeamId?: string | undefined;
  /** Líder e próximos jogos decisivos embaixo da tabela (padrão: não). */
  showDecisive?: boolean | undefined;
  /** F1: campeonato de pilotos, de construtores ou os dois (padrão). */
  raceTable?: 'drivers' | 'constructors' | 'all' | undefined;
  /**
   * O app escolhe o que fazer quando a pessoa aperta um time (abrir a página do clube). Sem ela, as linhas não são
   * focáveis. Nome provisório até as ações do épico Base (#700).
   */
  onTeamPress?: ((row: GsStandingRow) => void) | undefined;
  /** Foco inicial do controle remoto na linha destacada ou, sem ela, na primeira (TV). */
  autoFocus?: boolean | undefined;
}

/**
 * Classificação da competição (um bloco por grupo), com a mesma zona em cor, as mesmas colunas e a mesma legenda do
 * web. Em tela estreita a tabela rola para o lado, com o # e o time fixos à esquerda.
 */
export function StandingsTable({
  competitionId,
  season,
  highlightTeamId,
  showDecisive = false,
  raceTable = 'all',
  onTeamPress,
  autoFocus = false,
  ...opts
}: StandingsTableProps) {
  const { texts, theme } = useGalaxieNative();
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
        <T tone="strong" testID="gs-title">
          {texts.standings}
        </T>
        {query.loading ? (
          <LoadingState lines={6} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const data = query.data;
  const header = (
    <Row>
      <T tone="strong" testID="gs-title" style={{ flex: 1 }}>
        {texts.standings}
      </T>
      <T tone="muted">{data.season.label}</T>
    </Row>
  );
  const focusId = highlightTeamId ?? null;

  if (data.sport === 'formula-1') {
    const t = texts.racing;
    const groups = raceStandingsGroups(data, raceTable, texts);
    // corte do limit com o piloto ou a equipe destacada depois das reticências, como no web (#2427)
    const raceCut = (rows: GsStandingRow[]) => standingsCut(rows, opts.limit, highlightTeamId);
    const raceRows = (rows: GsStandingRow[]) => raceCut(rows).rows;
    const raceTarget = focusTarget(
      groups.map((g) => raceRows(g.group.rows)),
      focusId,
    );
    return (
      <WidgetFrame kind="standings">
        {header}
        {groups.length === 0 ? (
          <EmptyState>{texts.emptyStandings}</EmptyState>
        ) : (
          groups.map(({ group: g, title, podiums }, i) => {
            const cells: StandingsCell[] = [
              { key: 'points', label: t.points, strong: true, value: (r) => String(r.points) },
              { key: 'won', label: t.wins, strong: false, value: (r) => String(r.won) },
              ...(podiums
                ? [
                    {
                      key: 'podiums',
                      label: t.podiums,
                      strong: false,
                      value: (r: GsStandingRow) => String(r.podiums ?? '–'),
                    },
                  ]
                : []),
            ];
            const { rows, gapBefore } = raceCut(g.rows);
            return (
              <View
                key={g.name ?? i}
                style={{ gap: theme.gap / 2 }}
                testID={`gs-race-standings-${g.name ?? ''}`}
              >
                <T tone="small">{title}</T>
                <Table
                  teamLabel={g.name === 'constructors' ? t.team : t.driver}
                  cells={cells}
                  rows={rows}
                  gapBefore={gapBefore}
                  gapLabel={texts.standingsGap}
                  leader={g.rows[0]}
                  highlightTeamId={highlightTeamId}
                  zoneColor={(r) => r.season_team?.livery?.primary ?? null}
                  zoneLabel={() => undefined}
                  crest={(r) => r.photo?.url ?? r.participant.logo}
                  name={(r) => r.participant.name}
                  sub={(r) => (g.name !== 'constructors' && r.season_team ? r.season_team.name : null)}
                  form={false}
                  onTeamPress={onTeamPress}
                  autoFocusId={autoFocus ? raceTarget : undefined}
                />
              </View>
            );
          })
        )}
      </WidgetFrame>
    );
  }

  const view = standingsView(data, { ...opts, highlightTeamId }, texts);
  const cells = standingsCells(view, texts);
  const target = focusTarget(
    view.groups.map((g) => view.shown(g.rows)),
    focusId,
  );
  const zone = (r: GsStandingRow) => (r.description?.trim() ? r.description : null);
  return (
    <WidgetFrame kind="standings">
      {header}
      {view.groups.length === 0 ? (
        <EmptyState>{texts.emptyStandings}</EmptyState>
      ) : (
        view.groups.map((group, i) => {
          const title = standingsGroupTitle(group, view.groups.length);
          const { rows, gapBefore } = view.cut(group.rows);
          return (
            <View key={group.name ?? i} style={{ gap: theme.gap / 2 }} testID="gs-group">
              {title ? <T tone="small">{title}</T> : null}
              <Table
                teamLabel={texts.columns.team}
                cells={cells}
                rows={rows}
                gapBefore={gapBefore}
                gapLabel={texts.standingsGap}
                leader={group.rows[0]}
                highlightTeamId={highlightTeamId}
                zoneColor={(r) => {
                  const z = zone(r);
                  return z ? standingsZoneColor(standingsZoneTone(z), opts.zoneColors) : null;
                }}
                zoneLabel={(r) => {
                  const z = zone(r);
                  return (z && standingsZoneLabel(z, texts.zones)) || undefined;
                }}
                crest={(r) => r.participant.logo}
                name={(r) => r.participant.short_name ?? r.participant.name}
                sub={() => null}
                form={view.cols.form ? texts.extra.form : false}
                onTeamPress={onTeamPress}
                autoFocusId={autoFocus ? target : undefined}
              />
            </View>
          );
        })
      )}
      {view.legend.length > 0 ? (
        <Row style={{ flexWrap: 'wrap' }}>
          {view.legend.map(([label, color]) => (
            <Row key={label} style={{ gap: 4 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
              <T tone="small">{label}</T>
            </Row>
          ))}
        </Row>
      ) : null}
      {showDecisive && context.data ? <CompetitionSituation context={context.data} /> : null}
    </WidgetFrame>
  );
}

/** Foco inicial: a linha destacada em qualquer grupo mostrado ou, sem ela, a primeira linha do primeiro grupo. */
function focusTarget(groups: GsStandingRow[][], highlight: string | null): string | undefined {
  if (highlight && groups.some((rows) => rows.some((r) => r.participant.id === highlight))) return highlight;
  return groups.find((rows) => rows.length)?.[0]?.participant.id;
}

function Table({
  teamLabel,
  cells,
  rows,
  gapBefore,
  gapLabel,
  leader,
  highlightTeamId,
  zoneColor,
  zoneLabel,
  crest,
  name,
  sub,
  form,
  onTeamPress,
  autoFocusId,
}: {
  teamLabel: string;
  cells: StandingsCell[];
  rows: GsStandingRow[];
  /** Índice da linha que vem depois das reticências (time destacado abaixo do corte), ou null. */
  gapBefore: number | null;
  gapLabel: string;
  leader: GsStandingRow | undefined;
  highlightTeamId: string | undefined;
  zoneColor: (row: GsStandingRow) => string | null;
  zoneLabel: (row: GsStandingRow) => string | undefined;
  crest: (row: GsStandingRow) => string | null | undefined;
  name: (row: GsStandingRow) => string;
  sub: (row: GsStandingRow) => string | null;
  /** Rótulo da coluna de forma recente, ou false sem ela. */
  form: string | false;
  onTeamPress: ((row: GsStandingRow) => void) | undefined;
  autoFocusId: string | undefined;
}) {
  const { theme } = useGalaxieNative();
  const num = theme.fontSize * 2.4;
  const rank = theme.fontSize * 2;
  const team = theme.fontSize * 9;
  const rowHeight = Math.round(theme.crest * 0.5 + theme.gap);
  const lineStyle = (highlight: boolean) => ({
    height: rowHeight,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    backgroundColor: highlight ? theme.colors.border : 'transparent',
  });
  // # e time fixos; as colunas de número rolam para o lado juntas, com a mesma altura de linha
  return (
    <View style={{ flexDirection: 'row' }}>
      <View>
        <View style={lineStyle(false)}>
          <T tone="small" style={{ width: rank }}>
            #
          </T>
          <T tone="small" style={{ width: team }}>
            {teamLabel}
          </T>
        </View>
        {rows.map((r, idx) => {
          const color = zoneColor(r);
          const label = zoneLabel(r);
          const highlight = !!highlightTeamId && r.participant.id === highlightTeamId;
          return (
            <Fragment key={r.participant.id}>
              {idx === gapBefore ? (
                <View
                  style={lineStyle(false)}
                  accessible
                  accessibilityLabel={gapLabel}
                  testID="gs-standing-gap"
                >
                  <T tone="muted" style={{ width: rank }}>
                    …
                  </T>
                </View>
              ) : null}
              <Focusable
                onPress={onTeamPress ? () => onTeamPress(r) : undefined}
                autoFocus={autoFocusId === r.participant.id}
                label={name(r)}
                testID={`gs-standing-${r.participant.id}`}
                style={lineStyle(highlight)}
              >
                <View
                  style={{
                    width: rank,
                    borderLeftWidth: color ? 3 : 0,
                    borderLeftColor: color ?? 'transparent',
                    paddingLeft: color ? 4 : 0,
                  }}
                  {...(label ? { accessibilityLabel: label } : {})}
                >
                  <T tone="strong">{r.rank}</T>
                </View>
                <Row style={{ width: team }}>
                  <Crest src={crest(r)} name={r.participant.name} size="sm" />
                  <View style={{ flex: 1 }}>
                    <T lines={1}>{name(r)}</T>
                    {sub(r) ? (
                      <T tone="small" lines={1}>
                        {sub(r)}
                      </T>
                    ) : null}
                  </View>
                </Row>
              </Focusable>
            </Fragment>
          );
        })}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View>
          <View style={lineStyle(false)}>
            {cells.map((c) => (
              <T key={c.key} tone="small" style={{ width: num, textAlign: 'center' }}>
                {c.label}
              </T>
            ))}
            {form ? (
              <T tone="small" style={{ paddingHorizontal: theme.gap / 2 }}>
                {form}
              </T>
            ) : null}
          </View>
          {rows.map((r, idx) => (
            <Fragment key={r.participant.id}>
              {idx === gapBefore ? <View style={lineStyle(false)} /> : null}
              <View
                style={lineStyle(!!highlightTeamId && r.participant.id === highlightTeamId)}
                testID="gs-standing-cells"
              >
                {cells.map((c) => (
                  <T
                    key={c.key}
                    tone={c.strong ? 'strong' : 'normal'}
                    style={{ width: num, textAlign: 'center' }}
                  >
                    {c.value(r, leader)}
                  </T>
                ))}
                {form ? (
                  <Row style={{ gap: 2, paddingHorizontal: theme.gap / 2 }}>
                    {standingsForm(r).map((res, i) => (
                      <ResultBadge key={i} result={res} />
                    ))}
                  </Row>
                ) : null}
              </View>
            </Fragment>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
