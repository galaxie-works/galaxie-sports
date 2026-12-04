import { describe, expect, it } from 'vitest';
import { chatStreamOptionsFromEnv } from './stream-env.js';

describe('ajustes do stream do chat pelo ambiente (#1708)', () => {
  it('sem variável, fica o padrão do stream', () => {
    expect(chatStreamOptionsFromEnv({})).toEqual({});
  });

  it('lê o teto por cópia e os outros ajustes', () => {
    expect(
      chatStreamOptionsFromEnv({
        CHAT_SSE_MAX_CONNECTIONS: '12000',
        CHAT_SSE_MAX_PER_PUBLISHABLE_IP: ' 40 ',
        CHAT_SSE_MAX_BUFFER_BYTES: '2097152',
        CHAT_SSE_HEARTBEAT_MS: '20000',
      }),
    ).toEqual({
      maxConnections: 12000,
      maxPerPublishableIp: 40,
      maxBufferBytes: 2097152,
      heartbeatMs: 20000,
    });
  });

  it('valor vazio, zero, negativo ou quebrado não derruba o teto: vale o padrão', () => {
    for (const raw of ['', '0', '-5', '1.5', 'muito', 'NaN']) {
      expect(chatStreamOptionsFromEnv({ CHAT_SSE_MAX_CONNECTIONS: raw })).toEqual({});
    }
  });
});
