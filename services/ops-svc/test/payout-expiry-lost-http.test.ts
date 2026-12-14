// F-06-3 IR-02 U-18: 실제 ops → payment HTTP 경계에서 만료 응답이 잘린다(시험 담당, 2026-12-14). 계획 §4.2.
// 정본: docs/features/settlement.md §5.1 '만료 응답 유실'(연결 끊김·잘린 본문은 모름), docs/api/guidelines.md §8.1 'payment-svc 지급 묶음 만료'.
// 진짜: HttpPayoutPaymentClient·공용 HTTP 클라이언트·PayoutApprovals·메모리 저장소. 가짜: payment 서버(상태를 바꾼 뒤 소켓을 끊는다).
// 실제 payment 앞에서 응답만 끊는 시험은 test-int/payout-expiry-lost-response.int.test.ts(E-01·E-02)다.
// real-time: 커밋 뒤 소켓이 끊기거나 본문이 반만 온 모양은 진짜 소켓에서만 나온다(응답 객체를 지어내면 우리가 믿는 모양만 본다) F-06-3 IR-02
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import { HttpPayoutPaymentClient, MemoryPayoutApprovalStore, PayoutApprovals } from '../src/modules/payouts/index.js';
import { alertOf, COMMANDER, DUE, FakePayment, noticesOf, Outbound, POSTPONED, TICK } from './payout-expiry-unknown-support.js';

type Cut = 'socket' | 'half-body' | 'none';
const TOKEN = 'ir02-internal-token';

const bodyOf = async (req: IncomingMessage): Promise<string> => {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text;
};

/** payment 내부 경로 둘만 답하는 서버. 만료는 상태를 바꾼 뒤 cuts의 차례대로 응답을 자른다 */
class CuttingPayment {
  readonly payment = new FakePayment();
  readonly seen: { method: string; path: string; token: string | undefined; body: unknown }[] = [];
  /** 목록 요청의 쿼리(정렬). payment는 쿼리에 실린 상태만 거른다(internal-settlement.controller.ts listBatches) */
  readonly listQueries: string[][] = [];
  readonly cuts: Cut[] = [];
  /** 상태를 바꾼 뒤 실제로 자른 횟수(장애가 커밋 뒤까지 닿았는지) */
  cutAfterCommit = 0;
  readonly #server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://payment');
      const json = (body: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.method === 'GET') this.listQueries.push([...url.searchParams].map(([k, v]) => `${k}=${v}`).sort());
      if (req.method === 'GET') return json({ items: await this.payment.listBatches({ status: url.searchParams.get('status')?.split(','), limit: Number(url.searchParams.get('limit') ?? 100) }) });
      const body = JSON.parse(await bodyOf(req)) as { approvalId: string; postponedPayoutDate: string };
      this.seen.push({ method: req.method ?? '', path: url.pathname, token: req.headers['x-peaket-internal-token'] as string | undefined, body });
      const batchId = url.pathname.split('/').at(-2)!;
      const reply = JSON.stringify(await this.payment.expireBatch(batchId, body));
      const cut = this.cuts.shift() ?? 'none';
      if (cut === 'none') return res.writeHead(200, { 'content-type': 'application/json' }).end(reply);
      if (this.payment.statusOf(batchId) === 'EXPIRED') this.cutAfterCommit += 1;
      if (cut === 'socket') return res.destroy();
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(reply)) });
      return res.write(reply.slice(0, Math.floor(reply.length / 2)), () => res.destroy());
    })();
  });

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }
}

let server: CuttingPayment | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe('F-06-3 IR-02 실제 HTTP에서 잘린 만료 응답', () => {
  test.each([
    { name: '소켓이 끊김', cut: 'socket' },
    { name: '본문이 반만 옴', cut: 'half-body' },
  ] as const)('F-06-3 IR-02 J-T44 ② U-18 만료를 저장한 뒤 $name: 다음 바퀴가 다시 물어 한 번 알린다 [ASVS v5.0.0-16.5.3]', async ({ cut }) => {
    server = new CuttingPayment();
    const { payment } = server;
    const batch = payment.add({ firstDate: '2026-12-03' });
    server.cuts.push(cut);
    let wall = DUE;
    const out = new Outbound();
    const app = new PayoutApprovals({
      store: new MemoryPayoutApprovalStore(),
      payments: new HttpPayoutPaymentClient(await server.listen(), TOKEN),
      reauth: { verify: async () => ({ accountId: COMMANDER.accountId, factors: ['passkey'] }) },
      clock: { now: () => wall, monotonicMs: () => wall },
    });

    expect(await app.expireDue(wall, out.ports())).toEqual({ expired: 0, failed: 1 });
    expect(server.cutAfterCommit).toBe(1);
    expect({ sent: out.sent, opened: out.opened }).toEqual({ sent: [], opened: [] });

    wall = DUE + TICK;
    expect(await app.expireDue(wall, out.ports())).toEqual({ expired: 1, failed: 0 });
    expect(out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { payoutDate: '2026-12-03' }));
    expect(out.opened).toEqual([alertOf(batch.batchId, { postponedPayoutDate: '2026-12-03' })]);

    wall = DUE + 2 * TICK;
    expect(await app.expireDue(wall, out.ports())).toEqual({ expired: 0, failed: 0 });
    expect(out.sent).toHaveLength(2);
    expect(payment.transitions).toBe(1);

    // 계약은 그대로다: 두 번 모두 같은 경로·토큰에 지금과 같은 두 칸만 보낸다(attemptId 없음, ADR-0452 '고침' 1)
    const request = { method: 'POST', path: `/internal/v1/settlements/payout-batches/${batch.batchId}/expiry`, token: TOKEN, body: { approvalId: `system:${batch.batchId}`, postponedPayoutDate: POSTPONED } };
    expect(server.seen).toStrictEqual([request, request]);
  });

  test('F-06-3 IR-02 J-T44 ① U-18 만료 목록은 상태를 쿼리로 실어 이미 만료한 묶음을 돌려받지 않고, 두 번째 바퀴는 payment 만료를 다시 부르지 않는다', async () => {
    server = new CuttingPayment();
    const { payment } = server;
    const batch = payment.add();
    let wall = DUE;
    const out = new Outbound();
    const app = new PayoutApprovals({
      store: new MemoryPayoutApprovalStore(),
      payments: new HttpPayoutPaymentClient(await server.listen(), TOKEN),
      reauth: { verify: async () => ({ accountId: COMMANDER.accountId, factors: ['passkey'] }) },
      clock: { now: () => wall, monotonicMs: () => wall },
    });
    expect(await app.expireDue(wall, out.ports())).toEqual({ expired: 1, failed: 0 });
    // 승인 대기 묶음도 함께 묻고(settlement §5.1 '승인 행과 묶음이 어긋난 때') 상한은 payment의 상한 100이다
    expect(server.listQueries).toEqual([['limit=100', 'status=PREPARED,PENDING_APPROVAL']]);
    expect(out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));

    wall = DUE + TICK;
    expect(await app.expireDue(wall, out.ports())).toEqual({ expired: 0, failed: 0 });
    expect(server.seen).toHaveLength(1);
    expect(out.sent).toHaveLength(2);
  });
});
