// 매표소 흐름의 순수 부분 시험. 서버 대신 답을 정해 둔 기기와 결제사 흉내를 준다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxOffice, bookerOf, saleEndsAtMs, scanFresh } from './lib/box-office.mjs';

const event = { eventId: 'e1', startsAt: '2027-01-05T03:06:00.000Z' };

/** 판매 하나를 든 서버. 카드를 댄 결과에 따라 상태가 바뀐다 */
function fakeOffice() {
  const sale = { saleId: 's1', status: 'COLLECTING' };
  const taps = [];
  const device = { client: { call: async () => ({ status: 200, body: { ...sale } }) } };
  const simulator = {
    onsiteWaiting: async () => [{ orderId: 'someone-else', paymentKey: 'k0' }, { orderId: 's1', paymentKey: 'k1' }],
    tapOnsite: async (paymentKey, result) => {
      taps.push([paymentKey, result]);
      if (result === 'DECLINE') sale.cardDeclinedAt = '2027-01-04T03:07:00.000Z';
      else Object.assign(sale, { status: 'SOLD', ticketsReady: true });
    },
  };
  return { office: new BoxOffice({ event, lead: device, seller: device, simulator }), taps };
}

test('LCH-150 흉내 단말기: 내 판매의 결제에만 카드를 대고, 거절 뒤 다시 대어 승인한다', async () => {
  const { office, taps } = fakeOffice();
  const { sale, declined } = await office.pay('s1', { declineFirst: true });
  assert.deepEqual(taps, [['k1', 'DECLINE'], ['k1', 'APPROVE']]);
  assert.equal(declined.status, 'COLLECTING');
  assert.equal(sale.status, 'SOLD');
});

test('LCH-150 매표소 시각과 예매자 정보: 판매 종료는 공연 24시간 전이고, 번호는 뒤 네 자리만 준다', () => {
  assert.equal(new Date(saleEndsAtMs(event)).toISOString(), '2027-01-04T03:06:00.000Z');
  assert.deepEqual(bookerOf({ paid: { bookingNumber: '2027010412345' }, fan: { person: { phone: '01000001234' } } }), { bookingNumber: '2027010412345', name: '흐름 시험', phoneLast4: '1234' });
});

test('LCH-150 새 목록으로 찍기: 찍기 전에 목록을 다시 받고, 까닭이 있으면 함께 적는다', async () => {
  const calls = [];
  const shiftOf = (outcome) => ({ loadPackage: async () => void calls.push('load'), scan: async () => (calls.push('scan'), outcome) });
  assert.equal(await scanFresh(shiftOf({ result: 'PASS' }), 'qr'), 'PASS');
  assert.equal(await scanFresh(shiftOf({ result: 'REJECT', reason: 'KEY_REVOKED' }), 'qr'), 'REJECT/KEY_REVOKED');
  assert.deepEqual(calls, ['load', 'scan', 'load', 'scan']);
});
