-- #1884 (épico #904): no Brasil o valor de referência do Prêmio sai da vitrine do torcedor e fica só no regulamento
-- da Campanha (decisão do Wagner em 05/12/2026, antes do parecer R1). Só grava onde a ficha BR ainda não escolheu.
WITH changed AS (
  UPDATE engage.country_policy cp
     SET policy = jsonb_set(cp.policy, '{prizeCampaign}',
                            COALESCE(cp.policy->'prizeCampaign', '{}'::jsonb) || '{"showValueToFan":false}'::jsonb),
         version = cp.version + 1,
         updated_by = 'migration',
         updated_at = now()
   WHERE cp.country = 'BR'
     AND NOT (COALESCE(cp.policy->'prizeCampaign', '{}'::jsonb) ? 'showValueToFan')
  RETURNING cp.country, cp.version, cp.policy
)
INSERT INTO engage.country_policy_log (country, version, policy, changed_by, reason)
SELECT country, version, policy, 'migration', 'valor do Prêmio fora da vitrine do torcedor no Brasil (#1884)' FROM changed;
