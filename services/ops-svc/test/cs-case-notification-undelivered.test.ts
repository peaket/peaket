// F-06-9 T2(연결): core notify가 영구 반송·스팸·DEAD·EXPIRED 때 보내는 NOTIFICATION_UNDELIVERED 건을 ops가 받는다.
// 대상은 deliveryId이고 기한은 1영업일 [가정](notify §4.10.1, ADR-0389, d5 §7.6)이다. 같은 eventKey·같은 대상의 다시 보내기는 한 건이다.
// 실제 core-svc·SES·Solapi에 닿지 않는다. 내부 HTTP(POST /internal/v1/cs-cases)와 건 처리기를 직접 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCsCaseStore, ReceiveCaseRequested, deadlinesOf, weekendOnlyCalendar, type CaseRequested } from '../src/modules/cases/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({ name: 'ops-svc', module: AppModule.register({ memory: true }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: NOW }), logDestination: quiet(), adminAuthz: new FakeIdentity() });
});
afterAll(async () => {
  await svc?.close();
});

const deliveryId = () => randomUUID();
const bodyOf = (o: { deliveryId: string; eventKey?: string; reason?: string }) => ({
  eventKey: o.eventKey ?? `notify-undelivered:${o.deliveryId}`,
  kind: 'NOTIFICATION_UNDELIVERED',
  sourceId: o.deliveryId,
  category: o.reason ?? 'BOUNCED',
  createdAt: new Date(NOW).toISOString(),
  detail: '예매 확정 알림 이메일이 영구 반송되었습니다. 같은 주소로 자동 재발송하지 않고, 팬에게 다른 채널로 확인 안내를 보낸 뒤 새 주소를 받습니다.',
});

const post = async (body: unknown): Promise<[number, Record<string, unknown>]> => {
  const r = await svc.http.inject({ method: 'POST', url: '/internal/v1/cs-cases', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
  return [r.statusCode, JSON.parse(r.payload) as Record<string, unknown>];
};

describe('F-06-9 T2 알림 미도달 CS 건 받기', () => {
  test('N-T29/T2 반송·스팸 건을 받아 deliveryId를 대상으로 열고 같은 사건 키는 한 건이다', async () => {
    const id = deliveryId();
    const body = bodyOf({ deliveryId: id });
    const [status, first] = await post(body);
    expect(status).toBe(202);
    expect(first).toEqual({ accepted: true, caseId: expect.any(String) });

    // 같은 사건 키의 재전송(웹훅·워커 재시도)은 같은 건이다
    expect(await post(body)).toEqual([202, { accepted: true, caseId: first.caseId }]);
    // 같은 배송의 다른 사건 키(사유가 바뀐 늦은 보고)도 열린 건 하나를 그대로 쓴다
    expect(await post({ ...body, eventKey: `notify-undelivered:${id}:retry`, category: 'COMPLAINED' })).toEqual([202, { accepted: true, caseId: first.caseId }]);
  });

  test('N-T29/T2 건의 대상·종류·기한은 deliveryId·NOTIFICATION_UNDELIVERED·1영업일이다', async () => {
    const store = new MemoryCsCaseStore();
    const receive = new ReceiveCaseRequested(store);
    const id = deliveryId();
    const payload: CaseRequested = {
      eventKey: `notify-undelivered:${id}`,
      kind: 'NOTIFICATION_UNDELIVERED',
      sourceId: id,
      category: 'DEAD',
      createdAt: new Date(NOW).toISOString(),
    };
    const out = await receive.handle(payload, NOW);
    const due = deadlinesOf({ kind: 'NOTIFICATION_UNDELIVERED', category: 'DEAD', baseMs: NOW }, weekendOnlyCalendar);
    expect(out.accepted, JSON.stringify(out)).toBe(true);
    expect(out.case).toMatchObject({
      kind: 'NOTIFICATION_UNDELIVERED',
      targetRef: id,
      category: 'DEAD',
      status: 'OPEN',
      progressDueAtMs: null,
      resultDueAtMs: due.resultDueMs,
    });
    expect(due.resultDueMs).toBeGreaterThan(NOW);
  });
});
