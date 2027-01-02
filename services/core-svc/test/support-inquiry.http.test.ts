// FR-069 고객 문의 HTTP 시험(문의 접수·목록·상세·추가 문의, Outbox·상태 전이·본인만).
// 정본: docs/api/openapi.yaml 태그 support, docs/data.md inquiry·inquiry_message, docs/security/asvs/support.md.
// 실제 MemoryInquiryStore·SupportInquiries·Fastify 경로를 쓴다(가짜는 관련 주문 확인 포트 하나뿐이다).
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { closeInquiry, inquiryRetentionYears, firstInquiryMessage, inquiryMessage, MemoryBookingRestrictionViews, MemoryFraudAppealViews, MemoryInquiryStore, MemorySupportAppealStore, newInquiry, SupportCases, type InquiryMessageRecord } from '../src/modules/support/index.js';
import type { InquiryOrders } from '../src/modules/support/domain/ports.js';
import { FakeIdentity, fan, quiet } from './support.js';

// 2026-12-01(화) 09:00 KST. 영업일 3일 뒤는 같은 주 금요일(12-04)이다.
const NOW_MS = Date.parse('2026-12-01T00:00:00.000Z');
let nowMs = NOW_MS;
const iso = (ms: number) => new Date(ms).toISOString();
const bodyOf = (over: Record<string, unknown> = {}) => ({ category: 'MERCH', title: '응원봉 배송이 궁금합니다', body: '응원봉 배송 예정일을 알고 싶습니다', ...over });

class FakeOrders implements InquiryOrders {
  readonly calls: { accountId: string; orderRef: string }[] = [];
  readonly batches: { accountId: string; orderRefs: readonly string[] }[] = [];
  readonly known = new Map<string, { summary: string; eventId?: string }>();
  fail = false;
  async resolve(accountId: string, orderRef: string): Promise<{ summary: string } | null> {
    this.calls.push({ accountId, orderRef });
    if (this.fail) throw new Error('주문 확인 실패');
    return this.known.get(`${accountId}:${orderRef}`) ?? null;
  }

  async resolveMany(accountId: string, orderRefs: readonly string[]): Promise<ReadonlyMap<string, { summary: string }>> {
    this.batches.push({ accountId, orderRefs });
    if (this.fail) throw new Error('주문 확인 실패');
    const out = new Map<string, { summary: string }>();
    for (const ref of orderRefs) {
      const found = this.known.get(`${accountId}:${ref}`);
      if (found) out.set(ref, found);
    }
    return out;
  }
}

let store: MemoryInquiryStore;
let orders: FakeOrders;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  store = new MemoryInquiryStore();
  orders = new FakeOrders();
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      support: { appeals: new MemorySupportAppealStore(), views: new MemoryFraudAppealViews(), restrictions: new MemoryBookingRestrictionViews(), inquiries: store, orders, now: () => nowMs },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => {
  nowMs = NOW_MS;
  store.outbox.length = 0;
  orders.calls.length = 0;
  orders.batches.length = 0;
  orders.known.clear();
  orders.fail = false;
});

const headers = (accountId: string, key: string = randomUUID()) => ({ ...fan(accountId), 'content-type': 'application/json', 'idempotency-key': key });
const create = (accountId: string, body: Record<string, unknown> = bodyOf(), key?: string) =>
  svc.http.inject({ method: 'POST', url: '/v1/inquiries', headers: headers(accountId, key), payload: JSON.stringify(body) });
const list = (accountId: string, query = '') => svc.http.inject({ method: 'GET', url: `/v1/inquiries${query}`, headers: fan(accountId) });
const get = (accountId: string, id: string) => svc.http.inject({ method: 'GET', url: `/v1/inquiries/${id}`, headers: fan(accountId) });
const append = (accountId: string, id: string, body: Record<string, unknown>, key?: string) =>
  svc.http.inject({ method: 'POST', url: `/v1/inquiries/${id}/messages`, headers: headers(accountId, key), payload: JSON.stringify(body) });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, any>;

function seedAgent(accountId: string, id: string, kind: 'ANSWER' | 'PROGRESS', atMs: number): InquiryMessageRecord {
  const inquiry = store.rows.get(id)!;
  const message = inquiryMessage({ inquiryId: id, authorKind: 'AGENT', kind, body: kind === 'ANSWER' ? '답변입니다' : '처리 중입니다', nowMs: atMs });
  store.messageRows.set(message.id, message);
  store.rows.set(id, { ...inquiry, accountId, status: kind === 'ANSWER' ? 'ANSWERED' : 'IN_PROGRESS', answeredAtMs: kind === 'ANSWER' ? atMs : inquiry.answeredAtMs });
  return message;
}

describe('R-T27 고객 문의', () => {
  test('F-06-5 ⑤ SupportCases는 support 모듈에서 조립되어 main의 gRPC가 같은 저장소를 쓴다', () => {
    expect(svc.app.get(SupportCases)).toBeInstanceOf(SupportCases);
  });

  test('R-T27 ① [ASVS v5.0.0-2.3.3] 접수는 201·접수 번호·Location을 주고 문의·첫 기록·Outbox 한 건을 남긴다', async () => {
    const me = randomUUID();
    const r = await create(me);
    expect(r.statusCode).toBe(201);
    expect(String(r.headers['cache-control'])).toBe('private, no-store');
    const body = json(r);
    expect(body.number).toMatch(/^Q-\d{4}-\d{4}$/);
    expect(body.number).toBe('Q-2612-0001');
    expect(body.dueAt).toBe(iso(Date.parse('2026-12-04T00:00:00.000Z')));
    expect(String(r.headers.location)).toBe(`/v1/inquiries/${body.inquiryId}`);

    const row = store.rows.get(body.inquiryId)!;
    expect(row).toMatchObject({ accountId: me, category: 'MERCH', title: '응원봉 배송이 궁금합니다', status: 'RECEIVED', number: 'Q-2612-0001', fanViewedAtMs: null, closedAtMs: null, purgeAtMs: null });
    const messages = [...store.messageRows.values()].filter((m) => m.inquiryId === body.inquiryId);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ authorKind: 'FAN', kind: 'MESSAGE', body: '응원봉 배송 예정일을 알고 싶습니다', createdAtMs: NOW_MS });

    expect(store.outbox).toHaveLength(1);
    expect(store.outbox[0]).toEqual({ eventKey: messages[0]!.id, kind: 'INQUIRY', sourceId: body.inquiryId, category: 'MERCH', followUp: false, createdAtMs: NOW_MS, eventId: null });
    expect(JSON.stringify(store.outbox[0])).not.toContain('응원봉');
  });

  test('R-T27 ② [ASVS v5.0.0-14.2.6] [ASVS v5.0.0-1.4.2] 목록은 최근 접수 순·페이지·상태 필터를 지키고 기록 본문을 싣지 않는다', async () => {
    const me = randomUUID();
    const first = json(await create(me, bodyOf({ title: '첫 번째 문의입니다' })));
    nowMs += 1_000;
    const second = json(await create(me, bodyOf({ title: '두 번째 문의입니다' })));
    nowMs += 1_000;
    const third = json(await create(me, bodyOf({ title: '세 번째 문의입니다' })));
    const firstRow = store.rows.get(first.inquiryId)!;
    store.rows.set(first.inquiryId, { ...firstRow, status: 'ANSWERED', answeredAtMs: nowMs });

    const page1 = await list(me, '?page=1&limit=2');
    expect(page1.statusCode).toBe(200);
    const p1 = json(page1);
    expect(p1).toMatchObject({ total: 3, page: 1, limit: 2 });
    expect(p1.items.map((x: any) => x.inquiryId)).toEqual([third.inquiryId, second.inquiryId]);
    expect(p1.items[0]).not.toHaveProperty('messages');
    expect(p1.items[0]).toMatchObject({ status: 'RECEIVED', hasNewAnswer: false, number: third.number });

    const page2 = await list(me, '?page=2&limit=2');
    expect(json(page2).items.map((x: any) => x.inquiryId)).toEqual([first.inquiryId]);

    const answered = await list(me, '?status=ANSWERED');
    expect(json(answered).items.map((x: any) => x.inquiryId)).toEqual([first.inquiryId]);
    const waiting = await list(me, '?status=RECEIVED,IN_PROGRESS');
    expect(json(waiting).items.map((x: any) => x.inquiryId)).toEqual([third.inquiryId, second.inquiryId]);
    expect((await list(me, '?page=0')).statusCode).toBe(400);
    expect((await list(me, '?limit=51')).statusCode).toBe(400);
  });

  test('[ASVS v5.0.0-8.2.2] [ASVS v5.0.0-8.3.1] [ASVS v5.0.0-16.5.1] R-T27 ③ AZ-T6 본인 문의만 상세로 주고 남의 문의·없는 문의는 같은 404다', async () => {
    const me = randomUUID();
    const other = randomUUID();
    const made = json(await create(me));

    const own = await get(me, made.inquiryId);
    expect(own.statusCode).toBe(200);
    expect(json(own).messages).toHaveLength(1);
    expect(json(own).messages[0]).toMatchObject({ authorKind: 'FAN', authorDisplay: '나', kind: 'MESSAGE' });

    expect((await get(other, made.inquiryId)).statusCode).toBe(404);
    expect(json(await get(other, made.inquiryId)).type).toContain('not-found');
    expect((await get(me, randomUUID())).statusCode).toBe(404);
    expect(json(await list(other)).items).toEqual([]);
    expect((await append(other, made.inquiryId, { body: '남의 문의에 남깁니다' })).statusCode).toBe(404);
  });

  test('R-T27 ④ [ASVS v5.0.0-2.3.1] 추가 문의는 처리 중으로 되돌리고 닫힌 문의는 409다', async () => {
    const me = randomUUID();
    const answered = json(await create(me, bodyOf({ title: '답변 뒤 다시 묻습니다' })));
    seedAgent(me, answered.inquiryId, 'ANSWER', NOW_MS + 1_000);
    expect(store.rows.get(answered.inquiryId)!.status).toBe('ANSWERED');
    expect(store.outbox).toHaveLength(1);

    const again = await append(me, answered.inquiryId, { body: '추가로 확인할 내용이 있습니다' });
    expect(again.statusCode).toBe(201);
    expect(json(again)).toMatchObject({ authorKind: 'FAN', authorDisplay: '나', kind: 'MESSAGE', body: '추가로 확인할 내용이 있습니다' });
    expect(store.rows.get(answered.inquiryId)!.status).toBe('IN_PROGRESS');
    expect(store.outbox).toHaveLength(2);
    expect(store.outbox[1]).toMatchObject({ kind: 'INQUIRY', sourceId: answered.inquiryId, category: 'MERCH', followUp: true });
    expect(store.outbox[1]).not.toHaveProperty('body');

    const received = json(await create(me, bodyOf({ title: '처음부터 처리 중으로' })));
    const firstAppend = await append(me, received.inquiryId, { body: '접수 직후 추가 문의입니다' });
    expect(firstAppend.statusCode).toBe(201);
    expect(store.rows.get(received.inquiryId)!.status).toBe('IN_PROGRESS');

    const closed = json(await create(me, bodyOf({ title: '닫힌 문의입니다' })));
    const closedRow = closeInquiry(store.rows.get(closed.inquiryId)!, NOW_MS + 2_000);
    store.rows.set(closed.inquiryId, closedRow);
    expect(closedRow.purgeAtMs).toBe(Date.parse('2031-12-01T00:00:02.000Z'));
    const rejected = await append(me, closed.inquiryId, { body: '닫힌 문의에 남깁니다' });
    expect(rejected.statusCode).toBe(409);
    expect(json(rejected).type).toContain('inquiry-closed');
    expect(store.outbox).toHaveLength(5);
  });

  test('R-T27 ⑤ 상세를 열면 fan_viewed_at을 남겨 다음 목록의 새 답변 표시를 끈다', async () => {
    const me = randomUUID();
    const made = json(await create(me));
    nowMs = NOW_MS + 60_000;
    const agent = seedAgent(me, made.inquiryId, 'PROGRESS', nowMs);

    const before = json(await list(me));
    expect(before.items[0]).toMatchObject({ inquiryId: made.inquiryId, hasNewAnswer: true, status: 'IN_PROGRESS' });

    const detail = await get(me, made.inquiryId);
    expect(detail.statusCode).toBe(200);
    const shown = json(detail);
    expect(shown.hasNewAnswer).toBe(true);
    expect(shown.messages.map((m: any) => m.messageId)).toEqual([[...store.messageRows.values()].find((m) => m.inquiryId === made.inquiryId && m.authorKind === 'FAN')!.id, agent.id]);
    expect(shown.messages[1]).toMatchObject({ authorKind: 'AGENT', authorDisplay: '피켓 고객센터', kind: 'PROGRESS', body: '처리 중입니다' });
    expect(JSON.stringify(shown.messages[1])).not.toContain(me);
    expect(store.rows.get(made.inquiryId)!.fanViewedAtMs).toBe(NOW_MS + 60_000);

    const after = json(await list(me));
    expect(after.items[0].hasNewAnswer).toBe(false);
    const again = await get(me, made.inquiryId);
    expect(json(again).hasNewAnswer).toBe(false);
  });

  test('R-T27 ⑥ [ASVS v5.0.0-2.2.1] [ASVS v5.0.0-2.2.2] [ASVS v5.0.0-1.3.3] [ASVS v5.0.0-8.2.3] [ASVS v5.0.0-15.3.3] 유형·길이 검증은 계약 상한 400, 업무 범위 422다', async () => {
    const me = randomUUID();
    expect((await create(me, bodyOf({ category: 'NOT_A_CATEGORY' }))).statusCode).toBe(400);
    expect((await create(me, bodyOf({ title: '네글자' }))).statusCode).toBe(422);
    expect(json(await create(me, bodyOf({ title: '네글자' }))).type).toContain('inquiry-title-invalid');
    expect((await create(me, bodyOf({ title: '가'.repeat(51) }))).statusCode).toBe(422);
    expect((await create(me, bodyOf({ title: '가'.repeat(201) }))).statusCode).toBe(400);
    expect((await create(me, bodyOf({ body: '아홉글자입니다' }))).statusCode).toBe(422);
    expect((await create(me, bodyOf({ body: '가'.repeat(2001) }))).statusCode).toBe(422);
    expect((await create(me, bodyOf({ body: '가'.repeat(8001) }))).statusCode).toBe(400);
    expect((await create(me, bodyOf({ attachments: ['a.png'] }))).statusCode).toBe(400);
    expect((await append(me, json(await create(me)).inquiryId, { body: '짧음' })).statusCode).toBe(422);

    const cleaned = await create(me, bodyOf({ title: '  가\u200b나\u202e다라마  ', body: '  본문입니다\n둘째 줄입니다  ' }));
    expect(cleaned.statusCode).toBe(201);
    expect(store.rows.get(json(cleaned).inquiryId)).toMatchObject({ title: '가나다라마' });
    expect([...store.messageRows.values()].find((m) => m.inquiryId === json(cleaned).inquiryId)!.body).toBe('본문입니다\n둘째 줄입니다');

    const resale = await create(me, bodyOf({ category: 'RESALE_POST_REPORT', title: '외부 되팔이 게시물 신고', body: 'https://example.com/post/1 에서 원가보다 비싸게 팔고 있습니다' }));
    expect(resale.statusCode).toBe(201);
    expect(json(resale)).not.toHaveProperty('attachments');
    expect(store.outbox.at(-1)).toMatchObject({ kind: 'INQUIRY', category: 'RESALE_POST_REPORT' });
  });

  test('R-T27 ⑦ [ASVS v5.0.0-8.2.1] 문의 네 경로는 팬 세션이 없으면 401이다', async () => {
    const id = randomUUID();
    const jsonHeaders = { 'content-type': 'application/json', 'idempotency-key': randomUUID() };
    expect((await svc.http.inject({ method: 'POST', url: '/v1/inquiries', headers: jsonHeaders, payload: JSON.stringify(bodyOf()) })).statusCode).toBe(401);
    expect((await svc.http.inject({ method: 'GET', url: '/v1/inquiries' })).statusCode).toBe(401);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/inquiries/${id}` })).statusCode).toBe(401);
    expect((await svc.http.inject({ method: 'POST', url: `/v1/inquiries/${id}/messages`, headers: jsonHeaders, payload: JSON.stringify({ body: '본문입니다 열 글자' }) })).statusCode).toBe(401);
  });

  test('R-T27 ⑧ 같은 Idempotency-Key는 처음 응답을 재생하고 다른 본문은 422다', async () => {
    const me = randomUUID();
    const key = randomUUID();
    const first = await create(me, bodyOf(), key);
    const again = await create(me, bodyOf(), key);
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(201);
    expect(json(again)).toEqual(json(first));
    expect([...store.rows.values()].filter((r) => r.accountId === me)).toHaveLength(1);
    expect(store.outbox).toHaveLength(1);

    const other = await create(me, bodyOf({ title: '다른 본문입니다' }), key);
    expect(other.statusCode).toBe(422);
    expect(json(other).type).toContain('idempotency-key-reused');

    const id = json(first).inquiryId;
    const messageKey = randomUUID();
    const m1 = await append(me, id, { body: '추가 문의 본문입니다' }, messageKey);
    const m2 = await append(me, id, { body: '추가 문의 본문입니다' }, messageKey);
    expect(m1.statusCode).toBe(201);
    expect(json(m2)).toEqual(json(m1));
    expect([...store.messageRows.values()].filter((m) => m.inquiryId === id)).toHaveLength(2);
  });

  test('R-T27 ⑨ [ASVS v5.0.0-2.3.2] [ASVS v5.0.0-2.4.1] 계정당 하루 10건을 넘기면 429다', async () => {
    const me = randomUUID();
    for (let i = 0; i < 10; i += 1) expect((await create(me, bodyOf({ title: `문의 제목 ${i}번째` }))).statusCode).toBe(201);
    const blocked = await create(me, bodyOf({ title: '열한 번째 문의입니다' }));
    expect(blocked.statusCode).toBe(429);
    expect(json(blocked).type).toContain('inquiry-daily-limit');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('R-T27 ⑩ [ASVS v5.0.0-2.2.3] [ASVS v5.0.0-16.5.3] 관련 주문은 이 계정의 것만 붙고 확인 실패는 503이다', async () => {
    const me = randomUUID();
    const other = randomUUID();
    const eventId = randomUUID();
    orders.known.set(`${me}:ORDER-1`, { summary: '겨울 콘서트 · 1층 A열 2매', eventId });
    const ok = await create(me, bodyOf({ orderRef: 'ORDER-1' }));
    expect(ok.statusCode).toBe(201);
    // 같은 회차의 문의를 묶어 찾을 수 있게 회차가 남는다(ADR-0709)
    expect((await store.get(json(ok).inquiryId))?.eventId).toBe(eventId);
    const detail = json(await get(me, json(ok).inquiryId));
    expect(detail.orderSummary).toBe('겨울 콘서트 · 1층 A열 2매');
    expect(detail.orderRef).toBe('ORDER-1');

    // 목록도 같은 주문 표시를 채운다(같은 페이지의 같은 예매번호는 한 번만 묻는다).
    const listed = json(await list(me));
    expect(listed.items.find((x: any) => x.inquiryId === json(ok).inquiryId)).toMatchObject({ orderRef: 'ORDER-1', orderSummary: '겨울 콘서트 · 1층 A열 2매' });
    expect(orders.calls.filter((c) => c.orderRef === 'ORDER-1')).toHaveLength(2);
    expect(orders.batches).toEqual([{ accountId: me, orderRefs: ['ORDER-1'] }]);

    const foreign = await create(other, bodyOf({ orderRef: 'ORDER-1' }));
    expect(foreign.statusCode).toBe(422);
    expect(json(foreign).type).toContain('order-ref-invalid');

    orders.fail = true;
    const unavailable = await create(me, bodyOf({ orderRef: 'ORDER-2' }));
    expect(unavailable.statusCode).toBe(503);
    expect(json(unavailable).type).toContain('order-lookup-unavailable');

    // 주문 확인이 실패해도 목록은 문의를 그대로 보여 주고 표시만 비운다.
    const withoutSummary = json(await list(me));
    expect(withoutSummary.items.find((x: any) => x.inquiryId === json(ok).inquiryId)).not.toHaveProperty('orderSummary');
  });

  test('R-T27 ⑪ 분쟁 유형만 진행 경과 기한이 있고 결과 기한은 10영업일이다', async () => {
    const me = randomUUID();
    const dispute = json(await create(me, bodyOf({ category: 'SELLER_DISPUTE', title: '공연 판매자 관련 분쟁입니다' })));
    const disputeDetail = json(await get(me, dispute.inquiryId));
    expect(disputeDetail.progressDueAt).toBe(iso(Date.parse('2026-12-04T00:00:00.000Z')));
    expect(disputeDetail.resultDueAt).toBe(iso(Date.parse('2026-12-15T00:00:00.000Z')));

    const merch = json(await create(me, bodyOf({ title: '굿즈 관련 문의입니다' })));
    const merchDetail = json(await get(me, merch.inquiryId));
    expect(merchDetail).not.toHaveProperty('progressDueAt');
    expect(merchDetail.resultDueAt).toBe(iso(Date.parse('2026-12-04T00:00:00.000Z')));
  });

  // 전자상거래법 시행령 §6①2호(계약·청약철회 5년)·4호(불만·분쟁 3년), ADR-0551
  test('R-T27 ⑫-2 보관 햇수는 주문에 이어졌거나 갈래가 애매하면 5년, 분쟁 유형 3년, 담당자가 확인한 일반 문의만 1년이다', () => {
    const years = (category: string, orderRef: string | null, confirmed?: boolean) => inquiryRetentionYears({ category, orderRef } as never, confirmed);
    for (const c of ['BOOKING_PAYMENT', 'CANCEL_REFUND', 'MINOR_CONTRACT_CANCEL', 'MERCH', 'TRANSFER', 'ENTRY', 'ACCOUNT', 'OTHER']) expect(years(c, null), c).toBe(5);
    for (const c of ['SELLER_DISPUTE', 'AUTOMATED_DECISION', 'MODERATION_APPEAL', 'RESALE_POST_REPORT']) {
      expect(years(c, null), c).toBe(3);
      expect(years(c, null, true), c).toBe(3);
      expect(years(c, 'ORDER-1'), c).toBe(5);
    }
    expect(years('ACCOUNT', null, true)).toBe(1);
    expect(years('ACCOUNT', 'ORDER-1', true)).toBe(5);
  });

  test('R-T27 ⑫ 닫힌 문의의 purge_at은 닫힌 뒤 보관 햇수(기타 문의 5년)다', async () => {
    const now = Date.parse('2028-02-29T12:00:00.000Z');
    const made = newInquiry({ accountId: randomUUID(), category: 'OTHER', orderRef: null, title: '닫힌 문의입니다', nowMs: now });
    const first = firstInquiryMessage(made.id, '닫힌 문의의 첫 기록입니다', now);
    const created = await store.createInquiry({ inquiry: made, message: first, outbox: { eventKey: first.id, kind: 'INQUIRY', sourceId: made.id, category: 'OTHER', followUp: false, createdAtMs: now, eventId: null } });
    const closed = closeInquiry(created.inquiry, Date.parse('2028-02-29T12:00:00.000Z'));
    expect(closed).toMatchObject({ status: 'CLOSED', closedAtMs: now });
    expect(closed.purgeAtMs).toBe(Date.parse('2033-03-01T12:00:00.000Z'));
  });

  test('R-T27 ⑬ 목록은 서로 다른 예매번호 세 개를 한 번의 배치로 묻는다', async () => {
    const me = randomUUID();
    for (const ref of ['ORDER-A', 'ORDER-A', 'ORDER-B', 'ORDER-C']) {
      orders.known.set(`${me}:${ref}`, { summary: `공연 ${ref}` });
      expect((await create(me, bodyOf({ orderRef: ref }))).statusCode).toBe(201);
    }
    orders.calls.length = 0;
    orders.batches.length = 0;

    const listed = json(await list(me));
    expect(orders.calls).toEqual([]);
    expect(orders.batches).toHaveLength(1);
    expect(orders.batches[0]!.orderRefs).toHaveLength(3);
    expect(new Set(orders.batches[0]!.orderRefs)).toEqual(new Set(['ORDER-A', 'ORDER-B', 'ORDER-C']));
    expect(listed.items).toHaveLength(4);
    for (const item of listed.items) expect(item.orderSummary).toBe(`공연 ${item.orderRef}`);
  });
});
