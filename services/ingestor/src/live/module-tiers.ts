import { moduleConfig, moduleDef, type ModuleTier } from '@galaxie/runtime-config';

/**
 * Tiers do módulo `live` do esporte que o job processa (`MODULES_<ESPORTE>`, Ajustes → Dados → Módulos por esporte),
 * no lugar dos do futebol para qualquer `--esporte` (#1453). Esporte sem módulo `live` no catálogo (os outros 11 hoje:
 * a api-sports só tem o ao vivo do futebol no provedor) não tem tier ligado: o ao vivo não inclui jogo dele, e o painel
 * não mostra um "liga" que nada faria. Valor inválido no painel vale o padrão do módulo (não derruba o ao vivo).
 */
export function liveTiers(get: (key: string) => string | null | undefined, sport: string): ModuleTier[] {
  if (!moduleDef(sport, 'live')) return [];
  return moduleConfig(get).api(sport).tiersOn('live');
}
