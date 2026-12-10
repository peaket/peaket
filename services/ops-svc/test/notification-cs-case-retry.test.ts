// F-06-9-queue: SCR-045 알림 미도달 줄의 [CS 건 다시 열기](공개 관제 API)와 목록의 CS 건 열기 상태(csCaseQueue).
// 정본: docs/features/notify.md §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기', docs/design/d5-screen-blueprint.md §7.6 '알림 미도달 건',
//       docs/security/asvs/notify.md(F-06-9-queue 계획 상태), docs/review/plans/F-06-9-queue.md §2.1·§2.2·§4·§5.
// core-svc는 시험 대역(NotificationDeliveryCore를 구현한 FakeCore, 또는 진짜 HttpNotificationDeliveryCore + 응답 대역)이고,
// ops-svc는 권한·X-Requested-With·감사·계약 응답을 본다.
// 시험이 정한 ops 포트 모양(계획 §4가 이름만 정함): NotificationDeliveryCore.requeueCsCase(deliveryId)는
// 'REQUEUED' | 'ALREADY_PENDING' | 'ALREADY_DONE' | 'NOT_FOUND'를 돌려주고(core 저장소 결과와 같은 이름), 닿지 못하면 NotificationCoreProblem('UNAVAILABLE')을 던진다.
import { randomUUID } from 'node:crypto';
import { createService, fakeClock, type ExternalHttpClient, type ExternalRequest } from '@peaket/platform';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  HttpNotificationDeliveryCore,
  NotificationCoreProblem,
  type NotificationDeliveryCore,
  type NotificationDeliveryItem,
  type NotificationDeliveryListInput,
  type NotificationDeliveryPage,
} from '../src/modules/notification-deliveries/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-24T01:00:00.000Z');
const DELIVERY = '0190f3a1-7c2e-7c00-8000-0000000000d1';
const RECORD_TYPE = 'NOTIFICATION_CS_CASE_REQUEUED';
const identity = new FakeIdentity();
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

type RequeueResult = 'REQUEUED' | 'ALREADY_PENDING' | 'ALREADY_DONE' | 'NOT_FOUND';

class FakeCore implements NotificationDeliveryCore {
  readonly requeues: string[] = [];
  readonly resends: unknown[] = [];
  next: RequeueResult | NotificationCoreProblem = 'REQUEUED';
  page: NotificationDeliveryPage = { items: [], nextCursor: null };

  async resend(input: { deliveryId: string; reason: string; actorId: string; actorRole: string; idempotencyKey: string }) {
    this.resends.push(input);
    return { status: 'PENDING' as const };
  }
  async list(_input: NotificationDeliveryListInput) {
    return this.page;
  }
  async requeueCsCase(deliveryId: string): Promise<RequeueResult> {
    this.requeues.push(deliveryId);
    if (this.next instanceof NotificationCoreProblem) throw this.next;
    return this.next;
  }
}

async function harness(core: NotificationDeliveryCore = new FakeCore()) {
  const chain = new MemoryAuditChain();
  const cases = { async ensure() { return { caseId: '0190f3a1-7c2e-7c00-8000-0000000000c1' }; } };
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: chain, notificationDeliveries: { core, cases } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
  const retry = (who: Record<string, string>, o: { deliveryId?: string; headers?: Record<string, string> } = {}) =>
    svc.http.inject({
      method: 'POST',
      url: `/v1/ops/notification-deliveries/${o.deliveryId ?? DELIVERY}/cs-case-retries`,
      headers: { ...who, 'x-requested-with': 'XMLHttpRequest', ...(o.headers ?? {}) },
    });
  const list = (who: Record<string, string>) => svc.http.inject({ method: 'GET', url: '/v1/ops/notification-deliveries?limit=10', headers: who });
  const requeued = () => chain.entries.filter((e) => e.recordType === RECORD_TYPE);
  return { svc, chain, retry, list, requeued };
}

const problem = (payload: string) => (JSON.parse(payload) as { type?: string }).type?.split('/').pop() ?? '';

/** 내부 목록 응답 한 줄(core-svc 모양). csCaseQueue만 바꿔 쓴다 */
const coreItem = (deliveryId: string, extra: Record<string, unknown>): Record<string, unknown> => ({
  deliveryId,
  kind: 'BOOKING_CONFIRMED',
  channel: 'EMAIL',
  requestedChannel: 'EMAIL',
  status: 'DEAD',
  providerStatus: null,
  providerResultCode: null,
  recipientMasked: 'm***@example.com',
  attempts: 6,
  lastAttemptAt: '2026-12-24T00:59:00.000Z',
  resendNo: 0,
  orderIdMasked: '****00b9',
  ...extra,
});

/** core-svc 내부 HTTP 응답 대역(진짜 Response). 부른 요청을 남긴다 */
function coreHttp(answers: (() => Response)[]) {
  const calls: ExternalRequest[] = [];
  const client: Pick<ExternalHttpClient, 'request'> = {
    async request(input: ExternalRequest): Promise<Response> {
      calls.push(input);
      const next = answers.shift();
      if (!next) throw new Error('응답이 없다');
      return next();
    },
  };
  return { calls, client };
}

const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const pathOf = (r: ExternalRequest): string => r.path.replace(/\{(\w+)\}/g, (_, k: string) => String(r.params?.[k] ?? `{${k}}`));

describe('F-06-9-queue CS 건 다시 열기 공개 경로(N-T30 ⑬)', () => {
  test('N-T30 ⑬ CS 건 다시 열기는 cs_agent·cs_lead만 하고 X-Requested-With가 필요하며 core 결과를 계약 응답과 감사 한 줄로 옮긴다', async () => {
    const core = new FakeCore();
    const h = await harness(core);

    // 그 밖 역할은 403이고 core를 부르지 않으며 감사도 남기지 않는다
    for (const role of ['operator', 'commander', 'viewer'] as const) {
      const r = await h.retry(identity.ops(role));
      expect(r.statusCode, role).toBe(403);
    }
    // 쿠키 인증 쓰기라 X-Requested-With가 없으면 400(ops 공개 쓰기 규칙, ASVS 3.5.1)
    const noHeader = await h.retry(identity.ops('cs_agent'), { headers: { 'x-requested-with': '' } });
    expect(noHeader.statusCode).toBe(400);
    // 배송 ID 형식이 틀리면 404(없는 배송과 같은 응답)
    const badId = await h.retry(identity.ops('cs_agent'), { deliveryId: 'not-a-uuid' });
    expect([badId.statusCode, problem(badId.payload)]).toEqual([404, 'not-found']);
    expect(core.requeues).toEqual([]);
    expect(h.requeued()).toEqual([]);

    // 재인증·Idempotency-Key 없이 202 {status:"PENDING"}이다(같은 요청을 다시 보내도 결과가 같다)
    const cases: { role: 'cs_agent' | 'cs_lead'; next: RequeueResult | NotificationCoreProblem; status: number; type?: string; result: string }[] = [
      { role: 'cs_agent', next: 'REQUEUED', status: 202, result: 'REQUEUED' },
      { role: 'cs_lead', next: 'ALREADY_PENDING', status: 202, result: 'ALREADY_PENDING' },
      { role: 'cs_lead', next: 'ALREADY_DONE', status: 409, type: 'notification-cs-case-already-open', result: 'ALREADY_OPEN' },
      { role: 'cs_agent', next: 'NOT_FOUND', status: 404, type: 'not-found', result: 'NOT_FOUND' },
      { role: 'cs_agent', next: new NotificationCoreProblem('UNAVAILABLE', '닿지 못함', 5), status: 503, type: 'notify-sender-unavailable', result: 'UNAVAILABLE' },
    ];
    for (const [i, c] of cases.entries()) {
      core.next = c.next;
      const me = identity.ops(c.role);
      const r = await h.retry(me);
      expect(r.statusCode, c.result).toBe(c.status);
      if (c.status === 202) expect(JSON.parse(r.payload)).toEqual({ status: 'PENDING' });
      else expect(problem(r.payload), c.result).toBe(c.type);
      expect(r.headers['cache-control'], c.result).toContain('no-store');
      expect(core.requeues).toHaveLength(i + 1);
      expect(core.requeues.at(-1)).toBe(DELIVERY);

      // 감사 체인에 NOTIFICATION_CS_CASE_REQUEUED 한 줄: 배송 ID·결과·행위자·역할
      const rows = h.requeued();
      expect(rows, c.result).toHaveLength(i + 1);
      const row = rows.at(-1)!;
      expect(row.recordId).toBe(DELIVERY);
      expect(row.payload).toMatchObject({ deliveryId: DELIVERY, result: c.result });
      const values = Object.values(row.payload ?? {}).map(String);
      expect(values, c.result).toContain(me['x-user-id']);
      expect(values, c.result).toContain(c.role);
    }

    // 받는 사람 원문(주소·전화번호)이나 다시 보내기 사유 같은 다른 칸은 감사에 싣지 않는다
    const all = JSON.stringify(h.requeued().map((e) => e.payload));
    expect(all).not.toMatch(/@|\+82|recipient|email|phone|reason/i);
    // 다시 보내기(resends)는 부르지 않았다
    expect(core.resends).toEqual([]);
  });

  test('N-T30 ⑬ core 내부 HTTP 클라이언트는 requeue 경로를 내부 토큰으로 부르고 409·404·5xx·연결 실패를 포트 결과로 옮긴다', async () => {
    const http = coreHttp([
      json(202, { status: 'PENDING' }),
      json(409, { type: 'notification-cs-case-already-open', status: 409 }),
      json(404, { type: 'not-found', status: 404 }),
      json(503, { type: 'unavailable', status: 503 }),
      () => {
        throw new Error('연결 실패');
      },
    ]);
    const core = new HttpNotificationDeliveryCore(http.client, 'tok');
    // 202는 되돌렸거나 이미 처리 중이다(둘 다 같은 202)
    expect(['REQUEUED', 'ALREADY_PENDING']).toContain(await core.requeueCsCase(DELIVERY));
    expect(await core.requeueCsCase(DELIVERY)).toBe('ALREADY_DONE');
    expect(await core.requeueCsCase(DELIVERY)).toBe('NOT_FOUND');
    await expect(core.requeueCsCase(DELIVERY)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(core.requeueCsCase(DELIVERY)).rejects.toMatchObject({ code: 'UNAVAILABLE' });

    expect(http.calls).toHaveLength(5);
    for (const call of http.calls) {
      expect(call.method).toBe('POST');
      expect(pathOf(call)).toBe(`/internal/v1/notify/cs-case-jobs/${DELIVERY}/requeue`);
      expect(call.headers?.['x-peaket-internal-token']).toBe('tok');
      // 본문 없음
      expect(call.body ?? '').toBe('');
    }
  });
});

describe('F-06-9-queue 알림 미도달 목록의 CS 건 열기 상태(N-T30 ⑭)', () => {
  test('N-T30 ⑭ 알림 미도달 목록은 core가 준 csCaseQueue를 그대로 옮기고 없으면 null이다', async () => {
    const ids = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'].map((n) => `0190f3a1-7c2e-7c00-8000-0000000000${n}`);
    const http = coreHttp([
      json(200, {
        items: [
          coreItem(ids[0]!, { csCaseQueue: 'DEAD' }),
          coreItem(ids[1]!, { csCaseQueue: 'RETRYING' }),
          coreItem(ids[2]!, { csCaseQueue: 'PENDING' }),
          coreItem(ids[3]!, { csCaseQueue: 'DONE' }),
          coreItem(ids[4]!, { csCaseQueue: null }),
          // 칸 자체가 없으면(제공자 웹훅이 연 건·예전 core) null로 채운다
          coreItem(ids[5]!, {}),
        ],
        nextCursor: null,
      }),
    ]);
    // 진짜 HTTP 클라이언트 → 진짜 쓰임새 → 계약 응답 직렬화까지 지난다
    const h = await harness(new HttpNotificationDeliveryCore(http.client, 'tok'));
    const r = await h.list(identity.ops('cs_agent'));
    expect(r.statusCode).toBe(200);
    const items = (JSON.parse(r.payload) as { items: (NotificationDeliveryItem & { csCaseQueue?: unknown })[] }).items;
    expect(items.map((i) => [i.deliveryId, i.csCaseQueue])).toEqual([
      [ids[0], 'DEAD'],
      [ids[1], 'RETRYING'],
      [ids[2], 'PENDING'],
      [ids[3], 'DONE'],
      [ids[4], null],
      [ids[5], null],
    ]);
    for (const item of items) expect(Object.hasOwn(item, 'csCaseQueue'), item.deliveryId).toBe(true);
    // 가린 받는 사람 같은 기존 칸은 그대로다
    expect(items[0]).toMatchObject({ recipientMasked: 'm***@example.com', attempts: 6, orderIdMasked: '****00b9' });
  });
});
