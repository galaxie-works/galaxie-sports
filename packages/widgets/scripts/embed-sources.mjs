#!/usr/bin/env node
// Embute os fontes dos widgets em `src/registry/sources.generated.ts` para o `buildRegistryItem`.
//
// O registry shadcn entrega código-fonte, não um pacote. Para o arquivo que a operadora instala nunca
// ficar velho em relação ao pacote, ele sai destes mesmos arquivos a cada build/typecheck/test:
//   - src/core/model.ts + src/core/react.tsx  → `galaxie-core.tsx` (um arquivo só, autocontido);
//   - src/widgets/<widget>.tsx                 → corpo do widget, com os imports trocados por './galaxie-core'.
// O arquivo gerado fica fora do git (.gitignore) e é refeito só quando muda.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');

/** kind → arquivo e componente. */
const WIDGETS = {
  match_card: { file: 'src/widgets/match-card.tsx', component: 'MatchCard' },
  match_timeline: { file: 'src/widgets/match-timeline.tsx', component: 'MatchTimeline' },
  live_list: { file: 'src/widgets/live-list.tsx', component: 'LiveList' },
  score_ticker: { file: 'src/widgets/score-ticker.tsx', component: 'ScoreTicker' },
  standings: { file: 'src/widgets/standings-table.tsx', component: 'StandingsTable' },
  where_to_watch: { file: 'src/widgets/where-to-watch.tsx', component: 'WhereToWatch' },
  ai_context: { file: 'src/widgets/ai-context.tsx', component: 'AiContext' },
  match_stakes: { file: 'src/widgets/match-stakes.tsx', component: 'MatchStakes' },
  related_videos: { file: 'src/widgets/related-videos.tsx', component: 'RelatedVideos' },
  head_to_head: { file: 'src/widgets/head-to-head.tsx', component: 'HeadToHead' },
  team_schedule: { file: 'src/widgets/team-schedule.tsx', component: 'TeamSchedule' },
  team_card: { file: 'src/widgets/team-card.tsx', component: 'TeamCard' },
  race_result: { file: 'src/widgets/race-result.tsx', component: 'RaceResult' },
  race_weekend: { file: 'src/widgets/race-weekend.tsx', component: 'RaceWeekend' },
  season_calendar: { file: 'src/widgets/season-calendar.tsx', component: 'SeasonCalendar' },
  competition_fixtures: { file: 'src/widgets/competition-fixtures.tsx', component: 'CompetitionFixtures' },
  athlete_profile: { file: 'src/widgets/athlete-profile.tsx', component: 'AthleteProfile' },
  fight_card: { file: 'src/widgets/fight-card.tsx', component: 'FightCard' },
  equestrian_results: { file: 'src/widgets/equestrian-results.tsx', component: 'EquestrianResults' },
  equestrian_ranking: { file: 'src/widgets/equestrian-ranking.tsx', component: 'EquestrianRanking' },
  equestrian_calendar: { file: 'src/widgets/equestrian-calendar.tsx', component: 'EquestrianCalendar' },
  rider_profile: { file: 'src/widgets/rider-profile.tsx', component: 'RiderProfile' },
  horse_profile: { file: 'src/widgets/horse-profile.tsx', component: 'HorseProfile' },
  medal_table: { file: 'src/widgets/medal-table.tsx', component: 'MedalTable' },
  country_today: { file: 'src/widgets/country-today.tsx', component: 'CountryToday' },
  games_schedule: { file: 'src/widgets/games-schedule.tsx', component: 'GamesSchedule' },
  country_athletes: { file: 'src/widgets/country-athletes.tsx', component: 'CountryAthletes' },
  medal_history: { file: 'src/widgets/medal-history.tsx', component: 'MedalHistory' },
  sidelined: { file: 'src/widgets/sidelined.tsx', component: 'Sidelined' },
  champions_gallery: { file: 'src/widgets/champions-gallery.tsx', component: 'ChampionsGallery' },
  competition_leaders: { file: 'src/widgets/competition-leaders.tsx', component: 'CompetitionLeaders' },
  countdown: { file: 'src/widgets/countdown.tsx', component: 'Countdown' },
  team_squad: { file: 'src/widgets/team-squad.tsx', component: 'TeamSquad' },
  player_profile: { file: 'src/widgets/player-profile.tsx', component: 'PlayerProfile' },
  lineups: { file: 'src/widgets/lineups.tsx', component: 'Lineups' },
  match_prediction: { file: 'src/widgets/match-prediction.tsx', component: 'MatchPrediction' },
  match_odds: { file: 'src/widgets/match-odds.tsx', component: 'MatchOdds' },
  team_stats: { file: 'src/widgets/team-stats.tsx', component: 'TeamStats' },
  transfer_market: { file: 'src/widgets/transfer-market.tsx', component: 'TransferMarket' },
  bracket: { file: 'src/widgets/bracket.tsx', component: 'Bracket' },
  channel_guide: { file: 'src/widgets/channel-guide.tsx', component: 'ChannelGuide' },
  match_stats: { file: 'src/widgets/match-stats.tsx', component: 'MatchStats' },
  upcoming_derbies: { file: 'src/widgets/upcoming-derbies.tsx', component: 'UpcomingDerbies' },
  shop_the_game: { file: 'src/widgets/shop-the-game.tsx', component: 'ShopTheGame' },
  live_chat: { file: 'src/widgets/live-chat.tsx', component: 'LiveChat' },
  fan_achievements: { file: 'src/widgets/achievement-shelf.tsx', component: 'AchievementShelf' },
  fan_cards: { file: 'src/widgets/card-album.tsx', component: 'CardAlbum' },
  community_feed: { file: 'src/widgets/community-feed.tsx', component: 'CommunityFeed' },
  community_play: { file: 'src/widgets/community-play.tsx', component: 'CommunityPlay' },
  fan_campaigns: { file: 'src/widgets/campaign-board.tsx', component: 'CampaignBoard' },
};

const IMPORT_RE = /^import\s+(type\s+)?\{([^}]*)\}\s+from\s+'([^']+)';\n/gm;
const USE_CLIENT_RE = /^'use client';\n+/;

function fail(message) {
  console.error(`embed-sources: ${message}`);
  process.exit(1);
}

/** Separa os imports nomeados do resto do arquivo. Só aceita `import { … } from '…'`. */
function splitImports(source, file) {
  const imports = [];
  const body = source.replace(USE_CLIENT_RE, '').replace(IMPORT_RE, (_, typeOnly, names, from) => {
    const specifiers = names
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (typeOnly && !s.startsWith('type ') ? `type ${s}` : s));
    imports.push({ from, specifiers });
    return '';
  });
  if (/^import\s/m.test(body))
    fail(`${file}: use só imports nomeados de uma linha por origem (import { … } from '…').`);
  return { imports, body: body.trim() };
}

// ─── núcleo ──────────────────────────────────────────────────────────────────────────────────────

const model = splitImports(read('src/core/model.ts'), 'src/core/model.ts');
if (model.imports.length > 0)
  fail('src/core/model.ts não pode importar nada (vai embutido no galaxie-core).');

const react = splitImports(read('src/core/react.tsx'), 'src/core/react.tsx');
const reactSpecifiers = [];
for (const imp of react.imports) {
  if (imp.from === 'react') reactSpecifiers.push(...imp.specifiers);
  else if (imp.from !== './model.js') fail(`src/core/react.tsx: import inesperado de '${imp.from}'.`);
}

const coreBody = `${model.body}\n\n${react.body}\n`;
const coreVersion = createHash('sha256').update(coreBody).digest('hex').slice(0, 10);
const coreFile = [
  "'use client';",
  '',
  `// Galaxie Sports widgets · núcleo ${coreVersion}`,
  '// Instalado pelo registry shadcn do Galaxie Sports Builder. Compartilhado por todos os widgets Galaxie:',
  '// atualize reinstalando um widget (npx shadcn add …) em vez de editar à mão.',
  '',
  `import { ${reactSpecifiers.join(', ')} } from 'react';`,
  '',
  coreBody,
].join('\n');

// ─── widgets ─────────────────────────────────────────────────────────────────────────────────────

const widgets = {};
for (const [kind, { file, component }] of Object.entries(WIDGETS)) {
  const { imports, body } = splitImports(read(file), file);
  const core = [];
  const reactImports = [];
  for (const imp of imports) {
    if (imp.from === '../core/model.js' || imp.from === '../core/react.js') core.push(...imp.specifiers);
    else if (imp.from === 'react') reactImports.push(...imp.specifiers);
    else fail(`${file}: widgets só importam de 'react' e de ../core (import de '${imp.from}').`);
  }
  if (!body.includes(`export function ${component}(`)) fail(`${file}: não exporta a função ${component}.`);
  if (!body.includes(`export interface ${component}Props`)) fail(`${file}: não exporta ${component}Props.`);
  widgets[kind] = { file, component, propsType: `${component}Props`, coreImports: core, reactImports, body };
}

// ─── saída ───────────────────────────────────────────────────────────────────────────────────────

const out = `// Gerado por scripts/embed-sources.mjs a partir de src/core e src/widgets. Não edite à mão.
import type { WidgetKind } from '../core/model.js';

export interface EmbeddedWidget {
  /** Arquivo de origem no pacote. */
  file: string;
  component: string;
  propsType: string;
  coreImports: readonly string[];
  reactImports: readonly string[];
  body: string;
}

export const CORE_VERSION = ${JSON.stringify(coreVersion)};

export const CORE_FILE = ${JSON.stringify(coreFile)};

export const WIDGET_FILES: Record<WidgetKind, EmbeddedWidget> = ${JSON.stringify(widgets, null, 2)};
`;

const target = new URL('src/registry/sources.generated.ts', root);
if (!existsSync(target) || readFileSync(target, 'utf8') !== out) {
  writeFileSync(target, out);
  console.log(`embed-sources: src/registry/sources.generated.ts atualizado (núcleo ${coreVersion}).`);
}
