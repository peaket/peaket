// F-06-5 문의 본문의 계좌번호 꼴 찾기·마스킹(d5 §5.30, 기술 검토 낮음-093).
// 하이픈·공백을 뺀 10~14자리만 찾고, 휴대폰(010…)·예매번호(20으로 시작하는 13자리)·주문번호(ord- 뒤)는 뺀다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAccountNumbers, maskAccountNumbers } from './account.ts';

test('F-06-5 하이픈·공백을 뺀 10~14자리 숫자열을 찾는다', () => {
  assert.deepEqual(findAccountNumbers('계좌 123-456-7890 입금'), [{ index: 3, text: '123-456-7890' }]);
  assert.deepEqual(findAccountNumbers('1234 5678 9012'), [{ index: 0, text: '1234 5678 9012' }]);
  assert.deepEqual(findAccountNumbers('1234567890'), [{ index: 0, text: '1234567890' }]);
  assert.deepEqual(findAccountNumbers('12345678901234'), [{ index: 0, text: '12345678901234' }]);
  assert.deepEqual(findAccountNumbers('123-4567-8901234'), [{ index: 0, text: '123-4567-8901234' }]);
});

test('F-06-5 9자리·15자리는 계좌번호 꼴이 아니다', () => {
  assert.deepEqual(findAccountNumbers('123456789'), []);
  assert.deepEqual(findAccountNumbers('123456789012345'), []);
  // 꼴은 길어 보여도 하이픈을 뺀 숫자가 아홉 개면 찾지 않는다.
  assert.deepEqual(findAccountNumbers('12-34-56-789'), []);
});

test('F-06-5 휴대폰(010…)·예매번호(20으로 시작하는 13자리)·주문번호(ord- 뒤)는 뺀다', () => {
  assert.deepEqual(findAccountNumbers('010-1234-5678'), []);
  assert.deepEqual(findAccountNumbers('01012345678'), []);
  assert.deepEqual(findAccountNumbers('2026120100001'), []);
  assert.deepEqual(findAccountNumbers('20 2612 0100 001'), []);
  assert.deepEqual(findAccountNumbers('ord-1234567890'), []);
  assert.deepEqual(findAccountNumbers('주문 ORD-1234567890 확인'), []);
  // 20으로 시작해도 13자리가 아니면 예매번호가 아니다.
  assert.deepEqual(findAccountNumbers('201234567890'), [{ index: 0, text: '201234567890' }]);
});

test('F-06-5 한 문의에 여러 개가 있으면 모두 찾는다', () => {
  const text = '첫 계좌 123-456-7890, 둘째 계좌 9876543210';
  assert.deepEqual(findAccountNumbers(text), [
    { index: 5, text: '123-456-7890' },
    { index: 25, text: '9876543210' },
  ]);
});

test('F-06-5 마스킹은 찾은 자리만 바꾸고 나머지 글자·제외 대상은 그대로 둔다', () => {
  assert.equal(maskAccountNumbers('입금 계좌 110-123-456789 로 보냈습니다'), '입금 계좌 (계좌번호 지움) 로 보냈습니다');
  assert.equal(
    maskAccountNumbers('A 1234567890 B 987-654-3210 C'),
    'A (계좌번호 지움) B (계좌번호 지움) C',
  );
  const kept = '010-1234-5678, ord-1234567890, 2026120100001';
  assert.equal(maskAccountNumbers(kept), kept);
  assert.deepEqual(findAccountNumbers(maskAccountNumbers(kept)), []);
  assert.deepEqual(findAccountNumbers(maskAccountNumbers('계좌 123-456-7890')), []);
});
