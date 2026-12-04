import { guardrails } from './config.js';
import { UNTRUSTED_DATA_RULE } from './web-content.js';

/**
 * Regras de linguagem segura comuns a todo prompt que gera texto para o público (docs/06 §4.2, docs/07 §3) e regras
 * factuais (o LLM só redige, quem calcula é o código, docs/07 §1). O texto fica em config/guardrails.yaml (#1444,
 * `rules`); vão no system prompt e o filtro de termos (terms.ts) é a segunda barreira.
 */
export const safeLanguageRules = (): readonly string[] => guardrails().rules.safeLanguage;
export const factualRules = (): readonly string[] => guardrails().rules.factual;

/** Bloco pronto para o system prompt. */
export function guardrailSystemRules(): string {
  return [...factualRules(), ...safeLanguageRules(), UNTRUSTED_DATA_RULE].map((r) => `- ${r}`).join('\n');
}
