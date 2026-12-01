// SCR-045 알림 미도달 건 값 해석 시험(F-06-9, notify §4.10.1, ADR-0389).
// 정본: openapi OpsNotificationDelivery·createOpsNotificationResend 응답, d5 §7.6 '알림 미도달 건'(cs_lead만, 409·429·503 문구).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  channelText,
  deliveryActionFor,
  deliveryListErrorOf,
  deliveryPageOf,
  deliveryStatusLabel,
  deliveryViewOf,
  providerStatusLabel,
  resendErrorOf,
  resendKeyAfter,
  resendReasonLength,
  resendReasonValid,
} from './deliveries.ts';

const ROW = {
  deliveryId: '0190f3a1-7c2e-7c00-8000-0000000000d1',
  kind: 'BOOKING_CONFIRMED',
  channel: 'EMAIL',
  requestedChannel: 'EMAIL',
  status: 'DEAD',
  providerStatus: 'BOUNCED',
  providerResultCode: '550',
  recipientMasked: 'm***@example.com',
  attempts: 6,
  lastAttemptAt: '2026-12-02T02:59:00.000Z',
  resendNo: 0,
  orderIdMasked: '****00b9',
};

test('N-T30 ⑩ 배송 한 줄은 계약 칸만 옮기고 원문 주소·주문 ID 같은 모르는 칸은 버린다', () => {
  const v = deliveryViewOf({ ...ROW, recipient: 'minji@example.com', orderId: '0190f3a1-7c2e-7c00-8000-0000000000b9', extra: 1 });
  assert.deepEqual(v, ROW);
  for (const k of ['recipient', 'orderId', 'extra']) assert.equal(k in v, false, k);
  assert.equal(deliveryViewOf(null), null);
  assert.equal(deliveryViewOf({ ...ROW, status: 'CLOSED' }), null);
  assert.equal(deliveryViewOf({ ...ROW, deliveryId: '' }), null);
});

test('N-T29 ⑩ 목록은 모양 틀린 행만 버리고 nextCursor를 지킨다', () => {
  const page = deliveryPageOf({ items: [ROW, { ...ROW, status: 'X' }, 'row', { ...ROW, deliveryId: '0190f3a1-7c2e-7c00-8000-0000000000d2' }], nextCursor: 'n', secret: 1 });
  assert.deepEqual(page.items.map((v) => v.deliveryId), [ROW.deliveryId, '0190f3a1-7c2e-7c00-8000-0000000000d2']);
  assert.equal(page.nextCursor, 'n');
  assert.deepEqual(Object.keys(page).sort(), ['items', 'nextCursor']);
  assert.deepEqual(deliveryPageOf(undefined), { items: [], nextCursor: null });
  assert.deepEqual(deliveryPageOf({ items: [], nextCursor: '' }), { items: [], nextCursor: null });
});

test('N-T30 ⑩ [다시 보내기]는 cs_lead만이고 실패·끝남·기한 지남 가운데 반송·스팸 신고가 아닌 배송만 활성한다', () => {
  for (const role of ['cs_agent', 'operator', 'commander', 'viewer', '']) {
    const a = deliveryActionFor(ROW, role);
    assert.equal(a.enabled, false, role);
    assert.match(a.reason ?? '', /cs_lead/);
  }
  assert.deepEqual(deliveryActionFor({ ...ROW, providerStatus: null }, 'cs_lead'), { enabled: true, reason: null });
  assert.equal(deliveryActionFor({ status: 'SENT', providerStatus: 'DELIVERED' }, 'cs_lead').enabled, false);
  assert.match(deliveryActionFor({ status: 'DEAD', providerStatus: 'BOUNCED' }, 'cs_lead').reason ?? '', /반송/);
  assert.match(deliveryActionFor({ status: 'DEAD', providerStatus: 'COMPLAINED' }, 'cs_lead').reason ?? '', /스팸/);
  for (const status of ['FAILED', 'DEAD', 'EXPIRED']) assert.equal(deliveryActionFor({ status, providerStatus: null }, 'cs_lead').enabled, true, status);
});

test('N-T30 ⑩ 다시 보내기 실패 문구: 403·404·409·422·429·503과 연결 실패를 우리 글로 바꾼다', () => {
  assert.match(resendErrorOf({ status: 0 }).text, /연결/);
  assert.equal(resendErrorOf({ status: 403, type: 'https://peaket.example/problems/reauth-required' }).kind, 'reauth');
  assert.equal(resendErrorOf({ status: 403 }).kind, 'forbidden');
  assert.equal(resendErrorOf({ status: 404 }).kind, 'not-found');
  assert.match(resendErrorOf({ status: 409 }).text, /지금은 다시 보낼 수 없습니다/);
  assert.equal(resendErrorOf({ status: 422 }).kind, 'invalid');
  assert.match(resendErrorOf({ status: 429 }).text, /잠시 뒤/);
  assert.match(resendErrorOf({ status: 503 }).text, /알림 발송기에 닿지 못했습니다/);
});

test('N-T30 ⑩ 멱등 키는 네트워크·429·503·그 밖 409에서 유지하고 성공·사유 오류·키 재사용에서 버린다', () => {
  assert.equal(resendKeyAfter('k', { status: 0 }), 'k');
  assert.equal(resendKeyAfter('k', { status: 429 }), 'k');
  assert.equal(resendKeyAfter('k', { status: 503 }), 'k');
  assert.equal(resendKeyAfter('k', { status: 409, type: 'notification-resend-not-allowed' }), 'k');
  assert.equal(resendKeyAfter('k', { status: 409, type: 'idempotency-key-reused' }), null);
  for (const status of [202, 400, 403, 404, 422]) assert.equal(resendKeyAfter('k', { status }), null, String(status));
});

test('N-T29 ⑩ 목록을 못 읽었을 때의 문구는 다시 보내기 문구와 다르다', () => {
  assert.match(deliveryListErrorOf({ status: 503 }).text, /목록을 불러오지 못했습니다/);
  assert.equal(deliveryListErrorOf({ status: 403 }).kind, 'forbidden');
  assert.equal(deliveryListErrorOf({ status: 400 }).kind, 'invalid');
  assert.match(deliveryListErrorOf({ status: 0 }).text, /연결/);
});

test('N-T30 ⑩ 사유는 1~200자(코드 포인트)이고 채널·제공자 상태 이름은 화면 글이다', () => {
  assert.equal(resendReasonLength('  고객 요청  '), 5);
  assert.equal(resendReasonValid(''), false);
  assert.equal(resendReasonValid('   '), false);
  assert.equal(resendReasonValid('가'), true);
  assert.equal(resendReasonValid('ㄱ'.repeat(200)), true);
  assert.equal(resendReasonValid('ㄱ'.repeat(201)), false);
  assert.equal(channelText({ channel: 'SMS', requestedChannel: 'ALIMTALK' }), '문자(요청 알림톡)');
  assert.equal(channelText({ channel: 'EMAIL', requestedChannel: 'EMAIL' }), '이메일');
  assert.equal(deliveryStatusLabel('DEAD'), '끝남(DEAD)');
  assert.equal(providerStatusLabel('BOUNCED'), '반송');
  assert.equal(providerStatusLabel(null), '—');
});
