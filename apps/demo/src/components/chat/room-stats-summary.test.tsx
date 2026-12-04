// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { getDictionary } from '@/lib/i18n/dictionary';

import { RoomStatsSummary } from './room-stats-summary';

afterEach(cleanup);

const base = { peak: 1, peakAt: '2026-12-02T22:00:00Z', overflow: 0, firstOverflowAt: null, report: null };

describe('pico e relatório de fim de jogo no painel (#987)', () => {
  it('antes de a sala fechar: pico no singular e aviso de que o relatório vem depois', () => {
    render(
      <RoomStatsSummary
        stats={base}
        locale="pt-BR"
        timeZone="America/Sao_Paulo"
        t={getDictionary('pt-BR')}
      />,
    );
    expect(screen.getByText(/Pico desta sala: 1 pessoa ao mesmo tempo/)).toBeTruthy();
    expect(screen.getByText(/O relatório fecha quando a sala fecha/)).toBeTruthy();
  });

  it('relatório fechado: números no plural, reações, o lance perto do minuto de mais conversa', () => {
    render(
      <RoomStatsSummary
        stats={{
          ...base,
          peak: 1200,
          overflow: 1,
          firstOverflowAt: '2026-12-02T22:05:00Z',
          report: {
            messages: 1,
            held: 3,
            writers: 2,
            reactions: { fire: 2500, clap: 0 },
            moments: [
              {
                at: '2026-12-02T22:24:00Z',
                messages: 40,
                play: { kind: 'goal', minute: 45, extra: 2, team: 'Casa' },
              },
              { at: '2026-12-02T22:50:00Z', messages: 12, play: null },
            ],
          },
        }}
        locale="en"
        timeZone="UTC"
        t={getDictionary('en')}
      />,
    );
    expect(screen.getByText(/Peak in this room: 1,200 people at once/)).toBeTruthy();
    expect(screen.getByText(/1 connection joined read-only/)).toBeTruthy();
    expect(screen.getByText('1 message in the room')).toBeTruthy();
    expect(screen.getByText('2 people wrote')).toBeTruthy();
    expect(screen.getByText(/🔥 2,500/)).toBeTruthy();
    expect(screen.queryByText(/👏/)).toBeNull();
    expect(screen.getByText('Goal (Casa) at 45+2′')).toBeTruthy();
    expect(screen.getByText('no play nearby')).toBeTruthy();
  });

  it('contador de reações expirado: avisa em vez de mostrar zero', () => {
    render(
      <RoomStatsSummary
        stats={{ ...base, report: { messages: 0, held: 0, writers: 0, reactions: null, moments: [] } }}
        locale="es-AR"
        timeZone="UTC"
        t={getDictionary('es-AR')}
      />,
    );
    expect(screen.getByText(/No se contaron reacciones/)).toBeTruthy();
    expect(screen.getByText('0 mensajes en la sala')).toBeTruthy();
  });

  it('sem contagem quando o prazo de guarda já podia ter apagado mensagens', () => {
    render(
      <RoomStatsSummary
        stats={{
          ...base,
          report: { messages: null, held: null, writers: null, reactions: null, moments: [] },
        }}
        locale="en"
        timeZone="UTC"
        t={getDictionary('en')}
      />,
    );
    expect(screen.getByText(/No message count/)).toBeTruthy();
    expect(screen.queryByText(/messages in the room/)).toBeNull();
  });
});
