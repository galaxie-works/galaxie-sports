'use client';

/**
 * Idioma e textos no navegador. O layout raiz (servidor) entrega o idioma do segmento `[locale]` e os
 * assuntos do dicionário que os componentes do navegador usam; trocar de idioma grava o cookie e
 * recarrega a página (o proxy passa a reescrever para o novo idioma).
 */
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo } from 'react';

import { COOKIE_MAX_AGE, LOCALE_COOKIE, TIME_ZONE_COOKIE, type Locale } from './config';
import { LANG_PARAM } from './lang-param';
import type { ClientDictionary } from './dictionary';
import { createFormatters, formatLocale, type Formatters } from './format';

interface I18nContext {
  locale: Locale;
  t: ClientDictionary;
  /** Mercado dos formatos em espanhol (locale de conteúdo `es-AR` ou país `AR`); null = `es-419`. */
  region: string | null;
  /** Locale do `Intl` para números, moeda e datas (`formatLocale`). */
  intlLocale: string;
}

const Ctx = createContext<I18nContext | null>(null);

export function I18nProvider({
  locale,
  messages,
  region = null,
  children,
}: {
  locale: Locale;
  messages: ClientDictionary;
  /** Mercado dos formatos quando a tela está em `es` (tenant, página); sem ele, `es-419`. */
  region?: string | null;
  children: React.ReactNode;
}) {
  const value = useMemo(
    () => ({ locale, t: messages, region, intlLocale: formatLocale(locale, region) }),
    [locale, messages, region],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Troca o mercado dos formatos para um trecho da tela (a marca em foco no painel do cliente): o texto segue o mesmo,
 * os números, a moeda e as datas saem no formato regional (`es-AR`, `es-MX`…) quando a tela está em `es`.
 */
export function I18nRegion({ region, children }: { region: string | null; children: React.ReactNode }) {
  const parent = useI18n();
  const value = useMemo(
    () => ({ ...parent, region, intlLocale: formatLocale(parent.locale, region) }),
    [parent, region],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useI18n fora do I18nProvider');
  return ctx;
}

/**
 * Formatadores no fuso informado. Componentes do navegador recebem o fuso do servidor (prop), para o
 * HTML do servidor e o da hidratação baterem.
 */
export function useFormatters(timeZone: string): Formatters {
  const { locale, region } = useI18n();
  return createFormatters(locale, timeZone, region);
}

function readCookie(name: string) {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
}

/** Grava o idioma escolhido e recarrega: o servidor volta a desenhar tudo (inclusive o shell) nele. */
export function switchLocale(next: Locale) {
  writeCookie(LOCALE_COOKIE, next);
  // o `?lang=` da URL vale mais que o cookie (#2153): sai do endereço, senão a página voltaria no idioma antigo
  const url = new URL(window.location.href);
  if (url.searchParams.has(LANG_PARAM)) {
    url.searchParams.delete(LANG_PARAM);
    window.location.replace(url);
  } else window.location.reload();
}

/**
 * Informa ao servidor o fuso do navegador (cookie), para as datas saírem no horário de quem está
 * vendo. Se mudou, pede ao servidor as partes dinâmicas de novo.
 */
export function TimeZoneSync() {
  const router = useRouter();
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz) return;
    const current = readCookie(TIME_ZONE_COOKIE);
    if (current && decodeURIComponent(current) === tz) return;
    writeCookie(TIME_ZONE_COOKIE, tz);
    router.refresh();
  }, [router]);
  return null;
}
