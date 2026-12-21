import { describe, expect, it } from 'vitest';
import ts from 'typescript';

import { SCREEN_NAVIGATE_EVENT } from '../embed/element.js';
import { SCREEN_NAVIGATE_EVENT_NAME, buildScreenRegistryItem } from './build-screen-registry-item.js';

const ID = '01a16029-9283-77d0-b2e5-1d89336b2e01';

describe('item de registry da Screen (#2540)', () => {
  it('um componente que carrega o embed e monta a Screen com o jogo', () => {
    const item = buildScreenRegistryItem({
      screenId: ID,
      context: 'event',
      name: 'galaxie-screen-jogo',
      embedBaseUrl: 'https://platform.exemplo.test/',
    });
    expect(item).toMatchObject({
      name: 'galaxie-screen-jogo',
      type: 'registry:block',
      envVars: { NEXT_PUBLIC_GALAXIE_PUBLISHABLE_KEY: '' },
      meta: { galaxie: { screen: ID, context: 'event' } },
    });
    expect(item.files).toHaveLength(1);
    const [file] = item.files;
    expect(file!.target).toBe('components/galaxie/galaxie-screen-jogo.tsx');
    expect(file!.content).toContain(`const SCREEN_ID = "${ID}";`);
    expect(file!.content).toContain('const EMBED_URL = "https://platform.exemplo.test/embed.js";');
    expect(file!.content).toContain('export function GalaxieScreenJogo({');
    // os três atributos: uma versão nova que troque de contexto segue funcionando
    for (const attr of ["'event-id': eventId", "'competition-id': competitionId", "'team-id': teamId"])
      expect(file!.content).toContain(attr);
    // o evento que o embed emite de verdade
    expect(SCREEN_NAVIGATE_EVENT_NAME).toBe(SCREEN_NAVIGATE_EVENT);
    expect(file!.content).toContain(`addEventListener(${JSON.stringify(SCREEN_NAVIGATE_EVENT)}`);
    // compila sem @types/node
    expect(file!.content).toContain("typeof process !== 'undefined'");
    // "key" não passa pelo React (é reservado): vai como atributo
    expect(file!.content).toContain("el.setAttribute('key'");
    expect(item.docs).toContain('<GalaxieScreenJogo eventId="…" />');
  });

  it('o arquivo gerado é TSX válido, para cada contexto', () => {
    for (const context of ['event', 'competition', 'team'] as const) {
      const { files } = buildScreenRegistryItem({
        screenId: ID,
        context,
        name: `screen ${context}`,
        embedBaseUrl: 'https://platform.exemplo.test',
      });
      const out = ts.transpileModule(files[0]!.content, {
        reportDiagnostics: true,
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
      });
      expect(out.diagnostics ?? []).toEqual([]);
    }
  });

  it('recusa id, contexto e base inválidos', () => {
    const base = { screenId: ID, context: 'event' as const, name: 'x', embedBaseUrl: 'https://a.test' };
    expect(() => buildScreenRegistryItem({ ...base, screenId: 'x"; alert(1)//' })).toThrow(TypeError);
    expect(() => buildScreenRegistryItem({ ...base, context: 'league' as never })).toThrow(TypeError);
    expect(() => buildScreenRegistryItem({ ...base, context: 'toString' as never })).toThrow(TypeError);
    expect(() => buildScreenRegistryItem({ ...base, embedBaseUrl: 'http://a.test' })).toThrow(TypeError);
    expect(() => buildScreenRegistryItem({ ...base, embedBaseUrl: 'javascript:alert(1)' })).toThrow(
      TypeError,
    );
  });
});
