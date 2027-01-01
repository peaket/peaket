// 매표 창구(ADR-0648, docs/features/box-office.md §5). 서버의 규칙을 흉내 낸 창구 서버에 진짜 BoxOfficeDesk를 붙여, 답을 잃어도 두 번 팔거나 실패라고 말하지 않는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxOfficeDesk, IDLE_POLL_MS, WAITING_POLL_MS, type BoxOfficeApi } from '../src/features/box-office/model/box-office-desk.ts';
import { cancelReasonsOf, invitationTicketNotices, paperTicketNotices, restrictedViewNotice, saleStatusOf } from '../src/features/box-office/model/box-office-text.ts';
import { exchangedPaperNotices } from '../src/features/paper-exchange/model/paper-exchange-text.ts';
import { supportContactOf } from '../src/shared/lib/support-contact.ts';
import { ScannerApiError, type BoxOfficeInfo, type BoxOfficeSeat, type WalkupSale } from '../src/shared/api/client.ts';
import { isBoxOfficeStaff, isLeadStaff, scannerStaffOf } from '../src/shared/api/staff.ts';

const NOW = '2026-12-31T09:00:00.000Z';
const seat = (n: number): BoxOfficeSeat => ({ seatId: `seat-${n}`, label: `R구역 1열 ${n}번`, tierName: 'R석', price: 50_000 });
const SEATS = [1, 2, 3, 4, 5, 6].map(seat);
const refused = (type: string, status = 409) => new ScannerApiError(status, type, type);

/** 창구 서버. 판매를 메모리에 두고, 같은 멱등 키에는 같은 판매를 준다 */
class OfficeServer implements BoxOfficeApi {
  office: BoxOfficeInfo = { eventId: 'ev-1', status: 'OPEN', opensAt: NOW, closesAt: NOW, maxSeatsPerSale: 4, unsettledCount: 0 };
  sales: WalkupSale[] = [];
  readonly keys = new Map<string, string>();
  readonly sentKeys: string[] = [];
  /** 다음 요청의 실패. 'lost'면 처리한 뒤 답만 잃는다 */
  fail: { error: Error; when: 'refused' | 'lost' } | undefined;

  async #answer<T>(work: () => T): Promise<T> {
    const { fail } = this;
    this.fail = undefined;
    if (fail?.when === 'refused') throw fail.error;
    const result = work();
    if (fail) throw fail.error;
    return result;
  }
  change(saleId: string, patch: Partial<WalkupSale>): WalkupSale {
    this.sales = this.sales.map((s) => (s.saleId === saleId ? { ...s, ...patch } : s));
    const sale = this.sales.find((s) => s.saleId === saleId);
    if (!sale) throw refused('not-found', 404);
    return sale;
  }
  boxOffice = async () => this.office;
  setBoxOffice = (_eventId: string, status: 'OPEN' | 'CLOSED') => this.#answer(() => (this.office = { ...this.office, status }));
  boxOfficeSeats = async () => {
    const taken = this.sales.filter((s) => s.status !== 'RELEASED' && s.status !== 'CANCELED').flatMap((s) => s.seats.map((x) => x.seatId));
    return SEATS.filter((s) => !taken.includes(s.seatId));
  };
  walkupSales = async () => this.sales;
  holdWalkupSeats = (seatIds: readonly string[], key: string) => {
    this.sentKeys.push(key);
    return this.#answer(() => {
      const known = this.sales.find((s) => s.saleId === this.keys.get(key));
      if (known) return known;
      const seats = SEATS.filter((s) => seatIds.includes(s.seatId));
      const sale: WalkupSale = { saleId: `sale-${this.sales.length + 1}`, eventId: 'ev-1', status: 'HELD', seats, amount: seats.length * 50_000, createdAt: NOW, holdExpiresAt: NOW, mine: true, stopRequested: false, cancellable: false };
      this.keys.set(key, sale.saleId);
      this.sales = [sale, ...this.sales];
      return sale;
    });
  };
  startWalkupPayment = (id: string) => this.#answer(() => this.change(id, { status: 'COLLECTING' }));
  stopWalkupSale = (id: string) => this.#answer(() => this.change(id, this.sales.find((s) => s.saleId === id)?.status === 'HELD' ? { status: 'RELEASED' } : { stopRequested: true }));
  /** 다시 뽑을 때마다 QR이 바뀐다 */
  #generation = 1;
  #papers = (id: string) => this.change(id, {}).seats.map((s) => ({ ticketId: `t-${s.seatId}`, seatLabel: s.label, tierName: s.tierName, price: s.price, gateZone: '동문', qr: `QR-${s.seatId}${this.#generation > 1 ? `-${this.#generation}` : ''}` }));
  paperTickets = (id: string) => this.#answer(() => this.#papers(id));
  confirmTicketPrint = (id: string) => this.#answer(() => this.change(id, { printedAt: NOW }));
  reissueTickets = (id: string, _reason: string, key: string) => {
    this.sentKeys.push(key);
    return this.#answer(() => {
      this.change(id, { printedAt: undefined });
      this.#generation += 1;
      return this.#papers(id);
    });
  };
  cancelWalkupSale = (id: string) => this.#answer(() => this.change(id, { status: 'CANCELED', refundStatus: 'PENDING', refundAmount: 50_000 }));
}

function stage(o: { isSeller?: boolean; endIfRefused?: (error: unknown) => boolean } = {}) {
  const server = new OfficeServer();
  const timers: { run: () => void; ms: number }[] = [];
  let keyNo = 0;
  const desk = new BoxOfficeDesk({
    api: server,
    eventId: 'ev-1',
    isSeller: o.isSeller ?? true,
    newKey: () => `key-${++keyNo}`,
    endIfRefused: o.endIfRefused ?? (() => false),
    setTimer: (run, ms) => timers.push({ run, ms }),
    clearTimer: () => undefined,
  });
  const pick = (...numbers: number[]) => numbers.forEach((n) => desk.togglePick(seat(n)));
  const hold = async (...numbers: number[]) => {
    await desk.refresh();
    pick(...numbers);
    await desk.holdSeats();
    return desk.snapshot().current!;
  };
  return { server, desk, timers, pick, hold };
}

test('BX-T24 ③ 종이 표에 판매자 상호와, 미뤄지거나 취소됐을 때 할 일을 적는다. 상호를 모르면 영수증을 보게 한다', () => {
  const notices = paperTicketNotices('주식회사 겨울기획');
  assert.equal(notices.at(-1), '판매자 주식회사 겨울기획. 영수증이 아닙니다. 결제 내용은 카드 영수증에 있습니다.');
  assert.ok(notices.some((n) => n.includes('바뀐 날짜에 이 표를 그대로 씁니다') && n.includes('카드 영수증')));
  assert.equal(paperTicketNotices(undefined).at(-1), '영수증이 아닙니다. 판매자와 결제 내용은 카드 영수증에 있습니다.');
});

test('BX-T30 ① 매표소에서 판 표, 온라인 표를 바꾼 종이, 초대권에 모두 고객센터 번호와 운영 시간을 적는다', () => {
  const contact = '문의는 PEAKET 고객센터 02-0000-0000(평일 10:00~18:00)';
  for (const notices of [paperTicketNotices('주식회사 겨울기획'), paperTicketNotices(undefined), exchangedPaperNotices('주식회사 겨울기획'), exchangedPaperNotices(undefined), invitationTicketNotices()]) {
    assert.equal(notices.filter((n) => n === contact).length, 1);
  }
});

test('BX-T30 ② 번호와 시간은 빌드 설정값을 따르고, 비어 있으면 실제로 걸리지 않는 예시 번호를 쓴다', () => {
  assert.equal(supportContactOf({ VITE_SUPPORT_PHONE: '02-0000-0001', VITE_SUPPORT_HOURS: '매일 09:00~21:00' }), 'PEAKET 고객센터 02-0000-0001(매일 09:00~21:00)');
  assert.equal(supportContactOf({ VITE_SUPPORT_PHONE: '', VITE_SUPPORT_HOURS: ' ' }), 'PEAKET 고객센터 02-0000-0000(평일 10:00~18:00)');
});

test('BX-T4 ④ 좌석을 잡고 결제가 확인되고 표를 뽑을 때까지 창구가 서버의 상태를 그대로 따라간다', async () => {
  const s = stage();
  const held = await s.hold(1, 2);
  assert.deepEqual([held.status, held.amount, s.desk.snapshot().picked.length], ['HELD', 100_000, 0]);
  await s.desk.pay(held.saleId);
  assert.equal(s.desk.snapshot().current?.status, 'COLLECTING');
  s.server.change(held.saleId, { status: 'SOLD', ticketsReady: true });
  await s.desk.refresh();
  assert.equal(s.desk.snapshot().current?.status, 'SOLD');
  await s.desk.loadTickets(held.saleId);
  assert.deepEqual(s.desk.snapshot().printing?.tickets.map((t) => t.qr), ['QR-seat-1', 'QR-seat-2']);
  await s.desk.confirmPrinted();
  assert.deepEqual([s.desk.snapshot().printing, s.desk.snapshot().current?.printedAt], [undefined, NOW]);
});

test('BX-T3 ⑫ 좌석 잡기의 답을 잃으면 실패라고 하지 않고 다시 읽어 잡힌 판매를 편다', async () => {
  const s = stage();
  await s.desk.refresh();
  s.pick(1);
  s.server.fail = { error: new TypeError('Failed to fetch'), when: 'lost' };
  await s.desk.holdSeats();
  assert.deepEqual([s.desk.snapshot().current?.status, s.desk.snapshot().notice?.tone, s.server.sales.length], ['HELD', 'warning', 1]);
});

test('BX-T3 ⑬ 답을 잃은 좌석 잡기는 같은 키로 다시 보내고, 서버가 거절한 뒤에는 새 키를 쓴다', async () => {
  const s = stage();
  await s.desk.refresh();
  s.pick(1);
  s.server.fail = { error: refused('dependency-unavailable', 503), when: 'refused' };
  await s.desk.holdSeats();
  s.server.fail = { error: refused('walkup-seat-unavailable'), when: 'refused' };
  await s.desk.holdSeats();
  assert.deepEqual([s.desk.snapshot().notice?.tone, s.desk.snapshot().picked.length], ['danger', 1]);
  await s.desk.holdSeats();
  assert.deepEqual(s.server.sentKeys, ['key-1', 'key-1', 'key-2']);
});

test('BX-T5 ⑦ 결제 시작의 답을 잃어도 서버가 결제 중이면 결제 중으로 보이고, 그사이 다음 좌석을 팔 수 있다', async () => {
  const s = stage();
  const first = await s.hold(1);
  s.server.fail = { error: new TypeError('Failed to fetch'), when: 'lost' };
  await s.desk.pay(first.saleId);
  const { current, notice } = s.desk.snapshot();
  assert.equal(current?.status, 'COLLECTING');
  assert.doesNotMatch(notice?.text ?? '', /실패/);
  assert.equal(saleStatusOf(current).label, '결제 확인 중');
  s.desk.openSale(undefined);
  s.pick(2);
  await s.desk.holdSeats();
  assert.deepEqual([s.desk.snapshot().current?.saleId, s.desk.snapshot().current?.status], ['sale-2', 'HELD']);
});

test('BX-T5 ㉕ 금액이 단말기에 닿지 않았으면 같은 판매를 다시 보내고, 닿았다고 하지 않고 단말기를 보라고 한다', async () => {
  const s = stage();
  const sale = await s.hold(1);
  await s.desk.pay(sale.saleId);
  await s.desk.resendPayment(sale.saleId);
  const { current, notice } = s.desk.snapshot();
  assert.deepEqual([current?.saleId, current?.status, s.server.sales.length], [sale.saleId, 'COLLECTING', 1]);
  assert.deepEqual(notice, { tone: 'success', text: '단말기로 금액을 다시 보냈습니다. 단말기 화면을 확인해 주세요' });
});

test('BX-T5 ㉖ 다시 보내는 사이 카드가 승인됐으면 다시 보내지 않고 팔린 판매를 보인다', async () => {
  const s = stage();
  const sale = await s.hold(1);
  await s.desk.pay(sale.saleId);
  s.server.change(sale.saleId, { status: 'SOLD' });
  s.server.fail = { error: refused('walkup-sale-state-conflict'), when: 'refused' };
  await s.desk.resendPayment(sale.saleId);
  assert.deepEqual([s.desk.snapshot().current?.status, s.desk.snapshot().notice?.tone], ['SOLD', 'danger']);
});

test('BX-T14 ④ 화면을 다시 열면 이 창구가 잡아 둔 판매가 저절로 펴진다', async () => {
  const s = stage();
  await s.hold(3);
  const reopened = new BoxOfficeDesk({ api: s.server, eventId: 'ev-1', isSeller: true, newKey: () => 'k', endIfRefused: () => false, setTimer: () => undefined, clearTimer: () => undefined });
  await reopened.refresh();
  assert.equal(reopened.snapshot().current?.saleId, 'sale-1');
});

test('BX-T3 ⑭ 한 번에 팔 수 있는 수까지만 골라지고, 그사이 팔린 좌석은 고른 것에서 빠진다', async () => {
  const s = stage();
  await s.desk.refresh();
  s.pick(1, 2, 3, 4, 5);
  assert.deepEqual(s.desk.snapshot().picked.map((x) => x.seatId), ['seat-1', 'seat-2', 'seat-3', 'seat-4']);
  s.server.sales = [{ saleId: 'other', eventId: 'ev-1', status: 'COLLECTING', seats: [seat(2)], amount: 50_000, createdAt: NOW, mine: false, stopRequested: false, cancellable: false }];
  await s.desk.refresh();
  assert.deepEqual(s.desk.snapshot().picked.map((x) => x.seatId), ['seat-1', 'seat-3', 'seat-4']);
});

test('BX-T7 ③ 인쇄 확인의 답을 잃으면 표를 지우지 않아 다시 확인할 수 있다', async () => {
  const s = stage();
  const sale = await s.hold(1);
  s.server.change(sale.saleId, { status: 'SOLD', ticketsReady: true });
  await s.desk.loadTickets(sale.saleId);
  s.server.fail = { error: refused('dependency-unavailable', 503), when: 'refused' };
  await s.desk.confirmPrinted();
  assert.equal(s.desk.snapshot().printing?.tickets.length, 1);
  await s.desk.confirmPrinted();
  assert.equal(s.desk.snapshot().printing, undefined);
});

test('BX-T7 ⑪ 표를 다시 뽑으면 새 표가 바로 인쇄로 이어지고, 다 뽑았다고 확인하면 그 판매가 인쇄된 것으로 바뀐다', async () => {
  const s = stage({ isSeller: false });
  s.server.sales = [{ saleId: 'sale-1', eventId: 'ev-1', status: 'SOLD', seats: [seat(1)], amount: 50_000, createdAt: NOW, printedAt: NOW, ticketsReady: true, mine: false, stopRequested: false, cancellable: true }];
  await s.desk.refresh();
  s.desk.openSale('sale-1');
  await s.desk.reissue('sale-1', 'LOST');
  assert.deepEqual([s.server.sentKeys, s.desk.snapshot().printing?.tickets.map((t) => t.qr)], [['key-1'], ['QR-seat-1-2']]);
  assert.deepEqual([s.desk.snapshot().current?.status, s.desk.snapshot().current?.printedAt], ['SOLD', undefined]);
  await s.desk.confirmPrinted();
  assert.deepEqual([s.desk.snapshot().printing, s.desk.snapshot().current?.printedAt], [undefined, NOW]);
});

test('BX-T7 ⑫ 이미 입장한 표라 다시 뽑기를 거절당하면 인쇄로 넘어가지 않고 까닭을 말한다', async () => {
  const s = stage({ isSeller: false });
  s.server.sales = [{ saleId: 'sale-1', eventId: 'ev-1', status: 'SOLD', seats: [seat(1)], amount: 50_000, createdAt: NOW, printedAt: NOW, ticketsReady: true, mine: false, stopRequested: false, cancellable: true }];
  await s.desk.refresh();
  s.desk.openSale('sale-1');
  s.server.fail = { error: refused('walkup-sale-state-conflict'), when: 'refused' };
  await s.desk.reissue('sale-1', 'LOST');
  const { printing, notice } = s.desk.snapshot();
  assert.deepEqual([printing, notice?.tone], [undefined, 'danger']);
  assert.match(notice?.text ?? '', /이미 입장/);
});

test('BX-T6 ⑰ 카드가 거절되면 거절됐다고 말하고, 그만두는 중이면 그 말을 앞세운다', () => {
  const collecting = { status: 'COLLECTING', stopRequested: false } as const;
  assert.deepEqual(saleStatusOf(collecting), { label: '결제 확인 중', tone: 'warning' });
  assert.deepEqual(saleStatusOf({ ...collecting, cardDeclinedAt: NOW }), { label: '카드 거절됨', tone: 'danger' });
  assert.deepEqual(saleStatusOf({ ...collecting, stopRequested: true, cardDeclinedAt: NOW }).label, '그만두는 중');
});

test('BX-T5 ⑧ 결과를 기다리는 판매가 있으면 2초, 없으면 15초마다 다시 읽고, 화면을 떠나면 멈춘다', async () => {
  const s = stage();
  s.desk.start();
  await s.desk.refresh();
  assert.equal(s.timers.at(-1)?.ms, IDLE_POLL_MS);
  const sale = await s.hold(1);
  await s.desk.pay(sale.saleId);
  assert.equal(s.timers.at(-1)?.ms, WAITING_POLL_MS);
  const before = s.timers.length;
  s.desk.stop();
  await s.desk.refresh();
  assert.equal(s.timers.length, before);
  assert.deepEqual([IDLE_POLL_MS, WAITING_POLL_MS], [15_000, 2_000]);
});

test('BX-T9 ⑭ 현장 책임자의 창구는 팔 좌석을 받지 않고, 서버가 끝낸 세션이면 화면을 더 바꾸지 않는다', async () => {
  const lead = stage({ isSeller: false });
  await lead.desk.refresh();
  assert.deepEqual([lead.desk.snapshot().state, lead.desk.snapshot().seats], ['ready', []]);
  const ended: unknown[] = [];
  const s = stage({ endIfRefused: (e) => ended.push(e) > 0 });
  await s.desk.refresh();
  s.server.fail = { error: refused('scanner-session-ended', 401), when: 'refused' };
  await s.desk.closeOffice();
  assert.deepEqual([ended.length, s.desk.snapshot().notice], [1, undefined]);
});

test('BX-T9 ⑮ 승인 응답의 매표 담당 역할을 읽고, 매표 담당은 현장 책임자의 일을 할 수 없다', () => {
  const staff = scannerStaffOf({ role: 'box_office', proxy: false, eventId: 'ev-1', validFrom: NOW, validUntil: NOW });
  assert.deepEqual([staff?.role, isBoxOfficeStaff(staff), isLeadStaff(staff)], ['box_office', true, false]);
  assert.equal(scannerStaffOf({ role: 'cashier', proxy: false, eventId: 'ev-1', validFrom: NOW, validUntil: NOW }), undefined);
});

test('BX-T12 ⑤ 취소 창은 고객 사정일 때 돌려줄 금액을 보이고, 연기 전에 산 표에는 수수료를 뺀다고 말하지 않는다', () => {
  const detailOf = (customerRefund?: WalkupSale['customerRefund']) => cancelReasonsOf({ amount: 50_000, customerRefund }, false).find((r) => r.code === 'CUSTOMER')?.detail;
  assert.equal(detailOf({ amount: 5_000, postponed: false }), '취소 수수료 45,000원을 빼고 5,000원을 돌려줍니다');
  assert.equal(detailOf({ amount: 50_000, postponed: false }), '취소 수수료 없이 50,000원을 모두 돌려줍니다');
  assert.equal(detailOf({ amount: 50_000, postponed: true }), '공연 날짜가 바뀌기 전에 산 표라 50,000원을 모두 돌려줍니다');
  // 금액을 받지 못했으면 단정하지 않는다
  assert.equal(detailOf(), '취소 수수료가 있으면 빼고 돌려줍니다');
  assert.deepEqual(cancelReasonsOf({ amount: 50_000 }, true).map((r) => r.code), ['MISTAKE']);
});

test('BX-T32 ⑤ 시야 제한 좌석이 있을 때만, 어느 좌석인지와 손님에게 알릴 말을 준다', () => {
  assert.equal(restrictedViewNotice(SEATS), undefined);
  assert.equal(restrictedViewNotice([seat(1), { ...seat(2), restrictedView: true }]), '시야 제한 좌석: R구역 1열 2번. 무대 일부가 보이지 않을 수 있다고 먼저 알려 주세요');
});
