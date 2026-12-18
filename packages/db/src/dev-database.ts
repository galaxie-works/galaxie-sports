/**
 * Reconhece a URL do Postgres de DESENVOLVIMENTO (o do NAS da LAN: o host em DEV_DATABASE_HOST, ou a porta 5433, a do
 * `infra/nas-dev/compose.yml`). O IP do NAS não fica no repositório (#2253): vem do `.env` de quem roda a CLI. Arquivo gerado a partir de dados (manifesto do acervo, relatório de cobertura) é gerado
 * contra a produção, nunca contra o dev: os ids do dev são os da produção só até o próximo espelho, e o que o dev tem a
 * mais ou a menos entraria no arquivo versionado (#525, #551). As CLIs avisam quando a URL é a do dev
 * (docs/runbooks/ambiente-de-dev.md › Arquivos gerados a partir de dados).
 */

/** Host do Postgres de dev no NAS da LAN, do ambiente (DEV_DATABASE_HOST); sem ele, só a porta reconhece o dev. */
export function devDatabaseHost(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.DEV_DATABASE_HOST?.trim() || undefined;
}
/** Porta publicada pelo Postgres da stack de dev do NAS. */
export const DEV_DATABASE_PORT = '5433';

/** `true` quando a URL aponta para o Postgres de dev (host do NAS ou porta 5433); URL inválida conta como não. */
export function isDevDatabaseUrl(url: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = devDatabaseHost(env);
  return (host !== undefined && parsed.hostname === host) || parsed.port === DEV_DATABASE_PORT;
}

/**
 * Aviso para a CLI quando `url` é a do dev e o comando gera um arquivo a partir de dados; `undefined` fora do dev.
 * `what` nomeia o arquivo (ex.: "o manifesto do acervo").
 */
export function devDatabaseWarning(
  url: string | undefined,
  what: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (!isDevDatabaseUrl(url, env)) return undefined;
  const host = devDatabaseHost(env) ?? 'do NAS';
  return (
    `Aviso: DATABASE_URL é o Postgres de DEV (host ${host} ou porta ${DEV_DATABASE_PORT}). ` +
    `${what[0]?.toUpperCase() ?? ''}${what.slice(1)} é gerado contra a PRODUÇÃO, nunca contra o dev: ` +
    'os ids e o cadastro do dev só batem com a produção até o próximo espelho (docs/runbooks/ambiente-de-dev.md).'
  );
}
