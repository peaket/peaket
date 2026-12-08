// F-06-3 S1c ops→payment 15시 만료 경계(시험 담당, 2026-12-08).
// 정본: docs/features/settlement.md §5.1 '15시 만료의 구현'(내부 경로·판매자 목록·첫 만료 표시·409),
// docs/review/plans/F-06-3-s1c.md §3.4 A-01·A-02. 실제 어댑터(HttpPayoutPaymentClient)를 fetch 경계에서만 바꿔
// 주소·메서드·내부 토큰·본문과 응답 다섯 칸 보존, 409 전달을 본다(가짜 끼리의 단위 시험이 못 보는 직렬화 경계).
// A-02는 타입 단언이라 ops typecheck(test 폴더 포함)가 판정한다. 기준 트리는 포트의 두 칸이 optional이라 typecheck가 실패한다.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, expectTypeOf, test, vi } from 'vitest';
import { HttpPayoutPaymentClient, type PayoutPaymentClient } from '../src/modules/payouts/index.js';

const BASE = 'http://payment-svc:8080';
const TOKEN = 'internal-token';

afterEach(() => {
  vi.unstubAllGlobals();
});

type Seen = { url: string; method: string; token: string | null; body: unknown };

/** fetch 경계만 바꾼다. 요청은 실제 Request로 다시 읽어 어댑터가 보낸 그대로를 남긴다 */
const stubFetch = (reply: () => Response): Seen[] => {
  const seen: Seen[] = [];
  vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const req = new Request(input, init);
    const text = await req.text();
    seen.push({ url: req.url, method: req.method, token: req.headers.get('x-peaket-internal-token'), body: text === '' ? undefined : (JSON.parse(text) as unknown) });
    return reply();
  });
  return seen;
};

const jsonResponse = (status: number, body: unknown, type = 'application/json'): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });

describe('F-06-3 S1c ops 만료 어댑터', () => {
  test('F-06-3 S1c R-T29 ④-4 ops 어댑터는 내부 만료 경로를 부르고 판매자 목록과 첫 만료 표시를 그대로 돌려준다', async () => {
    const batchId = randomUUID();
    const approvalId = randomUUID();
    const reply = { batchId, status: 'EXPIRED', postponedPayoutDate: '2026-12-07', promoterIds: ['promoter-a', 'promoter-b'], firstExpiry: false };
    const seen = stubFetch(() => jsonResponse(200, reply));
    const client = new HttpPayoutPaymentClient(BASE, TOKEN);

    const out = await client.expireBatch(batchId, { approvalId, postponedPayoutDate: '2026-12-02' });

    // settlement §5.1: POST /internal/v1/settlements/payout-batches/{batchId}/expiry, 서비스 사이 토큰
    expect(seen).toEqual([
      {
        url: `${BASE}/internal/v1/settlements/payout-batches/${batchId}/expiry`,
        method: 'POST',
        token: TOKEN,
        body: { approvalId, postponedPayoutDate: '2026-12-02' },
      },
    ]);
    // 응답 다섯 칸을 바꾸지 않고 준다(첫 답의 미룬 날짜·목록·firstExpiry false 포함)
    expect(out).toStrictEqual(reply);
  });

  test('F-06-3 S1c R-T29 ④-4 ops 어댑터는 payment 409 payout-batch-not-expellable을 status 409 문제로 던진다', async () => {
    const batchId = randomUUID();
    stubFetch(() =>
      jsonResponse(409, { type: 'https://peaket.example/problems/payout-batch-not-expellable', status: 409, title: '지급 건이 있는 묶음은 풀 수 없습니다' }, 'application/problem+json'),
    );
    const client = new HttpPayoutPaymentClient(BASE, TOKEN);

    // 던지므로 expireDue는 이 묶음을 만료로 세지 않고 failed로 센다(payout-expiry-false-success.test.ts가 그 갈래를 본다)
    await expect(client.expireBatch(batchId, { approvalId: randomUUID(), postponedPayoutDate: '2026-12-02' })).rejects.toMatchObject({
      status: 409,
      type: expect.stringMatching(/\/payout-batch-not-expellable$/),
    });
  });
});

describe('F-06-3 S1c ops 만료 포트 모양', () => {
  test('F-06-3 S1c IR-19 ops 포트의 만료 응답은 판매자 목록과 첫 만료 표시를 반드시 싣는다', () => {
    type ExpiryReply = Awaited<ReturnType<NonNullable<PayoutPaymentClient['expireBatch']>>>;
    // S1b 계획 §2.2의 모양: 두 칸 모두 필수(undefined를 받지 않는다). optional이면 typecheck가 실패한다
    expectTypeOf<ExpiryReply['promoterIds']>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<ExpiryReply['firstExpiry']>().toEqualTypeOf<boolean>();
    expectTypeOf<ExpiryReply>().toHaveProperty('promoterIds');
    // 메서드 자체의 optional(포트 없는 조립의 닫힌 실패)은 그대로다(계획 §2 ㉠)
    expectTypeOf<undefined>().toExtend<PayoutPaymentClient['expireBatch']>();
  });
});
