'use client';

import type { AnimationItem } from 'lottie-web';
import { useEffect, useRef, useState } from 'react';

import type { SportSlug } from '@galaxie/contracts';

import { cn } from '@/lib/utils';

/**
 * Animações (Lottie, cores já "assadas" para o tema por scripts/bake-lottie-icons.mjs): os esportes e o
 * "versus" do card de jogo. Cada uma vira um chunk separado: só baixa quando o ícone aparece na tela.
 */
const ANIMATIONS: Record<string, () => Promise<{ default: unknown }>> = {
  football: () => import('./animated-icons/football.json'),
  basketball: () => import('./animated-icons/basketball.json'),
  nba: () => import('./animated-icons/basketball.json'),
  volleyball: () => import('./animated-icons/volleyball.json'),
  'formula-1': () => import('./animated-icons/formula-1.json'),
  mma: () => import('./animated-icons/mma.json'),
  'american-football': () => import('./animated-icons/american-football.json'),
  rugby: () => import('./animated-icons/rugby.json'),
  afl: () => import('./animated-icons/rugby.json'),
  baseball: () => import('./animated-icons/baseball.json'),
  hockey: () => import('./animated-icons/hockey.json'),
  handball: () => import('./animated-icons/handball.json'),
  equestrian: () => import('./animated-icons/equestrian.json'),
  versus: () => import('./animated-icons/versus.json'),
} satisfies Record<SportSlug | 'equestrian' | 'versus', () => Promise<{ default: unknown }>>;

type AnimatedIconProps = {
  className?: string;
  /** Ícone estático (ex.: Lucide) mostrado antes de a animação carregar. */
  children: React.ReactNode;
};

/**
 * O gatilho já está sob o mouse ou com o foco (nele ou num descendente)? Conferido quando a animação acaba
 * de carregar, para não perder o `pointerenter`/`focusin` que chegou antes dela.
 */
export function isEngaged(trigger: { matches(selectors: string): boolean }): boolean {
  return trigger.matches(':hover, :focus-within');
}

/** Ícone do esporte (atalho de `AnimatedIcon` pelo slug do esporte). */
export function AnimatedSportIcon({ slug, ...props }: AnimatedIconProps & { slug: string }) {
  return <AnimatedIcon name={slug} {...props} />;
}

/**
 * Ícone animado: parado no primeiro quadro e animado ao passar o mouse (ou focar) no link/cartão que o
 * contém. Antes de carregar, no servidor e em nomes sem animação mostra o ícone estático; com "reduzir
 * movimento" do sistema, fica no estático e nem baixa a animação. O player e o JSON só são baixados
 * quando o ícone chega perto da tela. Usa o player "light" do lottie-web, que não executa expressions.
 */
export function AnimatedIcon({ name, className, children }: AnimatedIconProps & { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const load = ANIMATIONS[name];
    const container = ref.current;
    if (!load || !container) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduce.matches) return;
    let anim: AnimationItem | null = null;
    let cancelled = false;
    const trigger = container.closest<HTMLElement>('a,button,[data-anim-trigger]') ?? container;
    const play = () => {
      if (!anim || reduce.matches) return;
      anim.goToAndPlay(0, true);
    };

    const start = () =>
      void Promise.all([import('lottie-web/build/player/lottie_light'), load()]).then(([lottie, data]) => {
        if (cancelled) return;
        anim = lottie.default.loadAnimation({
          container,
          renderer: 'svg',
          loop: false,
          autoplay: false,
          animationData: data.default,
          rendererSettings: { preserveAspectRatio: 'xMidYMid meet' },
        });
        anim.addEventListener('DOMLoaded', () => {
          anim?.goToAndStop(0, true);
          setReady(true);
          // O hover/foco que começou durante o carregamento foi descartado por `play`: reconfere agora.
          if (isEngaged(trigger)) play();
        });
      });

    // Só carrega quando o ícone entra (ou está para entrar) na tela.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        start();
      },
      { rootMargin: '200px' },
    );
    observer.observe(container);

    trigger.addEventListener('pointerenter', play);
    trigger.addEventListener('focusin', play);
    return () => {
      cancelled = true;
      observer.disconnect();
      trigger.removeEventListener('pointerenter', play);
      trigger.removeEventListener('focusin', play);
      anim?.destroy();
    };
  }, [name]);

  return (
    <span className={cn('relative inline-flex shrink-0', className)} aria-hidden>
      <span ref={ref} className={cn('absolute inset-0 [&_svg]:!size-full', !ready && 'invisible')} />
      <span className={cn('flex size-full [&_svg]:size-full', ready && 'invisible')}>{children}</span>
    </span>
  );
}
