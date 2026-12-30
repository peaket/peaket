// 매표소 환불의 결제 도구 승인을 실제 표에 넣는다(ADR-0690, BX-T16, ops 0138·0139).
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzlePaymentOpsApprovalStore } from '../src/modules/approvals/adapters/db/drizzle-store.js';
import type { PaymentOpsApprovalRecord } from '../src/modules/approvals/domain/payment-ops.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const AT = new Date('2026-12-31T09:00:00.000Z');
let pg: PostgresContainer;
let db: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateOps(pg.url);
  db = createDatabase({ url: pg.url, applicationName: 'ops-payment-ops-walkup', max: 2 });
}, 240_000);
afterAll(async () => {
  await db?.close();
  pg?.stop();
});

function resend(): PaymentOpsApprovalRecord {
  const cancellationId = randomUUID();
  return {
    approvalId: randomUUID(),
    kind: 'PAYMENT_REFUND_RESEND',
    targetRef: cancellationId,
    amount: 100_000,
    reasonCode: 'PAYMENT_REFUND_RESEND',
    reasonText: '결제사가 거절한 매표소 환불',
    requestedBy: randomUUID(),
    requesterRole: 'operator',
    requiredApprovals: 2,
    status: 'PENDING_APPROVAL',
    closeReason: null,
    approverId: null,
    createdAt: AT,
    updatedAt: AT,
    version: 1,
    action: 'REFUND_RESEND',
    domain: 'WALKUP',
    targetId: cancellationId,
    orderId: randomUUID(),
    cancellationId,
    attempt: 0,
    pg: 'TOSS',
    precheck: {} as PaymentOpsApprovalRecord['precheck'],
    result: null,
    resultCode: null,
    executedAt: null,
    approvals: [],
    approvedAt: null,
  };
}

test('BX-T16 ⑭ 매표소 환불의 승인을 저장하고, 같은 환불에 열린 승인은 하나뿐이다', async () => {
  const store = new DrizzlePaymentOpsApprovalStore(db);
  const first = resend();
  expect(await store.insert(first)).toMatchObject({ created: true });
  expect(await store.find(first.approvalId)).toMatchObject({ domain: 'WALKUP', targetId: first.targetId, amount: 100_000 });
  expect(await store.insert({ ...first, approvalId: randomUUID() })).toBe('open-conflict');
});

test('BX-T16 ⑮ 모르는 대상 종류는 표가 받지 않는다', async () => {
  await expect(new DrizzlePaymentOpsApprovalStore(db).insert({ ...resend(), domain: 'OTHER' as never })).rejects.toThrow();
  expect((await db.pool.query("select 1 from payment_ops_action where domain = 'OTHER'")).rowCount).toBe(0);
});
