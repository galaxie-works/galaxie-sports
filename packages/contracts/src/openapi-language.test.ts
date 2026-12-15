import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from './openapi.js';

/**
 * A spec é contrato com o integrador e sai sempre em inglês (#2210, regra 4 do CONTRIBUTING):
 * `summary`, `description` e `title` de operações, parâmetros, respostas, webhooks e schemas.
 * Exemplos (`example`/`examples`) ficam de fora: trazem dado real, com nome de time e de
 * competição em qualquer idioma. Nomes próprios com acento ("Série A", "Copa do Brasil") passam,
 * porque a guarda procura palavras comuns do português, não acentos, e o que está entre aspas
 * duplas é exemplo de valor localizado ("Group A" → "Grupo A") e também não conta. Uma frase
 * inteira em português entre aspas escapa da guarda: aspas são só para valor de exemplo.
 */
const PORTUGUESE =
  /(?<!\p{L})(não|nao|são|está|estão|também|você|através|pelo|pela|pelos|pelas|para o|para a|torcedor(es)?|jogos?|partidas?|chaves?|obrigatóri[oa]s?|inválid[oa]s?|encontrad[oa]s?|modificad[oa]s?|sucesso|retorna|devolve|lista de|quando|depois|antes|ainda|sempre|nunca|sem|com o|com a|do time|da competição|competições|competição|competições|temporada|rodada|campeonato|usuário|perfil|conquista|pontos|nível|palpite|enquete|erro|resposta|dados|requisição|classificação|seleção|ações)(?!\p{L})/iu;

/**
 * Tira os trechos entre aspas duplas (valores de exemplo, que podem estar em qualquer idioma) e entre
 * crases (valores literais do contrato, como enums: trocar um deles é quebra de contrato, não texto).
 */
const unquoted = (text: string) => text.replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/g, '""');

const SKIP = new Set(['example', 'examples', 'enum', 'const', 'default']);

function collect(node: unknown, path: string, out: Array<[string, string]>): void {
  if (Array.isArray(node)) {
    node.forEach((item, i) => collect(item, `${path}[${i}]`, out));
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node)) {
    // Palavra-chave da spec, não nome de propriedade de schema nem `responses.default`.
    const keyword = !path.endsWith('/properties') && !path.endsWith('/responses');
    if (keyword && SKIP.has(key)) continue;
    if ((key === 'summary' || key === 'description' || key === 'title') && typeof value === 'string') {
      out.push([`${path}/${key}`, value]);
    } else {
      collect(value, `${path}/${key}`, out);
    }
  }
}

describe('idioma da spec OpenAPI', () => {
  it('não tem texto em português em summary, description e title', () => {
    const doc = buildOpenApiDocument();
    const texts: Array<[string, string]> = [];
    collect(doc, '', texts);
    expect(texts.length).toBeGreaterThan(500);
    const portuguese = texts
      .filter(([, text]) => PORTUGUESE.test(unquoted(text)))
      .map(([where, text]) => `${where}: ${text.slice(0, 120)}`);
    expect(portuguese).toEqual([]);
  });

  it('a guarda reconhece português', () => {
    for (const text of [
      'Detalhe da competição com temporadas',
      'Não modificado (If-None-Match)',
      'Lista de jogos do dia',
    ]) {
      expect(PORTUGUESE.test(text)).toBe(true);
    }
    for (const text of [
      'Level of a domestic competition: `national` (Série A to D, Copa do Brasil)',
      'Not modified (If-None-Match)',
      '"Championship Round" → "Disputa pelo título"',
    ]) {
      expect(PORTUGUESE.test(unquoted(text))).toBe(false);
    }
  });
});
