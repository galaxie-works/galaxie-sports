import { SearchX } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { getT } from '@/lib/i18n/server';

/**
 * Página de não encontrado da demo (#1646), no idioma da rota (`[locale]`): entidade que não existe (`orNotFound` →
 * `notFound()`) e endereço fora das rotas. Sem ela, o Next mostrava a 404 padrão, em inglês e sem o shell.
 */
export async function NotFoundView() {
  const t = (await getT()).common.notFoundPage;
  return (
    <Empty className="min-h-[50vh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX />
        </EmptyMedia>
        <EmptyTitle>{t.title}</EmptyTitle>
        <EmptyDescription>{t.description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" render={<Link href="/" />} nativeButton={false}>
          {t.home}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
