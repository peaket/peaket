// 주문 연락처 상태(ADR-0503): 프로필의 가린 번호 → 상태, 결제를 막는 까닭, 주문 거절 문구
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contactBlockReason, contactPhoneStateOf, contactProblemText } from './contact-model.ts';

test('ADR-0503 ① 가린 번호가 있으면 ready, 없거나 빈 글이면 missing이다', () => {
  assert.deepEqual(contactPhoneStateOf('010-****-1234'), { kind: 'ready', masked: '010-****-1234' });
  assert.deepEqual(contactPhoneStateOf(null), { kind: 'missing' });
  assert.deepEqual(contactPhoneStateOf(undefined), { kind: 'missing' });
  assert.deepEqual(contactPhoneStateOf('  '), { kind: 'missing' });
});

test('ADR-0503 ② 번호가 있을 때만 결제를 막지 않고, 없으면 [휴대폰 인증]으로 등록하라고 한다', () => {
  assert.equal(contactBlockReason({ kind: 'ready', masked: '010-****-1234' }), null);
  assert.equal(contactBlockReason({ kind: 'missing' }), '휴대폰 인증으로 연락처를 등록해 주세요');
  assert.equal(contactBlockReason({ kind: 'loading' }), '연락처를 확인하고 있습니다');
  assert.match(contactBlockReason({ kind: 'error' }) ?? '', /불러오지 못했습니다/);
});

test('ADR-0503 ③ 주문 거절 contact-required·contact-unavailable만 연락처 문구가 있다', () => {
  assert.match(contactProblemText('contact-required') ?? '', /휴대폰 인증/);
  assert.match(contactProblemText('contact-unavailable') ?? '', /잠시 뒤/);
  assert.equal(contactProblemText('consent-required'), null);
});
