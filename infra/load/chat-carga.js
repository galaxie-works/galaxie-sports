// Teste de carga do chat ao vivo (#980). Roteiro e como rodar: docs/runbooks/chat-carga.md.
//
// Leitores: leem a sala (GET) e ficam no SSE da sala, medindo a entrega de ponta a ponta (created_at da mensagem até o
// evento chat.batch chegar). Escritores: mandam uma mensagem a cada modo lento (10 s, com folga), cada um com o próprio
// token de torcedor. Só com tenant de teste e fora do horário de jogos.
//
// O k6 puro não lê SSE: o binário precisa da extensão xk6-sse (xk6 build --with github.com/phymbert/xk6-sse).
/* global __ENV */
import http from 'k6/http';
import sse from 'k6/x/sse';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';

const BASE = __ENV.API_URL || 'http://localhost:8080';
const KEY = __ENV.GALAXIE_KEY; // chave secreta do tenant de TESTE
const FIXTURE = __ENV.FIXTURE_ID; // jogo da sala (o chat precisa estar aberto)
const READERS = Number(__ENV.READERS || 100000);
const WRITERS = Number(__ENV.WRITERS || 2000);
const SLOW_MODE_S = Number(__ENV.SLOW_MODE_S || 10);
const RAMP = __ENV.RAMP || '10m';
const HOLD = __ENV.HOLD || '20m';
const GUIDELINES_VERSION = Number(__ENV.GUIDELINES_VERSION || 1);
// quanto cada leitor fica no SSE antes de reconectar
const STREAM_MINUTES = Number(__ENV.STREAM_MINUTES || 5);

if (!KEY || !FIXTURE) throw new Error('GALAXIE_KEY e FIXTURE_ID são obrigatórios (tenant de teste)');

const keyHeaders = { 'x-galaxie-key': KEY, 'content-type': 'application/json' };

/** Da gravação da mensagem até o evento chegar ao leitor, em ms (inclui o relógio das duas máquinas). */
const delivery = new Trend('chat_delivery_ms', true);
const batches = new Counter('chat_batches');
const resets = new Counter('chat_resets');
const sent = new Counter('chat_sent');
const refused = new Counter('chat_refused');

export const options = {
  scenarios: {
    readers: {
      executor: 'ramping-vus',
      exec: 'reader',
      startVUs: 0,
      stages: [
        { duration: RAMP, target: READERS },
        { duration: HOLD, target: READERS },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
    writers: {
      executor: 'constant-vus',
      exec: 'writer',
      vus: WRITERS,
      startTime: RAMP,
      duration: HOLD,
    },
  },
  thresholds: {
    // critério de aceite do #980
    chat_delivery_ms: ['p(95)<3000'],
    'http_req_failed{scenario:writers}': ['rate<0.02'],
    checks: ['rate>0.98'],
  },
};

/** Modo lento de 10 s na sala de teste; o prefixo dos Perfis desta rodada. */
export function setup() {
  const cfg = http.put(`${BASE}/v1/chat/config`, JSON.stringify({ slowModeSeconds: SLOW_MODE_S }), {
    headers: keyHeaders,
  });
  check(cfg, { 'modo lento configurado': (r) => r.status === 200 });
  return { run: Date.now().toString(36) };
}

// token do escritor (estado do VU, vale entre as iterações): o token do torcedor dura 15 min e a rodada é mais longa
let fanToken = null;
let fanTokenUntil = 0;

/** Um Perfil adulto por escritor (o id do VU é único na rodada), com as Diretrizes aceitas; renova antes de vencer. */
function writerToken(run) {
  if (fanToken && Date.now() < fanTokenUntil) return fanToken;
  const id = `carga_${run}_${exec.vu.idInTest}`;
  const res = http.post(
    `${BASE}/v1/fans/tokens`,
    JSON.stringify({
      externalAccountId: id,
      externalProfileId: id,
      nickname: `Carga${exec.vu.idInTest}`,
      ageBand: '18plus',
      country: 'br',
      ageAssurance: { method: 'estimated', at: new Date().toISOString().slice(0, 10) },
      locale: 'pt-BR',
    }),
    { headers: keyHeaders, tags: { name: 'token' } },
  );
  if (!check(res, { 'token do escritor': (r) => r.status === 201 })) return null;
  const first = fanToken === null;
  fanToken = res.json('data.token');
  // renova 2 min antes do fim
  fanTokenUntil = Date.now() + (Number(res.json('data.expires_in')) || 900) * 1000 - 120_000;
  if (first)
    http.post(`${BASE}/v1/chat/guidelines/accept`, JSON.stringify({ version: GUIDELINES_VERSION }), {
      headers: { authorization: `Bearer ${fanToken}`, 'content-type': 'application/json' },
      tags: { name: 'guidelines' },
    });
  return fanToken;
}

/** Leitor: lê a sala e fica no SSE por STREAM_MINUTES; ao cair, a iteração seguinte reconecta (como o widget). */
export function reader() {
  const room = http.get(`${BASE}/v1/chat/rooms/${FIXTURE}`, { headers: keyHeaders, tags: { name: 'room' } });
  check(room, { 'sala lida': (r) => r.status === 200 });
  const res = sse.open(
    `${BASE}/v1/chat/rooms/${FIXTURE}/stream`,
    { method: 'GET', headers: { 'x-galaxie-key': KEY }, tags: { name: 'stream' } },
    (client) => {
      const until = Date.now() + STREAM_MINUTES * 60_000;
      client.on('event', (event) => {
        if (event.name === 'chat.reset') resets.add(1);
        if (event.name !== 'chat.batch') return;
        batches.add(1);
        const now = Date.now();
        for (const m of JSON.parse(event.data).messages || []) {
          const at = Date.parse(m.created_at);
          if (!Number.isNaN(at)) delivery.add(now - at);
        }
        if (now > until) client.close();
      });
      client.on('error', () => client.close());
    },
  );
  check(res, { 'SSE abriu': (r) => r && r.status === 200 });
  sleep(1 + Math.random() * 4); // reconexão espaçada, como o widget
}

/** Escritor: uma mensagem por modo lento, com folga e sem sincronizar com os outros. */
export function writer(data) {
  const token = writerToken(data.run);
  if (!token) return void sleep(SLOW_MODE_S);
  sleep(Math.random() * SLOW_MODE_S);
  const res = http.post(
    `${BASE}/v1/chat/rooms/${FIXTURE}/messages`,
    JSON.stringify({ body: `carga ${exec.vu.idInTest}-${exec.vu.iterationInScenario} ${Date.now()}` }),
    {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      tags: { name: 'send' },
      // 429 (modo lento, anti-flood) e 409 (sala fechada, pico) são regra: o http_req_failed conta só o resto
      responseCallback: http.expectedStatuses(201, 409, 429),
    },
  );
  if (res.status === 201) sent.add(1);
  else refused.add(1, { status: String(res.status) });
  check(res, { 'envio sem erro do servidor': (r) => r.status < 500 });
  sleep(SLOW_MODE_S + 1);
}
