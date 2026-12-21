-- Autovacuum por tabela, espaço para HOT nas linhas de batimento e lz4 no JSON grande (#2288, #2290).
-- Só muda parâmetros de armazenamento: nada é reescrito. O fillfactor vale para páginas novas e o lz4 para valores
-- gravados daqui em diante; o que já está no disco continua legível como está.
-- O padrão global (20% de linhas mortas) deixa tabela grande semanas sem vacuum.
ALTER TABLE "core"."event" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);--> statement-breakpoint
ALTER TABLE "core"."provider_map" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);--> statement-breakpoint
ALTER TABLE "ops"."sync_cursor" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);--> statement-breakpoint
ALTER TABLE "raw"."api_response" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);--> statement-breakpoint
-- Poucas linhas e milhões de updates: metade da página livre para o update ficar nela, sem tocar nos índices.
ALTER TABLE "ops"."runtime_env" SET (fillfactor = 50);--> statement-breakpoint
ALTER TABLE "api"."webhook_cursor" SET (fillfactor = 50);--> statement-breakpoint
ALTER TABLE "api"."change_feed_cursor" SET (fillfactor = 50);--> statement-breakpoint
-- lz4 comprime e abre mais rápido que o pglz padrão.
ALTER TABLE "raw"."api_response" ALTER COLUMN "body" SET COMPRESSION lz4;--> statement-breakpoint
ALTER TABLE "core"."football_fixture" ALTER COLUMN "summary" SET COMPRESSION lz4, ALTER COLUMN "detail" SET COMPRESSION lz4;
