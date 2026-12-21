/**
 * Dados públicos do site: endereço, empresa e contato. Aparecem na página de apresentação, nos termos,
 * na privacidade e nos metadados (Open Graph, JSON-LD, robots e sitemap), que filtros web corporativos e
 * buscadores leem para classificar o domínio.
 */

/**
 * Endereço público da plataforma (canônico das páginas públicas, sitemap, JSON-LD, embed e registry dos widgets).
 * É o único lugar com o host do produto no app. A imagem de produção usa o padrão abaixo: o Next embute o valor no
 * build e a tag da imagem é o hash do código, então a troca de domínio (#627) muda este padrão (e o da API em
 * `galaxie/request.ts`) num PR, junto com o `.env` da VPS (`DEMO_DOMAIN`, `API_DOMAIN`). `NEXT_PUBLIC_SITE_URL`
 * serve para build local ou de teste noutro endereço; não é lido em tempo de execução.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://platform.galaxiesports.com').replace(
  /\/+$/,
  '',
);

/** Só o host de `SITE_URL` (sem protocolo), para os textos que citam o endereço (termos e privacidade). */
export const SITE_HOST = new URL(SITE_URL).host;

export const SITE_NAME = 'Galaxie Sports';

export const COMPANY = {
  name: 'Galaxie Works',
  url: 'https://galaxie.works',
} as const;

/**
 * Empresa e encarregado de dados que os termos e a privacidade citam (#1856). São dados públicos. Enquanto faltar um deles
 * (`null`), a seção que o usa não aparece: a página nunca vai ao ar com um campo em branco.
 */
export const LEGAL: LegalIdentity = {
  // i18n-ignore-next-line: razão social
  company: 'Galaxie Works Ltda',
  // i18n-ignore-next-line: nome de lugar
  city: 'São Paulo/SP',
  cnpj: '66.714.071/0001-64',
  // i18n-ignore-next-line: nome de pessoa
  dpo: 'Wagner Consani Filho',
  dpoEmail: 'privacy@galaxie.works',
};

export interface LegalIdentity {
  company: string;
  city: string;
  cnpj: string | null;
  /** Nome do encarregado de dados. */
  dpo: string | null;
  dpoEmail: string | null;
}

/** E-mail de contato público (apresentação, termos, privacidade e JSON-LD). */
export const CONTACT_EMAIL = 'hello@galaxie.works';

/** Página pública de status (Better Stack, fora da VPS: continua no ar quando ela cai). */
export const STATUS_URL = 'https://status.galaxie.works';

/** Logo usado no JSON-LD (servido de /public, fora do proxy). */
export const LOGO_PATH = '/brand/galaxie_logo_dark.png';

/** Imagem de preview ao compartilhar o link (Open Graph, 1200×630): logo, céu estrelado e o produto. */
export const SHARE_IMAGE = { url: '/brand/og-galaxie-sports.png', width: 1200, height: 630 } as const;
