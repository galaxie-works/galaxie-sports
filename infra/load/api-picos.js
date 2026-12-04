// Teste de carga da API em pico de audiência (#85): jogo grande, final, Pan. Roteiro e como rodar:
// docs/runbooks/api-carga.md.
//
// Dois públicos ao mesmo tempo:
// - **live**: a taxa fixa de requisições em GET /v1/events/live (a lista de jogos ao vivo que todo widget lê), com
//   uma mistura de idioma, fuso e esporte para não medir só uma chave de cache.
// - **stream**: conexões no GET /v1/stream (SSE), cada uma pelo token curto (POST /v1/stream/token), medindo o tempo
//   até o `ready` e a entrega de cada mudança (occurred_at da mudança até o evento chegar).
//
// Só com tenant de teste e fora do horário de jogos. O k6 puro não lê SSE: o binário precisa da extensão xk6-sse
// (xk6 build --with github.com/phymbert/xk6-sse).
/* global __ENV */
import http from 'k6/http';
import sse from 'k6/x/sse';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE = __ENV.API_URL || 'http://localhost:8080';
const KEY = __ENV.GALAXIE_KEY; // chave secreta do tenant de TESTE
const RATE = Number(__ENV.RATE || 10000); // requisições por segundo no /v1/events/live
// conexões SSE simultâneas; acima de 100 por tenant (padrão da faixa) é preciso subir o teto: ver o runbook
const STREAMS = Number(__ENV.STREAMS || 1000);
const RAMP = __ENV.RAMP || '5m';
const HOLD = __ENV.HOLD || '15m';
const MAX_VUS = Number(__ENV.MAX_VUS || 4000); // teto de VUs da taxa fixa (cada VU segura uma requisição por vez)
const STREAM_MINUTES = Number(__ENV.STREAM_MINUTES || 5); // quanto cada conexão fica aberta antes de reconectar
const SPORTS = (__ENV.SPORTS || 'football,basketball').split(',').filter(Boolean);
const P95_MS = Number(__ENV.P95_MS || 150); // NFR: p95 com cache quente (docs/02-arquitetura.md)
const P99_MS = Number(__ENV.P99_MS || 1000); // SLO api-latencia (docs/14-slos-e-error-budget.md)

if (!KEY) throw new Error('GALAXIE_KEY é obrigatória (chave secreta do tenant de teste)');

const keyHeaders = { 'x-galaxie-key': KEY };

/** Da mudança gravada (occurred_at, relógio do Postgres) até o evento chegar à máquina de carga, em ms. */
const delivery = new Trend('stream_delivery_ms', true);
/** Da abertura do SSE até o evento `ready` (lease no Valkey, replay e assinatura). */
const readyMs = new Trend('stream_ready_ms', true);
const changes = new Counter('stream_changes');
const streamOpened = new Rate('stream_opened');
/** Recusa por teto: 429 (conexões do tenant, faixa core_data.sse_connections) ou 503 (conexões da cópia da API). */
const streamFull = new Counter('stream_full');
/** Resposta do live servida do cache da API (x-galaxie-cache: HIT ou STALE). */
const liveCacheHit = new Rate('live_cache_hit');

export const options = {
  scenarios: {
    live: {
      executor: 'ramping-arrival-rate',
      exec: 'live',
      startRate: 0,
      timeUnit: '1s',
      preAllocatedVUs: Math.min(MAX_VUS, Math.max(50, Math.ceil(RATE / 10))),
      maxVUs: MAX_VUS,
      stages: [
        { duration: RAMP, target: RATE },
        { duration: HOLD, target: RATE },
        { duration: '1m', target: 0 },
      ],
    },
    stream: {
      executor: 'ramping-vus',
      exec: 'stream',
      startVUs: 0,
      stages: [
        { duration: RAMP, target: STREAMS },
        { duration: HOLD, target: STREAMS },
        { duration: '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    'http_req_duration{name:live}': [`p(95)<${P95_MS}`, `p(99)<${P99_MS}`],
    'http_req_failed{name:live}': ['rate<0.01'],
    stream_opened: ['rate>0.98'],
    stream_ready_ms: ['p(95)<1000'],
    // o change feed fecha lotes por segundo: 3 s cobre o lote, a rede e o relógio das duas máquinas
    stream_delivery_ms: ['p(95)<3000'],
    // não dropped_iterations: falta de VU no gerador não é lentidão da API, mas o resumo mostra
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const LOCALES = ['pt-BR', 'en', 'es-AR'];
const ZONES = ['America/Sao_Paulo', 'UTC', 'Europe/London'];

/** Uma das variantes que os widgets pedem: idioma × fuso × (todos os esportes | um esporte). */
function liveUrl() {
  const locale = LOCALES[Math.floor(Math.random() * LOCALES.length)];
  const tz = ZONES[Math.floor(Math.random() * ZONES.length)];
  const sport = Math.random() < 0.5 ? '' : `&sport=${SPORTS[Math.floor(Math.random() * SPORTS.length)]}`;
  return `${BASE}/v1/events/live?locale=${encodeURIComponent(locale)}&tz=${encodeURIComponent(tz)}${sport}`;
}

export function live() {
  // corpo descartado (88 KB com 120 jogos): só o status e os headers interessam, e o gerador poupa CPU e memória
  const res = http.get(liveUrl(), { headers: keyHeaders, tags: { name: 'live' }, responseType: 'none' });
  check(res, { 'live 200': (r) => r.status === 200 });
  const cache = String(res.headers['X-Galaxie-Cache'] || '').toUpperCase();
  liveCacheHit.add(cache === 'HIT' || cache === 'STALE');
}

/** Token curto do SSE (5 min): como o backend do cliente faz para o navegador. */
function streamToken() {
  const res = http.post(`${BASE}/v1/stream/token`, null, {
    headers: keyHeaders,
    tags: { name: 'stream_token' },
  });
  if (!check(res, { 'token do stream': (r) => r.status === 201 })) return null;
  return res.json('data.token');
}

/** Conexão: abre o SSE, mede o `ready` e a entrega das mudanças; fecha em STREAM_MINUTES e reconecta. */
export function stream() {
  const token = streamToken();
  if (!token) {
    // token recusado também é abertura que falhou: sem isto, falhas do token sumiriam do stream_opened
    streamOpened.add(false);
    return void sleep(3);
  }
  const sports = encodeURIComponent(SPORTS.join(','));
  const started = Date.now();
  let ready = false;
  const res = sse.open(
    `${BASE}/v1/stream?token=${encodeURIComponent(token)}&sports=${sports}`,
    { method: 'GET', tags: { name: 'stream' } },
    (client) => {
      const until = started + STREAM_MINUTES * 60_000;
      client.on('event', (event) => {
        const now = Date.now();
        if (event.name === 'ready') {
          ready = true;
          readyMs.add(now - started);
        } else if (event.name && event.data) {
          try {
            const at = Date.parse(JSON.parse(event.data).occurred_at);
            if (!Number.isNaN(at)) {
              changes.add(1);
              delivery.add(now - at);
            }
          } catch {
            // evento sem JSON (não deveria): só não mede
          }
        }
        if (now > until) client.close();
      });
      client.on('error', () => client.close());
    },
  );
  const status = res ? res.status : 0;
  if (status === 429 || status === 503) streamFull.add(1, { status: String(status) });
  streamOpened.add(status === 200 && ready);
  // sem mudança nenhuma, o heartbeat (comentário a cada 15 s) também chega como evento e fecha a conexão no prazo
  sleep(status === 429 || status === 503 ? 3 + Math.random() * 3 : 1 + Math.random() * 4); // reconexão espaçada, como o widget
}
