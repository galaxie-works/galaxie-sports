/**
 * Agente Resumo pós-jogo: `pnpm --filter @galaxie/ai-agents recap:run [--plan] [--evento <id>]`.
 * Rode a cada 2–5 min (ou no gatilho de FT) para cumprir "resumo ≤ 10 min após o FT" no tier 1.
 * Flags: --horas <n> (janela para trás, padrão 36) · --tier <n> · --locales · --forcar · --sem-llm · --limite <n>.
 */
import { parseArgs } from 'node:util';
import { closeDb } from '@galaxie/db';
import { recapInputMaxAgeMs } from '../recap/input-stamp.js';
import { runRecapAgent } from '../recap/run.js';
import {
  dbFromEnv,
  intFlag,
  llmOrNull,
  localesFlag,
  printAgentReport,
  priorityFor,
  budgetDayFor,
  runtimeEnv,
} from './common.js';
import { aiContentSports, moduleTiers } from '../common/tiers.js';
import { eventSport, runIndividualAgent } from '../context/individual-run.js';
import { isIndividualSport } from '../context/individual.js';
import { runLeagueAgent } from '../context/league-run.js';
import { isLeagueSport } from '../context/league.js';

const { values } = parseArgs({
  options: {
    plan: { type: 'boolean', default: false },
    evento: { type: 'string' },
    horas: { type: 'string' },
    tier: { type: 'string' },
    locales: { type: 'string' },
    forcar: { type: 'boolean', default: false },
    'sem-llm': { type: 'boolean', default: false },
    limite: { type: 'string' },
  },
  strict: true,
});

const db = dbFromEnv();
try {
  const llm = values.plan ? null : await llmOrNull(values['sem-llm'], db, 'context', 'context');
  const lookback = intFlag(values.horas, 'horas');
  const tier = intFlag(values.tier, 'tier');
  const limit = intFlag(values.limite, 'limite');
  const locales = localesFlag(values.locales);
  const env = await runtimeEnv(db);
  // --evento: só o agente do esporte do evento (F1 e MMA no individual, os de liga no league, o futebol no próprio)
  const evSport = values.evento ? await eventSport(db, values.evento) : null;
  const onlyIndividual = evSport !== null && isIndividualSport(evSport);
  const onlyLeague = evSport !== null && isLeagueSport(evSport);
  if (!onlyIndividual && !onlyLeague) {
    const report = await runRecapAgent(db, {
      llm,
      priorityOf: await priorityFor(db),
      budgetDay: await budgetDayFor(db),
      plan: values.plan,
      force: values.forcar,
      ...(values.evento ? { eventId: values.evento } : {}),
      ...(lookback !== undefined ? { lookbackHours: lookback } : {}),
      // tiers do módulo `ai-content` do painel (MODULES_FOOTBALL); --tier vale por cima
      tiers: moduleTiers(env, 'ai-content'),
      ...(tier !== undefined ? { maxTier: tier } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(locales ? { locales } : {}),
      // validade do carimbo do insumo (painel › IA, RECAP_INPUT_MAX_AGE_HOURS)
      inputMaxAgeMs: recapInputMaxAgeMs(env),
    });
    printAgentReport(report, values.plan);
  }
  // F1 e MMA (#1492): os esportes com o `ai-context` ligado no painel e gerador aqui
  const sports = aiContentSports(env);
  const individual = Object.fromEntries(Object.entries(sports).filter(([api]) => isIndividualSport(api)));
  if (values.evento ? onlyIndividual : Object.keys(individual).length) {
    const other = await runIndividualAgent(db, {
      kind: 'recap',
      sports: individual,
      ...(values.evento ? { eventId: values.evento } : {}),
      llm,
      priorityOf: await priorityFor(db),
      budgetDay: await budgetDayFor(db),
      plan: values.plan,
      force: values.forcar,
      ...(lookback !== undefined ? { hours: lookback } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(locales ? { locales } : {}),
    });
    printAgentReport(other, values.plan);
  }
  // esportes de liga (#1491): basquete, NBA, vôlei, handebol, hóquei, futebol americano, beisebol, rúgbi e AFL
  const league = Object.fromEntries(Object.entries(sports).filter(([api]) => isLeagueSport(api)));
  if (values.evento ? onlyLeague : Object.keys(league).length) {
    const leagues = await runLeagueAgent(db, {
      kind: 'recap',
      sports: league,
      ...(values.evento ? { eventId: values.evento } : {}),
      llm,
      priorityOf: await priorityFor(db),
      budgetDay: await budgetDayFor(db),
      plan: values.plan,
      force: values.forcar,
      ...(lookback !== undefined ? { hours: lookback } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(locales ? { locales } : {}),
    });
    printAgentReport(leagues, values.plan);
  }
  // na prévia: ligado no painel para um esporte ainda sem gerador
  const pending = Object.entries(sports).filter(([api]) => !isIndividualSport(api) && !isLeagueSport(api));
  if (values.plan && pending.length)
    console.log(
      `ai-content ligado sem gerador ainda: ${pending.map(([api, t]) => `${api} (tier ${t.join(', ')})`).join('; ')}`,
    );
} finally {
  await closeDb(db);
}
