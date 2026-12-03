import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Carrega o .env da raiz em desenvolvimento local; no CI as variáveis vêm do ambiente.
const rootEnv = new URL('../../.env', import.meta.url);
if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // a varredura do pontuador em segundo plano disputava os jogos com o pontuador de relógio fixo dos testes (#1744)
    env: { GAME_SWEEP: 'off' },
  },
});
