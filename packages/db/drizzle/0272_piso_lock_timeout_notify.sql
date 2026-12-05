-- #1841: o commit que entrega um NOTIFY pega a trava global da fila de notificações do Postgres. Com o
-- lock_timeout curto do perfil `api` (3 s), uma rajada fazia o próprio COMMIT cair em 55P03 nas escritas
-- que passam pelos gatilhos de captura (core.event, grade, contexto…). A função agora sobe o lock_timeout
-- da transação para pelo menos 30 s (set_config local: vale até o fim da transação e não baixa um valor
-- maior nem o 0 = sem limite). Mesmo piso que o app aplica em `publishChange` (#1710). Efeito aceito: o piso vale
-- para o resto da transação depois do gatilho, não só para o commit (não há como subir só no commit). Só substitui
-- o corpo da função, com a mesma assinatura: expandir.
CREATE OR REPLACE FUNCTION ops.publish_change(p_topic text, p_entity_type text, p_entity_id text, p_payload jsonb DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  v_id bigint;
  v_lock interval := current_setting('lock_timeout')::interval;
BEGIN
  IF v_lock > interval '0' AND v_lock < interval '30s' THEN
    PERFORM set_config('lock_timeout', '30s', true);
  END IF;
  SELECT id INTO v_id FROM ops.change_feed
   WHERE created_at = now() AND topic = p_topic AND entity_type = p_entity_type AND entity_id = p_entity_id
   ORDER BY id DESC LIMIT 1
   FOR UPDATE;
  IF v_id IS NULL THEN
    INSERT INTO ops.change_feed (topic, entity_type, entity_id, payload, created_at)
    VALUES (p_topic, p_entity_type, p_entity_id, p_payload, now())
    RETURNING id INTO v_id;
  ELSE
    UPDATE ops.change_feed SET payload = ops.merge_change_payload(payload, p_payload) WHERE id = v_id;
  END IF;
  PERFORM pg_notify('ops_change_feed', v_id::text);
  RETURN v_id;
END
$$;
