// 휴대폰을 못 쓰는 예매자에게 종이 표 주기(ADR-0708, docs/features/box-office.md §7.4). 서버의 규칙을 흉내 낸 창구 서버에 진짜 PaperExchangeDesk를 붙인다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookerInputErrorOf, PaperExchangeDesk, type PaperExchangeApi } from '../src/features/paper-exchange/model/paper-exchange-desk.ts';
import { exchangedPaperNotices, ticketStateOf } from '../src/features/paper-exchange/model/paper-exchange-text.ts';
import { type BookerClaim, type BoxOfficeInfo, ScannerApiError } from '../src/shared/api/client.ts';

const NOW = '2026-12-31T09:00:00.000Z';
const BOOKER: BookerClaim = { bookingNumber: '2026120100123', name: '홍길동', phoneLast4: '5678' };

/** 예매 한 건을 가진 창구 서버. 인쇄를 확인하기 전에는 같은 종이를 주고, 하나라도 바꿀 수 없으면 아무것도 바꾸지 않는다 */
class ExchangeServer implements PaperExchangeApi {
  readonly states = new Map([['t-1', 'READY'], ['t-2', 'READY'], ['t-3', 'ENTERED']]);
  readonly sent: { ticketIds: readonly string[]; reason?: string }[] = [];
  /** 다음 바꾸기의 답을 처리한 뒤 잃는다 */
  losesAnswer = false;
  isOfficeDown = false;

  boxOffice = async (): Promise<BoxOfficeInfo> => {
    if (this.isOfficeDown) throw new TypeError('끊김');
    return { eventId: 'ev-1', status: 'DISABLED', eventTitle: '겨울 콘서트', opensAt: NOW, closesAt: NOW, maxSeatsPerSale: 4, unsettledCount: 0 };
  };
  findBooking = async (booker: BookerClaim) => {
    if (JSON.stringify(booker) !== JSON.stringify(BOOKER)) throw new ScannerApiError(404, 'booker-not-matched', '맞지 않습니다');
    return [...this.states].map(([ticketId, state]) => ({ ticketId, state, seatLabel: ticketId, gateZone: '동문' }));
  };
  exchangeForPaper = async ({ ticketIds, reissueReason }: Parameters<PaperExchangeApi['exchangeForPaper']>[0]) => {
    this.sent.push({ ticketIds, ...(reissueReason ? { reason: reissueReason } : {}) });
    const from = reissueReason ? ['ON_PAPER', 'PRINTING'] : ['READY', 'PRINTING'];
    if (ticketIds.some((id) => !from.includes(this.states.get(id)!))) throw new ScannerApiError(409, 'paper-exchange-not-available', '바꿀 수 없는 표가 있습니다');
    for (const id of ticketIds) this.states.set(id, 'PRINTING');
    if (this.losesAnswer) {
      this.losesAnswer = false;
      throw new TypeError('끊김');
    }
    return ticketIds.map((ticketId) => ({ ticketId, seatLabel: ticketId, tierName: 'R석', price: 77_000, gateZone: '동문', qr: `QR-${ticketId}` }));
  };
  confirmExchangedPrint = async (ticketIds: readonly string[]) => {
    for (const id of ticketIds) this.states.set(id, 'ON_PAPER');
  };
}

function stage() {
  const server = new ExchangeServer();
  const desk = new PaperExchangeDesk({ api: server, eventId: 'ev-1', newKey: () => 'key', endIfRefused: () => false });
  return { server, desk };
}

test('BX-T28 ⑩ 보내기 전에 빠진 칸을 알리고, 예매번호의 빈칸과 줄표는 떼고 보낸다', async () => {
  assert.equal(bookerInputErrorOf({ ...BOOKER, bookingNumber: '123' }), '예매번호 숫자 13자리를 넣어 주세요');
  assert.equal(bookerInputErrorOf({ ...BOOKER, name: '  ' }), '신분증에 적힌 이름을 넣어 주세요');
  assert.equal(bookerInputErrorOf({ ...BOOKER, phoneLast4: '56' }), '휴대폰 번호 뒤 네 자리를 넣어 주세요');
  const { desk } = stage();
  await desk.find({ bookingNumber: '20261201-00123', name: ' 홍길동 ', phoneLast4: '5678' });
  assert.deepEqual(desk.snapshot().picked, ['t-1', 't-2']);
});

test('BX-T28 ⑪ 신분증을 확인했다고 표시하기 전에는 보내지 않고, 확인하면 고른 표만 바꿔 인쇄한다', async () => {
  const { server, desk } = stage();
  await desk.find(BOOKER);
  await desk.exchange();
  assert.deepEqual(server.sent, []);
  desk.togglePick('t-2');
  desk.checkId(true);
  await desk.exchange();
  assert.deepEqual(server.sent, [{ ticketIds: ['t-1'] }]);
  assert.deepEqual(desk.snapshot().printing?.tickets.map((t) => t.qr), ['QR-t-1']);
  await desk.confirmPrinted();
  assert.equal(desk.snapshot().printing, undefined);
  assert.deepEqual(desk.snapshot().tickets?.map((t) => t.state), ['ON_PAPER', 'READY', 'ENTERED']);
});

test('BX-T28 ⑫ 바꾼 뒤 답을 잃으면 실패라고 하지 않고, 다시 눌러 같은 표를 뽑게 한다', async () => {
  const { server, desk } = stage();
  await desk.find(BOOKER);
  desk.checkId(true);
  server.losesAnswer = true;
  await desk.exchange();
  assert.equal(desk.snapshot().notice?.tone, 'warning');
  assert.deepEqual(desk.snapshot().tickets?.map((t) => t.state), ['PRINTING', 'PRINTING', 'ENTERED']);
  await desk.exchange();
  assert.equal(desk.snapshot().printing?.tickets.length, 2);
});

test('BX-T28 ⑬ 표에 찍을 공연 정보를 읽지 못하면 휴대폰 QR을 못 쓰게 하기 전에 멈춘다', async () => {
  const { server, desk } = stage();
  await desk.find(BOOKER);
  desk.checkId(true);
  server.isOfficeDown = true;
  await desk.exchange();
  assert.deepEqual([server.sent, server.states.get('t-1')], [[], 'READY']);
});

test('BX-T28 ⑭ 틀리면 표를 보이지 않고, 다음 손님을 받으면 앞 손님의 표와 신분증 확인이 지워진다', async () => {
  const { server, desk } = stage();
  await desk.find({ ...BOOKER, phoneLast4: '0000' });
  assert.deepEqual([desk.snapshot().tickets, desk.snapshot().notice?.tone], [undefined, 'danger']);
  await desk.find(BOOKER);
  desk.checkId(true);
  desk.reset();
  assert.deepEqual([desk.snapshot().tickets, desk.snapshot().isIdChecked], [undefined, false]);
  await desk.reissue('t-1', 'LOST');
  assert.deepEqual(server.sent, []);
});

test('BX-T28 ⑮ 종이에는 휴대폰 QR을 쓸 수 없다는 안내가 있고, 카드 영수증 이야기는 없다. 모르는 상태는 바꿀 수 없는 표다', () => {
  const notices = exchangedPaperNotices('주식회사 겨울기획').join(' ');
  assert.match(notices, /휴대폰의 QR은 쓸 수 없습니다/);
  assert.match(notices, /판매자 주식회사 겨울기획/);
  assert.doesNotMatch(notices, /카드 영수증/);
  assert.equal(ticketStateOf({ state: 'SOMETHING_NEW' }).label, '바꿀 수 없음');
});
