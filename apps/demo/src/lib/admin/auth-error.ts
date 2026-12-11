/**
 * Erro do Better Auth (ou do banco) nas ações de usuários em Ajustes → chave do dicionário `admin.errors`, ou `null`
 * quando o erro não é conhecido (#2120). A tela nunca mostra o texto interno: em inglês e às vezes com detalhe do
 * banco. O desconhecido vira `common.unknownError`, e o original vai para o log do servidor.
 */
export type AdminErrorKey = 'userExists' | 'notFound' | 'invalidEmail' | 'selfDisable' | 'selfRemove';

const BY_CODE: Readonly<Record<string, AdminErrorKey>> = {
  USER_ALREADY_EXISTS: 'userExists',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'userExists',
  USER_NOT_FOUND: 'notFound',
  INVALID_EMAIL: 'invalidEmail',
  YOU_CANNOT_BAN_YOURSELF: 'selfDisable',
  YOU_CANNOT_REMOVE_YOURSELF: 'selfRemove',
};

export function adminAuthErrorKey(err: unknown): AdminErrorKey | null {
  const e = err as { body?: { message?: unknown; code?: unknown } } | null;
  const code = typeof e?.body?.code === 'string' ? e.body.code : '';
  if (BY_CODE[code]) return BY_CODE[code];
  // versões antigas do Better Auth mandam só a mensagem
  const text = typeof e?.body?.message === 'string' ? e.body.message : '';
  return /already exists/i.test(text) ? 'userExists' : null;
}
