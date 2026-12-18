'use client';

/**
 * Prévia da Screen no Builder com os cenários do torcedor (#2557): dados de exemplo ou reais (um jogo, campeonato ou
 * time buscado), estado do jogo, tamanho da tela, idioma e plano (como vê uma marca sem cada módulo). Embaixo, a
 * checagem dos cenários em que a Screen fica vazia. A prévia não conta visualização (o proxy da demo não tem chave).
 */
import {
  createPreviewFetch,
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  PREVIEW_IDS,
  ScreenView,
  type ScreenDocument,
  type ScreenEventTarget,
  type WidgetKind,
} from '@galaxie/widgets';
import { useMemo, useState } from 'react';

import { Alert, AlertDescription } from '@/components/reui/alert';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { WIDGET_LOCALES, type WidgetLocale } from '@/lib/builder/config';
import {
  checkScenarios,
  PREVIEW_SIZES,
  previewStates,
  SAMPLE_EVENT,
  screenModules,
  withoutModules,
  type PreviewSize,
  type PreviewState,
} from '@/lib/builder/screen-preview';
import { useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

import { EntityPicker, type EntityValue } from './entity-picker';
import { useKindTexts } from './widgets-panel';

const sampleFetch = createPreviewFetch();
/** Rotas por widget salvo (`/v1/widgets/<id>/...`, como o Shopping) não passam pelo proxy da demo: na prévia com dado
 * real elas seguem com o exemplo, e o resto vai à API de verdade. */
const WIDGET_ROUTE = /\/v1\/widgets\//;
const proxyFetch: typeof fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return WIDGET_ROUTE.test(url) ? sampleFetch(input, init) : fetch(input, init);
};

const SIZES = Object.keys(PREVIEW_SIZES) as PreviewSize[];

function Pick<V extends string>({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: V;
  items: { value: V; label: string }[];
  onChange: (v: V) => void;
}) {
  return (
    <Select items={items} value={value} onValueChange={(v) => onChange(v as V)}>
      <SelectTrigger size="sm" aria-label={label} className="h-8 w-auto min-w-28 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ScreenPreviewPanel({
  screen,
  eventTarget,
  refKinds,
  outsidePlan,
}: {
  screen: ScreenDocument;
  eventTarget: ScreenEventTarget | null;
  refKinds: Record<string, WidgetKind>;
  outsidePlan: readonly WidgetKind[];
}) {
  const { t } = useI18n();
  const e = t.screens.editor;
  const b = e.previewBar;
  const kindTexts = useKindTexts();
  const context = screen.context;

  const [source, setSource] = useState<'sample' | 'real'>('sample');
  const [entity, setEntity] = useState<EntityValue | null>(null);
  const [state, setState] = useState<PreviewState>('finished');
  const [size, setSize] = useState<PreviewSize>('desktop');
  // idioma escolhido só na prévia; sem escolha, o da Screen (que muda no formulário)
  const [localeOverride, setLocale] = useState<WidgetLocale | null>(null);
  const locale = localeOverride ?? screen.locale;
  // módulo desligado na prévia: "como vê uma marca sem ele" ('' = plano completo)
  const [without, setWithout] = useState('');

  const modules = screenModules(screen, refKinds);
  // o módulo escolhido pode ter saído da Screen (o último bloco dele foi apagado): volta ao plano completo
  const activeWithout = modules.includes(without) ? without : '';
  const shown = useMemo(
    () => withoutModules(screen, activeWithout ? [activeWithout] : [], refKinds),
    [screen, activeWithout, refKinds],
  );
  const real = source === 'real' && entity !== null;
  const ids = real
    ? { [context]: entity.id }
    : {
        event: SAMPLE_EVENT[state],
        competition: PREVIEW_IDS.competition,
        team: PREVIEW_IDS.team,
      };
  const checks = checkScenarios(screen, outsidePlan, refKinds);
  const moduleName = (m: string) => e.modules[m as keyof typeof e.modules] ?? m;
  const width = PREVIEW_SIZES[size];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Pick
          label={b.data}
          value={source}
          items={[
            { value: 'sample', label: b.sample },
            { value: 'real', label: b.real },
          ]}
          onChange={setSource}
        />
        {source === 'sample' && previewStates(context).length ? (
          <Pick
            label={b.state}
            value={state}
            items={previewStates(context).map((s) => ({ value: s, label: b.states[s] }))}
            onChange={setState}
          />
        ) : null}
        <Pick
          label={b.size}
          value={size}
          items={SIZES.map((s) => ({ value: s, label: b.sizes[s] }))}
          onChange={setSize}
        />
        <Pick
          label={b.locale}
          value={locale}
          items={WIDGET_LOCALES.map((l) => ({ value: l, label: l }))}
          onChange={setLocale}
        />
        {modules.length ? (
          <Pick
            label={b.plan}
            value={activeWithout}
            items={[
              { value: '', label: b.planFull },
              ...modules.map((m) => ({ value: m, label: fill(b.planWithout, { module: moduleName(m) }) })),
            ]}
            onChange={setWithout}
          />
        ) : null}
      </div>
      {source === 'real' ? (
        <div className="flex flex-col gap-1">
          <EntityPicker types={[context]} sport={screen.sport} value={entity} onChange={setEntity} />
          {!entity ? (
            <p className="text-muted-foreground text-xs">
              {fill(b.entityHint, { type: b.entity[context].toLowerCase() })}
            </p>
          ) : null}
        </div>
      ) : null}

      <div
        className="mx-auto w-full rounded-lg border p-4 transition-[max-width]"
        style={{ background: DEFAULT_THEMES.light.background, maxWidth: width ?? undefined }}
        data-gs-preview-size={size}
      >
        <GalaxieWidgetProvider
          key={real ? `real-${entity.id}` : `exemplo-${state}`}
          baseUrl="/api/galaxie"
          publishableKey=""
          fetch={real ? proxyFetch : sampleFetch}
          theme={DEFAULT_THEMES.light}
          locale={locale}
          market={screen.market}
        >
          <ScreenView
            key={JSON.stringify(shown)}
            screen={shown}
            eventId={context === 'event' ? (ids.event ?? null) : null}
            competitionId={context === 'competition' ? (ids.competition ?? null) : null}
            teamId={context === 'team' ? (ids.team ?? null) : null}
            eventScreen={eventTarget}
            refKinds={refKinds}
            countView={false}
          />
        </GalaxieWidgetProvider>
      </div>

      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{e.checks.title}</p>
        {checks.length ? (
          <Alert variant="warning">
            <AlertDescription>
              <ul className="list-disc ps-4">
                {checks.map((c, i) => {
                  const widget = kindTexts(c.kind).name;
                  const text =
                    c.code === 'sport'
                      ? fill(e.checks.sport, { widget, sport: c.sport })
                      : c.code === 'module'
                        ? fill(e.checks.module, { widget, module: moduleName(c.module) })
                        : fill(e.checks.state, {
                            widget,
                            states: c.states.map((s) => b.states[s]).join(', '),
                          });
                  return <li key={`${c.blockId}-${c.code}-${i}`}>{text}</li>;
                })}
              </ul>
            </AlertDescription>
          </Alert>
        ) : (
          <p className="text-muted-foreground text-xs">{e.checks.none}</p>
        )}
        <p className="text-muted-foreground text-xs">{e.checks.hint}</p>
      </div>
    </div>
  );
}
