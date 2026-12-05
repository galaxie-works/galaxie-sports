'use client';

import {
  Blocks,
  ChevronsUpDown,
  Languages,
  LogOut,
  MessagesSquare,
  SlidersHorizontal,
  Trophy,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { AvatarInfoSkeleton } from '@/components/app-shell/skeletons';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { authClient } from '@/lib/auth/client';
import { canAccessAdmin, canAccessClientPanel } from '@/lib/auth/roles';
import type { FanProfile } from '@/lib/fan/profile';
import { initials } from '@/lib/format';
import { useI18n } from '@/lib/i18n/client';
import type { Locale } from '@/lib/i18n/config';
import { clearTrail, topLevelClick } from '@/lib/trail';

import { COMMUNITY_HANDOFF_PATH, FAN_PROFILE_PARAM } from '@/lib/fan/community-app-paths';

import { FanProfileDialog } from './fan-profile-dialog';
import { FAN_TOKEN_CHANGED_EVENT } from '@galaxie/widgets';
import { LanguageSelect } from './language-select';

/**
 * Guarda o idioma escolhido no perfil (é o dos próximos e-mails da pessoa) e limpa a trilha, cujos rótulos
 * estão no idioma anterior.
 */
export async function rememberLocale(locale: Locale) {
  clearTrail();
  await authClient.updateUser({ locale }).catch(() => {});
}

/** Rodapé da sidebar: quem está logado, idioma, atalho para o painel de usuários (admin) e sair. */
export function UserMenu() {
  const { t } = useI18n();
  const { data, isPending, refetch } = authClient.useSession();
  const [fanOpen, setFanOpen] = useState(false);
  // `/community-handoff` manda para cá quem ainda não tem o perfil de torcedor (`?fan-profile=1`)
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(FAN_PROFILE_PARAM) !== '1') return;
    url.searchParams.delete(FAN_PROFILE_PARAM);
    window.history.replaceState(null, '', url);
    setFanOpen(true);
  }, []);

  // Skeleton de largura fixa: o SidebarMenuSkeleton sorteia a largura (Math.random), o que o Next 16 não
  // aceita no prerender e que diverge na hidratação.
  if (isPending) {
    return (
      <LoadingStatus>
        <AvatarInfoSkeleton
          avatarClassName="size-8 rounded-md"
          lines={['h-3.5 w-28', 'h-3 w-36']}
          className="h-12 gap-2 px-2"
        />
      </LoadingStatus>
    );
  }
  if (!data) return null;
  const { user } = data;
  const isAdmin = canAccessAdmin(user.role);
  const isClient = user.role === 'client';

  async function signOut() {
    // A trilha da aba (nomes e endereços que a pessoa abriu, inclusive em Ajustes) não passa para quem
    // entrar em seguida nesta aba.
    clearTrail();
    await authClient.signOut();
    // fecha também a sessão das docs (#1699); sem docs configuradas, a rota manda direto ao login
    window.location.assign('/docs-logout');
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <Avatar className="size-8 rounded-md">
              <AvatarFallback className="rounded-md text-xs">{initials(user.name)}</AvatarFallback>
            </Avatar>
            <div className="grid flex-1 text-left leading-tight">
              <span className="truncate text-sm font-medium">{user.name}</span>
              <span className="text-muted-foreground truncate text-xs">{user.email}</span>
            </div>
            <ChevronsUpDown className="ml-auto size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {isAdmin
                  ? t.shell.userMenu.admin
                  : isClient
                    ? t.shell.userMenu.client
                    : t.shell.userMenu.guest}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            {canAccessClientPanel(user.role) ? (
              <DropdownMenuItem render={<Link href="/client" onClick={topLevelClick('/client')} />}>
                <Blocks />
                {t.shell.userMenu.clientPanel}
              </DropdownMenuItem>
            ) : null}
            {isAdmin ? (
              <DropdownMenuItem
                render={<Link href="/settings/users" onClick={topLevelClick('/settings/users')} />}
              >
                <Users />
                {t.shell.userMenu.users}
              </DropdownMenuItem>
            ) : null}
            {isAdmin ? (
              <DropdownMenuItem render={<Link href="/settings" onClick={topLevelClick('/settings')} />}>
                <SlidersHorizontal />
                {t.shell.userMenu.operations}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onClick={() => setFanOpen(true)}>
              <Trophy />
              {t.shell.userMenu.fanProfile}
            </DropdownMenuItem>
            {/* App da Comunidade (#1026): a demo é o primeiro cliente; a rota pede o código e redireciona */}
            <DropdownMenuItem render={<a href={COMMUNITY_HANDOFF_PATH} />}>
              <MessagesSquare />
              {t.shell.userMenu.communities}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex items-center gap-2">
                <Languages className="size-3.5" aria-hidden />
                {t.shell.userMenu.language}
              </DropdownMenuLabel>
              <div className="px-1.5 pb-1.5">
                <LanguageSelect className="w-full" onBeforeSwitch={rememberLocale} />
              </div>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={signOut}>
              <LogOut />
              {t.shell.userMenu.signOut}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {fanOpen ? (
          <FanProfileDialog
            open
            onOpenChange={(open) => {
              setFanOpen(open);
              if (!open) {
                refetch();
                // os widgets pedem o token de novo (perfil novo, faixa nova)
                document.dispatchEvent(new Event(FAN_TOKEN_CHANGED_EVENT));
              }
            }}
            initial={{
              nickname: user.fanNickname ?? undefined,
              ageBand: (user.fanAgeBand as FanProfile['ageBand'] | null) ?? undefined,
              country: (user.fanCountry as FanProfile['country'] | null) ?? undefined,
            }}
          />
        ) : null}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
