/**
 * Módulo em foco em Planos e módulos (#1137): `?module=` vem do `upgrade_url` do 403 MODULE_NOT_IN_PLAN da API (ver
 * `upgradeUrl` em `apps/api/src/errors.ts`). Aceita só nome de módulo (letras minúsculas e `_`, como a API gera);
 * qualquer outra coisa é ignorada e a tela abre sem destaque.
 */
export function focusModuleOf(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v && /^[a-z_]{1,64}$/.test(v) ? v : undefined;
}
