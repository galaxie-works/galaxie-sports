/**
 * Registro de acesso do Chat ao vivo (#975, Marco Civil art. 15): cada mensagem enviada e a primeira reação de uma
 * visita deixam uma linha com Perfil, jogo, IP, navegador e hora. O prazo é o relógio de acesso da ficha do país
 * (`retention.accessLogDays`), separado do relógio de conteúdo das mensagens.
 *
 * Quem só lê a sala não gera linha (não há Perfil a registrar). A reação é o caminho quente (até 10 por segundo por
 * torcedor): só a primeira de cada Perfil, jogo e IP em 10 minutos vira linha.
 */
import { isIP } from 'node:net';
import { chatAccessLog, type ChatAccessKind, type Database } from '@galaxie/db';
import { sql } from 'drizzle-orm';

export interface ChatAccessEntry {
  tenantId: string;
  profileId: string;
  eventId: string;
  kind: ChatAccessKind;
  messageId?: string | null;
  ip: string;
  userAgent?: string | null | undefined;
  at: Date;
  purgeAt: Date;
}

/** O IP como o Postgres aceita em `inet`; o que não for IP (proxy mal configurado) fica de fora. */
export function accessIp(raw: string | undefined): string | null {
  if (!raw) return null;
  // zona do IPv6 (`fe80::1%eth0`): o inet do Postgres não aceita
  const bare = raw.split('%')[0]!;
  const ip = bare.startsWith('::ffff:') && isIP(bare.slice(7)) === 4 ? bare.slice(7) : bare;
  return isIP(ip) ? ip : null;
}

export async function recordChatAccess(db: Database, entry: ChatAccessEntry): Promise<void> {
  await db.insert(chatAccessLog).values({
    tenantId: entry.tenantId,
    profileId: entry.profileId,
    eventId: entry.eventId,
    kind: entry.kind,
    messageId: entry.messageId ?? null,
    ip: entry.ip,
    // o navegador ajuda a identificar o aparelho, mas não pode virar depósito de texto
    userAgent: entry.userAgent ? entry.userAgent.slice(0, 512) : null,
    at: entry.at,
    purgeAt: entry.purgeAt,
  });
}

/**
 * Lembra a última linha de reação por Perfil, jogo e IP; diz se a reação de agora precisa de linha nova. O mapa fica
 * em ordem de gravação: cheio, sai a mais antiga (custo constante no caminho quente). Gravação que falhou devolve a
 * vaga (`forget`), para a próxima reação tentar de novo.
 */
export class ReactionAccessDedup {
  private readonly seen = new Map<string, number>();
  constructor(
    private readonly windowMs = 10 * 60_000,
    private readonly maxKeys = 100_000,
  ) {}

  shouldRecord(key: string, now: number): boolean {
    const last = this.seen.get(key);
    if (last !== undefined && now - last < this.windowMs) return false;
    this.seen.delete(key);
    while (this.seen.size >= this.maxKeys) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
    this.seen.set(key, now);
    return true;
  }

  forget(key: string): void {
    this.seen.delete(key);
  }
}

/** Linhas com o relógio de acesso vencido, em lotes; com várias réplicas, uma apaga de cada vez. */
export async function purgeChatAccessLog(db: Database, now: Date, batchSize = 5000): Promise<number> {
  let total = 0;
  for (;;) {
    const deleted = await db.transaction(async (tx) => {
      const [lock] = await tx.execute<{ ok: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtextextended('chat.access_log:purge', 0)) as ok`,
      );
      if (!lock?.ok) return 0;
      const rows = await tx.execute<{ id: string }>(sql`
        delete from chat.access_log
         where (tenant_id, id) in (select tenant_id, id from chat.access_log
                                    where purge_at <= ${now.toISOString()}::timestamptz
                                      -- ordem judicial: fica até o fim da guarda
                                      and (legal_hold_until is null
                                           or legal_hold_until <= ${now.toISOString()}::timestamptz)
                                    limit ${batchSize})
        returning id`);
      return rows.length;
    });
    total += deleted;
    if (deleted < batchSize) return total;
  }
}

/**
 * Pedidos de exportação judicial (#975) com o relógio de decisões vencido e a guarda já terminada. Poucos por tenant:
 * um DELETE só.
 */
export async function purgeChatLegalExports(db: Database, now: Date): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    delete from chat.legal_export
     where purge_at <= ${now.toISOString()}::timestamptz and hold_until <= ${now.toISOString()}::timestamptz
    returning id`);
  return rows.length;
}
