// F-06-4 예매 제한 실제 PostgreSQL 통합 시험(GAT-310, R-T34·Q-T59).
// ops 0037의 booking_restriction 표에 ACTIVE 행을 쓰고, 10분 다시 보내기 작업의 목록(listActive)과
// 소명 대상 제한 ID → 사건(caseOfRestriction)을 실제 SQL로 읽는다. 0037의 reason_code CHECK가 FRAUD만 받는 것도 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleFraudRestrictions } from '../src/modules/investigations/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const DAY = 86_400_000;

let container: PostgresContainer | undefined;
let database: Database;
let raw: pg.Client;
let rows: DrizzleFraudRestrictions;

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f064-restriction-${process.pid}` });
  await migrateOps(container.url);
  database = createDatabase({ url: container.url, applicationName: 'ops-svc-f064-restriction-int', max: 4 });
  raw = new pg.Client({ connectionString: container.url });
  await raw.connect();
  rows = new DrizzleFraudRestrictions(database);
});

afterAll(async () => {
  await raw?.end().catch(() => undefined);
  await database?.close();
  container?.stop();
});

describe('F-06-4 예매 제한 PostgreSQL', () => {
  test('R-T34 ① 제한 행은 사유 FRAUD로 ACTIVE에 남고 목록·사건 조회가 같은 행을 본다', async () => {
    const accountId = randomUUID();
    const caseId = randomUUID();
    const restrictionId = randomUUID();
    await rows.restrict({ accountId, caseId, restrictionId, version: 1, untilMs: NOW + 30 * DAY, actedBy: randomUUID() });

    const active = await rows.listActive(NOW);
    expect(active.some((r) => r.accountId === accountId && r.restrictionId === restrictionId && r.version === 1)).toBe(true);
    expect(await rows.caseOfRestriction(restrictionId)).toEqual({ caseId, accountId });

    const db = await raw.query('select reason_code, status, version from booking_restriction where id = $1', [restrictionId]);
    expect(db.rows[0]).toEqual({ reason_code: 'FRAUD', status: 'ACTIVE', version: '1' });
  });

  test('R-T34 ⑤ 끝난 제한은 다시 보내기 목록에 없고, 없는 제한 ID는 사건을 돌려주지 않는다', async () => {
    const accountId = randomUUID();
    const caseId = randomUUID();
    const restrictionId = randomUUID();
    await rows.restrict({ accountId, caseId, restrictionId, version: 2, untilMs: NOW + 30 * DAY, actedBy: randomUUID() });
    await rows.lift({ accountId, caseId, restrictionId, version: 3, actedBy: randomUUID() });
    expect((await rows.listActive(NOW)).some((r) => r.accountId === accountId)).toBe(false);
    expect(await rows.caseOfRestriction(restrictionId)).toEqual({ caseId, accountId });
    expect(await rows.caseOfRestriction(randomUUID())).toBeUndefined();
  });

  // F-06-4 구현 시험 이의 13: ops 0060(ADR-0422 결정 6)이 사람 확인 남용 제한(ABUSE)을 더해 사유 코드는 FRAUD·ABUSE다.
  // 거절은 받지 않는 값(SPAM)으로 본다. ABUSE 넣기가 받아들여지는 것은 restriction-execution.int R-T34 ⑤ 세부 18이 본다
  test('Q-T59 ⑥ 사유 코드는 FRAUD·ABUSE만 받고, 끝 시각이 지난 제한은 다시 보내기 목록에 없다', async () => {
    const accountId = randomUUID();
    const caseId = randomUUID();
    const restrictionId = randomUUID();
    await rows.restrict({ accountId, caseId, restrictionId, version: 1, untilMs: NOW + DAY, actedBy: randomUUID() });
    expect((await rows.listActive(NOW)).some((r) => r.accountId === accountId)).toBe(true);
    expect((await rows.listActive(NOW + 2 * DAY)).some((r) => r.accountId === accountId)).toBe(false);

    await expect(
      raw.query("insert into booking_restriction (id, account_id, reason_code, fraud_case_id, confirmed_by, starts_at, ends_at, appeal_due_at, status, version) values ($1,$2,'SPAM',$3,$4,now(),now()+interval '1 day',now()+interval '2 day','ACTIVE',2)", [
        randomUUID(),
        accountId,
        caseId,
        randomUUID(),
      ]),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
