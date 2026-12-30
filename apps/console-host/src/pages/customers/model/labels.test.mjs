// SCR-066 서버 코드의 이름과 양도 가능 여부. 서버가 줄 수 있는 상태에 빠진 이름이 없는지 서버 원천과 견준다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { orderStatusLabel } from '../../../entities/order/labels.ts';
import { queueStatusLabel, ticketStatusLabel, transferabilityLabel, transferStatusLabel } from './labels.ts';

const server = (rel) => readFileSync(new URL(`../../../../../../services/${rel}`, import.meta.url), 'utf8');
/** `이름 = [ … ]`나 `이름 = 'A' | 'B'`에서 대문자 코드만 꺼낸다 */
const codesOf = (source, name) => {
  const at = source.indexOf(`${name} =`);
  assert.ok(at >= 0, `${name}이 없다`);
  const codes = [...source.slice(at, source.indexOf(';', at)).matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  assert.ok(codes.length > 1, `${name}에서 코드를 읽지 못했다`);
  return codes;
};

test('SCR-066 ⑤ 주문·티켓·양도·대기 상태에 서버가 줄 수 있는 값은 모두 이름이 있고, 모르는 값은 코드를 보이지 않는다', () => {
  const sources = [
    [orderStatusLabel, codesOf(server('purchase-svc/src/modules/booking/domain/order.ts'), 'ORDER_STATUSES')],
    [orderStatusLabel, codesOf(server('core-svc/src/modules/shop/domain/merch-order.ts'), 'ShopOrderStatus')],
    [ticketStatusLabel, codesOf(server('ticket-svc/src/modules/ticket/domain/ticket.ts'), 'TicketStatus')],
    [transferStatusLabel, codesOf(server('ticket-svc/src/modules/ticket/domain/transfer.ts'), 'TransferStatus')],
    [queueStatusLabel, codesOf(server('queue-svc/src/modules/fan-read/domain/fan-queue-history.ts'), 'FanQueueStatus')],
  ];
  for (const [labelOf, codes] of sources) {
    for (const code of codes) assert.notEqual(labelOf(code), '확인 필요', code);
    assert.equal(labelOf('NEW_STATUS'), '확인 필요');
  }
});

test('SCR-066 ⑤ 환급·무효로 끝난 표는 잠겨 있지 않아도 양도 가능으로 보이지 않는다', () => {
  const ticket = (over) => transferabilityLabel({ status: 'ACTIVE', transferLocked: false, holderIsPayer: true, ...over });
  assert.equal(ticket({}), '가능');
  assert.equal(ticket({ transferLocked: true }), '잠김');
  assert.equal(ticket({ holderIsPayer: false }), '불가(양도받은 표)');
  assert.equal(ticket({ status: 'TRANSFER_PENDING' }), '양도 진행 중');
  for (const status of ['REFUNDED', 'VOIDED', 'CANCEL_REQUESTED', 'FLAGGED']) assert.equal(ticket({ status }), '불가', status);
});
