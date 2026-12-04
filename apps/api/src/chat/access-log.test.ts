import { describe, expect, it } from 'vitest';
import { accessIp, ReactionAccessDedup } from './access-log.js';

describe('registro de acesso do chat (#975)', () => {
  it('IP como o inet aceita: IPv4 mapeado vira IPv4, zona do IPv6 sai, lixo fica de fora', () => {
    expect(accessIp('203.0.113.7')).toBe('203.0.113.7');
    expect(accessIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(accessIp('2001:db8::1')).toBe('2001:db8::1');
    expect(accessIp('fe80::1%eth0')).toBe('fe80::1');
    expect(accessIp('unknown')).toBeNull();
    expect(accessIp(undefined)).toBeNull();
  });

  it('reação: uma linha por chave a cada janela; falha devolve a vaga; cheio, sai a mais antiga', () => {
    const d = new ReactionAccessDedup(1_000, 2);
    expect(d.shouldRecord('a', 0)).toBe(true);
    expect(d.shouldRecord('a', 500)).toBe(false);
    expect(d.shouldRecord('a', 1_000)).toBe(true);
    d.forget('a');
    expect(d.shouldRecord('a', 1_100)).toBe(true);
    expect(d.shouldRecord('b', 1_200)).toBe(true);
    // cheio: entra c, sai a (a mais antiga)
    expect(d.shouldRecord('c', 1_300)).toBe(true);
    expect(d.shouldRecord('b', 1_400)).toBe(false);
    expect(d.shouldRecord('a', 1_400)).toBe(true);
  });
});
