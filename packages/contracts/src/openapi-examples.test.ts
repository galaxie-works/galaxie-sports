import * as z from 'zod';
import { describe, expect, it } from 'vitest';
import { RESPONSE_EXAMPLES } from './openapi-examples.js';
import { buildOpenApiDocument, openApiPaths } from './openapi.js';

/**
 * Operações que ainda não têm exemplo de resposta (#1629). A lista só encolhe: operação nova entra com
 * exemplo, e quem escreve um exemplo tira a operação daqui.
 */
// o espelho saiu da superfície pública (#1845): nenhuma operação pendente
const PENDING = new Set<string>([]);

const METHODS = ['get', 'put', 'post', 'patch', 'delete'] as const;

/** Schema Zod do corpo JSON da primeira resposta de sucesso de cada operação. */
function jsonResponses(): Map<string, z.ZodType> {
  const out = new Map<string, z.ZodType>();
  for (const [path, item] of Object.entries(openApiPaths())) {
    for (const method of METHODS) {
      const op = item[method];
      const status = (['200', '201', '202'] as const).find((s) => op?.responses?.[s]);
      const response = status ? op?.responses?.[status] : undefined;
      const schema =
        response && 'content' in response ? response.content?.['application/json']?.schema : undefined;
      if (schema) out.set(`${method.toUpperCase()} ${path}`, schema as z.ZodType);
    }
  }
  return out;
}

describe('exemplos de resposta do OpenAPI', () => {
  const responses = jsonResponses();

  it('cada exemplo aponta para uma operação publicada e bate com o schema da resposta', () => {
    for (const [key, example] of Object.entries(RESPONSE_EXAMPLES)) {
      const schema = responses.get(key);
      expect(schema, `${key} não é uma operação com corpo JSON`).toBeDefined();
      const parsed = schema!.safeParse(example);
      expect(parsed.success ? [] : parsed.error.issues, key).toEqual([]);
    }
  });

  it('toda operação com corpo JSON tem exemplo, salvo as pendentes', () => {
    const missing = [...responses.keys()].filter((k) => !(k in RESPONSE_EXAMPLES) && !PENDING.has(k));
    expect(missing, 'operação nova sem exemplo em openapi-examples.ts').toEqual([]);
    const stale = [...PENDING].filter((k) => k in RESPONSE_EXAMPLES || !responses.has(k));
    expect(stale, 'tire da lista PENDING as operações com exemplo ou que não existem mais').toEqual([]);
  });

  it('publica o exemplo no documento', () => {
    const doc = JSON.parse(JSON.stringify(buildOpenApiDocument()));
    const media = doc.paths['/v1/events/{id}'].get.responses['200'].content['application/json'];
    expect(media.example.id).toBe((RESPONSE_EXAMPLES['GET /v1/events/{id}'] as { id: string }).id);
  });
});
