// 매표소가 이웃 서비스에 보내는 요청의 모양(ADR-0690·0691·0692, docs/api/guidelines.md §8.1).
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { type ExternalHttpClient, fakeClock, PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { HttpEventOwners, HttpWalkupCaseNotices, HttpWalkupPartnerNotices, PaperCompensationSender, PromWalkupSignals, walkupStaffHandlers, walkupStaffServiceDefinition } from '../src/modules/box-office/index.js';
import { GrpcStaffWalkupRecords } from '../../identity-svc/src/modules/session/adapters/grpc-staff-walkup-records.js';
import type { CompensationTransfer } from '../src/modules/refund/index.js';

type Request = Parameters<ExternalHttpClient['request']>[0];

/** 이웃 서비스의 대역: 요청을 적고 정한 답을 준다 */
function peer(answer: (r: Request) => Response) {
  const requests: Request[] = [];
  const client: Pick<ExternalHttpClient, 'request'> = {
    request: async (r) => {
      requests.push(r);
      return answer(r);
    },
  };
  return { client, requests, bodies: () => requests.map((r) => JSON.parse(String(r.body)) as Record<string, unknown>) };
}
const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refusal = { saleId: randomUUID(), eventId: randomUUID(), cancellationId: randomUUID(), refundAttempt: 1, amount: 50_000, nowMs: Date.parse('2026-12-31T08:00:00.000Z') };

describe('CS 처리함과 파트너 알림', () => {
  test('BX-T16 ⑦ 거절된 환불은 시도마다 다른 사건이고, 운영 도구가 물을 번호와 금액을 싣는다', async () => {
    const ops = peer(() => json(202, { accepted: true }));
    await new HttpWalkupCaseNotices(ops.client, 'tok').refundRefused(refusal);
    expect(ops.requests[0]).toMatchObject({ path: '/internal/v1/cs-cases', headers: { 'x-peaket-internal-token': 'tok' } });
    expect(ops.bodies()).toEqual([
      {
        eventKey: `walkup-refund:${refusal.cancellationId}:1`,
        kind: 'REFUND_FAILED',
        sourceId: refusal.cancellationId,
        category: 'WALKUP_REFUND',
        createdAt: '2026-12-31T08:00:00.000Z',
        eventId: refusal.eventId,
        detail: `판매 번호 ${refusal.saleId}\n취소 번호 ${refusal.cancellationId}\n시도 번호 1\n환불 금액 50000원`,
      },
    ]);
  });

  test('BX-T16 ⑧ CS 처리함이 받지 않았다고 답하면 알린 것으로 치지 않는다', async () => {
    const notices = new HttpWalkupCaseNotices(peer(() => json(202, { accepted: false })).client);
    await expect(notices.refundRefused(refusal)).rejects.toThrow();
  });

  test('BX-T17 ③ 파트너 알림은 회차와 판매자마다 한 건이고, 202가 아니면 다시 보내게 던진다', async () => {
    const eventId = randomUUID();
    const promoterId = randomUUID();
    const core = peer(() => json(202, { created: 1, duplicate: 0 }));
    const notice = { eventId, promoterId };
    await new HttpWalkupPartnerNotices(core.client).salesUnsettled(notice);
    expect(core.bodies()).toEqual([{ noticeId: `box-office-unsettled:${eventId}:${promoterId}`, type: 'BOX_OFFICE_UNSETTLED', promoterId, eventId }]);
    await expect(new HttpWalkupPartnerNotices(peer(() => json(422, {})).client).salesUnsettled(notice)).rejects.toThrow('422');
  });
});

describe('판매자 상호와 배상 송금', () => {
  test('BX-T24 ② 상호는 10분 동안 다시 묻지 않고, 읽지 못하면 앞서 읽은 값을 쓰며, 한 번도 못 읽었으면 없다', async () => {
    const clock = fakeClock({ now: 0 });
    let status = 503;
    const core = peer(() => json(status, status === 200 ? { sellerName: '주식회사 겨울기획' } : {}));
    const owners = new HttpEventOwners({ client: core.client, clock });
    expect(await owners.sellerNameOf('e1')).toBeUndefined();
    status = 200;
    expect(await owners.sellerNameOf('e1')).toBe('주식회사 겨울기획');
    clock.advance(10 * 60_000 - 1);
    await owners.sellerNameOf('e1');
    expect(core.requests).toHaveLength(2);
    clock.advance(1);
    status = 503;
    expect(await owners.sellerNameOf('e1')).toBe('주식회사 겨울기획');
    expect(core.requests).toHaveLength(3);
  });

  test('BX-T19 ⑫ 배상은 구매자 계정 없이, 돌려받을 파트너와 함께 보낸다', async () => {
    const requests: Parameters<CompensationTransfer['request']>[0][] = [];
    const transfer: CompensationTransfer = {
      request: async (q) => {
        requests.push(q);
        return { transferId: 'tr-1', status: 'REQUESTED' };
      },
    };
    const compensation = { compensationId: randomUUID(), saleId: randomUUID(), eventId: randomUUID(), amount: 10_000, status: 'ACCOUNT_PENDING', receivedBy: randomUUID() } as const;
    const account = { bankCode: '06', accountNumber: '110-123-454321', holderName: '김관객' };
    const sent = await new PaperCompensationSender(transfer, { promoterOf: async () => 'promoter-1' }).send({ compensation, account });
    expect(sent).toEqual({ status: 'REQUESTED', transferId: 'tr-1', accountLast4: '4321' });
    expect(requests).toEqual([{ compensationId: compensation.compensationId, orderId: compensation.saleId, eventId: compensation.eventId, promoterId: 'promoter-1', amount: 10_000, account }]);
  });
});

test('BX-T21 ⑤ 지표는 일이 생기기 전에도 0으로 보이고, 이름표에 회차나 사람이 없다', async () => {
  const { registry } = new PlatformMetrics('purchase-svc');
  const signals = new PromWalkupSignals().register(registry);
  signals.opened('blocked');
  signals.backlog({ collectingOldestSeconds: 1_801, refundOldestSeconds: 0, refusedRefunds: 2, lateToOpenEvents: 1 });
  const lines = (await registry.metrics()).split('\n').filter((l) => l.startsWith('walkup_'));
  expect(lines).toEqual([
    'walkup_open_total{result="opened"} 0',
    'walkup_open_total{result="blocked"} 1',
    'walkup_sale_conflict_total{stage="hold"} 0',
    'walkup_sale_conflict_total{stage="payment"} 0',
    'walkup_collecting_oldest_seconds 1801',
    'walkup_refund_oldest_seconds 0',
    'walkup_refund_refused 2',
    'walkup_late_to_open_events 1',
  ]);
});

test('BX-T20 ⑤ 담당자 기록 조회는 회차 번호가 틀리면 읽지 않고, 읽지 못하면 빈 명단으로 답하지 않는다', async () => {
  const reads: string[] = [];
  let isDown = false;
  const { CountStaffWalkupSales } = walkupStaffHandlers(
    {
      sellerTallies: async (eventId) => {
        reads.push(eventId);
        if (isDown) throw new Error('DB');
        return [{ sellerAccountId: 'a', saleCount: 5, canceledCount: 3, reissueCount: 0 }];
      },
    },
    () => undefined,
  ) as { CountStaffWalkupSales(call: { request: object }, cb: (e: { code: number } | null, v?: object) => void): void };
  const ask = (event_id: string) => new Promise<{ code?: number | undefined; answer?: object | undefined }>((resolve) => CountStaffWalkupSales({ request: { event_id } }, (e, answer) => resolve({ code: e?.code, answer })));
  expect((await ask('x')).code).toBe(grpc.status.INVALID_ARGUMENT);
  expect(reads).toEqual([]);
  expect((await ask(randomUUID())).answer).toEqual({ staff: [{ account_id: 'a', sales: 5, canceled: 3, reissued: 0, needs_review: true }] });
  isDown = true;
  expect((await ask(randomUUID())).code).toBe(grpc.status.UNAVAILABLE);
});

test('BX-T20 ⑨ identity-svc의 클라이언트가 이 서버의 답을 담당자별 판매 기록으로 읽는다', async () => {
  const eventId = randomUUID();
  const server = new grpc.Server();
  server.addService(walkupStaffServiceDefinition(), walkupStaffHandlers({ sellerTallies: async (asked) => (asked === eventId ? [{ sellerAccountId: 'a', saleCount: 15, canceledCount: 3, reissueCount: 1 }] : []) }, () => undefined));
  const port = await new Promise<number>((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, bound) => (e ? reject(e) : resolve(bound))));
  const records = new GrpcStaffWalkupRecords(`127.0.0.1:${port}`);
  try {
    expect([...(await records.staffWalkupSales(eventId))]).toEqual([['a', { saleCount: 15, canceledCount: 3, reissueCount: 1, needsReview: true }]]);
    expect((await records.staffWalkupSales(randomUUID())).size).toBe(0);
  } finally {
    records.close();
    server.forceShutdown();
  }
});
