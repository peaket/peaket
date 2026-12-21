// SCR-011 결제 버튼이 예매자 필수 입력을 이유로 비활성인지 소스로 확인한다.
// 동작 정본: docs/design/d2-design-system.md §3.6(이유 있는 비활성), docs/design/d5 §5.11.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const client = read('./CheckoutClient.tsx');
const live = read('./CheckoutLive.tsx');
const preview = read('./CheckoutPreview.tsx');
const expired = read('./HoldExpiredDialog.tsx');

test('SCR-011 결제 버튼은 payBlockReason으로 필수 입력 이유를 받아 aria-disabled와 보이는 글로 연결한다', () => {
  assert.match(client, /payBlockReason\(mode, \{ consentOk: checked\.thirdParty && checked\.terms, formReason, methodReason \}\)/);
  assert.match(client, /formReason\?: string \| null/);
  assert.match(client, /methodReason\?: string \| null/);
  assert.match(client, /aria-describedby=\{reason \? reasonId : undefined\}/);
  assert.match(client, /data-disabled=\{reason \? '' : undefined\}/);
  // 결제를 막는 이유 글은 버튼 아래에 그린다(필수 동의 안내 포함)
  assert.match(client, /\{button\}\s*\{reasonEl\}/);
  assert.match(client, /\{reasonEl \? <div/);
});

test('SCR-011 결제 화면 머리 왼쪽 위에 좌석 선택으로 돌아가는 길을 둔다', () => {
  assert.match(live, /backHref: seatsHref/);
  assert.match(live, /backLabel: '좌석 선택으로 돌아가기'/);
  assert.match(preview, /backHref: hrefs\.seats/);
});

test('SCR-011 실제 주문서는 예매자 입력 오류를 결제 버튼 이유로 넘긴다(휴대폰은 계정 등록 번호라 연락처 상태의 까닭, ADR-0503)', () => {
  assert.match(live, /const buyer = buyerErrors\(name\)/);
  assert.match(live, /const formReason = orderId \? null : \(buyer\.name \?\? contactBlockReason\(contact\.state\)\)/);
  assert.match(live, /formReason,/);
});

test('SCR-011 미리보기도 입력 오류 상태에서는 결제 버튼을 막는다', () => {
  assert.match(preview, /formReason:/);
});

test('SCR-011 결제 화면은 진입 시 세션·홀드를 3분 늘리고, 결제수단을 주문 전에 보여 선택 전에는 결제를 막고 주문 뒤 결제창을 이어 연다', () => {
  assert.match(live, /OPERATIONS\.createHoldCheckoutGrace/);
  assert.match(live, /writeSelectionDeadline\(eventId, refs\.admission\.admissionToken, ms, sessionStorage\)/);
  assert.match(live, /PAY_METHODS\.filter\(\(m\) => m !== 'VIRTUAL_ACCOUNT'\)/);
  assert.match(live, /const tossWidget = attempt\?\.pg === 'TOSS'/);
  assert.match(live, /const methodReason = methodChosen \? null : '결제수단을 골라 주세요'/);
  assert.match(live, /methodReason,/);
  assert.match(live, /const autoPayRef = useRef\(false\)/);
  assert.match(live, /autoPayRef\.current = true/);
  assert.match(live, /void flow\.current\?\.pay\(\)/);
  assert.match(live, /canRetrySeats \? \{ seatsHref \} : \{\}/);
});

test('SCR-011 체크아웃 화면이 다시 활성화되거나 새 홀드로 돌아오면 이전 만료·타이머 상태를 버리고 새 홀드의 주문 상태를 새로 연다', () => {
  assert.match(live, /useLayoutEffect\(\(\) => \{[\s\S]*?deadline\.current = null[\s\S]*?setPhase\('loading'\)[\s\S]*?setHold\(null\)[\s\S]*?setExpired\(false\)/);
  assert.match(live, /const expiredCleared = useRef<string \| null>\(null\)/);
  assert.match(live, /const key = hold\?\.holdId \?\? 'none';[\s\S]*?if \(expiredCleared\.current === key\) return;/);
  assert.match(live, /<CheckoutConsentProvider key=\{hold\.holdId\}/);
});

test('SCR-011 홀드 만료 모달은 dim 닫기로 이동하지 않고 버튼을 눌러야만 좌석·대기열로 보낸다', () => {
  assert.match(expired, /onClose=\{\(\) => setOpen\(false\)\}/);
  assert.doesNotMatch(expired, /<Link\b/);
  assert.match(expired, /<button[^>]*onClick=\{\(\) => router\.push\(href\)\}/);
});
