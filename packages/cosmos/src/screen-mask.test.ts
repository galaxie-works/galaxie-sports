import { describe, expect, it } from 'vitest';

import { MASK_DOCUMENT, MASK_EMAIL, MASK_PHONE, maskPersonalData } from './screen-mask.js';

describe('máscara de dado pessoal na tela (#2064)', () => {
  it('troca e-mail, telefone e documento', () => {
    expect(maskPersonalData('Contato: ana.silva+fc@clube.com.br, ok')).toBe(`Contato: ${MASK_EMAIL}, ok`);
    for (const phone of [
      '+55 11 98765-4321',
      '+1 (212) 555-0100',
      '+5491123456789',
      '(11) 98765-4321',
      '(212) 555-0100',
      '11 98765-4321',
      '11 98765 4321',
      '11 3333-4444',
      '+55 (11) 98765-4321',
      '+55 11 3333-4444',
      '212-555-0100',
    ])
      expect(maskPersonalData(`tel ${phone} fim`), phone).toBe(`tel ${MASK_PHONE} fim`);
    expect(maskPersonalData('joão.silva@clube.com.br')).toBe(MASK_EMAIL);
    expect(maskPersonalData('CPF 123.456.789-09')).toBe(`CPF ${MASK_DOCUMENT}`);
    expect(maskPersonalData('CNPJ 12.345.678/0001-90')).toBe(`CNPJ ${MASK_DOCUMENT}`);
  });

  it('não mexe no que o painel mostra e o assistente precisa: placar, data, hora, contagem, id e versão', () => {
    const screen = [
      'Palmeiras 2-1 Santos',
      '2026-12-06 02:55',
      '06/12/2026 às 14:30',
      '1.204 existem',
      '12.345.678 torcedores',
      'Plano Fan US$ 7.500/mês',
      'id 01a24695-9321-731c-866e-c0b887c1f96f',
      'versão 0.9.108',
      "23' Gol (Estêvão). 1-0",
      '45+2',
      'R$ 1.234.567,89',
      // linha de classificação: saldo com + e as colunas seguintes (o squeeze troca a tabulação por espaço)
      'Flamengo +5 12 3 1 2024',
      'Saldo +12 38 20 10 8',
      '+10 000 000 torcedores',
      'crescimento +12.345.678',
      'Jogos (38) 2025-2026',
      'Partidas (12) 2024 2025',
      'Requisições (120) 1500 2300',
    ].join('\n');
    expect(maskPersonalData(screen)).toBe(screen);
  });

  it('telefone seguido de outro número da tela: só o telefone sai (Codex, #2245)', () => {
    expect(maskPersonalData('Telefone +5491123456789\n2026')).toBe(`Telefone ${MASK_PHONE}\n2026`);
    expect(maskPersonalData('Telefone +5491123456789 12 pedidos')).toBe(`Telefone ${MASK_PHONE} 12 pedidos`);
    expect(maskPersonalData('+55 11 98765-4321 12 pedidos')).toBe(`${MASK_PHONE} 12 pedidos`);
  });

  it('é idempotente', () => {
    const once = maskPersonalData('a@b.co e +55 11 98765-4321');
    expect(maskPersonalData(once)).toBe(once);
  });
});
