import { sql, type SQL } from 'drizzle-orm';

import { SOURCE_FILE_SPORT_PATTERN } from './load.js';

/**
 * Esporte de um perfil pelo arquivo de onde ele veio (`source_file`, ex.: `data/knowledge/football/teams/br.yaml` ou
 * `data/knowledge/competitions/football.yaml`), na mesma regra de `sportOfKnowledgeFile`. Null quando o caminho não
 * diz o esporte. Serve para ligar o perfil ao `core.provider_map` do esporte certo: o mesmo id da api-sports existe
 * em vários esportes (a liga 71 do futebol não é a 71 do basquete).
 */
export function sourceFileSport(sourceFile: SQL): SQL {
  return sql`substring(${sourceFile} from ${SOURCE_FILE_SPORT_PATTERN})`;
}
