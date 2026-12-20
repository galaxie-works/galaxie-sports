import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

import {
  APP_PAGES_SOURCE,
  HOSTED_PAGE_SOURCE,
  HTML_PAGES_CACHE,
  HTML_PAGES_SOURCE,
  hostedPageHeaders,
  securityHeaders,
} from './src/lib/security-headers';

// O monorepo guarda as variáveis no .env da raiz (GALAXIE_DEMO_KEY, GALAXIE_API_URL…).
try {
  process.loadEnvFile('../../.env');
} catch {
  // Sem .env (CI/produção): as variáveis vêm do ambiente.
}

/**
 * Fotos do acervo da Commons redimensionadas pelo `next/image` (os originais têm 1.600 a 1.920 px e até 1,7 MB):
 * só o caminho do acervo, nos nossos domínios de assets e no storage do .env (o MinIO do NAS, em dev).
 */
const ACERVO = '/**/commons/f1/**';
const devAssets = (() => {
  try {
    return process.env.ASSETS_PUBLIC_BASE_URL ? new URL(process.env.ASSETS_PUBLIC_BASE_URL) : null;
  } catch {
    return null;
  }
})();

/**
 * Pastas de arquivos estáticos: as que o proxy pula (o `matcher` do src/proxy.ts) e as imagens do exemplo público, que
 * ele deixa passar. O que não existe nelas responde 404 sem cache pela
 * `/api/missing-file`, em vez de cair no catch-all de idioma, cuja 404 sai com um ano de cache na borda (#2842).
 */
const STATIC_FILES = [
  '/_next/static/:path*',
  '/brand/:path*',
  '/crests/:path*',
  '/demo-seed/:path*',
  '/example/img/:path*',
  '/flags/:path*',
  '/showcase/:path*',
  '/smarttv/:file(.+\\.jpg)',
];

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '**.galaxie.works', pathname: ACERVO },
      { protocol: 'https', hostname: '**.galaxiesports.com', pathname: ACERVO },
      ...(devAssets
        ? [
            {
              protocol: devAssets.protocol.replace(':', '') as 'http' | 'https',
              hostname: devAssets.hostname,
              port: devAssets.port,
              pathname: ACERVO,
            },
          ]
        : []),
    ],
    // em dev o storage é o MinIO na LAN (IP privado), que o otimizador recusa por padrão
    dangerouslyAllowLocalIP: process.env.NODE_ENV !== 'production',
  },
  // Imagem Docker (apps/demo/Dockerfile): servidor autocontido. Só no build da imagem, porque no
  // Windows o standalone pode precisar de privilégio para criar symlinks.
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? {
        output: 'standalone' as const,
        outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
      }
    : {}),
  // Cabeçalhos de segurança em todas as respostas (o que já vale e o que está em observação: o módulo).
  async headers() {
    return [
      // a página hospedada dos widgets (#696) abre em iframe e WebView de parceiros: cabeçalhos próprios
      {
        source: APP_PAGES_SOURCE,
        headers: securityHeaders({ production: process.env.NODE_ENV === 'production' }),
      },
      {
        source: HOSTED_PAGE_SOURCE,
        headers: hostedPageHeaders({ production: process.env.NODE_ENV === 'production' }),
      },
      // sem isto, a página pré-renderizada sai com `s-maxage` de um ano (#2293)
      { source: HTML_PAGES_SOURCE, headers: [HTML_PAGES_CACHE] },
    ];
  },
  // depois da busca do arquivo em disco e antes das rotas dinâmicas (`afterFiles`): só o que não existe chega aqui
  async rewrites() {
    return STATIC_FILES.map((source) => ({ source, destination: '/api/missing-file' }));
  },
  cacheComponents: true,
  // por server action chegam a lista de canais do portal (/client/channels, até 2 MB de nomes) e o escudo
  // enviado em Ajustes → Escudos (até 5 MB, o teto do acervo). O proxy (src/proxy.ts) roda em /api/client e copia o
  // corpo com teto de 10 MB por padrão, cortando o resto em silêncio: o brandbook da Cosmos vai até 20 MB (#1004)
  experimental: { serverActions: { bodySizeLimit: '6mb' }, proxyClientMaxBodySize: '21mb' },
  partialPrefetching: true,
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
