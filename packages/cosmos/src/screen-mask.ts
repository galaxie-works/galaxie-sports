/**
 * Máscara de dado pessoal no texto da tela antes de ir ao provedor de LLM (#2064). O painel já tira o que leva
 * `data-cosmos-ignore`; isto pega o que sobra no texto corrido: e-mail, telefone e documento (CPF, CNPJ).
 * Os padrões são estreitos de propósito: placar, data, hora, id e contagem do painel não podem virar máscara,
 * porque o assistente responde sobre eles.
 */

export const MASK_EMAIL = '[e-mail]';
export const MASK_PHONE = '[telefone]';
export const MASK_DOCUMENT = '[documento]';

// parte local com letra acentuada também (joão@…), senão o começo do nome vazaria
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
// CPF 000.000.000-00 e CNPJ 00.000.000/0000-00, só com a pontuação (o número cru é ambíguo demais)
const CPF = /(?<![\d.])\d{3}\.\d{3}\.\d{3}-\d{2}(?![\d])/g;
const CNPJ = /(?<![\d.])\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?![\d])/g;
// internacional: +país, área (com ou sem parênteses) e assinante, só com separador de telefone entre os grupos.
// Linha de tabela que começa com + ("Flamengo +5 12 3 1") não fecha os grupos e fica como está
const PHONE_INTL = /(?<![\w+])\+\d{1,3}[ .-]?(?:\(\d{1,4}\)|\d{1,4})[ .-]?\d{3,5}[ .-]?\d{4}(?![\d])/g;
// DDD entre parênteses e assinante com hífen: (11) 98765-4321, (212) 555-0100
const PHONE_AREA = /(?<![\w)])\(\d{2,3}\)\s?(\d{3,5})-(\d{4})(?![\d])/g;
// brasileiro sem parênteses: celular 11 98765-4321 / 11 98765 4321 / 11 987654321 e fixo 11 3333-4444
const PHONE_BR = /(?<![\d.:/-])\d{2}\s(?:9\d{4}[-\s]?\d{4}|[2-5]\d{3}-\d{4})(?![\d.:/])/g;
// formato norte-americano: 212-555-0100, 212.555.0100
const PHONE_US = /(?<![\d.:/-])\d{3}[-.]\d{3}[-.]\d{4}(?![\d.:/-])/g;

/** "Jogos (38) 2025-2026": contagem e temporada, não telefone. */
const YEAR = /^(19|20)\d\d$/;

const digits = (s: string) => s.replace(/\D/g, '').length;

/** Troca e-mail, telefone e documento por marcadores. Idempotente. */
export function maskPersonalData(text: string): string {
  if (!text) return text;
  return text
    .replace(EMAIL, MASK_EMAIL)
    .replace(CNPJ, MASK_DOCUMENT)
    .replace(CPF, MASK_DOCUMENT)
    .replace(PHONE_INTL, (m) => (digits(m) >= 8 && digits(m) <= 15 ? MASK_PHONE : m))
    .replace(PHONE_AREA, (m, a: string, b: string) => (YEAR.test(a) && YEAR.test(b) ? m : MASK_PHONE))
    .replace(PHONE_BR, MASK_PHONE)
    .replace(PHONE_US, MASK_PHONE);
}
