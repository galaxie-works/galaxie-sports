/**
 * Fonte de dados do exemplo público (`/example`): responde às mesmas leituras da API com a cópia gravada
 * em `snapshot.json` (`scripts/example-snapshot.mjs`). Nunca chama a API. Leitura que não está na cópia:
 * as principais (jogo, time, campeonato, pessoa) viram "não encontrado"; as demais, ausência (`null`).
 */
import { notFound } from 'next/navigation';

import type { DataSource } from '@/lib/galaxie/source';
import { FETCHER_NAMES, snapshotKey, type FetcherName } from '@/lib/galaxie/source-key';
import { apiLocale } from '@/lib/i18n/config';

import data from './snapshot.json';

const SNAPSHOT = data as Record<string, unknown>;

/**
 * Valor gravado de uma leitura, ou `undefined`. A versão em inglês mostra a amostra do Brasil: uma leitura
 * em `en` que não está na cópia cai na mesma leitura em `pt-BR` (nomes e fases em português no lugar de uma
 * página de erro) até a cópia ser regravada com o inglês (#1701). O espanhol da interface (`es`) lê a gravação do
 * conteúdo em `es-AR`.
 */
export function snapshotValue(name: FetcherName, rawArgs: unknown[]): unknown {
  // a cópia foi gravada com o idioma do conteúdo (`es-AR`); a página pode ler com o da interface (`es`)
  const args = rawArgs.map((a) => (a === 'es' ? apiLocale('es') : a));
  const key = snapshotKey(name, args);
  if (key in SNAPSHOT) return SNAPSHOT[key];
  if (!args.includes('en')) return undefined;
  const fallback = snapshotKey(
    name,
    args.map((a) => (a === 'en' ? 'pt-BR' : a)),
  );
  return fallback in SNAPSHOT ? SNAPSHOT[fallback] : undefined;
}

const REQUIRED = new Set<FetcherName>(['getEvent', 'getCompetition', 'getTeamOverview', 'getPersonOverview']);

export const snapshotSource = {
  ...Object.fromEntries(
    FETCHER_NAMES.map((name) => [
      name,
      async (...args: unknown[]) => {
        const value = snapshotValue(name, args);
        if (value !== undefined) return value;
        if (REQUIRED.has(name)) notFound();
        return null;
      },
    ]),
  ),
  showcase: true,
} as unknown as DataSource;
