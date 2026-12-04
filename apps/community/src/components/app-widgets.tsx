'use client';

import { DEFAULT_THEMES, GalaxieWidgetProvider, type WidgetLocale } from '@galaxie/widgets';
import { useEffect, useState, type ReactNode } from 'react';

/** Config pública que o servidor passa para os widgets (nada secreto: a chave publicável é pública por desenho). */
export interface WidgetsConfig {
  apiUrl: string;
  publishableKey: string;
  locale: WidgetLocale;
  primaryColor: string;
  loginHref: string;
}

/** Token do Perfil escolhido, renovado pela sessão do app; null = saiu (o widget mostra "Entrar"). */
async function appFanToken(): Promise<string | null> {
  const res = await fetch('/api/fan/token', { credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) return null;
  const body = (await res.json()) as { token?: unknown };
  return typeof body.token === 'string' ? body.token : null;
}

/**
 * Raiz dos widgets do app: o navegador fala direto com a API, com a chave publicável do cliente (a origem do app
 * está na lista dela) e o token do torcedor. Só no navegador: nada dos widgets no HTML do servidor.
 */
export function AppWidgets({ config, children }: { config: WidgetsConfig; children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const base = prefersDark ? DEFAULT_THEMES.dark : DEFAULT_THEMES.light;
  return (
    <GalaxieWidgetProvider
      baseUrl={config.apiUrl}
      publishableKey={config.publishableKey}
      theme={{ ...base, primary: config.primaryColor }}
      locale={config.locale}
      getFanToken={appFanToken}
      onFanSignIn={() => window.location.assign(config.loginHref)}
    >
      {children}
    </GalaxieWidgetProvider>
  );
}
