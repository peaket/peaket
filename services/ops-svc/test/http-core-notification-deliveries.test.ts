// F-06-9 core-svc notify 내부 HTTP 클라이언트 시험(notify §4.10.1, ADR-0389).
// 202·403·404·409·422·429·503과 시간 초과·연결 실패를 계약의 Problem 코드로 옮기고,
// 목록은 모양 틀린 행과 원문 주소 같은 모르는 칸을 버리는지 본다.
import type { ExternalHttpClient, ExternalRequest } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { HttpNotificationDeliveryCore } from '../src/modules/notification-deliveries/index.js';

type Answer = { status?: number; body?: unknown; retryAfter?: string; throw?: boolean };

const clientOf = (answers: Answer[]) => {
  const calls: ExternalRequest[] = [];
  const client: Pick<ExternalHttpClient, 'request'> = {
    async request(input: ExternalRequest): Promise<Response> {
      calls.push(input);
      const a = answers.shift();
      if (!a) throw new Error('응답이 없다');
      if (a.throw) throw new Error('연결 실패');
      return {
        status: a.status ?? 0,
        headers: new Headers(a.retryAfter === undefined ? {} : { 'retry-after': a.retryAfter }),
        async text() {
          return typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {});
        },
        async json() {
          return a.body;
        },
      } as unknown as Response;
    },
  };
  return { calls, client };
};

const input = { deliveryId: '0190f3a1-7c2e-7c00-8000-0000000000d1', reason: '고객 요청', actorId: 'ops-1', actorRole: 'cs_lead', idempotencyKey: '0190f3a1-7c2e-7c00-8000-0000000000e1' };

describe('F-06-9 N-T30 core 내부 HTTP 매핑', () => {
  test('N-T30 ⑪ 다시 보내기는 내부 토큰·멱등 키를 싣고 202만 PENDING이며 403·404·409·422·429·503을 옮긴다', async () => {
    const ok = clientOf([{ status: 202, body: { status: 'PENDING' } }]);
    await expect(new HttpNotificationDeliveryCore(ok.client, 'tok').resend(input)).resolves.toEqual({ status: 'PENDING' });
    expect(ok.calls[0]).toMatchObject({
      method: 'POST',
      path: '/internal/v1/notify/resends',
      headers: { 'content-type': 'application/json', 'x-peaket-internal-token': 'tok', 'idempotency-key': input.idempotencyKey },
    });
    expect(JSON.parse(String(ok.calls[0]!.body))).toMatchObject({ deliveryId: input.deliveryId, reason: '고객 요청', actorId: 'ops-1', actorRole: 'cs_lead' });

    const cases: [Answer, string, number | undefined][] = [
      [{ status: 403 }, 'FORBIDDEN', undefined],
      [{ status: 404 }, 'NOT_FOUND', undefined],
      [{ status: 409 }, 'NOT_ALLOWED', undefined],
      [{ status: 422 }, 'INVALID', undefined],
      [{ status: 429, retryAfter: '42' }, 'RATE_LIMITED', 42],
      [{ status: 503, retryAfter: '7' }, 'UNAVAILABLE', 7],
      [{ throw: true }, 'UNAVAILABLE', 5],
      [{ status: 500 }, 'UNAVAILABLE', 5],
    ];
    for (const [answer, code, retry] of cases) {
      const c = clientOf([answer]);
      await expect(new HttpNotificationDeliveryCore(c.client, 'tok').resend(input)).rejects.toMatchObject({ code, ...(retry !== undefined ? { retryAfterSeconds: retry } : {}) });
    }
  });

  test('N-T29 ⑪ 목록은 status·limit·cursor를 넘기고 가린 값만 통과시킨다', async () => {
    const c = clientOf([
      {
        status: 200,
        body: {
          items: [
            { deliveryId: '0190f3a1-7c2e-7c00-8000-0000000000d1', kind: 'BOOKING_CONFIRMED', channel: 'EMAIL', requestedChannel: 'EMAIL', status: 'DEAD', providerStatus: 'BOUNCED', providerResultCode: '550', recipientMasked: 'm***@example.com', attempts: 6, lastAttemptAt: '2026-12-02T02:59:00.000Z', resendNo: 0, orderIdMasked: '****00b9', recipient: 'minji@example.com' },
            { deliveryId: 'not-a-uuid', status: 'DEAD' },
            { deliveryId: '0190f3a1-7c2e-7c00-8000-0000000000d2', kind: 'BOOKING_CONFIRMED', channel: 'SMS', requestedChannel: 'ALIMTALK', status: 'EXPIRED', recipientMasked: '****4321', attempts: 1, lastAttemptAt: '2026-12-02T01:59:00.000Z', resendNo: 2, orderIdMasked: '****00b9' },
          ],
          nextCursor: 'next',
        },
      },
    ]);
    const page = await new HttpNotificationDeliveryCore(c.client, 'tok').list({ status: 'DEAD', limit: 2, cursor: 'abc' });
    expect(page).toMatchObject({ nextCursor: 'next' });
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toMatchObject({ channel: 'EMAIL', providerStatus: 'BOUNCED', recipientMasked: 'm***@example.com', attempts: 6 });
    expect(page.items[1]).toMatchObject({ channel: 'SMS', requestedChannel: 'ALIMTALK', attempts: 1, resendNo: 2 });
    expect(JSON.stringify(page)).not.toContain('minji@example.com');
    expect(c.calls[0]).toMatchObject({ method: 'GET', path: '/internal/v1/notify/deliveries', params: { status: 'DEAD', limit: '2', cursor: 'abc' }, headers: { 'x-peaket-internal-token': 'tok' } });
  });

  test('N-T29 ⑪ 잘못된 커서는 INVALID_CURSOR, 그 밖 실패는 UNAVAILABLE이다', async () => {
    const bad = clientOf([{ status: 400, body: { type: 'https://peaket.example/problems/invalid-cursor' } }]);
    await expect(new HttpNotificationDeliveryCore(bad.client, 'tok').list({ limit: 10 })).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    const query = clientOf([{ status: 400, body: { type: 'https://peaket.example/problems/invalid-query' } }]);
    await expect(new HttpNotificationDeliveryCore(query.client, 'tok').list({ limit: 10 })).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    const down = clientOf([{ throw: true }]);
    await expect(new HttpNotificationDeliveryCore(down.client, 'tok').list({ limit: 10 })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    const shape = clientOf([{ status: 200, body: { items: 'nope' } }]);
    await expect(new HttpNotificationDeliveryCore(shape.client, 'tok').list({ limit: 10 })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});
