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
  // F-06-9-queue: CS 건 열기 상태 칸이 없으면 null로 채운다(openapi OpsNotificationDelivery.csCaseQueue, notify §4.10.1)
  assert.deepEqual(v, { ...ROW, csCaseQueue: null });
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
  // 접수된 뒤 잔액 부족으로 나가지 않은 문자는 다시 보낼 수 있다(ADR-0553)
  assert.equal(deliveryActionFor({ status: 'SENT', providerStatus: 'REJECTED', providerResultCode: '2230' }, 'cs_lead').enabled, true);
  assert.equal(deliveryActionFor({ status: 'SENT', providerStatus: 'REJECTED', providerResultCode: '1062' }, 'cs_lead').enabled, false);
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

// ── F-06-9-queue: 알림 미도달 줄의 CS 건 열기 상태와 [CS 건 다시 열기](notify §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기', d5 §7.6) ──
// 새 이름은 시험 안에서 동적으로 읽는다(구현 전에도 위 시험들은 그대로 돈다).
const queueModel = async () => {
  const m = await import('./deliveries.ts');
  for (const name of ['csCaseQueueNoteOf', 'csCaseRetryActionFor']) assert.equal(typeof m[name], 'function', `F-06-9-queue 구현: ${name}이 없다`);
  return m;
};

test('N-T30 ⑬-c 배송 한 줄은 CS 건 열기 상태(PENDING·RETRYING·DONE·DEAD)를 옮기고 모르는 값·없는 칸은 null이다', () => {
  for (const s of ['PENDING', 'RETRYING', 'DONE', 'DEAD']) assert.equal(deliveryViewOf({ ...ROW, csCaseQueue: s })?.csCaseQueue, s, s);
  for (const s of [null, undefined, 'OPEN', '', 3]) assert.equal(deliveryViewOf({ ...ROW, csCaseQueue: s })?.csCaseQueue, null, String(s));
  const page = deliveryPageOf({ items: [{ ...ROW, csCaseQueue: 'DEAD' }, ROW], nextCursor: null });
  assert.deepEqual(page.items.map((v) => v.csCaseQueue), ['DEAD', null]);
});

test('N-T30 ⑬-c DEAD 줄에만 CS 건 다시 열기가 있고 처리 중이면 여는 중 글을, 권한이 없으면 aria-disabled와 이유를 낸다', async () => {
  const { csCaseQueueNoteOf, csCaseRetryActionFor } = await queueModel();
  // 표시 글(d5 §7.6): DEAD는 warning, 처리 중은 보조 글, DONE·없음은 아무것도 없다
  assert.deepEqual(csCaseQueueNoteOf({ csCaseQueue: 'DEAD' }), { tone: 'warning', text: 'CS 건을 열지 못했습니다' });
  assert.deepEqual(csCaseQueueNoteOf({ csCaseQueue: 'PENDING' }), { tone: 'muted', text: 'CS 건을 여는 중입니다' });
  assert.deepEqual(csCaseQueueNoteOf({ csCaseQueue: 'RETRYING' }), { tone: 'muted', text: 'CS 건을 여는 중입니다' });
  assert.equal(csCaseQueueNoteOf({ csCaseQueue: 'DONE' }), null);
  assert.equal(csCaseQueueNoteOf({ csCaseQueue: null }), null);

  // 버튼: DEAD 줄에만 있다. 역할 × 상태 표
  const roles = ['cs_agent', 'cs_lead', 'operator', 'commander'];
  for (const role of roles) {
    for (const s of ['PENDING', 'RETRYING', 'DONE', null]) assert.equal(csCaseRetryActionFor({ csCaseQueue: s }, role), null, `${role} ${s}`);
  }
  for (const role of ['cs_agent', 'cs_lead']) assert.deepEqual(csCaseRetryActionFor({ csCaseQueue: 'DEAD' }, role), { enabled: true, reason: null }, role);
  for (const role of ['operator', 'commander', 'viewer', '']) {
    const a = csCaseRetryActionFor({ csCaseQueue: 'DEAD' }, role);
    assert.equal(a?.enabled, false, role);
    // 이유는 할 수 있는 역할을 알려 준다(aria-describedby로 읽힌다)
    assert.match(a?.reason ?? '', /cs_agent/, role);
    assert.match(a?.reason ?? '', /cs_lead/, role);
  }
  // 배송 상태·다시 보내기 조건과 상관없다: 반송(BOUNCED)·cs_agent라도 대기열이 DEAD면 다시 열 수 있다
  assert.deepEqual(csCaseRetryActionFor({ ...ROW, providerStatus: 'BOUNCED', csCaseQueue: 'DEAD' }, 'cs_agent'), { enabled: true, reason: null });
});
