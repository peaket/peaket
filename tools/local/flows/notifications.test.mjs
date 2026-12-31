// 팬 알림 흐름의 순수 부분 시험. 서버에는 보내지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { countKinds, mailsIn, pickPhone } from './lib/notifications.mjs';

test('FR-053 알림 세기: 고른 종류만 세고, 오지 않은 종류는 0이다', () => {
  const items = [{ kind: 'REFUNDED' }, { kind: 'BOOKING_CONFIRMED' }, { kind: 'REFUNDED' }, { kind: 'NEW_DEVICE_LOGIN' }];
  assert.deepEqual(countKinds(items, ['BOOKING_CONFIRMED', 'REFUNDED', 'EVENT_POSTPONED']), { BOOKING_CONFIRMED: 1, REFUNDED: 2, EVENT_POSTPONED: 0 });
});

test('FR-040 파일로 남은 이메일: 그 주소로 간 것만 준다', () => {
  const lines = [{ to: 'a@example.test', messageKey: '1' }, { to: 'b@example.test', messageKey: '2' }].map((mail) => JSON.stringify(mail)).join('\n');
  assert.deepEqual(mailsIn(`${lines}\n`, 'b@example.test').map((mail) => mail.messageKey), ['2']);
  assert.deepEqual(mailsIn('', 'b@example.test'), []);
});

test('FR-040 시험 번호: 고른 끝자리의 번호만 준다', () => {
  assert.equal(pickPhone('7', () => 0).at(-1), '7');
  assert.ok('012'.includes(pickPhone('012', (count) => count - 1).at(-1)));
});
