'use client';

import { useEffect } from 'react';

/**
 * Rola a loja até o cartão do módulo pedido pelo `upgrade_url` (Planos e módulos, #1137). Só rola: o destaque e o aviso
 * vêm do servidor, e sem JavaScript o link do aviso leva ao cartão pela âncora.
 */
export function FocusModule({ id }: { id: string }) {
  useEffect(() => {
    const el = document.getElementById(id);
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  }, [id]);
  return null;
}
