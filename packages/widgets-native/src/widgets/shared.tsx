// Peças usadas por mais de um widget nativo: etiqueta, V/E/D, título de bloco, situação do campeonato e o botão de
// calendário. Ficam aqui, e não em ui.tsx, porque dependem de textos e regras de widget, não só do tema.

import { View } from 'react-native';

import { eventIcs, sidesOf, type GsCompetitionContext, type GsEvent } from '@galaxie/widgets/model';

import { Focusable } from '../focus.js';
import { useGalaxieNative } from '../provider.js';
import { Crest, Row, T, useFormatters } from '../ui.js';

/** Etiqueta de borda arredondada (clássico, tags da torcida, canal sem logo). */
export function Tag({ children }: { children: string }) {
  const { theme } = useGalaxieNative();
  return (
    <View
      style={{
        paddingHorizontal: theme.gap / 2,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
    >
      <T tone="small">{children}</T>
    </View>
  );
}

/** Cores de V e D com texto branco em contraste AA, as mesmas do web (`--gs-win`, `--gs-loss`, #2190). */
export const RESULT_COLORS = { W: '#15803d', L: '#c62828' } as const;

/** Selo de resultado (V, E ou D no idioma), com a cor do web. */
export function ResultBadge({ result }: { result: 'W' | 'D' | 'L' }) {
  const { texts, theme } = useGalaxieNative();
  return (
    <View
      testID={`gs-result-${result}`}
      style={{
        minWidth: theme.fontSize * 1.3,
        borderRadius: 3,
        alignItems: 'center',
        backgroundColor: result === 'D' ? theme.colors.mutedForeground : RESULT_COLORS[result],
      }}
    >
      {/* empate: a cor do fundo sobre o muted, como no web; vitória e derrota: branco */}
      <T
        tone="small"
        style={{ color: result === 'D' ? theme.colors.background : '#ffffff', fontWeight: '700' }}
      >
        {texts.schedule.result[result]}
      </T>
    </View>
  );
}

/** Título do bloco dentro do widget ("Próximos jogos", "Últimos confrontos"). */
export function GroupTitle({ children }: { children: string }) {
  return (
    <T tone="small" style={{ fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>
      {children}
    </T>
  );
}

/** Líder de cada grupo e os próximos jogos decisivos (o mesmo do web). */
export function CompetitionSituation({ context, max = 3 }: { context: GsCompetitionContext; max?: number }) {
  const { texts, theme } = useGalaxieNative();
  const fmt = useFormatters();
  const leaders = context.groups.flatMap((g) => (g.leader ? [{ name: g.name, leader: g.leader }] : []));
  const games = (context.decisive_events ?? []).slice(0, max);
  if (!leaders.length && !games.length) return null;
  return (
    <View style={{ gap: theme.gap / 2 }} testID="gs-decisive">
      {leaders.map((g, i) => (
        <Row key={g.name ?? i}>
          <T tone="small">
            {leaders.length > 1 && g.name ? `${texts.extra.leader} · ${g.name}` : texts.extra.leader}
          </T>
          <Crest src={g.leader.participant.logo} name={g.leader.participant.name} size="xs" />
          <T tone="small" lines={1}>
            {g.leader.participant.short_name ?? g.leader.participant.name}
          </T>
        </Row>
      ))}
      {games.length ? (
        <>
          <T tone="small">{texts.extra.decisive}</T>
          {games.map((e) => {
            const { home, away } = sidesOf(e);
            return (
              <Row key={e.id}>
                <T tone="small">{fmt.dayMonth(e.starts_at)}</T>
                <T tone="small" lines={1}>
                  {`${home?.short_name ?? home?.name ?? '?'} ${texts.versus} ${away?.short_name ?? away?.name ?? '?'}`}
                </T>
              </Row>
            );
          })}
        </>
      ) : null}
    </View>
  );
}

/**
 * "Adicionar ao calendário" de um jogo marcado. No app não há download de arquivo: o widget entrega o evento e o
 * .ics pronto (o mesmo texto do web) para o app abrir o calendário do aparelho.
 */
export function CalendarButton({
  event,
  onAddToCalendar,
}: {
  event: GsEvent;
  onAddToCalendar: (event: GsEvent, ics: string) => void;
}) {
  const { texts, theme } = useGalaxieNative();
  if (event.status !== 'scheduled') return null;
  return (
    <Focusable
      onPress={() => onAddToCalendar(event, eventIcs(event, { versus: texts.versus }))}
      label={texts.extra.addToCalendar}
    >
      <View
        testID="gs-calendar"
        style={{
          paddingHorizontal: theme.gap / 2,
          borderRadius: theme.radius,
          borderWidth: 1,
          borderColor: theme.colors.border,
        }}
      >
        <T tone="small">{texts.extra.calendarShort}</T>
      </View>
    </Focusable>
  );
}
