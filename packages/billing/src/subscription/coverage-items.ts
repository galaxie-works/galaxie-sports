/**
 * Pacotes de cobertura na assinatura (#1763, fase 3). Cada pacote é um item `addon` de `billing.price` com a chave
 * `coverage.<pacote>`; o pacote de país entra com `quantity` (quantos países além dos que o plano inclui). Preço é
 * dado (Ajustes › Planos e preços), nunca código. Parte pura: o banco e o Stripe ficam em `coverage-change.ts` e no
 * webhook.
 */
import type { Catalog } from '../catalog/catalog.js';
import { countryPackage } from '../data-coverage/coverage.js';

export const COVERAGE_ITEM_PREFIX = 'coverage.';

/** `football.europe_top5` → `coverage.football.europe_top5`. */
export const coverageItemKey = (pkg: string): string => `${COVERAGE_ITEM_PREFIX}${pkg}`;

/** A chave do item de volta ao pacote; null quando o item não é de cobertura. */
export function packageOfItem(itemKind: string, itemKey: string): string | null {
  if (itemKind !== 'addon' || !itemKey.startsWith(COVERAGE_ITEM_PREFIX)) return null;
  return itemKey.slice(COVERAGE_ITEM_PREFIX.length) || null;
}

/** O que a assinatura compra de cobertura: os pacotes e os países a mais (quantidade do pacote de país). */
export interface SubscribedCoverage {
  packages: string[];
  extraCountries: number;
}

/**
 * Lê a cobertura dos itens da assinatura. Null quando nenhum item é de cobertura (a assinatura não mexe na cobertura
 * da marca). Pacote fora do catálogo fica de fora (a linha de preço sobrou de um pacote retirado).
 */
export function coverageFromItems(
  catalog: Pick<Catalog, 'coverage'>,
  items: readonly { itemKind: string; itemKey: string; quantity: number }[],
): SubscribedCoverage | null {
  const country = countryPackage(catalog)?.[0] ?? null;
  const packages = new Set<string>();
  let extraCountries = 0;
  let found = false;
  for (const item of items) {
    const pkg = packageOfItem(item.itemKind, item.itemKey);
    if (!pkg) continue;
    found = true;
    if (!catalog.coverage[pkg]) continue;
    if (pkg === country) extraCountries += Math.max(0, item.quantity);
    else packages.add(pkg);
  }
  return found ? { packages: [...packages].sort(), extraCountries } : null;
}

/** Pacotes que a marca pode comprar sozinha no plano: `selfService`, e o plano não cobre tudo. */
export function purchasablePackages(catalog: Pick<Catalog, 'coverage' | 'plans'>, plan: string): string[] {
  const coverage = catalog.plans[plan]?.coverage;
  if (!coverage || coverage.all) return [];
  return Object.entries(catalog.coverage)
    .filter(([, d]) => d.selfService)
    .map(([k]) => k)
    .sort();
}

export type CoverageChangeErrorCode =
  | 'not_purchasable'
  | 'already_subscribed'
  | 'not_subscribed'
  | 'change_pending'
  | 'one_change_per_cycle'
  | 'no_subscription'
  | 'no_price'
  | 'choose_country_first'
  | 'other_brand'
  | 'payment_pending';

export class CoverageChangeError extends Error {
  constructor(
    readonly code: CoverageChangeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CoverageChangeError';
  }
}

/** Metadado da assinatura no Stripe: até quando (unix) a marca não troca cobertura de novo. */
export const COVERAGE_LOCK_METADATA = 'coverage_locked_until';

/**
 * Confere o pedido contra o que a assinatura tem (regra de uma troca por ciclo, decisão da #1763):
 * - adicionar: pacote à venda no plano e ainda não assinado (o de país sempre soma 1 país);
 * - remover: pacote assinado (o de país tira 1 país);
 * - nenhuma troca com outra já marcada para o fim do ciclo, nem duas no mesmo ciclo.
 */
export function checkCoverageChange(
  catalog: Pick<Catalog, 'coverage' | 'plans'>,
  input: {
    plan: string;
    action: 'add' | 'remove';
    pkg: string;
    current: SubscribedCoverage;
    /** Fim do bloqueio gravado na assinatura (unix), ou null. */
    lockedUntil: number | null;
    /** A assinatura já tem uma mudança marcada para o fim do ciclo. */
    pendingChange: boolean;
    now: Date;
  },
): void {
  const { pkg, current } = input;
  if (input.pendingChange)
    throw new CoverageChangeError(
      'change_pending',
      'Já há uma mudança de cobertura marcada para o fim do ciclo.',
    );
  if (input.lockedUntil && input.now.getTime() / 1000 < input.lockedUntil)
    throw new CoverageChangeError('one_change_per_cycle', 'A cobertura muda uma vez por ciclo.');
  const isCountry = countryPackage(catalog)?.[0] === pkg;
  if (input.action === 'add') {
    if (!purchasablePackages(catalog, input.plan).includes(pkg))
      throw new CoverageChangeError(
        'not_purchasable',
        `O pacote ${pkg} não está à venda no plano ${input.plan}.`,
      );
    if (!isCountry && current.packages.includes(pkg))
      throw new CoverageChangeError('already_subscribed', `O pacote ${pkg} já está na assinatura.`);
  } else if (isCountry ? current.extraCountries <= 0 : !current.packages.includes(pkg))
    throw new CoverageChangeError('not_subscribed', `O pacote ${pkg} não está na assinatura.`);
}
