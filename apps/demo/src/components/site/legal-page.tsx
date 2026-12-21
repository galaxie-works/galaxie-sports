import { PublicShell } from '@/components/site/public-shell';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { getT } from '@/lib/i18n/server';
import { rich } from '@/lib/i18n/text';
import { legalVars, visibleSections } from '@/lib/legal-sections';
import { CONTACT_EMAIL, LEGAL, SITE_HOST } from '@/lib/site';

type LegalDoc =
  | Dictionary['site']['legal']['terms']
  | Dictionary['site']['legal']['privacy']
  | Dictionary['site']['legal']['apiTerms'];

const external = (href: string) => (chunk: string) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="text-foreground underline underline-offset-4"
  >
    {chunk}
  </a>
);

/** Links exigidos pelas políticas dos serviços de API do YouTube (termos do YouTube e privacidade do Google). */
const LINKS = {
  ytterms: external('https://www.youtube.com/t/terms'),
  gprivacy: external('https://policies.google.com/privacy'),
};

const mailTo = (address: string) => (chunk: string) => (
  <a href={`mailto:${address}`} className="text-foreground underline underline-offset-4">
    {chunk}
  </a>
);

/** Texto legal curto (termos de uso, termos da API, privacidade): título, data da versão, introdução e seções. */
export async function LegalPage({ doc }: { doc: LegalDoc }) {
  const t = (await getT()).site.legal;
  const vars = { ...legalVars(LEGAL), email: CONTACT_EMAIL };
  return (
    <PublicShell>
      <article className="max-w-3xl py-12 sm:py-16">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{doc.title}</h1>
        <p className="text-muted-foreground mt-3 text-sm">{'updated' in doc ? doc.updated : t.updated}</p>
        <p className="text-muted-foreground mt-6 text-lg leading-relaxed">
          {rich(doc.intro, {}, { site: SITE_HOST })}
        </p>
        {visibleSections(doc.sections, vars).map(([key, section]) => (
          <section key={key} className="mt-9">
            <h2 className="text-xl font-semibold tracking-tight">{section.title}</h2>
            <p className="text-muted-foreground mt-2 leading-relaxed">
              {rich(
                section.body,
                { email: mailTo(CONTACT_EMAIL), dpomail: mailTo(LEGAL.dpoEmail ?? CONTACT_EMAIL), ...LINKS },
                vars,
              )}
            </p>
          </section>
        ))}
        <p className="mt-12 text-sm">
          <a
            href="/about"
            className="text-muted-foreground hover:text-foreground underline underline-offset-4"
          >
            {t.back}
          </a>
        </p>
      </article>
    </PublicShell>
  );
}
