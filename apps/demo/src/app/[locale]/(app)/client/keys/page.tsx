import type { Metadata } from 'next';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { TablePanelSkeleton } from '@/components/app-shell/skeletons';
import { ClientArea } from '@/components/client/client-area';
import { KeysPanel, TenantLanguagePanel, TenantPrivacyPanel } from '@/components/client/keys-panel';
import { CosmosHelpSlot } from '@/components/cosmos/integration-help-slot';
import {
  builderDb,
  getTenantDefaultLocale,
  getTenantPrivacyUrl,
  listPublishableKeys,
  listScreens,
  listWidgets,
} from '@/lib/builder/store';
import { getT, getTimeZone } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.client.meta.keys };
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

async function Keys() {
  const timeZone = await getTimeZone();
  return (
    <ClientArea section="keys">
      {async (ctx) => {
        const { tenant } = ctx;
        const db = builderDb();
        const [keys, widgets, screens, defaultLocale, privacyUrl] = await Promise.all([
          listPublishableKeys(db, tenant.id),
          listWidgets(db, tenant.id),
          listScreens(db, tenant.id),
          getTenantDefaultLocale(db, tenant.id),
          getTenantPrivacyUrl(db, tenant.id),
        ]);
        return (
          <div className="flex flex-col gap-4">
            {/* Cosmos (#1007): por que as chaves falham */}
            <CosmosHelpSlot ctx={ctx} kind="keys" />
            <KeysPanel
              keys={keys.map((k) => ({
                id: k.id,
                name: k.name,
                env: k.env,
                prefix: k.prefix,
                allowedOrigins: k.allowedOrigins,
                allowedApps: k.allowedApps,
                widgetId: k.widgetId,
                screenId: k.screenId,
                defaultLocale: k.defaultLocale,
                createdAt: k.createdAt.toISOString(),
                revokedAt: iso(k.revokedAt),
              }))}
              widgets={widgets.map((w) => ({ id: w.id, name: w.name }))}
              screens={screens.map((s) => ({ id: s.id, name: s.name }))}
              timeZone={timeZone}
            />
            {/* #1445: idioma das respostas das chaves quando o pedido não diz */}
            <TenantLanguagePanel key={`${tenant.id}:${defaultLocale ?? ''}`} value={defaultLocale} />
            {/* #1855: política de privacidade citada no aviso da verificação de idade */}
            <TenantPrivacyPanel key={`${tenant.id}:${privacyUrl ?? ''}`} value={privacyUrl} />
          </div>
        );
      }}
    </ClientArea>
  );
}

export default async function ClientKeysPage() {
  const t = await getT();
  return (
    <>
      <PageHeader
        title={t.client.nav.keys}
        kind="cliente"
        parents={[{ path: '/client', label: t.client.title, kind: 'cliente' }]}
      />
      <div className="flex w-full flex-col gap-4 p-4 md:p-6">
        <Suspense
          fallback={
            <LoadingStatus>
              <TablePanelSkeleton action rows={4} columns={['flex-1', 'w-32', 'w-24', 'w-20']} />
            </LoadingStatus>
          }
        >
          <Keys />
        </Suspense>
      </div>
    </>
  );
}
