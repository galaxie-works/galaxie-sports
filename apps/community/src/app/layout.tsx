import type { Metadata } from 'next';
import type { CSSProperties, ReactNode } from 'react';

import { appContext } from '@/lib/context';
import { brandStyle } from '@/lib/brand';
import { LOCALES } from '@/lib/i18n';

import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await appContext().catch(() => null);
  return {
    title: ctx ? ctx.site.brand_name : 'Galaxie Sports',
    robots: { index: false, follow: false },
  };
}

const LANGUAGE_NAMES: Record<(typeof LOCALES)[number], string> = {
  'pt-BR': 'Português',
  es: 'Español',
  en: 'English',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const ctx = await appContext().catch(() => null);
  if (!ctx)
    return (
      <html lang="en">
        <body>{children}</body>
      </html>
    );
  const { site, t, locale, session } = ctx;
  return (
    <html lang={locale}>
      <body style={brandStyle(site.primary_color, site.accent_color) as CSSProperties}>
        <header className="bar">
          <a className="brand" href="/">
            {site.logo_url ? <img src={site.logo_url} alt="" /> : null}
            <span>{site.brand_name}</span>
          </a>
          {session ? (
            <nav className="nav">
              <a href="/">{t.navCommunities}</a>
              <a href="/eu">{t.navProfile}</a>
              <form action="/sair" method="post">
                <button className="button ghost" type="submit">
                  {t.signOut}
                </button>
              </form>
            </nav>
          ) : null}
        </header>
        <main>{children}</main>
        <footer>
          <form action="/idioma" method="post">
            <label htmlFor="locale">{t.language}</label>
            <select id="locale" name="locale" defaultValue={locale}>
              {LOCALES.map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE_NAMES[l]}
                </option>
              ))}
            </select>
            <input type="hidden" name="return_to" value="/" />
            <button className="button ghost" type="submit">
              OK
            </button>
          </form>
          <span className="muted">{t.poweredBy}</span>
        </footer>
      </body>
    </html>
  );
}
