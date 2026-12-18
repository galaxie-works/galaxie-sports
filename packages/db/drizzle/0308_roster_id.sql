-- #2104, passo 1 de 3: chave própria para core.roster. Coluna sem default (não reescreve a tabela), depois o default
-- (só vale para as linhas novas) e o preenchimento das que já existem. O UPDATE trava só as linhas do roster, e o
-- ingestor, que escreve nele, espera o fim da migration.
ALTER TABLE "core"."roster" ADD COLUMN IF NOT EXISTS "id" uuid;--> statement-breakpoint
ALTER TABLE "core"."roster" ALTER COLUMN "id" SET DEFAULT public.uuid_generate_v7();--> statement-breakpoint
UPDATE "core"."roster" SET "id" = public.uuid_generate_v7() WHERE "id" IS NULL;
