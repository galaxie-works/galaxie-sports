'use client';

import { useQuery } from '@tanstack/react-query';
import { BookOpen, CalendarDays, ChevronRight, Compass, Globe2, Trophy } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense, useEffect, useRef, useSyncExternalStore } from 'react';

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import { CLIENT_NAV } from '@/components/client/client-nav-shared';
import { useInExample } from '@/components/example/example-provider';
import { LIVE_HREF, LiveNavItem } from '@/components/live/live-nav-item';
import { AnimatedSportIcon } from '@/components/sport/animated-sport-icon';
import { CountryFlag } from '@/components/sport/country-flag';
import { SidebarSearchButton } from '@/components/search/search-button';
import { getActiveSection, getActiveSectionServer, subscribeActiveSection } from '@/lib/active-section';
import { authClient } from '@/lib/auth/client';
import { canAccessClientPanel } from '@/lib/auth/roles';
import { DOCS_NAV } from '@/lib/docs';
import { useHydrated } from '@/hooks/use-hydrated';
import { useI18n } from '@/lib/i18n/client';
import { apiLocale } from '@/lib/i18n/config';
import { fill } from '@/lib/i18n/text';
import { countryName, EQUESTRIAN_NAV, FAMILIES, MULTISPORT_NAV, type NavItem } from '@/lib/navigation';
import { fetchNavigationCountries, menuCountries, NAV_COUNTRIES_QUERY_KEY } from '@/lib/navigation-countries';
import { topLevelClick } from '@/lib/trail';

import { UserMenu } from './user-menu';

/** Ativo pelo caminho da URL ou, numa página fora do menu (jogo, time…), pelo pai de topo dela. */
function isActive(pathname: string | null, href: string, section: string | null = null) {
  if (pathname === null) return false;
  if (section === href) return true;
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({
  item,
  label,
  pathname,
  section,
}: {
  item: NavItem & { slug?: string };
  label: string;
  pathname: string | null;
  section: string | null;
}) {
  const Icon = item.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive(pathname, item.href, section)}
        tooltip={label}
        render={<Link href={item.href} onClick={topLevelClick(item.href)} />}
      >
        {item.slug ? (
          <AnimatedSportIcon slug={item.slug} className="size-4">
            <Icon />
          </AnimatedSportIcon>
        ) : (
          <Icon />
        )}
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

const EXPLORE_HREF = '/';

/** Atalhos para as seções da página Explorar (Ao vivo entra à parte, com o contador). */
const EXPLORE_SECTIONS = [
  { id: 'sports', href: '/sports', icon: Trophy },
  { id: 'countries', href: '/countries', icon: Globe2 },
  { id: 'agenda', href: '/schedule', icon: CalendarDays },
] as const;

/**
 * Explorar: o item leva à página (catálogo inteiro) e a seta abre os subitens com as seções dela.
 * Começa aberto; com a sidebar recolhida em ícones, os subitens somem e fica só o atalho da página.
 */
function ExploreNavItem({ pathname, section }: { pathname: string | null; section: string | null }) {
  const { t } = useI18n();
  const label = t.nav.explore.title;
  const sectionLabels = {
    sports: t.nav.explore.sports,
    countries: t.nav.explore.countries,
    agenda: t.nav.explore.index.agendaTitle,
  };
  const liveActive = isActive(pathname, LIVE_HREF);
  // só na página da seção: numa filha (`/sports/football`, `/countries/br`) acende o item específico dela
  const activeSection = EXPLORE_SECTIONS.find((s) => pathname === s.href || section === s.href);
  return (
    <Collapsible defaultOpen render={<SidebarMenuItem />}>
      <SidebarMenuButton
        // com um subitem aceso, só ele acende (o pai fica para a página Explorar e as filhas dela)
        isActive={!activeSection && !liveActive && isActive(pathname, EXPLORE_HREF, section)}
        tooltip={label}
        render={<Link href={EXPLORE_HREF} onClick={topLevelClick(EXPLORE_HREF)} />}
      >
        <Compass />
        <span>{label}</span>
      </SidebarMenuButton>
      <SidebarMenuAction
        aria-label={fill(t.shell.sidebar.toggle, { label })}
        render={<CollapsibleTrigger />}
        className="aria-expanded:[&>svg]:rotate-90"
      >
        <ChevronRight className="transition-transform motion-reduce:transition-none" />
      </SidebarMenuAction>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <SidebarMenuSub>
          {EXPLORE_SECTIONS.map(({ id, href, icon: Icon }) => (
            <SidebarMenuSubItem key={id}>
              <SidebarMenuSubButton
                isActive={activeSection?.id === id}
                render={<Link href={href} onClick={topLevelClick(href)} />}
              >
                <Icon />
                <span>{sectionLabels[id]}</span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
          <LiveNavItem active={liveActive} />
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * O caminho atual é dado de URL (runtime): fica atrás de Suspense para não bloquear o prerender. E só é
 * lido depois de hidratar: numa rota estática alcançada pela reescrita do proxy (`/live` →
 * `/pt-BR/live`), o HTML prerenderizado e o navegador veem caminhos diferentes, e o erro de
 * hidratação deixava o menu travado no fallback (nenhum item aceso até recarregar).
 */
function CurrentSidebarNav() {
  const routePathname = usePathname();
  const hydrated = useHydrated();
  const pathname = hydrated ? routePathname : null;
  const section = useSyncExternalStore(subscribeActiveSection, getActiveSection, getActiveSectionServer);
  const { isMobile, setOpenMobile } = useSidebar();
  // No celular o menu é uma gaveta por cima da página: fecha quando a navegação acontece. A gaveta
  // monta este componente ao abrir, então compara com o caminho de quando abriu (não fecha ao montar).
  const openedAt = useRef(pathname);
  useEffect(() => {
    if (openedAt.current === pathname) return;
    openedAt.current = pathname;
    if (isMobile) setOpenMobile(false);
  }, [pathname, isMobile, setOpenMobile]);
  return <SidebarNav pathname={pathname} section={section} />;
}

/** Painel do cliente (cliente e admin): visão geral, chaves publicáveis e o Builder. */
function ClientNavGroup({ pathname }: { pathname: string | null }) {
  const { t } = useI18n();
  const { data } = authClient.useSession();
  if (!canAccessClientPanel(data?.user.role)) return null;
  // dentro do painel o menu agrupado da página (ClientSideNav, que filtra por estado, cargo e módulo) já lista as
  // áreas: aqui fica só a entrada do painel, sem repetir a lista (#2672)
  if (isActive(pathname, '/client')) {
    return (
      <SidebarGroup>
        <SidebarGroupLabel>{t.shell.sidebar.client}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {CLIENT_NAV.filter(({ href }) => href === '/client').map(({ id, href, icon: Icon }) => (
              <SidebarMenuItem key={id}>
                <SidebarMenuButton
                  isActive
                  tooltip={t.client.title}
                  render={<Link href={href} onClick={topLevelClick(href)} />}
                >
                  <Icon />
                  <span>{t.client.title}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  }
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{t.shell.sidebar.client}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {CLIENT_NAV.map(({ id, href, icon: Icon }) => (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton
                // a visão geral só acende nela mesma (as outras áreas são filhas de /client)
                isActive={href === '/client' ? pathname === href : isActive(pathname, href)}
                tooltip={t.client.nav[id]}
                render={<Link href={href} onClick={topLevelClick(href)} />}
              >
                <Icon />
                <span>{t.client.nav[id]}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

/**
 * Países do menu: os de /v1/navigation (do banco: os que têm liga nacional de primeira divisão no catálogo), buscados
 * no navegador e guardados por 1 hora, como as bandeiras. Antes de hidratar, enquanto carrega, com a API fora do ar e
 * no exemplo público (sem sessão), a lista de reserva.
 */
function useNavCountries() {
  const { locale, t } = useI18n();
  const hydrated = useHydrated();
  const inExample = useInExample();
  const { data } = useQuery({
    queryKey: [NAV_COUNTRIES_QUERY_KEY, locale],
    queryFn: () => fetchNavigationCountries(fetch, apiLocale(locale)),
    staleTime: 60 * 60 * 1000,
    retry: 1,
    enabled: !inExample,
  });
  const list = menuCountries(data, hydrated);
  return list.map((c) => ({ ...c, label: countryName(t, locale, c.code, c.name) }));
}

function SidebarNav({ pathname, section = null }: { pathname: string | null; section?: string | null }) {
  const { t } = useI18n();
  const countries = useNavCountries();
  return (
    <SidebarContent>
      <ClientNavGroup pathname={pathname} />
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <ExploreNavItem pathname={pathname} section={section} />
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>

      <SidebarGroup>
        <SidebarGroupLabel>{t.shell.sidebar.sports}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {/* por família de esporte (Basquete reúne basquete e NBA), não por API do fornecedor */}
            {FAMILIES.map((item) => (
              <NavLink
                key={item.href}
                item={item}
                label={t.nav.families[item.id]}
                pathname={pathname}
                section={section}
              />
            ))}
            <NavLink item={EQUESTRIAN_NAV} label={t.nav.equestrian} pathname={pathname} section={section} />
            <NavLink item={MULTISPORT_NAV} label={t.nav.multisport} pathname={pathname} section={section} />
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>

      <SidebarGroup className="group-data-[collapsible=icon]:hidden">
        <SidebarGroupLabel>{t.shell.sidebar.countries}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {countries.map((c) => (
              <SidebarMenuItem key={c.code}>
                <SidebarMenuButton
                  isActive={isActive(pathname, c.href, section)}
                  render={<Link href={c.href} onClick={topLevelClick(c.href)} />}
                >
                  <CountryFlag code={c.code} />
                  <span>{c.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>

      <SidebarGroup>
        <SidebarGroupLabel className="gap-2">
          <BookOpen aria-hidden />
          {t.shell.sidebar.docs}
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {DOCS_NAV.map((d) => {
              const Icon = d.icon;
              return (
                <SidebarMenuItem key={d.href}>
                  {/* Rotas dos guias são irmãs (/docs e /docs/...): ativo só na própria página. */}
                  <SidebarMenuButton
                    isActive={pathname === d.href}
                    tooltip={t.code.docsNav[d.id].label}
                    render={<Link href={d.href} onClick={topLevelClick(d.href)} />}
                  >
                    <Icon />
                    <span>{t.code.docsNav[d.id].label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </SidebarContent>
  );
}

/** Termos e privacidade também na área logada (onde o player do YouTube toca), como no login e no site. */
function LegalLinks() {
  const { t } = useI18n();
  return (
    <nav className="text-muted-foreground flex gap-4 px-2 pb-1 text-xs group-data-[collapsible=icon]:hidden">
      <a href="/terms" className="hover:text-foreground underline-offset-4 hover:underline">
        {t.auth.about.terms}
      </a>
      <a href="/privacy" className="hover:text-foreground underline-offset-4 hover:underline">
        {t.auth.about.privacy}
      </a>
    </nav>
  );
}

export function AppSidebar() {
  return (
    // `data-app-sidebar`: o script de Ajustes acha este menu antes de hidratar (`SettingsSidebarPrepaint`)
    <Sidebar collapsible="icon" data-app-sidebar="">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/" onClick={topLevelClick('/')} />}>
              {/* Símbolo da Galaxie (planeta): cabe no slot do ícone e segue visível com a sidebar recolhida. */}
              <img
                src="/brand/galaxie-symbol.png"
                alt=""
                draggable={false}
                className="size-8 shrink-0 object-contain"
              />
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate text-sm font-semibold">Galaxie Sports</span>
                <span className="text-muted-foreground truncate text-xs">Galactical Sports XP</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarSearchButton />
      </SidebarHeader>

      <Suspense fallback={<SidebarNav pathname={null} />}>
        <CurrentSidebarNav />
      </Suspense>

      <SidebarFooter>
        <UserMenu />
        <LegalLinks />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
