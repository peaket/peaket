// 통합 시험의 한 행 넣기. 시험이 말하고 싶은 칸만 주고 나머지는 스키마를 보고 채운다.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';

/** Database나, 트랜잭션을 쥔 연결 하나({ pool: client }) */
export interface SeedTarget {
  pool: { query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>> };
}

/** NOT NULL인데 기본값이 없는 칸을 뜻 없는 값으로 채워 넣는다. 뜻이 있는 칸은 부르는 쪽이 준다 */
export async function seedRow(db: SeedTarget, table: string, values: Record<string, unknown>): Promise<void> {
  const [schema, name] = table.includes('.') ? table.split('.') : ['public', table];
  const { rows } = await db.pool.query<{ column_name: string; data_type: string }>(
    `select column_name, data_type from information_schema.columns where table_schema = $1 and table_name = $2 and is_nullable = 'NO' and column_default is null and is_generated = 'NEVER'`,
    [schema, name],
  );
  // 정해진 값만 받는 칸은 검사 제약의 첫 값을 넣는다
  const checks = await db.pool.query<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where contype = 'c' and conrelid = $1::regclass`, [table]);
  const allowed = new Map(checks.rows.flatMap((c) => [...c.def.matchAll(/\(?(\w+) = (?:ANY \(ARRAY\[)?'([^']+)'/g)].map((m) => [m[1]!, m[2]!] as const)).reverse());
  const filler = (type: string): unknown => (type === 'uuid' ? randomUUID() : type.startsWith('timestamp') ? new Date(Date.now() - 10 * 86_400_000) : /int|numeric/.test(type) ? 1 : type === 'boolean' ? false : type === 'bytea' ? Buffer.from(randomUUID()) : type.startsWith('json') ? '{}' : `x-${randomUUID()}`);
  const row: Record<string, unknown> = { ...Object.fromEntries(rows.map((r) => [r.column_name, allowed.get(r.column_name) ?? filler(r.data_type)])), ...values };
  const columns = Object.keys(row);
  await db.pool.query(`insert into ${table} (${columns.map((c) => `"${c}"`).join(',')}) values (${columns.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row));
}
