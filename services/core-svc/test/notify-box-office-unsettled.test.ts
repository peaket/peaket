// 끝나지 않은 매표소 판매를 파트너에게 알린다(ADR-0690, BX-T17, docs/features/notify.md §4.16·§4.17). 입구·워커는 진짜이고 메일 대행만 대역이다.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { FakeMailTransport } from '../src/modules/notify/index.js';
import { MIN, NOW, partnerNoticeStage } from './partner-notice-support.js';

const STARTS_AT = new Date('2026-11-30T10:00:00Z');
let mail: FakeMailTransport;
let catalog: MemoryCatalogRepository;
let s: Awaited<ReturnType<typeof partnerNoticeStage>>;
beforeEach(async () => {
  mail = new FakeMailTransport();
  catalog = new MemoryCatalogRepository();
  s = await partnerNoticeStage({ mail, catalog });
}, 60_000);
afterEach(async () => {
  await s.svc.close();
});

/** 그 판매자의 회차 하나와, purchase-svc가 보내는 알림 */
function unsettledRound(email = 'owner@seller.example') {
  const promoterId = s.seller(email);
  const [productionId, eventId] = [randomUUID(), randomUUID()];
  catalog.productions.set(productionId, { id: productionId, promoterId, placeId: randomUUID(), title: '겨울 콘서트', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: STARTS_AT, saleSubmittedAt: STARTS_AT, rejectionReason: null });
  catalog.events.set(eventId, { id: eventId, productionId, venueId: null, openAt: STARTS_AT, startsAt: STARTS_AT, status: 'SCHEDULED' });
  return { productionId, body: noticeOf(eventId, promoterId) };
}
const noticeOf = (eventId: string, promoterId: string) => ({ noticeId: `box-office-unsettled:${eventId}:${promoterId}`, type: 'BOX_OFFICE_UNSETTLED', promoterId, eventId });

test('BX-T17 ⑤ 판매자에게 메일 한 통이 가고, 같은 회차를 다시 알려도 한 통이다', async () => {
  const { body } = unsettledRound();
  expect(JSON.parse((await s.post(body)).payload)).toEqual({ created: 1, duplicate: 0 });
  expect(JSON.parse((await s.post(body)).payload)).toEqual({ created: 0, duplicate: 1 });
  await s.round(NOW + MIN);
  await s.round(NOW + 2 * MIN);
  expect(mail.sent.map((m) => [m.to, m.subject])).toEqual([['owner@seller.example', '[PEAKET] 매표소에 끝나지 않은 판매가 있습니다']]);
  expect(JSON.stringify(mail.sent[0])).toContain("'겨울 콘서트'의 매표소 판매 가운데");
});

test('BX-T17 ⑥ 하루가 지난 알림은 메일로 보내지 않는다', async () => {
  const { body } = unsettledRound();
  await s.post(body);
  await s.round(NOW + 24 * 60 * MIN);
  expect(mail.sent).toEqual([]);
  expect(s.row(body.noticeId)?.status).toBe('EXPIRED');
});

test('BX-T17 ⑦ [ASVS v5.0.0-2.2.3] 남의 회차, 없는 회차, 본문과 다른 중복 열쇠, 모르는 칸은 받지 않는다', async () => {
  const { body } = unsettledRound();
  const stranger = s.seller();
  for (const wrong of [noticeOf(body.eventId, stranger), noticeOf(randomUUID(), body.promoterId), { ...body, eventId: randomUUID() }, { ...body, eventTitle: '다른 이름' }, { ...body, type: 'UNKNOWN' }]) {
    expect((await s.post(wrong)).statusCode).toBe(422);
  }
  expect(s.store.rows.size).toBe(0);
});

test('BX-T17 ⑧ 알림함의 한 줄은 그 공연과 회차를 가리킨다', async () => {
  const { body, productionId } = unsettledRound();
  await s.post(body);
  const rows = await s.store.inbox.list({ promoterId: body.promoterId, accountId: randomUUID() }, { cursor: null, limit: 10 });
  expect(rows).toEqual([expect.objectContaining({ kind: 'BOX_OFFICE_UNSETTLED', vars: { productionTitle: '겨울 콘서트', eventId: body.eventId, startsAt: STARTS_AT.toISOString() }, targetId: productionId })]);
});
