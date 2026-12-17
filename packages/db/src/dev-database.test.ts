import { describe, expect, it } from 'vitest';
import { devDatabaseHost, devDatabaseWarning, isDevDatabaseUrl } from './dev-database.js';

// IP de documentação (RFC 5737) no lugar do IP do NAS, que não fica no repositório (#2253)
const env = { DEV_DATABASE_HOST: '192.0.2.34' };

describe('URL do Postgres de dev', () => {
  it('reconhece o host do NAS (DEV_DATABASE_HOST) e a porta 5433', () => {
    expect(isDevDatabaseUrl('postgres://galaxie:x@192.0.2.34:5433/galaxie_sports', env)).toBe(true);
    expect(isDevDatabaseUrl('postgresql://galaxie:x@192.0.2.34/galaxie_sports', env)).toBe(true);
    expect(isDevDatabaseUrl('postgres://galaxie:x@localhost:5433/galaxie_sports', env)).toBe(true);
  });

  it('sem DEV_DATABASE_HOST, só a porta 5433 reconhece o dev', () => {
    expect(devDatabaseHost({})).toBeUndefined();
    expect(devDatabaseHost({ DEV_DATABASE_HOST: '  ' })).toBeUndefined();
    expect(isDevDatabaseUrl('postgresql://galaxie:x@192.0.2.34/galaxie_sports', {})).toBe(false);
    expect(isDevDatabaseUrl('postgres://galaxie:x@192.0.2.34:5433/galaxie_sports', {})).toBe(true);
  });

  it('produção, localhost na porta padrão e URL inválida não são dev', () => {
    expect(isDevDatabaseUrl('postgres://galaxie:x@postgres:5432/galaxie_sports', env)).toBe(false);
    expect(isDevDatabaseUrl('postgres://galaxie:x@localhost:5432/galaxie_sports', env)).toBe(false);
    expect(isDevDatabaseUrl('postgres://galaxie:x@127.0.0.1/galaxie_sports', env)).toBe(false);
    expect(isDevDatabaseUrl('não é url', env)).toBe(false);
    expect(isDevDatabaseUrl(undefined, env)).toBe(false);
    expect(isDevDatabaseUrl('', env)).toBe(false);
  });

  it('o aviso nomeia o arquivo e só sai no dev', () => {
    const aviso = devDatabaseWarning(
      'postgres://g:x@192.0.2.34:5433/galaxie_sports',
      'o manifesto do acervo',
      env,
    );
    expect(aviso).toContain('DEV (host 192.0.2.34 ou porta 5433)');
    expect(aviso).toContain('O manifesto do acervo é gerado contra a PRODUÇÃO');
    expect(
      devDatabaseWarning('postgres://g:x@postgres:5432/galaxie_sports', 'o manifesto', env),
    ).toBeUndefined();
    expect(devDatabaseWarning('postgres://g:x@localhost:5433/galaxie_sports', 'o manifesto', {})).toContain(
      'host do NAS',
    );
  });
});
