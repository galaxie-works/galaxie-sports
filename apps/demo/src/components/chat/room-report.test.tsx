// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { buildRoomReport } from '@/lib/chat/room-report';
import { getDictionary } from '@/lib/i18n/dictionary';
import { createFormatters } from '@/lib/i18n/format';

import { RoomReportPanel } from './room-report';

afterEach(cleanup);

const at = (min: number) => new Date(Date.UTC(2026, 11, 2, 21, min));

describe('relatório do jogo no painel da sala', () => {
  it('mostra motivos traduzidos, reincidente, pico colado no gol e o gasto', () => {
    const T = getDictionary('pt-BR').chatPanel;
    const report = buildRoomReport({
      counts: { public: 40, shadow: 1, hidden: 3 },
      flagged: [0, 0, 1, 1].map((m, i) => ({
        visibility: 'hidden' as const,
        flags: ['profanity'],
        profileId: i < 2 ? 'p1' : `p${i}`,
        nickname: i < 2 ? 'Fiel_10' : null,
        at: at(10 + m),
      })),
      caseReasons: [{ reason: 'hate', count: 2 }],
      plays: [{ kind: 'goal', minute: 9, extra: null, team: 'Aurora', at: at(9) }],
      spend: { credits: 12.5, batches: 4 },
    });
    render(
      <RoomReportPanel
        report={report}
        T={T.report}
        unknown={T.room.author.unknown}
        f={createFormatters('pt-BR', 'UTC')}
      />,
    );
    expect(screen.getByText('Relatório do jogo')).toBeTruthy();
    expect(screen.getByText('Total: 44 · Publicadas: 40 · Retidas: 1 · Fora do ar: 3')).toBeTruthy();
    expect(screen.getByText('Palavrão')).toBeTruthy();
    expect(screen.getByText('Ódio')).toBeTruthy();
    expect(screen.getByText('Fiel_10')).toBeTruthy();
    expect(screen.getByText(/gol aos 9′ \(Aurora\)/)).toBeTruthy();
    expect(screen.getByText('Créditos: 12,5 · Lotes: 4')).toBeTruthy();
  });

  it('sala sem nada barrado e sem Cosmos', () => {
    const T = getDictionary('es-AR').chatPanel;
    const report = buildRoomReport({
      counts: { public: 5, shadow: 0, hidden: 0 },
      flagged: [],
      caseReasons: [],
      plays: [],
      spend: { credits: 0, batches: 0 },
    });
    render(
      <RoomReportPanel
        report={report}
        T={T.report}
        unknown={T.room.author.unknown}
        f={createFormatters('es-AR', 'UTC')}
      />,
    );
    expect(screen.getByText('Nada bloqueado en esta sala.')).toBeTruthy();
    expect(screen.getByText('Cosmos no leyó nada en esta sala.')).toBeTruthy();
  });

  it('sem cosmos.view, a linha do gasto não aparece; sala grande avisa do corte', () => {
    const T = getDictionary('pt-BR').chatPanel;
    const report = buildRoomReport({
      counts: { public: 5, shadow: 0, hidden: 0 },
      flagged: [],
      caseReasons: [],
      plays: [],
      spend: null,
      truncated: true,
    });
    render(
      <RoomReportPanel
        report={report}
        T={T.report}
        unknown={T.room.author.unknown}
        f={createFormatters('pt-BR', 'UTC')}
      />,
    );
    expect(screen.queryByText(/Cosmos nesta sala/)).toBeNull();
    expect(screen.getByText(/contam as últimas 20.000 barradas/)).toBeTruthy();
  });
});
