import type { ChatStreamOptions } from './stream.js';

/** Inteiro positivo da variável, ou undefined (vazia, zero ou inválida: vale o padrão do stream). */
function positiveInt(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * Ajustes do stream do chat pelo ambiente (#1708). Sem a variável, fica o padrão de `stream.ts`:
 * - `CHAT_SSE_MAX_CONNECTIONS`: streams do chat por cópia da API, todos os clientes (padrão 5000);
 * - `CHAT_SSE_MAX_PER_PUBLISHABLE_IP`: streams por chave publicável e IP (padrão 20);
 * - `CHAT_SSE_MAX_BUFFER_BYTES`: fila de um cliente lento antes de derrubar (padrão 1 MiB);
 * - `CHAT_SSE_HEARTBEAT_MS`: intervalo do heartbeat (padrão 15 s).
 */
export function chatStreamOptionsFromEnv(env: NodeJS.ProcessEnv): ChatStreamOptions {
  const options: ChatStreamOptions = {};
  const maxConnections = positiveInt(env.CHAT_SSE_MAX_CONNECTIONS);
  if (maxConnections !== undefined) options.maxConnections = maxConnections;
  const maxPerPublishableIp = positiveInt(env.CHAT_SSE_MAX_PER_PUBLISHABLE_IP);
  if (maxPerPublishableIp !== undefined) options.maxPerPublishableIp = maxPerPublishableIp;
  const maxBufferBytes = positiveInt(env.CHAT_SSE_MAX_BUFFER_BYTES);
  if (maxBufferBytes !== undefined) options.maxBufferBytes = maxBufferBytes;
  const heartbeatMs = positiveInt(env.CHAT_SSE_HEARTBEAT_MS);
  if (heartbeatMs !== undefined) options.heartbeatMs = heartbeatMs;
  return options;
}
