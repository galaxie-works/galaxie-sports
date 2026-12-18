// App de exemplo dos 9 widgets nativos (#722, #728): menu à esquerda, widget à direita e a última ação embaixo.
// Sem chave, usa os dados de prévia do @galaxie/widgets (nada sai do aparelho). Com EXPO_PUBLIC_GALAXIE_KEY (chave
// publicável) e EXPO_PUBLIC_GALAXIE_ORIGIN (uma origem cadastrada nela), lê a API de verdade.
import { createPreviewFetch, PREVIEW_IDS } from '@galaxie/widgets/fixtures';
import {
  AiContext,
  Focusable,
  GalaxieNativeProvider,
  HeadToHead,
  LiveList,
  MatchCard,
  MatchStakes,
  RelatedVideos,
  StandingsTable,
  TeamSchedule,
  WhereToWatch,
} from '@galaxie/widgets-native';
import { StatusBar } from 'expo-status-bar';
import { useMemo, useState, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

const KEY = process.env.EXPO_PUBLIC_GALAXIE_KEY;
const ORIGIN = process.env.EXPO_PUBLIC_GALAXIE_ORIGIN;
const API = process.env.EXPO_PUBLIC_GALAXIE_API ?? 'https://api.galaxiesports.com';
/** Com chave, os ids vêm do ambiente (um jogo, um time e uma competição do tenant); sem chave, os da prévia. */
const IDS = {
  event: process.env.EXPO_PUBLIC_EVENT_ID ?? PREVIEW_IDS.liveEvent,
  finished: process.env.EXPO_PUBLIC_FINISHED_EVENT_ID ?? PREVIEW_IDS.finishedEvent,
  scheduled: process.env.EXPO_PUBLIC_SCHEDULED_EVENT_ID ?? PREVIEW_IDS.scheduledEvent,
  team: process.env.EXPO_PUBLIC_TEAM_ID ?? PREVIEW_IDS.team,
  competition: process.env.EXPO_PUBLIC_COMPETITION_ID ?? PREVIEW_IDS.competition,
};

type Entry = { key: string; label: string; render: (log: (text: string) => void) => ReactNode };

const WIDGETS: Entry[] = [
  {
    key: 'match',
    label: 'Placar',
    render: () => <MatchCard eventId={IDS.event} showCompetition showVenue />,
  },
  {
    key: 'live',
    label: 'Jogos do dia',
    render: (log) => <LiveList sport="football" showChannels onEventPress={(e) => log(`jogo ${e.id}`)} />,
  },
  { key: 'table', label: 'Tabela', render: () => <StandingsTable competitionId={IDS.competition} /> },
  {
    key: 'watch',
    label: 'Onde assistir',
    render: (log) => (
      <WhereToWatch
        eventId={IDS.event}
        market="BR"
        channelMap={{}}
        onChannelPress={(choice) => log(`canal ${choice.name} (${choice.group})`)}
      />
    ),
  },
  {
    key: 'h2h',
    label: 'Confronto direto',
    render: (log) => <HeadToHead eventId={IDS.scheduled} onEventPress={(e) => log(`confronto ${e.id}`)} />,
  },
  {
    key: 'schedule',
    label: 'Agenda do time',
    render: (log) => (
      <TeamSchedule
        teamId={IDS.team}
        showCalendar
        showStanding
        onEventPress={(e) => log(`agenda ${e.id}`)}
        onAddToCalendar={(e, ics) => log(`calendário ${e.id} (${ics.length} bytes de .ics)`)}
      />
    ),
  },
  {
    key: 'stakes',
    label: 'O que está em jogo',
    render: () => <MatchStakes eventId={IDS.scheduled} showDerbyIntensity />,
  },
  { key: 'ai', label: 'Contexto de IA', render: () => <AiContext eventId={IDS.scheduled} showGeneratedAt /> },
  {
    key: 'videos',
    label: 'Vídeos',
    render: (log) => (
      <RelatedVideos eventId={IDS.finished} onVideoPress={(v, t) => log(`vídeo ${v.title} → ${t.url}`)} />
    ),
  },
];

export default function App() {
  const [current, setCurrent] = useState(WIDGETS[0]!.key);
  const [lastAction, setLastAction] = useState('nenhuma ação ainda');
  const previewFetch = useMemo(() => (KEY ? undefined : createPreviewFetch()), []);
  const widget = WIDGETS.find((w) => w.key === current)!;
  return (
    <GalaxieNativeProvider
      baseUrl={KEY ? API : 'https://previa.galaxiesports.invalid'}
      publishableKey={KEY}
      origin={ORIGIN}
      fetch={previewFetch}
      preset={Platform.isTV ? 'tv' : 'phone'}
      locale="pt-BR"
    >
      <StatusBar hidden />
      <View style={styles.screen}>
        <ScrollView style={styles.menu} contentContainerStyle={styles.menuContent}>
          <Text style={styles.title}>{KEY ? 'Galaxie · API' : 'Galaxie · prévia'}</Text>
          {WIDGETS.map((w, i) => (
            <Focusable key={w.key} autoFocus={i === 0} label={w.label} onPress={() => setCurrent(w.key)}>
              <Text style={[styles.item, w.key === current && styles.itemOn]}>{w.label}</Text>
            </Focusable>
          ))}
        </ScrollView>
        <View style={styles.panel}>
          <ScrollView contentContainerStyle={styles.panelContent}>
            {/* a chave remonta o widget a cada troca, como uma tela nova */}
            <View key={widget.key}>{widget.render(setLastAction)}</View>
          </ScrollView>
          <Text style={styles.log}>Última ação: {lastAction}</Text>
        </View>
      </View>
    </GalaxieNativeProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, flexDirection: 'row', backgroundColor: '#0b0d12' },
  // fração da tela, não largura fixa: no Android TV a escala do aparelho varia (a 360 fixos o menu tomava 2/3 da tela
  // do emulador de 1080p e espremia o widget)
  menu: {
    flexBasis: '28%',
    flexGrow: 0,
    flexShrink: 0,
    minWidth: Platform.isTV ? 240 : 140,
    borderRightWidth: 1,
    borderRightColor: '#232838',
  },
  menuContent: { padding: 16, gap: 8 },
  title: { color: '#9aa3b5', fontSize: Platform.isTV ? 22 : 14, marginBottom: 8 },
  item: { color: '#e6e9f0', fontSize: Platform.isTV ? 26 : 16, padding: 8 },
  itemOn: { color: '#ffffff', fontWeight: '700' },
  panel: { flex: 1 },
  panelContent: { padding: Platform.isTV ? 48 : 16 },
  log: {
    color: '#9aa3b5',
    fontSize: Platform.isTV ? 20 : 12,
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: '#232838',
  },
});
