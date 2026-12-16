import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeFeed, event, eventContext, eventStateLog, sport, type Database } from '@galaxie/db';
import { readEventContext } from '../src/context/store.js';
import { computeAiMetrics } from '../src/evaluation/metrics.js';
import { languageOf, type AgentLanguage } from '../src/guardrails/index.js';
import { onEventFinished, runRecapAgent } from '../src/recap/run.js';
import { FakeLlmClient } from '../src/testing/fake-llm.js';
import { requestedLocales } from '../src/testing/samples.js';
import { detailFixture, disposableDb, idOf, ingest, seedCatalog } from './helpers.js';

const env = disposableDb();
let db: Database;
let eventId: string;
const NOW = new Date('2026-10-12T00:00:00Z');

const GOOD: Record<AgentLanguage, string[]> = {
  pt: [
    'O Palmeiras venceu o Corinthians por 4 a 1 pela Rodada 30.',
    "Atacante A marcou duas vezes, aos 12' e aos 90+4', e Meia A converteu um pênalti aos 77'; Zagueiro B fez contra aos 45+2'.",
    "Reserva B descontou para o Corinthians aos 81'.",
  ],
  es: [
    'Palmeiras le ganó 4-1 a Corinthians en la Fecha 30.',
    'Atacante A marcó dos goles, a los 12 y en el 90+4, Meia A anotó de penal a los 77 y Zagueiro B convirtió en contra en el 45+2.',
    'Reserva B descontó a los 81.',
  ],
  en: [
    'Palmeiras beat Corinthians 4-1 on matchday 30.',
    "Atacante A scored twice, in the 12' and the 90+4', Meia A converted a penalty in the 77' and Zagueiro B scored an own goal in the 45+2'.",
    "Reserva B pulled one back for Corinthians in the 81'.",
  ],
};

function responder(texts: Record<AgentLanguage, string[]>) {
  return (req: { messages: { content: string }[] }) => ({
    texts: requestedLocales(req.messages[0]!.content).map((locale) => ({
      locale,
      sentences: texts[languageOf(locale)],
    })),
  });
}

beforeAll(async () => {
  db = await env.setup();
  await seedCatalog(db, [
    { slug: 'brasileirao-serie-a', name: 'Serie A', leagueId: 71, tier: 1, type: 'league', country: 'BR' },
  ]);
  await ingest(db, [detailFixture()], new Date('2026-10-11T22:25:00Z'));
  eventId = await idOf(db, 'event', 1492407);
}, 120_000);

afterAll(async () => {
  await env.teardown();
});

/** Relógio depois da espera e da janela de 24 h do erro do LLM (#2067): o próximo dia. */
const nextDay = () => new Date(Date.now() + 25 * 3_600_000);

describe('Agente Resumo (integração)', () => {
  it('encontra o jogo encerrado na janela e gera o resumo validado em 9 locales (8 mercados + inglês)', async () => {
    const plan = await runRecapAgent(db, { now: NOW, llm: null, plan: true });
    expect(plan.items).toEqual([expect.objectContaining({ eventId, action: 'planned', summary: '4-1' })]);

    const llm = new FakeLlmClient(responder(GOOD));
    const report = await runRecapAgent(db, { now: NOW, llm });
    expect(report.items[0]).toMatchObject({ action: 'generated', origins: { llm: 9, fallback: 0 } });
    const latest = await readEventContext(db, eventId, { kinds: ['recap'] });
    expect(latest).toHaveLength(9);
    const pt = latest.find((r) => r.locale === 'pt-BR')!;
    expect(pt.content.text).toBe(GOOD.pt.join(' '));
    expect(pt.content.data['final_score']).toEqual({ home: 4, away: 1 });
    expect(pt.sources.map((s) => s.ref)).toContain(`core.event_incident:${eventId}`);
    // estatísticas e timeline foram para os fatos do LLM
    const facts = llm.requests[0]!.messages[0]!.content;
    expect(facts).toContain('"possession_pct":58');
    expect(facts).toContain('"type":"own_goal"');
  });

  it.each([
    [
      'autor inventado',
      ["Fim de jogo: Palmeiras 4 x 1 Corinthians. Endrick marcou aos 12'."],
      'unknown_name',
    ],
    ['placar errado', ['O Palmeiras venceu o Corinthians por 3 a 1.'], 'wrong_result'],
    [
      'termo ofensivo',
      ['Fim de jogo: Palmeiras 4 x 1 Corinthians, um massacre humilhante sobre os gambás.'],
      'forbidden_rivalry',
    ],
    ['minuto inventado', ["Palmeiras 4 x 1 Corinthians, com gol de Atacante A aos 33'."], 'unknown_minute'],
  ])('%s: rejeita, tenta de novo e publica o resumo determinístico', async (_label, sentences, kind) => {
    const llm = new FakeLlmClient(responder({ pt: sentences, es: sentences, en: sentences }));
    const report = await onEventFinished(db, eventId, llm, { force: true, locales: ['pt-BR'] });
    expect(llm.calls).toBe(2);
    expect(report.items[0]).toMatchObject({ action: 'generated', origins: { llm: 0, fallback: 1 } });
    const [pt] = await readEventContext(db, eventId, { kinds: ['recap'], locales: ['pt-BR'] });
    expect(pt!.model).toBe('template:recap-timeline@v1');
    expect(pt!.content.text).toBe(
      "Fim de jogo: Palmeiras 4 x 1 Corinthians. Gols do Palmeiras: Atacante A (12' e 90+4'), Zagueiro B (contra, 45+2') e Meia A (pênalti, 77'). " +
        "Gol do Corinthians: Reserva B (81'). Pênalti perdido: Atacante B (Corinthians, 58').",
    );
    expect(pt!.content.rejected.flatMap((r) => r.violations.map((v) => v.kind))).toContain(kind);
  });

  it('métricas de qualidade e custo (painel)', async () => {
    // FT registrado na ingestão (out/2026); o resumo foi gerado só agora: fora da meta de 10 min
    const [ft] = await db.select().from(eventStateLog).where(eq(eventStateLog.eventId, eventId));
    expect(ft).toMatchObject({ toStatus: 'finished' });
    // jogo de outro esporte na mesma competição tier 1: não entra na cobertura de cenário/resumo
    const [football] = await db.select().from(event).where(eq(event.id, eventId));
    await db
      .insert(sport)
      .values({ slug: 'basketball', name: { 'pt-BR': 'Basquete' } })
      .onConflictDoNothing();
    const [other] = await db
      .insert(event)
      .values({
        sport: 'basketball',
        competitionId: football!.competitionId,
        startsAt: football!.startsAt,
        endsAtExpected: football!.endsAtExpected,
        status: 'finished',
      })
      .returning({ id: event.id });
    await db.insert(eventStateLog).values({
      eventId: other!.id,
      fromStatus: 'live',
      toStatus: 'finished',
      reason: 'provider',
      occurredAt: football!.startsAt,
    });
    const m = await computeAiMetrics(db, {
      from: new Date('2026-10-01T00:00:00Z'),
      to: new Date(Date.now() + 60_000),
    });
    expect(m.byKind.recap.texts).toBe(9 + 4);
    expect(m.byKind.recap.events).toBe(1);
    expect(m.byKind.recap.llmFirstPass).toMatchObject({ numerator: 9, denominator: 13 });
    expect(m.byKind.recap.fallback).toMatchObject({ numerator: 4, denominator: 13 });
    expect(m.byKind.recap.fallbackReasons).toEqual({ rejected: 4 });
    expect(Object.keys(m.byKind.recap.blockedViolations)).toEqual(
      expect.arrayContaining(['unknown_name', 'wrong_result', 'forbidden_rivalry', 'unknown_minute']),
    );
    expect(m.byKind.recap.fidelityValidator.value).toBe(1);
    expect(m.cost.llmCalls).toBe(1 + 4 * 2);
    expect(m.cost.costUsd).toBeCloseTo(0.002 * 9);
    expect(m.cost.costPerEventUsd).toBeCloseTo(0.018);
    expect(m.coverage.recapTier1Within10Min).toMatchObject({ numerator: 0, denominator: 1 });
    expect(m.coverage.scenarioTier1.denominator).toBe(1);
    expect(m.coverage.whereToWatchTier1ByT3h.denominator).toBe(2);
    expect(m.coverage.recapTier1Within10Min.medianMinutes).toBeGreaterThan(10);
    expect(m.targets.find((t) => t.metric.startsWith('Resumo tier 1'))).toMatchObject({ ok: false });
    expect(m.targets.find((t) => t.metric.startsWith('Fidelidade do resumo'))).toMatchObject({ ok: true });
    const feed = await db.select().from(changeFeed).where(eq(changeFeed.entityId, eventId));
    expect(feed).toHaveLength(5);
    expect((await db.select().from(eventContext)).length).toBe(13);
  });

  it('texto determinístico por falha do LLM é regerado na rodada seguinte, sem --forcar', async () => {
    const down = new FakeLlmClient(() => new Error('openai: 400 Unsupported parameter'));
    await onEventFinished(db, eventId, down, { force: true, locales: ['pt-BR'] });
    const [fallback] = await readEventContext(db, eventId, { kinds: ['recap'], locales: ['pt-BR'] });
    expect(fallback!.content).toMatchObject({ origin: 'fallback' });
    expect(fallback!.content.run.errors.length).toBeGreaterThan(0);

    const up = new FakeLlmClient(responder(GOOD));
    const report = await onEventFinished(db, eventId, up, { locales: ['pt-BR'], wallClock: nextDay });
    expect(report.items[0]).toMatchObject({ action: 'generated', origins: { llm: 1, fallback: 0 } });
    // com o texto do LLM gravado e os fatos iguais, a rodada seguinte não chama o LLM
    const again = new FakeLlmClient(responder(GOOD));
    await onEventFinished(db, eventId, again, { locales: ['pt-BR'] });
    expect(again.calls).toBe(0);
  });

  it('insumo igual ao da última montagem: o jogo sai da fila sem consulta própria; mudou, só ele volta', async () => {
    const llm = new FakeLlmClient(responder(GOOD));
    // a primeira rodada monta os fatos (ou já acha o carimbo) e deixa o carimbo do insumo gravado
    await runRecapAgent(db, { now: NOW, llm });
    const idle = await runRecapAgent(db, { now: NOW, llm });
    expect(idle.unchanged).toBe(1);
    expect(idle.items).toEqual([]);
    // mudou o jogo (a correção do fornecedor atualiza a linha): volta à fila, monta os fatos e confere o hash
    await db.update(event).set({ updatedAt: new Date() }).where(eq(event.id, eventId));
    const changed = await runRecapAgent(db, { now: NOW, llm });
    expect(changed.unchanged ?? 0).toBe(0);
    expect(changed.items).toEqual([
      expect.objectContaining({
        eventId,
        action: 'skipped',
        reason: 'fatos inalterados desde a última geração',
      }),
    ]);
    // o carimbo novo foi gravado: a rodada seguinte descarta de novo
    expect((await runRecapAgent(db, { now: NOW, llm })).unchanged).toBe(1);
    // passada a validade do carimbo (títulos e regulamento não entram nele), o caminho inteiro roda de novo
    const later = new Date(NOW.getTime() + 7 * 3_600_000);
    expect((await runRecapAgent(db, { now: later, llm, eventId })).items).toHaveLength(1);
    // --forcar ignora o carimbo
    expect(
      (await runRecapAgent(db, { now: NOW, llm, force: true, locales: ['pt-BR'] })).unchanged,
    ).toBeUndefined();
    expect(llm.calls).toBe(1);
  });

  it('carimbo igual, mas o texto caiu no determinístico por falha do LLM: o jogo volta à fila e tenta o LLM', async () => {
    const locales = ['pt-BR'] as const;
    const up = new FakeLlmClient(responder(GOOD));
    await runRecapAgent(db, { now: NOW, llm: up, locales });
    expect((await runRecapAgent(db, { now: NOW, llm: up, locales })).unchanged).toBe(1);
    // --forcar com o LLM fora do ar grava o determinístico com fallbackReason llm_error (e não mexe no carimbo)
    const down = new FakeLlmClient(() => new Error('openai: 500'));
    await runRecapAgent(db, { now: NOW, llm: down, force: true, locales });
    const [fallback] = await readEventContext(db, eventId, { kinds: ['recap'], locales: ['pt-BR'] });
    expect(fallback!.content).toMatchObject({ origin: 'fallback', fallbackReason: 'llm_error' });
    // o insumo é o mesmo, mas o texto é para refazer (passada a espera, #2067): nada de descarte
    const retry = new FakeLlmClient(responder(GOOD));
    const report = await runRecapAgent(db, { now: NOW, llm: retry, locales, wallClock: nextDay });
    expect(report.unchanged ?? 0).toBe(0);
    expect(report.items).toEqual([expect.objectContaining({ eventId, action: 'generated' })]);
    expect(retry.calls).toBe(1);
    expect((await runRecapAgent(db, { now: NOW, llm: retry, locales })).unchanged).toBe(1);
  });

  it('carimbo igual, mas o texto é o determinístico por orçamento: o jogo volta aos itens para a regra do orçamento', async () => {
    const locales = ['pt-BR'] as const;
    const llm = new FakeLlmClient(responder(GOOD));
    await runRecapAgent(db, { now: NOW, llm, locales });
    expect((await runRecapAgent(db, { now: NOW, llm, locales })).unchanged).toBe(1);
    // linha mais nova do pt-BR: o determinístico que o orçamento recusou, no mesmo dia de orçamento do NOW
    const [latest] = await db
      .select()
      .from(eventContext)
      .where(eq(eventContext.eventId, eventId))
      .orderBy(desc(eventContext.createdAt))
      .limit(1);
    await db.insert(eventContext).values({
      ...latest!,
      locale: 'pt-BR',
      kind: 'recap',
      content: {
        ...(latest!.content as Record<string, unknown>),
        origin: 'fallback',
        fallbackReason: 'budget',
        generatedAt: NOW.toISOString(),
      },
      createdAt: new Date(Date.now() + 1_000),
    });
    const report = await runRecapAgent(db, { now: NOW, llm, locales });
    // o descarte não decide pelo orçamento: o caminho inteiro (latestFactsHashes) aplica a regra do dia e do saldo
    expect(report.unchanged ?? 0).toBe(0);
    expect(report.items).toEqual([expect.objectContaining({ eventId })]);
  });
});
