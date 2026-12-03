import { notFound } from 'next/navigation';

/**
 * Endereço sem rota dentro do idioma (`/pt-BR/qualquer-coisa`): cai no `[locale]/not-found.tsx`, no idioma certo,
 * em vez da 404 padrão do Next (#1646). As rotas de verdade têm prioridade sobre este catch-all.
 */
export default function UnknownRoute(): never {
  notFound();
}
