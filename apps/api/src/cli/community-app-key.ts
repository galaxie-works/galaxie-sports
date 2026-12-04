import { randomBytes } from 'node:crypto';
import { hashAdminKey } from '../admin/guard.js';

// Gera a chave do servidor do App da Comunidade (#1029) para /internal/community-app/*. A chave vai para o ambiente
// do app (GALAXIE_APP_KEY); só o hash vai para o da API (COMMUNITY_APP_KEY_HASHES, separado por vírgula na rotação).
const key = `gs_app_${randomBytes(32).toString('base64url')}`;
console.log('Chave do App da Comunidade (guarde num cofre de segredos; não será exibida novamente):\n');
console.log(`  ${key}\n`);
console.log('Adicione o hash ao ambiente da API:\n');
console.log(`  COMMUNITY_APP_KEY_HASHES=${hashAdminKey(key)}\n`);
