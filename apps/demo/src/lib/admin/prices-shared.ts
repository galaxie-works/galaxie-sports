/**
 * Parte de Ajustes › Planos e preços (F4 #1638) que o navegador também usa: as opções do formulário, a linha da tabela
 * e a leitura do valor digitado. Sem banco.
 */
import type { PriceInterval } from '@galaxie/db/schema';

/**
 * O que esta tela cadastra: o plano da marca, a faixa de capacidade da organização e os pacotes de cobertura
 * (`addon`, chave `coverage.<pacote>`, #1763), por mês ou por ano.
 */
export const PRICE_FORM_KINDS = ['plan', 'capacity', 'addon'] as const;
export type PriceFormKind = (typeof PRICE_FORM_KINDS)[number];
export const PRICE_FORM_INTERVALS = ['month', 'year'] as const satisfies readonly PriceInterval[];
export const PRICE_FORM_CURRENCIES = ['usd', 'brl'] as const;

export interface PriceRowView {
  id: string;
  itemKind: string;
  itemKey: string;
  market: string;
  currency: 'usd' | 'brl';
  amountMinor: number;
  interval: string;
  stripePriceId: string | null;
  createdBy: string;
  createdAt: string;
}

/**
 * "1500", "1.500", "1,500", "1500.5", "1.500,50", "1,500.50" → centavos. O último separador seguido de 1 ou 2 dígitos
 * é o decimal; os outros são de milhar.
 */
export function parseAmountMinor(text: string): number | null {
  const s = text.replace(/\s|US\$|R\$|\$/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const m = /^(.*?)[.,](\d{1,2})$/.exec(s);
  const intPart = (m ? m[1]! : s).replace(/[.,]/g, '');
  const dec = m ? m[2]!.padEnd(2, '0') : '00';
  if (!/^\d+$/.test(intPart)) return null;
  const n = Number(intPart) * 100 + Number(dec);
  return Number.isSafeInteger(n) ? n : null;
}
