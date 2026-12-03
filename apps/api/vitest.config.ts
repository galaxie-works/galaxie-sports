import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Carrega o .env da raiz em desenvolvimento local; no CI as variáveis vêm do ambiente.
const rootEnv = new URL('../../.env', import.meta.url);
if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // as varreduras em segundo plano do servidor de cada arquivo (relógio real) disputavam com as chamadas diretas de
    // relógio fixo dos testes: pontuador, antifraude e Campanhas (#1744)
    env: { BACKGROUND_SWEEPS: 'off' },
  },
});
