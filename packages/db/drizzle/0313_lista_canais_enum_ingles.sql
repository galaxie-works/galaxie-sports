-- contrair (#2566): reescreve no jsonb da lista de canais os valores gravados em português antes do #2569
-- (match: exato, feed_generico, nome_divergente, sem_canal_na_lista; origin: codigo, ia, cliente). O código no ar
-- desde o #2569 já grava os valores em inglês e lê os dois; depois deste UPDATE a leitura deixa de converter.
-- Só troca a chave que tem valor antigo: o resto de cada casamento (país, canais, nota) fica como está.
UPDATE "api"."tenant_channel_list" t
   SET "proposed" = (
         SELECT coalesce(jsonb_agg(
                  e.m || jsonb_strip_nulls(jsonb_build_object(
                    'match', '{"exato":"exact","feed_generico":"generic_feed","nome_divergente":"name_mismatch","sem_canal_na_lista":"not_in_list"}'::jsonb -> (e.m ->> 'match'),
                    'origin', '{"codigo":"code","ia":"ai","cliente":"client"}'::jsonb -> (e.m ->> 'origin')))
                  ORDER BY e.i), '[]'::jsonb)
           FROM jsonb_array_elements(t."proposed") WITH ORDINALITY AS e(m, i)),
       "confirmed" = CASE
         WHEN t."confirmed" IS NULL OR jsonb_typeof(t."confirmed" -> 'matches') IS DISTINCT FROM 'array' THEN t."confirmed"
         ELSE jsonb_set(t."confirmed", '{matches}', (
           SELECT coalesce(jsonb_agg(
                    e.m || jsonb_strip_nulls(jsonb_build_object(
                      'match', '{"exato":"exact","feed_generico":"generic_feed","nome_divergente":"name_mismatch","sem_canal_na_lista":"not_in_list"}'::jsonb -> (e.m ->> 'match'),
                      'origin', '{"codigo":"code","ia":"ai","cliente":"client"}'::jsonb -> (e.m ->> 'origin')))
                    ORDER BY e.i), '[]'::jsonb)
             FROM jsonb_array_elements(t."confirmed" -> 'matches') WITH ORDINALITY AS e(m, i)))
       END
 WHERE jsonb_path_exists(t."proposed", '$[*] ? (@.match like_regex "^(exato|feed_generico|nome_divergente|sem_canal_na_lista)$" || @.origin like_regex "^(codigo|ia|cliente)$")')
    OR jsonb_path_exists(coalesce(t."confirmed" -> 'matches', '[]'::jsonb), '$[*] ? (@.match like_regex "^(exato|feed_generico|nome_divergente|sem_canal_na_lista)$" || @.origin like_regex "^(codigo|ia|cliente)$")');
