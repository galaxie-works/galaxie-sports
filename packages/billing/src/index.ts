/**
 * Plataforma comercial (F1): o catálogo de módulos, features, planos, faixas de capacidade e add-ons, lido de
 * `config/catalog/`. Preço não mora aqui (a repo é pública): fica em `billing.price`, no banco.
 */
export * from './catalog/schema.js';
export * from './catalog/plans.js';
export * from './catalog/catalog.js';
export { defaultCatalogDir } from './catalog/paths.js';
export * from './tenant-state/state.js';
export * from './tenant-state/transition.js';
export * from './entitlements/resolve.js';
export * from './entitlements/load.js';
export * from './data-coverage/coverage.js';
export * from './usage/assess.js';
export * from './usage/close.js';
export * from './usage/meter.js';
export * from './store/store.js';
export * from './module-trial/start.js';
export * from './entitlements/tenant-limits.js';
export * from './subscription/stripe.js';
export * from './subscription/quote.js';
export * from './subscription/checkout.js';
export * from './subscription/webhook.js';
export * from './subscription/change.js';
export * from './subscription/coverage-items.js';
export * from './subscription/coverage-change.js';
export * from './data-coverage/choose.js';
