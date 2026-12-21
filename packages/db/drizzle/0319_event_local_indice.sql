-- galaxie:concurrently
-- Jogos de um local, na página dele e em `GET /v1/events?venue=` (#119).
CREATE INDEX IF NOT EXISTS "event_venue_starts_idx" ON "core"."event" USING btree ("venue_id","starts_at");
