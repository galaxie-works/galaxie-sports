import Link from 'next/link';

import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { fill } from '@/lib/i18n/text';

/** Um pedido esperando a equipe, com a data já no fuso e no idioma da tela. */
export interface PendingLegalExport {
  id: string;
  tenantId: string;
  tenantName: string;
  profileId: string;
  /** Apelido do torcedor; o Perfil apagado aparece pelo id. */
  fan: string;
  caseRef: string;
  requested: string;
}

/** A ficha do torcedor no painel do cliente, marcando o tenant do pedido (a ficha avisa quando o foco é outro). */
export const legalExportFileHref = (i: Pick<PendingLegalExport, 'tenantId' | 'profileId'>) =>
  `/client/chat/users/${i.profileId}?tenant=${encodeURIComponent(i.tenantId)}`;

/**
 * Pedidos de exportação judicial esperando a equipe Galaxie (#975), em Ajustes › Moderação. A ficha fica no painel
 * do cliente: a equipe escolhe o tenant no seletor e abre a ficha para gerar o arquivo e decidir.
 */
export function LegalExportPending({
  items,
  texts,
}: {
  items: readonly PendingLegalExport[];
  texts: {
    pendingTitle: string;
    pendingDescription: string;
    pendingEmpty: string;
    pendingItem: string;
    openFile: string;
  };
}) {
  return (
    <Frame>
      <FramePanel>
        <FrameHeader>
          <FrameTitle>{texts.pendingTitle}</FrameTitle>
          <FrameDescription>{texts.pendingDescription}</FrameDescription>
        </FrameHeader>
        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">{texts.pendingEmpty}</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {fill(texts.pendingItem, {
                    tenant: i.tenantName,
                    case: i.caseRef,
                    fan: i.fan,
                    date: i.requested,
                  })}
                </span>
                <Link
                  href={legalExportFileHref(i)}
                  className="text-primary text-sm underline-offset-4 hover:underline"
                >
                  {texts.openFile}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </FramePanel>
    </Frame>
  );
}
