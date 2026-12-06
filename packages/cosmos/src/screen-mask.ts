/**
 * Máscara de dado pessoal no texto da tela antes de ir ao provedor de LLM (#2064). O painel já tira o que leva
 * `data-cosmos-ignore`; isto pega o que sobra no texto corrido: e-mail, telefone e documento (CPF, CNPJ).
 * Os padrões são estreitos de propósito: placar, data, hora, id e contagem do painel não podem virar máscara,
 * porque o assistente responde sobre eles.
 */

export const MASK_EMAIL = '[e-mail]';
export const MASK_PHONE = '[telefone]';
export const MASK_DOCUMENT = '[documento]';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// CPF 000.000.000-00 e CNPJ 00.000.000/0000-00, só com a pontuação (o número cru é ambíguo demais)
const CPF = /(?<![\d.])\d{3}\.\d{3}\.\d{3}-\d{2}(?![\d])/g;
const CNPJ = /(?<![\d.])\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?![\d])/g;
// telefone internacional: + e de 8 a 15 dígitos, com espaço, hífen, ponto ou parênteses entre eles
const PHONE_INTL = /(?<![\w+])\+\d[\d\s().-]{6,20}\d(?![\d])/g;
// telefone com DDD entre parênteses: (11) 98765-4321, (212) 555-0100
const PHONE_AREA = /(?<![\w)])\(\d{2,3}\)\s?\d{3,5}[\s.-]?\d{4}(?![\d])/g;
// celular brasileiro sem parênteses: 11 98765-4321, 11 987654321
const PHONE_BR = /(?<![\d.:/-])\d{2}\s9\d{4}-?\d{4}(?![\d.:/])/g;
// formato norte-americano: 212-555-0100, 212.555.0100
const PHONE_US = /(?<![\d.:/-])\d{3}[-.]\d{3}[-.]\d{4}(?![\d.:/-])/g;

const digits = (s: string) => s.replace(/\D/g, '').length;

/** Troca e-mail, telefone e documento por marcadores. Idempotente. */
export function maskPersonalData(text: string): string {
  if (!text) return text;
  return text
    .replace(EMAIL, MASK_EMAIL)
    .replace(CNPJ, MASK_DOCUMENT)
    .replace(CPF, MASK_DOCUMENT)
    .replace(PHONE_INTL, (m) => (digits(m) >= 8 && digits(m) <= 15 ? MASK_PHONE : m))
    .replace(PHONE_AREA, MASK_PHONE)
    .replace(PHONE_BR, MASK_PHONE)
    .replace(PHONE_US, MASK_PHONE);
}
