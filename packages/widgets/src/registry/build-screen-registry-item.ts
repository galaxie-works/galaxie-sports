import { builderLocale, type BuilderLocale, type WidgetLocale } from '../core/model.js';
import {
  PUBLISHABLE_KEY_ENV,
  REGISTRY_ITEM_SCHEMA_URL,
  toRegistryName,
  type RegistryItemFile,
} from './build-registry-item.js';

/** Contexto da Screen: o que a página passa a ela (o jogo, o campeonato ou o time). */
export type ScreenRegistryContext = 'event' | 'competition' | 'team';

export interface BuildScreenRegistryItemInput {
  /** Id da Screen publicada. */
  screenId: string;
  context: ScreenRegistryContext;
  /** Nome do item e do arquivo (kebab-case); neutro, sem a marca do cliente (a rota é pública). */
  name: string;
  /** Base do site que serve o `/embed.js`, ex.: https://platform.exemplo.com */
  embedBaseUrl: string;
  /** Idioma do texto de instruções (`docs`). */
  locale?: WidgetLocale | undefined;
}

/** Item de registry shadcn de uma Screen (mesmo formato do item de widget, com `meta.galaxie.screen`). */
export interface ScreenRegistryItem {
  $schema: typeof REGISTRY_ITEM_SCHEMA_URL;
  name: string;
  type: 'registry:block';
  title: string;
  description: string;
  author: string;
  dependencies: string[];
  files: RegistryItemFile[];
  envVars: Record<string, string>;
  docs: string;
  categories: string[];
  meta: { galaxie: { screen: string; context: ScreenRegistryContext } };
}

const TARGET_DIR = 'components/galaxie';
/** Evento do embed quando a pessoa abre ou fecha um jogo na Screen (`SCREEN_NAVIGATE_EVENT`, em `embed/element.tsx`). */
export const SCREEN_NAVIGATE_EVENT_NAME = 'galaxie:screen-navigate';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Prop e atributo do elemento por contexto. */
const SUBJECT: Record<ScreenRegistryContext, [prop: string, attr: string]> = {
  event: ['eventId', 'event-id'],
  competition: ['competitionId', 'competition-id'],
  team: ['teamId', 'team-id'],
};

const DOCS: Record<BuilderLocale, (component: string, file: string, prop: string) => string> = {
  'pt-BR': (component, file, prop) =>
    `Screen Galaxie Sports instalada em ${file}.\n` +
    `1. Defina ${PUBLISHABLE_KEY_ENV} no .env.local com a chave publicável do portal (ou passe publishableKey).\n` +
    `2. Use: import { ${component} } from '@/${file.replace(/\.tsx$/, '')}'; <${component} ${prop}="…" />\n` +
    'A Screen é a versão publicada no Builder: publicar de novo muda o portal sem reinstalar.',
  es: (component, file, prop) =>
    `Screen de Galaxie Sports instalada en ${file}.\n` +
    `1. Define ${PUBLISHABLE_KEY_ENV} en .env.local con la clave publicable del portal (o pasa publishableKey).\n` +
    `2. Uso: import { ${component} } from '@/${file.replace(/\.tsx$/, '')}'; <${component} ${prop}="…" />\n` +
    'La Screen es la versión publicada en el Builder: publicar de nuevo cambia el portal sin reinstalar.',
  en: (component, file, prop) =>
    `Galaxie Sports Screen installed at ${file}.\n` +
    `1. Set ${PUBLISHABLE_KEY_ENV} in .env.local to the publishable key from the portal (or pass publishableKey).\n` +
    `2. Usage: import { ${component} } from '@/${file.replace(/\.tsx$/, '')}'; <${component} ${prop}="…" />\n` +
    'The Screen is the version published in the Builder: publishing again updates the portal without reinstalling.',
};

const pascal = (name: string) =>
  name
    .split('-')
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase() + p.slice(1))
    .join('')
    .replace(/^(\d)/, 'Screen$1');

/**
 * Item de registry shadcn de uma Screen (#2540): um componente React que carrega o `embed.js` e monta o
 * `<galaxie-screen>` com a Screen publicada. A Screen continua sendo desenhada pelo embed (o mesmo do snippet HTML),
 * então publicar uma versão nova no Builder muda o portal sem reinstalar o item.
 */
export function buildScreenRegistryItem(input: BuildScreenRegistryItemInput): ScreenRegistryItem {
  if (!UUID_RE.test(input.screenId)) throw new TypeError('id de Screen inválido');
  if (!Object.hasOwn(SUBJECT, input.context))
    throw new TypeError(`contexto de Screen desconhecido: ${input.context}`);
  let base: URL;
  try {
    base = new URL(input.embedBaseUrl);
  } catch {
    throw new TypeError('embedBaseUrl inválida');
  }
  if (base.protocol !== 'https:' && base.hostname !== 'localhost' && base.hostname !== '127.0.0.1')
    throw new TypeError('embedBaseUrl precisa ser https');
  const embedUrl = `${base.origin}${base.pathname.replace(/\/+$/, '')}/embed.js`;
  const name = toRegistryName(input.name) || 'galaxie-screen';
  const component = pascal(name);
  const file = `${TARGET_DIR}/${name}.tsx`;
  const [prop] = SUBJECT[input.context];
  const s = JSON.stringify;

  const content = `'use client';

// Screen Galaxie Sports · instalada pelo registry shadcn do Galaxie Sports Builder.
// Desenha a versão publicada da Screen com o embed da Galaxie (o mesmo do snippet HTML).

import { createElement, useEffect, useRef } from 'react';

const SCREEN_ID = ${s(input.screenId)};
const EMBED_URL = ${s(embedUrl)};

// \`process\` declarado aqui para compilar também sem @types/node; o Next troca a env no build.
declare const process: { env: Record<string, string | undefined> } | undefined;
const ENV_PUBLISHABLE_KEY: string | undefined =
  typeof process !== 'undefined' ? process.env.${PUBLISHABLE_KEY_ENV} : undefined;

export interface ${component}Props {
  /** Jogo da página (Screen de jogo). */
  eventId?: string;
  /** Campeonato da página (Screen de campeonato). */
  competitionId?: string;
  /** Time da página (Screen de time). */
  teamId?: string;
  /** Chave publicável; padrão: ${PUBLISHABLE_KEY_ENV}. */
  publishableKey?: string;
  /** Idioma (pt-BR, es ou en); padrão: o da Screen. */
  locale?: string;
  /** A pessoa abriu ou fechou um jogo na Screen (detail do evento ${SCREEN_NAVIGATE_EVENT_NAME}). */
  onNavigate?: (detail: unknown) => void;
}

function loadEmbed(): void {
  if (typeof document === 'undefined' || customElements.get('galaxie-screen')) return;
  if (document.querySelector(\`script[data-galaxie-embed][src="\${EMBED_URL}"]\`)) return;
  const script = document.createElement('script');
  script.src = EMBED_URL;
  script.async = true;
  script.dataset.galaxieEmbed = '';
  // falhou (rede): sai da página, para a próxima montagem tentar de novo
  script.onerror = () => script.remove();
  document.head.appendChild(script);
}

export function ${component}({ eventId, competitionId, teamId, publishableKey, locale, onNavigate }: ${component}Props) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(loadEmbed, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // "key" é reservado no React: vai direto como atributo do elemento
    el.setAttribute('key', publishableKey ?? ENV_PUBLISHABLE_KEY ?? '');
  }, [publishableKey]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !onNavigate) return;
    const handler = (e: Event) => onNavigate((e as CustomEvent).detail);
    el.addEventListener(${s(SCREEN_NAVIGATE_EVENT_NAME)}, handler);
    return () => el.removeEventListener(${s(SCREEN_NAVIGATE_EVENT_NAME)}, handler);
  }, [onNavigate]);
  // os três: a Screen usa o do contexto dela, mesmo se uma versão nova trocar de contexto
  return createElement('galaxie-screen', {
    ref,
    screen: SCREEN_ID,
    ...(eventId ? { 'event-id': eventId } : {}),
    ...(competitionId ? { 'competition-id': competitionId } : {}),
    ...(teamId ? { 'team-id': teamId } : {}),
    ...(locale ? { locale } : {}),
  });
}
`;

  return {
    $schema: REGISTRY_ITEM_SCHEMA_URL,
    name,
    type: 'registry:block',
    title: name,
    description: 'Galaxie Sports Screen (several widgets on one screen), drawn by the Galaxie embed.',
    author: 'Galaxie Sports',
    dependencies: [],
    files: [{ path: file, type: 'registry:component', target: file, content }],
    envVars: { [PUBLISHABLE_KEY_ENV]: '' },
    docs: DOCS[builderLocale(input.locale ?? 'pt-BR')](component, file, prop),
    categories: ['galaxie', 'sports', 'screen'],
    meta: { galaxie: { screen: input.screenId, context: input.context } },
  };
}
