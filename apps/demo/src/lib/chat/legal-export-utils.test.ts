import { describe, expect, it } from 'vitest';

import {
  cleanLegalExport,
  csvField,
  legalExportCsv,
  legalExportFilename,
  mergeLegalExportRows,
} from './legal-export-utils';

const TODAY = '2026-12-03';
const OK = {
  caseRef: ' 0001234-56.2026.8.26.0100 ',
  authority: '1ª Vara Criminal',
  from: '2026-11-01',
  to: '2026-11-30',
};

describe('cleanLegalExport (#975)', () => {
  it('aceita o pedido completo e apara os campos', () => {
    const r = cleanLegalExport({ ...OK, note: '  ' }, TODAY);
    expect(r).toEqual({
      ok: true,
      value: {
        caseRef: '0001234-56.2026.8.26.0100',
        authority: '1ª Vara Criminal',
        from: '2026-11-01',
        to: '2026-11-30',
        note: null,
      },
    });
  });

  it('aponta cada campo errado', () => {
    const r = cleanLegalExport(
      {
        caseRef: '',
        authority: 'x'.repeat(201),
        from: '2026-11-30',
        to: '2026-11-01',
        note: 'n'.repeat(1001),
      },
      TODAY,
    );
    expect(r).toEqual({ ok: false, issues: ['caseRef', 'authority', 'period', 'note'] });
  });

  it.each([
    ['fim no futuro', { from: '2026-11-01', to: '2026-12-04' }],
    ['data inválida', { from: '2026-02-30x', to: '2026-11-01' }],
    ['sem data', { from: '', to: '2026-11-01' }],
  ])('período recusado: %s', (_, p) => {
    expect(cleanLegalExport({ ...OK, ...p }, TODAY)).toEqual({ ok: false, issues: ['period'] });
  });

  it('um dia só (de = até = hoje) vale', () => {
    expect(cleanLegalExport({ ...OK, from: TODAY, to: TODAY }, TODAY).ok).toBe(true);
  });
});

describe('csvField', () => {
  it.each([
    [null, ''],
    ['oi', 'oi'],
    ['a,b', '"a,b"'],
    ['diz "oi"', '"diz ""oi"""'],
    ['linha\nnova', '"linha\nnova"'],
    ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
    ['+1', "'+1"],
    ['-1', "'-1"],
    ['@soma', "'@soma"],
    [' =1+1', "' =1+1"],
    ['＝SOMA(A1)', "'＝SOMA(A1)"],
    ['\tx', "'\tx"],
    ['olá -1', 'olá -1'],
  ])('%j vira %j', (v, out) => {
    expect(csvField(v)).toBe(out);
  });
});

describe('mergeLegalExportRows', () => {
  const access = [
    {
      kind: 'message' as const,
      at: '2026-11-02T10:00:00.000Z',
      ip: '203.0.113.7',
      userAgent: 'UA',
      eventId: 'e1',
      messageId: 'm2',
    },
    {
      kind: 'reaction' as const,
      at: '2026-11-02T09:00:00.000Z',
      ip: '203.0.113.8',
      userAgent: null,
      eventId: 'e1',
      messageId: 'm9',
    },
  ];
  const messages = [
    {
      id: 'm1',
      at: '2026-11-01T08:00:00.000Z',
      body: 'antes do registro',
      visibility: 'public',
      eventId: 'e0',
    },
    { id: 'm2', at: '2026-11-02T10:00:00.000Z', body: 'com acesso', visibility: 'public', eventId: 'e1' },
  ];

  it('mensagem com acesso sai uma vez, com o IP; sem acesso sai sem IP; tudo por hora', () => {
    const rows = mergeLegalExportRows(access, messages);
    expect(rows.map((r) => [r.kind, r.messageId, r.ip, r.body])).toEqual([
      ['message', 'm1', null, 'antes do registro'],
      ['reaction', 'm9', '203.0.113.8', null],
      ['message', 'm2', '203.0.113.7', 'com acesso'],
    ]);
  });

  it('o arquivo tem BOM, cabeçalho, CRLF e tipo em português', () => {
    const csv = legalExportCsv(mergeLegalExportRows(access, messages));
    expect(csv.startsWith('﻿tipo,data_hora_utc,ip,navegador,jogo,mensagem_id,texto,visibilidade\r\n')).toBe(
      true,
    );
    const lines = csv.slice(1).split('\r\n');
    expect(lines).toHaveLength(5);
    expect(lines[2]).toBe('reacao,2026-11-02T09:00:00.000Z,203.0.113.8,,e1,m9,,');
    expect(lines[4]).toBe('');
  });
});

describe('legalExportFilename', () => {
  it('limpa o número do processo e tira acentos', () => {
    expect(legalExportFilename('Proc. nº 12/2026 – São Paulo', '2026-12-03T12:00:00Z')).toBe(
      'exportacao-judicial-Proc-n-12-2026-Sao-Paulo-2026-12-03.csv',
    );
  });
  it('sem nada aproveitável, usa "pedido"', () => {
    expect(legalExportFilename('///', '2026-12-03T12:00:00Z')).toBe(
      'exportacao-judicial-pedido-2026-12-03.csv',
    );
  });
});
