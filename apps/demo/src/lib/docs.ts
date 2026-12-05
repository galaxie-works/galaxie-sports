import { FileCode2, KeyRound, Layers, Lightbulb, Radio, Rocket, type LucideIcon } from 'lucide-react';

import type { Dictionary } from './i18n/dictionary';

/** Chave do guia no dicionário: rótulo e descrição em `t.code.docsNav[id]`. */
export type DocNavId = keyof Dictionary['code']['docsNav'];

export interface DocNav {
  id: DocNavId;
  href: string;
  icon: LucideIcon;
}

/**
 * Guias da documentação, na ordem da sidebar e da navegação "anterior/próximo". Os textos ficam no
 * assunto `code` (vai ao navegador, onde a sidebar desenha): `t.code.docsNav[d.id].label`/`.description`.
 */
export const DOCS_NAV: DocNav[] = [
  { id: 'start', href: '/docs', icon: Rocket },
  { id: 'auth', href: '/docs/authentication', icon: KeyRound },
  { id: 'concepts', href: '/docs/concepts', icon: Lightbulb },
  { id: 'modules', href: '/docs/modules-and-plans', icon: Layers },
  { id: 'realtime', href: '/docs/realtime', icon: Radio },
  { id: 'reference', href: '/docs/reference', icon: FileCode2 },
];

/** Guia de um caminho (`/docs/concepts` → `concepts`). */
export const docNavByHref = (href: string) => DOCS_NAV.find((d) => d.href === href);

/** Seção de um guia (`<DocSection id title>`): âncora, nó da árvore, linha do sumário e resultado da busca. */
export interface DocSectionRef {
  id: string;
  title: string;
}

/**
 * Seções de cada guia, na ordem da página: âncora e a chave do texto em `t.docs[guia]` (o título é
 * `t.docs[guia][chave].title`, o mesmo que a página usa). O teste confere com os `<DocSection>` de cada
 * arquivo. A referência não entra: as seções dela são as tags do OpenAPI.
 */
export const DOC_SECTIONS: Partial<Record<DocNavId, readonly (readonly [id: string, key: string])[]>> = {
  start: [
    ['url-base', 'baseUrl'],
    ['primeira-chamada', 'firstCall'],
    ['navegar', 'navigate'],
    ['mapa', 'map'],
    ['proximos-passos', 'next'],
  ],
  auth: [
    ['chave', 'key'],
    ['conta', 'account'],
    ['rotacao', 'rotation'],
    ['limites', 'limits'],
  ],
  concepts: [
    ['ids', 'ids'],
    ['locales', 'locales'],
    ['cache', 'cache'],
    ['imagens', 'images'],
    ['paginacao', 'pagination'],
    ['erros', 'errors'],
    ['versionamento', 'versioning'],
  ],
  modules: [
    ['planos', 'plans'],
    ['modulos', 'list'],
    ['engajamento', 'engage'],
    ['fora-do-plano', 'outside'],
    ['conferir', 'check'],
  ],
  realtime: [
    ['change-feed', 'feed'],
    ['sse', 'sse'],
    ['webhooks', 'webhooks'],
    ['polling', 'polling'],
  ],
};

/** Seções de um guia com o título no idioma do dicionário `t`. */
export function docSections(id: DocNavId, t: Dictionary): DocSectionRef[] {
  const texts = t.docs[id] as unknown as Record<string, { title?: string } | undefined>;
  return (DOC_SECTIONS[id] ?? []).map(([anchor, key]) => ({
    id: anchor,
    title: texts[key]?.title ?? anchor,
  }));
}

/** Guia na árvore e na busca: rótulo, descrição e seções no idioma da tela (dados simples). */
export interface DocGuideRef {
  id: DocNavId;
  href: string;
  label: string;
  description: string;
  sections: DocSectionRef[];
}

/** Os guias com os textos já resolvidos (o servidor monta e entrega ao navegador). */
export function docGuides(t: Dictionary): DocGuideRef[] {
  return DOCS_NAV.map((d) => ({
    id: d.id,
    href: d.href,
    label: t.code.docsNav[d.id].label,
    description: t.code.docsNav[d.id].description,
    sections: docSections(d.id, t),
  }));
}
