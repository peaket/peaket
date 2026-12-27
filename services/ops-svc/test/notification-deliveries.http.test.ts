// F-06-9 N-T30 CS 다시 보내기(공개 관제 API)와 N-T29 ⑩ 알림 배송 목록(SCR-045, notify §4.10.1, ADR-0389).
// 정본: docs/api/openapi.yaml createOpsNotificationResend(cs_lead, X-Requested-With, Idempotency-Key, 202/400/403/404/409/422/429/503)·
// listOpsNotificationDeliveries(역할 넷, status·limit·cursor, 가린 받는 사람), docs/features/notify.md §4.10.1.
// core-svc는 시험 대역(NotificationDeliveryCore)이고, ops-svc는 권한·재인증·감사·멱등·CS 건을 본다.
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { NotificationCoreProblem, type NotificationDeliveryCore, type NotificationDeliveryListInput, type NotificationDeliveryPage } from '../src/modules/notification-deliveries/index.js';
import type { ApprovalReauthVerifier } from '../src/modules/payouts/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const DELIVERY = '0190f3a1-7c2e-7c00-8000-0000000000d1';
const identity = new FakeIdentity();
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

const reauth: ApprovalReauthVerifier = {
  async verify(token) {
    if (!token || token === 'expired') throw new Error('reauth-required');
    if (!token.startsWith('ok:')) throw new Error('bad');
    return { accountId: token.slice(3), factors: ['passkey'] };
  },
};

class FakeCore implements NotificationDeliveryCore {
  readonly resends: { deliveryId: string; reason: string; actorId: string; actorRole: string; idempotencyKey: string }[] = [];
  readonly lists: NotificationDeliveryListInput[] = [];
  nextError: NotificationCoreProblem | undefined;
  nextListError: NotificationCoreProblem | undefined;
  page: NotificationDeliveryPage = { items: [], nextCursor: null };
  async resend(input: { deliveryId: string; reason: string; actorId: string; actorRole: string; idempotencyKey: string }) {
    this.resends.push(input);
    if (this.nextError) throw this.nextError;
    return { status: 'PENDING' as const };
  }
  async list(input: NotificationDeliveryListInput) {
    this.lists.push(input);
    if (this.nextListError) throw this.nextListError;
    return this.page;
  }
}

function undeliveredCases() {
  const ensured: { deliveryId: string; nowMs: number }[] = [];
  return {
    ensured,
    async ensure(input: { deliveryId: string; nowMs: number }) {
      ensured.push(input);
      return { caseId: '0190f3a1-7c2e-7c00-8000-0000000000c1' };
    },
  };
}

async function harness() {
  const core = new FakeCore();
  const cases = undeliveredCases();
  const chain = new MemoryAuditChain();
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: chain, notificationDeliveries: { core, cases, reauth } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
  const send = (method: 'GET' | 'POST', url: string, who: Record<string, string>, body?: unknown, headers: Record<string, string> = {}) =>
    svc.http.inject({ method, url, headers: { ...who, ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  const resend = (who: Record<string, string>, idem = randomUUID(), headers: Record<string, string> = {}, body: unknown = { reason: '고객 요청으로 다시 보냅니다' }) =>
    send('POST', `/v1/ops/notification-deliveries/${DELIVERY}/resends`, who, body, { 'idempotency-key': idem, 'x-requested-with': 'XMLHttpRequest', 'x-reauth-token': `ok:${who['x-user-id']}`, ...headers });
  return { svc, core, cases, chain, send, resend };
}

const problem = (payload: string) => (JSON.parse(payload) as { type?: string }).type?.split('/').pop() ?? '';

describe('F-06-9 N-T30 CS 다시 보내기 공개 경로', () => {
  test('N-T30 ⑩ cs_lead가 사유·멱등 키·재인증을 갖춰 202 PENDING을 받고 감사 한 줄이 남는다', async () => {
    const h = await harness();
    const me = identity.ops('cs_lead');
    const r = await h.resend(me);
    expect(r.statusCode).toBe(202);
    expect(JSON.parse(r.payload)).toEqual({ status: 'PENDING' });
    expect(h.core.resends).toHaveLength(1);
    expect(h.core.resends[0]).toMatchObject({ deliveryId: DELIVERY, reason: '고객 요청으로 다시 보냅니다', actorId: me['x-user-id'], actorRole: 'cs_lead' });
    const rows = h.chain.entries.filter((e) => e.recordType === 'NOTIFICATION_RESEND_REQUESTED');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.recordId).toBe(DELIVERY);
    expect(rows[0]!.payload).toMatchObject({ actorAdminAccountId: me['x-user-id'], actorRole: 'cs_lead', result: 'CREATED', reason: '고객 요청으로 다시 보냅니다' });
  });

  test('N-T30 ⑩ 같은 멱등 키·같은 사유는 core를 다시 부르지 않고 202, 다른 사유는 422다', async () => {
    const h = await harness();
    const me = identity.ops('cs_lead');
    const idem = randomUUID();
    expect((await h.resend(me, idem)).statusCode).toBe(202);
    expect((await h.resend(me, idem)).statusCode).toBe(202);
    expect(h.core.resends).toHaveLength(1);
    const reused = await h.resend(me, idem, {}, { reason: '다른 사유입니다' });
    expect([reused.statusCode, problem(reused.payload)]).toEqual([422, 'idempotency-key-reused']);
    expect(h.core.resends).toHaveLength(1);
  });

  test('N-T30 ⑩ cs_lead가 아니면 403이고, X-Requested-With·재인증·멱등 키가 없으면 400·403이다', async () => {
    const h = await harness();
    const lead = identity.ops('cs_lead');
    for (const role of ['cs_agent', 'operator', 'commander', 'viewer'] as const) {
      expect((await h.resend(identity.ops(role))).statusCode, role).toBe(403);
    }
    expect((await h.resend(lead, randomUUID(), { 'x-requested-with': '' })).statusCode).toBe(400);
    expect((await h.resend(lead, randomUUID(), { 'x-reauth-token': '' })).statusCode).toBe(403);
    expect(problem((await h.resend(lead, randomUUID(), { 'x-reauth-token': 'expired' })).payload)).toBe('reauth-required');
    expect((await h.send('POST', `/v1/ops/notification-deliveries/${DELIVERY}/resends`, lead, { reason: '사유' }, { 'x-requested-with': 'XMLHttpRequest', 'x-reauth-token': `ok:${lead['x-user-id']}` })).statusCode).toBe(400);
    expect(h.core.resends).toHaveLength(0);
  });

  test('N-T30 ⑩ 사유 1~200자 밖은 422 invalid-reason이고 본문 모양이 틀리면 400이다', async () => {
    const h = await harness();
    const me = identity.ops('cs_lead');
    for (const reason of [undefined, '', '   ', 'ㄱ'.repeat(201)]) {
      const r = await h.resend(me, randomUUID(), {}, reason === undefined ? {} : { reason });
      expect([r.statusCode, problem(r.payload)], String(reason)).toEqual([422, 'invalid-reason']);
    }
    expect((await h.resend(me, randomUUID(), {}, { reason: '사유', extra: true })).statusCode).toBe(400);
    expect(h.core.resends).toHaveLength(0);
  });

  test('N-T30 ⑩ core의 409·422·429·503을 그대로 옮기고 503이면 CS 건·감사를 남긴다', async () => {
    const h = await harness();
    const me = identity.ops('cs_lead');
    h.core.nextError = new NotificationCoreProblem('NOT_ALLOWED', '상태가 맞지 않습니다');
    expect([(await h.resend(me)).statusCode, problem((await h.resend(me)).payload)]).toEqual([409, 'notification-resend-not-allowed']);
    h.core.nextError = new NotificationCoreProblem('INVALID', '사유');
    expect((await h.resend(me)).statusCode).toBe(422);
    h.core.nextError = new NotificationCoreProblem('RATE_LIMITED', '한도', 42);
    const limited = await h.resend(me);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('42');
    h.core.nextError = new NotificationCoreProblem('UNAVAILABLE', '닿지 못함', 5);
    const downKey = randomUUID();
    const down = await h.resend(me, downKey);
    expect([down.statusCode, problem(down.payload)]).toEqual([503, 'notify-sender-unavailable']);
    expect(h.cases.ensured).toEqual([{ deliveryId: DELIVERY, nowMs: NOW }]);
    const rows = h.chain.entries.filter((e) => e.recordType === 'NOTIFICATION_RESEND_REQUESTED');
    expect(rows.map((e) => e.payload?.result)).toContain('UNAVAILABLE');
    // 실패한 같은 키는 replay가 아니다. 다시 부르면 core에 다시 간다
    h.core.nextError = undefined;
    const retried = await h.resend(me, downKey);
    expect(retried.statusCode).toBe(202);
    expect(h.core.resends.at(-1)?.idempotencyKey).toBe(downKey);
  });

  test('N-T29 ⑩ 목록은 역할 넷이 읽고 가린 받는 사람만 주며 core에 status·limit·cursor를 넘긴다', async () => {
    const h = await harness();
    h.core.page = {
      items: [
        {
          deliveryId: DELIVERY,
          kind: 'BOOKING_CONFIRMED',
          channel: 'EMAIL',
          requestedChannel: 'EMAIL',
          status: 'DEAD',
          providerStatus: 'BOUNCED',
          providerResultCode: '550',
          recipientMasked: 'm***@example.com',
          attempts: 6,
          lastAttemptAt: '2026-12-02T02:59:00.000Z',
          resendNo: 1,
          orderIdMasked: '****00b9',
        },
      ],
      nextCursor: 'next',
    };
    const r = await h.send('GET', '/v1/ops/notification-deliveries?status=DEAD&limit=2&cursor=abc', identity.ops('cs_agent'));
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toContain('no-store');
    expect(JSON.parse(r.payload)).toMatchObject({ items: [{ recipientMasked: 'm***@example.com', attempts: 6 }], nextCursor: 'next' });
    expect(h.core.lists[0]).toEqual({ status: 'DEAD', limit: 2, cursor: 'abc' });

    for (const role of ['cs_lead', 'operator', 'commander'] as const) expect((await h.send('GET', '/v1/ops/notification-deliveries', identity.ops(role))).statusCode).toBe(200);
    expect((await h.send('GET', '/v1/ops/notification-deliveries', identity.ops('viewer'))).statusCode).toBe(403);
    expect((await h.send('GET', '/v1/ops/notification-deliveries?status=NOPE', identity.ops('cs_lead'))).statusCode).toBe(400);

    h.core.nextListError = new NotificationCoreProblem('UNAVAILABLE', 'down');
    const down = await h.send('GET', '/v1/ops/notification-deliveries', identity.ops('cs_lead'));
    expect([down.statusCode, problem(down.payload)]).toEqual([503, 'notification-deliveries-unavailable']);
    expect(down.headers['retry-after']).toBe('1');
  });
});
