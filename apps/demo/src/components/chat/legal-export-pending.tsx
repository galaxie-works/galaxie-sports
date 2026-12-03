import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { fill } from '@/lib/i18n/text';

/** Um pedido esperando a equipe, com a data já no fuso e no idioma da tela. */
export interface PendingLegalExport {
  id: string;
  tenantName: string;
  caseRef: string;
  requested: string;
}

/**
 * Pedidos de exportação judicial esperando a equipe Galaxie (#975), em Ajustes › Moderação. A ficha fica no painel
 * do cliente: a equipe escolhe o tenant no seletor e abre a ficha para gerar o arquivo e decidir.
 */
export function LegalExportPending({
  items,
  texts,
}: {
  items: readonly PendingLegalExport[];
  texts: { pendingTitle: string; pendingDescription: string; pendingEmpty: string; pendingItem: string };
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
              <li key={i.id} className="py-2">
                {fill(texts.pendingItem, { tenant: i.tenantName, case: i.caseRef, date: i.requested })}
              </li>
            ))}
          </ul>
        )}
      </FramePanel>
    </Frame>
  );
}
