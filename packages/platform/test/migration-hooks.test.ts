// 마이그레이션 뒤 파티션 DDL은 실행기가 넘긴 같은 연결(client)로 한다(F092M ③, RV092-11).
// 정본: docs/data.md §2 '파티션 표 규칙'(같은 연결), docs/devops.md §7.2 '도구 판정과 실행기 계약',
// 계획 F-09-2 §3.3. 새 연결을 열지 않는 정적 확인은 tools/ci/migration-check.test.mjs의 F092M ③이 맡는다.
import { describe, expect, it } from 'vitest';
import {
  ensureMonthlyPartitionsOnClient,
  ensureOutboxPartitionsOnClient,
  fakeClock,
  type MigrationClient,
  type MigrationQueryResult,
} from '../src/index.js';

const KST = (value: string) => Date.parse(`${value}+09:00`);

type Call = { sql: string; params?: readonly unknown[] };

/** 파티션이 하나도 없는 DB를 흉내 낸다. 모든 질의는 이 객체 하나에 기록된다. */
class FakeClient implements MigrationClient {
  readonly calls: Call[] = [];

  async query(sql: string, params?: readonly unknown[]): Promise<MigrationQueryResult> {
    this.calls.push({ sql, params });
    // partitionTables 조회는 빈 목록(아직 파티션 없음)이다.
    if (/pg_class|pg_inherits/i.test(sql)) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  }

  normalized(): string[] {
    return this.calls.map((call) => call.sql.replace(/\s+/g, ' ').trim());
  }
}

const indexOf = (statements: string[], pattern: RegExp, from = 0) =>
  statements.findIndex((statement, index) => index >= from && pattern.test(statement));

const quote = (name: string) => `"?${name}"?`;

describe('F092M ③ 같은 client로 만드는 파티션 DDL', () => {
  it('F092M ③ ensureOutboxPartitionsOnClient는 같은 client의 BEGIN·SET LOCAL lock_timeout·CREATE TABLE·ATTACH PARTITION·COMMIT로 오늘 파티션을 만든다', async () => {
    const client = new FakeClient();
    const clock = fakeClock({ now: KST('2026-12-11T12:00:00') });
    const result = await ensureOutboxPartitionsOnClient(client, clock, { daysAhead: 0 });

    expect(result.created).toEqual(['outbox_p20261211']);
    const sql = client.normalized();
    const begin = indexOf(sql, /^BEGIN$/i);
    // 계획 §3.3·U-03이 고른 값이다: 같은 트랜잭션 안에서 SET LOCAL lock_timeout = '2s'.
    const lock = indexOf(sql, /^SET LOCAL lock_timeout = '2s'$/i, begin + 1);
    const create = indexOf(sql, new RegExp(`^CREATE TABLE(?: IF NOT EXISTS)? ${quote('outbox_p20261211')} \\(LIKE ${quote('outbox')}`, 'i'), lock + 1);
    const attach = indexOf(sql, new RegExp(`^ALTER TABLE ${quote('outbox')} ATTACH PARTITION ${quote('outbox_p20261211')} FOR VALUES`, 'i'), create + 1);
    const commit = indexOf(sql, /^COMMIT$/i, attach + 1);
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(lock).toBeGreaterThan(begin);
    expect(create).toBeGreaterThan(lock);
    expect(attach).toBeGreaterThan(create);
    expect(commit).toBeGreaterThan(attach);
    expect(sql.filter((statement) => /^BEGIN$/i.test(statement))).toHaveLength(1);
    expect(sql.filter((statement) => /^COMMIT$/i.test(statement))).toHaveLength(1);
  });

  it('F092M ③ ensureMonthlyPartitionsOnClient는 같은 client로 월 파티션 하나를 만들고 만들었을 때 부모를 ANALYZE한다', async () => {
    const client = new FakeClient();
    const clock = fakeClock({ now: KST('2026-12-11T12:00:00') });
    const result = await ensureMonthlyPartitionsOnClient(client, clock, { table: 'seat_hold', key: 'uuidv7', monthsAhead: 0 });

    expect(result.created).toEqual(['seat_hold_p202612']);
    const sql = client.normalized();
    const begin = indexOf(sql, /^BEGIN$/i);
    // 월 파티션도 같은 트랜잭션 안에서 SET LOCAL lock_timeout = '2s'를 쓴다(계획 §3.3·U-03).
    const lock = indexOf(sql, /^SET LOCAL lock_timeout = '2s'$/i, begin + 1);
    const create = indexOf(sql, new RegExp(`^CREATE TABLE(?: IF NOT EXISTS)? ${quote('seat_hold_p202612')} \\(LIKE ${quote('seat_hold')}`, 'i'), lock + 1);
    const attach = indexOf(sql, new RegExp(`^ALTER TABLE ${quote('seat_hold')} ATTACH PARTITION ${quote('seat_hold_p202612')} FOR VALUES`, 'i'), create + 1);
    const commit = indexOf(sql, /^COMMIT$/i, attach + 1);
    const analyze = indexOf(sql, new RegExp(`^ANALYZE ${quote('seat_hold')}$`, 'i'), commit + 1);
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(lock).toBeGreaterThan(begin);
    expect(create).toBeGreaterThan(lock);
    expect(attach).toBeGreaterThan(create);
    expect(commit).toBeGreaterThan(attach);
    expect(analyze).toBeGreaterThan(commit);
  });
});
