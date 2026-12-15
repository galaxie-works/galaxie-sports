-- #2566: os valores do casamento da lista de canais saem em inglês na API pública (contrato com o
-- integrador). Reescreve o que já está gravado no jsonb: match exato/feed_generico/nome_divergente/
-- sem_canal_na_lista → exact/generic_feed/name_mismatch/not_in_list e origin codigo/ia/cliente →
-- code/ai/client. Troca só o par chave/valor inteiro do JSON ("match": "exato"), nunca texto solto
-- de nome ou nota. Expansão: o código novo já lê os dois formatos (normalizeStoredMatches) e o antigo
-- não roda depois do deploy. Idempotente.
UPDATE "api"."tenant_channel_list"
SET
  "proposed" = replace(replace(replace(replace(replace(replace(replace("proposed"::text,
    '"match": "exato"', '"match": "exact"'),
    '"match": "feed_generico"', '"match": "generic_feed"'),
    '"match": "nome_divergente"', '"match": "name_mismatch"'),
    '"match": "sem_canal_na_lista"', '"match": "not_in_list"'),
    '"origin": "codigo"', '"origin": "code"'),
    '"origin": "ia"', '"origin": "ai"'),
    '"origin": "cliente"', '"origin": "client"')::jsonb,
  "confirmed" = CASE WHEN "confirmed" IS NULL THEN NULL ELSE
    replace(replace(replace(replace(replace(replace(replace("confirmed"::text,
    '"match": "exato"', '"match": "exact"'),
    '"match": "feed_generico"', '"match": "generic_feed"'),
    '"match": "nome_divergente"', '"match": "name_mismatch"'),
    '"match": "sem_canal_na_lista"', '"match": "not_in_list"'),
    '"origin": "codigo"', '"origin": "code"'),
    '"origin": "ia"', '"origin": "ai"'),
    '"origin": "cliente"', '"origin": "client"')::jsonb END
WHERE "proposed"::text ~ '"(match|origin)": "(exato|feed_generico|nome_divergente|sem_canal_na_lista|codigo|ia|cliente)"'
   OR "confirmed"::text ~ '"(match|origin)": "(exato|feed_generico|nome_divergente|sem_canal_na_lista|codigo|ia|cliente)"';
