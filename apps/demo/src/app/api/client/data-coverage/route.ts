/**
 * Competições que a marca em foco alcança (#1763): o seletor do Builder esconde as de fora. `{ competitions: null }`
 * = todas. A marca sai da sessão, nunca do navegador. (Pasta `data-coverage`: `coverage/` é ignorada pelo git.)
 */
import { coveredCompetitionIds } from '@/lib/builder/coverage';
import { readClientContext } from '@/lib/client/session';

export async function GET(): Promise<Response> {
  const ctx = await readClientContext();
  if (!ctx?.tenant) return Response.json({ competitions: null }, { status: 401 });
  try {
    const competitions = await coveredCompetitionIds(ctx.tenant.id);
    return Response.json({ competitions }, { headers: { 'cache-control': 'private, max-age=60' } });
  } catch (err) {
    // sem a lista, o seletor mostra tudo e a API recusa o que estiver fora (403) ao publicar
    console.error('[cobertura] não foi possível calcular as competições da marca', err);
    return Response.json({ competitions: null });
  }
}
