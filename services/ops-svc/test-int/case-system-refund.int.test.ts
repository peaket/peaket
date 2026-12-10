// PRF-175-FIX FX-02 세부 4의 실제 PostgreSQL 18 시험(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §4 FX-02 ③).
// 같은 건에 두 cs_lead가 동시에 '시스템 잘못이 확인된 환불'을 요청하면 실제 DB 조립에서도 201 하나·409 case-already-resolved 하나이고,
// approval_request에 그 대상 행은 하나(건의 고정 승인 ID, 기본 키가 두 번째 저장을 막는다), 건 해결 감사(CS_CASE_UPDATED)는 한 줄이다.
// 정본: transfer-refund §7.1 첫 구현('해결된 건은 다시 고치지 못한다(409)')·§7.2('승인 ID가 멱등키'), ADR-0423 결정 1(승인 ID = UUID 버전 8(SHA-256('ApprovalRequest:case-system-refund:' + 건 ID)
// 앞 16바이트), ops approval_request 기본 키가 같은 ID를 한 번만 받는다), openapi createOpsCaseSystemRefund.
// 조립: createService + 실제 마이그레이션 + AppModule(DB). purchase 주문 근거(targets)와 실행(executors)만 포트를 satisfies한 기록 대역이다. 컨테이너는 afterAll에서 지운다.
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import type { ApprovalLifecycleDeps } from '../src/modules/approvals/index.js';
import type { ApprovalReauthVerifier, ReauthAct } from '../src/modules/payouts/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-04T01:00:00.000Z');
const identity = new FakeIdentity();
const PAYER = randomUUID();
const bases = new Map<string, number>();

const targets = {
  async basis(_kind: string, targetRef: string) {
    const refundableAmount = bases.get(targetRef);
    return refundableAmount === undefined ? undefined : { targetAccountId: PAYER, orderId: targetRef, refundableAmount, entryRecorded: false };
  },
  async changed() {
    return 'OK' as const;
  },
} satisfies NonNullable<ApprovalLifecycleDeps['targets']>;

type Executors = NonNullable<ApprovalLifecycleDeps['executors']>;
const executors = {
  async refund(i: Parameters<Executors['refund']>[0]) {
    return { status: 'REFUNDED' as const, cancellationId: i.approvalId, refundAmount: i.amount };
  },
  async reclaim(): ReturnType<Executors['reclaim']> {
    throw new Error('이 시험은 양도 회수를 부르지 않는다');
  },
} satisfies Executors;

class TestReauth implements ApprovalReauthVerifier {
  async verify(_token: string | undefined, _o: { sessionId: string; act: ReauthAct }): Promise<{ accountId: string; factors: string[] }> {
    throw Object.assign(new Error('reauth-required'), { type: 'reauth-required', status: 403 });
  }
}

let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-prf175fix-system-refund-it', max: 8 });
  svc = await createService({
    name: 'ops-svc-prf175fix-system-refund-it',
    module: AppModule.register({ database: db, approvals: { reauth: new TestReauth(), lifecycle: { targets, executors } } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await db?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  container?.stop();
});

const q = <T extends Record<string, unknown>>(text: string, params: unknown[] = []) => admin.query<T>(text, params).then((r) => r.rows);
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const systemRefund = (caseId: string, reason: string) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/cases/${caseId}/system-refund`, headers: { ...identity.ops('cs_lead'), 'content-type': 'application/json' }, payload: JSON.stringify({ reason }) });
/** ADR-0423 결정 1의 고정 승인 ID(RFC 9562 §5.8 UUID 버전 8, 씨앗은 결정 1의 글 그대로) */
const caseApprovalId = (caseId: string): string => {
  const b = Buffer.from(createHash('sha256').update(`ApprovalRequest:case-system-refund:${caseId}`).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

describe('PRF-175-FIX FX-02 실제 DB 위 동시 두 요청', () => {
  test('P-T39 ④ PRF-175-FIX FX-02 세부 4 실제 PostgreSQL에서 같은 닫힌 주문 과금 건에 두 cs_lead가 동시에 요청하면 [201, 409 case-already-resolved]이고 approval_request 그 대상 행은 건의 고정 ID 하나, 건 해결 감사는 한 줄이다', async () => {
    const orderId = randomUUID();
    bases.set(orderId, 10_000);
    const opened = await svc.http.inject({
      method: 'POST',
      url: '/internal/v1/cs-cases',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ eventKey: randomUUID(), kind: 'CHARGED_ON_CLOSED_ORDER', sourceId: orderId, category: 'APPROVED', createdAt: new Date(NOW).toISOString() }),
    });
    expect(opened.statusCode, opened.payload).toBe(202);
    const caseId = json(opened).caseId as string;

    const [a, b] = await Promise.all([systemRefund(caseId, '요청 A'), systemRefund(caseId, '요청 B')]);
    expect([a.statusCode, b.statusCode].sort(), `${a.payload} | ${b.payload}`).toEqual([201, 409]);
    const lost = a.statusCode === 409 ? a : b;
    expect(json(lost).type).toEqual(expect.stringContaining('case-already-resolved'));

    const rows = await q<{ id: string; kind: string; amount: string; requester_role: string }>('select id::text, kind, amount::text, requester_role from approval_request where target_ref = $1', [orderId]);
    expect(rows).toEqual([{ id: caseApprovalId(caseId), kind: 'SYSTEM_FAULT_REFUND', amount: '10000', requester_role: 'cs_lead' }]);
    expect(await q<{ status: string }>('select status from cs_case where id = $1', [caseId])).toEqual([{ status: 'RESOLVED' }]);
    expect(await q<{ n: string }>("select count(*)::text as n from audit_chain where record_type = 'CS_CASE_UPDATED' and record_id = $1", [caseId])).toEqual([{ n: '1' }]);
  });
});
