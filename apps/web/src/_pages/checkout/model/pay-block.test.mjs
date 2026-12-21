// 결제 버튼의 이유 있는 비활성 문구(SCR-011): 필수 입력이 맞기 전에는 동의 여부와 무관하게 막는다.
// 정본: docs/design/d2-design-system.md §3.6, docs/design/d5 §5.11.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { payBlockReason } from './pay-block.ts';

test('SCR-011 결제 버튼은 예매자 입력이 맞기 전에는 동의 여부와 무관하게 막는다', () => {
  assert.deepEqual(payBlockReason('consent', { consentOk: true, formReason: '예매자 이름을 입력해 주세요' }), { text: '예매자 이름을 입력해 주세요' });
  assert.deepEqual(payBlockReason('consent', { consentOk: false, formReason: '휴대폰 번호 자릿수가 맞지 않습니다. 숫자 10~11자리로 입력해 주세요.' }), {
    text: '휴대폰 번호 자릿수가 맞지 않습니다. 숫자 10~11자리로 입력해 주세요.',
  });
});

test('SCR-011 예매자 입력이 맞으면 결제수단과 필수 동의를 모두 확인해야 연다', () => {
  assert.deepEqual(payBlockReason('consent', { consentOk: true, formReason: null, methodReason: '결제수단을 골라 주세요' }), { text: '결제수단을 골라 주세요' });
  assert.deepEqual(payBlockReason('consent', { consentOk: false, formReason: null, methodReason: null }), { text: '필수 동의가 필요합니다' });
  assert.equal(payBlockReason('consent', { consentOk: true, formReason: null, methodReason: null }), null);
  // 입력 오류와 결제수단 중에서는 입력 오류를 먼저 알린다
  assert.deepEqual(payBlockReason('consent', { consentOk: false, formReason: '예매자 이름을 입력해 주세요', methodReason: '결제수단을 골라 주세요' }), {
    text: '예매자 이름을 입력해 주세요',
  });
});

test('SCR-011 판매·결제 상태가 필수 입력보다 먼저 막고 이유를 적는다', () => {
  const formReason = '예매자 이름을 입력해 주세요';
  assert.deepEqual(payBlockReason('sale-paused', { consentOk: true, formReason }), {
    text: '판매가 잠시 멈췄습니다. 고른 좌석은 홀드 시간 동안 유지됩니다',
    tone: 'danger',
  });
  assert.deepEqual(payBlockReason('sale-ended', { consentOk: true, formReason }), { text: '판매 시간이 끝났습니다', tone: 'danger' });
  assert.deepEqual(payBlockReason('expired', { consentOk: true, formReason }), { text: '홀드 시간이 끝났습니다' });
  assert.deepEqual(payBlockReason('pay-paused', { consentOk: true, formReason }), {
    text: '결제가 잠시 멈췄습니다. 홀드 시간을 늘려 두었습니다',
    role: 'status',
  });
  assert.deepEqual(payBlockReason('exceeded', { consentOk: true, formReason }), {
    text: '이 주문으로는 더 결제할 수 없습니다. 홀드 시간이 끝나면 좌석이 풀립니다. 요금은 청구되지 않았습니다',
    tone: 'danger',
    role: 'alert',
  });
  assert.deepEqual(payBlockReason('ordered', { consentOk: true, formReason }), { text: '주문을 만들었습니다', role: 'status' });
});
