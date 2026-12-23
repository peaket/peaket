// 같은 이의가 동시에, 또는 다른 파드로 두 번 올 때의 실제 PostgreSQL 시험(계획 FEAT-partner-merch-money-2026-12-23 MV-13, ADR-0525 결정 5).
// 정본: docs/api/guidelines.md §4(처리 중이면 잠깐 기다렸다가 처음 답을 주거나 409 idempotency-request-in-progress). 순서대로 온 경우는 test/settlement-dispute-idempotency.test.ts가 본다.
import 'reflect-metadata';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { DrizzleSettlementStore, ManualPortonePayoutGateway, MemoryReauthVerifier, MemorySettlementPaymentSource, SettlementModule, Settlements, UnavailableTossPayoutGateway } from '../src/modules/settlement/index.js';
import { CountingProducts, FakeIdentity, productItem, quiet, RecordingCaseNotice } from '../test/settlement-flow-support.js';
import { noApprovals, noSaleSuspensions } from '../test/settlement-support.js';
import { failingWrites, type FailingWrites } from './failing-writes.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-11-18T01:00:00.000Z');
const BODY = JSON.stringify({ reasonCode: 'OTHER', detail: '배송비가 빠졌습니다' });

let pgc: PostgresContainer;
/** 남은 것을 세는 연결. 두 파드의 연결은 앱 역할이다(이름의 admin이 가른다, packages/platform/test-int/app-role-connection.ts) */
let admin: Database;
const databases: Database[] = [];
/** 파드마다: n번째 쓰기를 실패시킨다 */
const writes: FailingWrites[] = [];
const pods: Awaited<ReturnType<typeof createService>>[] = [];
const identity = new FakeIdentity();
const products = new CountingProducts();
const cases = new RecordingCaseNotice();

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  for (const name of ['mv13-pod-a', 'mv13-pod-b']) {
    const db = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: name });
    databases.push(db);
    writes.push(failingWrites(db));
    const clock = fakeClock({ now: NOW });
    pods.push(
      await createService({
        name: 'payment-svc',
        module: SettlementModule.register({
          store: new DrizzleSettlementStore(db, clock),
          payments: new MemorySettlementPaymentSource(),
          products,
          approvals: noApprovals,
          saleSuspensions: noSaleSuspensions,
          eventCommission: { rateBp: async () => 1000 },
          gateways: [new ManualPortonePayoutGateway(), new UnavailableTossPayoutGateway()],
          reauth: new MemoryReauthVerifier(),
          caseNotice: cases,
        }),
        env: { PEAKET_ENV: 'ci' },
        clock,
        logDestination: quiet(),
        adminAuthz: identity,
      }),
    );
  }
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 1, applicationName: 'mv13-admin' });
  await ensureOutboxPartitions(admin, fakeClock({ now: NOW }), { daysAhead: 7 });
}, 180_000);
afterAll(async () => {
  for (const p of pods) await p.close();
  for (const d of [...databases, admin]) await d?.close();
  pgc?.stop();
});

/** 통지된 상품 정산서 하나 */
async function notified() {
  const promoterId = randomUUID();
  products.rows = [productItem({ promoterId, basisDate: '2026-11-10' })];
  const { items } = await pods[0]!.app.get(Settlements).calculateProduct({ periodStart: '2026-11-09', periodEnd: '2026-11-15' });
  const statementId = items[0]!.statementId;
  const headers = { ...identity.partner(promoterId), 'content-type': 'application/json', 'idempotency-key': randomUUID() };
  const send = (pod: number, over: Record<string, string> = {}) => pods[pod]!.http.inject({ method: 'POST', url: `/v1/partner/settlements/${statementId}/disputes`, headers: { ...headers, ...over }, payload: BODY });
  return { statementId, send };
}
const traces = async (statementId: string) => {
  const count = async (sql: string) => Number((await admin.pool.query<{ n: string }>(sql, [statementId])).rows[0]!.n);
  return {
    rows: await count('select count(*) as n from statement_dispute where statement_id = $1'),
    audits: await count("select count(*) as n from settlement_statement_audit where statement_id = $1 and to_status = 'DISPUTED'"),
    events: await count("select count(*) as n from outbox where convert_from(payload, 'UTF8')::jsonb ->> 'statementId' = $1::text and convert_from(payload, 'UTF8')::jsonb ->> 'type' = 'STATEMENT_DISPUTED'"),
    cases: cases.opened.filter((c) => c.statementId === statementId).length,
  };
};
const ONCE = { rows: 1, audits: 1, events: 1, cases: 1 };

test('[ASVS v5.0.0-2.3.4] MV-13 ⑥ 두 파드에 같은 키의 이의가 한꺼번에 와도 이의 행·감사·사건·처리함 건이 하나이고, 못 받았다고 하지 않는다', async () => {
  for (let round = 0; round < 5; round += 1) {
    const s = await notified();
    const answers = await Promise.all([s.send(0), s.send(1), s.send(0), s.send(1)]);
    // 처리 중이라 기다리지 못했으면 같은 키로 다시 보내라는 409만 된다. 상태가 맞지 않는다는 409는 접수된 이의를 실패로 보이게 한다
    for (const a of answers) if (a.statusCode !== 202) expect([a.statusCode, a.payload]).toEqual([409, expect.stringContaining('idempotency-request-in-progress')]);
    expect(answers.map((a) => a.statusCode)).toContain(202);
    expect(await traces(s.statementId)).toEqual(ONCE);
  }
});

test('MV-13 ⑦ 한 파드가 접수한 이의를 다른 파드에 다시 보내도 처음 답이고, 다른 키면 409다', async () => {
  const s = await notified();
  expect((await s.send(0)).statusCode).toBe(202);
  expect((await s.send(1)).statusCode).toBe(202);
  const another = await s.send(1, { 'idempotency-key': randomUUID() });
  expect([another.statusCode, another.payload]).toEqual([409, expect.stringContaining('settlement-not-disputable')]);
  expect(await traces(s.statementId)).toEqual(ONCE);
});

test('[ASVS v5.0.0-2.3.4] MV-13 ⑨ 접수하다 어느 쓰기가 실패해도, 같은 키로 다시 보내면 202이고 이의 행·감사·사건이 하나씩이다', async () => {
  const failed: { hit: string; status: number }[] = [];
  const wrong: unknown[] = [];
  for (let n = 1; ; n += 1) {
    expect(n, '실패시킬 쓰기가 끝나지 않는다').toBeLessThan(50);
    const s = await notified();
    const { hit, value: first } = await writes[0]!.during(n, () => s.send(0));
    const again = await s.send(1);
    const { rows, audits, events } = await traces(s.statementId);
    if (JSON.stringify([again.statusCode, rows, audits, events]) !== '[202,1,1,1]') wrong.push({ 실패한쓰기: hit, 처음: first?.statusCode, 다시: again.statusCode, rows, audits, events });
    if (hit === undefined) break;
    failed.push({ hit, status: first!.statusCode });
  }
  // 이의를 남기지 못한 실패가 실제로 있었다(커밋 뒤의 표시 쓰기가 실패한 것은 처음 답이 202다)
  expect(failed.filter((x) => x.status >= 500).length, '접수가 한 번도 실패하지 않았다').toBeGreaterThan(0);
  expect(wrong).toEqual([]);
});
