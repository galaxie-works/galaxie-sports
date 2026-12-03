import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { sportPreferenceOrder } from './sport-order.js';

describe('sportPreferenceOrder (#1452)', () => {
  it('ordena pela posição na lista única, futebol primeiro', () => {
    const q = new PgDialect().sqlToQuery(sportPreferenceOrder(sql`${sql.identifier('sport')}`));
    expect(q.sql).toBe(
      `array_position(ARRAY['football', 'afl', 'baseball', 'basketball', 'formula-1', 'handball', 'hockey', 'mma', 'nba', 'american-football', 'rugby', 'volleyball']::text[], "sport"::text) asc nulls last`,
    );
    expect(q.params).toEqual([]);
  });
});
