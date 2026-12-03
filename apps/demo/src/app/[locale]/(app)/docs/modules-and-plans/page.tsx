import type { Metadata } from 'next';

import { ENGAGE_MODULES } from '@galaxie/db/engage-modules';

import { docModules, docPlans } from '@/lib/docs-catalog/modules';

import { CodeTabs } from '@/components/docs/code-tabs';
import {
  Bullets,
  C,
  Callout,
  docLink,
  docMetadata,
  DocPage,
  DocSection,
  DocTable,
  docText,
  Endpoint,
  P,
} from '@/components/docs/doc-blocks';
import { Badge } from '@/components/reui/badge';
import { docRequests } from '@/lib/docs';
import { PUBLIC_API_URL, requestSnippets, type ApiRequest } from '@/lib/galaxie/request';
import { getI18n } from '@/lib/i18n/server';

export function generateMetadata(): Promise<Metadata> {
  return docMetadata('modules');
}

const FORBIDDEN_SAMPLE = `{
  "type": "https://docs.galaxiesports.com/errors/module-not-in-plan",
  "title": "Plan does not include the where_to_watch module",
  "status": 403,
  "code": "MODULE_NOT_IN_PLAN"
}`;

function Modules({ list }: { list: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {list.map((m) => (
        <Badge key={m} variant="outline" size="sm" className="font-mono">
          {m}
        </Badge>
      ))}
    </span>
  );
}

export default async function ModulesPage() {
  const i18n = await getI18n();
  const { locale, t } = i18n;
  const text = t.docs.modules;
  const requests = docRequests(i18n);
  const snippets = (req: ApiRequest) => requestSnippets(req, PUBLIC_API_URL, locale);

  return (
    <DocPage href="/docs/modules-and-plans" title={t.code.docsNav.modules.label} lead={text.lead}>
      <DocSection id="planos" title={text.plans.title}>
        <DocTable
          head={[text.plans.headPlan, text.plans.headId, text.plans.headModules]}
          mono={false}
          rows={docPlans().map(({ name, id, modules }) => [
            name,
            <C key={id}>{id}</C>,
            <Modules key={`${id}-m`} list={modules ?? [text.plans.enterprise]} />,
          ])}
        />
        <P>{docText(text.plans.body)}</P>
      </DocSection>

      <DocSection id="modulos" title={text.list.title}>
        <div className="flex flex-col gap-4">
          {docModules().map((m) => (
            <div key={m.id} className="flex flex-col gap-2 rounded-lg border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{text.list[m.text].name}</span>
                <Badge variant="primary-light" size="sm" className="font-mono">
                  {m.id}
                </Badge>
              </div>
              <P>{text.list[m.text].what}</P>
              <div className="flex flex-col gap-1.5">
                {m.routes.map((r) => {
                  const [method, route] = r.split(' ');
                  return <Endpoint key={r} method={method!} route={route!} />;
                })}
              </div>
            </div>
          ))}
        </div>
        <P>{docText(text.list.account, { a: docLink('/docs/reference') })}</P>
      </DocSection>

      <DocSection id="engajamento" title={text.engage.title}>
        <P>{text.engage.body}</P>
        <DocTable
          head={[text.engage.headModule, text.engage.headId, text.engage.headWhat]}
          mono={false}
          rows={ENGAGE_MODULES.map((id) => [
            text.engage.list[id].name,
            <C key={id}>{id}</C>,
            text.engage.list[id].what,
          ])}
        />
      </DocSection>

      <DocSection id="fora-do-plano" title={text.outside.title}>
        <DocTable
          head={[text.outside.headSituation, text.outside.headResponse]}
          mono={false}
          rows={[
            [text.outside.module, <C key="1">403 MODULE_NOT_IN_PLAN</C>],
            [text.outside.sport, <C key="2">403 MODULE_NOT_IN_PLAN</C>],
            [text.outside.market, <C key="3">403 MARKET_NOT_IN_PLAN</C>],
            [text.outside.topic, <C key="4">403 MODULE_NOT_IN_PLAN</C>],
          ]}
        />
        <P>{docText(text.outside.example)}</P>
        <CodeTabs examples={snippets(requests.whereToWatch)} />
        <CodeTabs
          title="403 Forbidden"
          examples={[{ label: 'JSON', language: 'json', code: FORBIDDEN_SAMPLE }]}
        />
        <Callout title={text.outside.calloutTitle}>{docText(text.outside.callout)}</Callout>
      </DocSection>

      <DocSection id="conferir" title={text.check.title}>
        <Bullets items={[docText(text.check.account), text.check.scoped]} />
        <CodeTabs examples={snippets(requests.account)} />
      </DocSection>
    </DocPage>
  );
}
