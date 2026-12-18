-- #2104, passo 2 de 4: preenche o id das linhas que já existiam. Sem DDL nesta transação: a leitura do roster segue;
-- só a escrita nas linhas que o UPDATE pega espera o fim da migration.
UPDATE "core"."roster" SET "id" = public.uuid_generate_v7() WHERE "id" IS NULL;
