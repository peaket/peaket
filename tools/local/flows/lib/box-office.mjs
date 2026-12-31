// 공연 당일의 매표소: 책임자와 매표 담당의 로그인, 열기, 좌석 잡기, 흉내 단말기 결제, 종이 표, 취소, 온라인 표의 종이 교환.
// 좌석 저장소와 결제 원장은 온라인과 같다. 관객이 단말기에 카드를 대는 일만 결제사 흉내의 조종 경로로 대신한다.
import { randomUUID } from 'node:crypto';
import { hireStaff, placeDevice, registerDevice, revokeDevice, signInDevice } from './scanner.mjs';
import { waitFor } from './wait.mjs';

const DAY_MS = 24 * 60 * 60_000;

/** 온라인 판매는 공연 시작 24시간 전에 끝난다 */
export const saleEndsAtMs = (event) => Date.parse(event.startsAt) - DAY_MS;

/**
 * 기기 하나를 등록하고 새 스태프가 그 기기로 로그인한다. 흐름이 끝나면 기기를 폐기한다
 * @param {{ stage: any, partner: any, commander: any, event: any, gateZone: string, role: 'gate_staff' | 'gate_lead' | 'box_office', cleanup: (run: () => Promise<unknown>) => void }} o
 */
export async function staffDevice({ stage, partner, commander, event, gateZone, role, cleanup }) {
  const device = await registerDevice(commander, event.promoterId);
  cleanup(() => revokeDevice(commander, device));
  await placeDevice(partner, event.eventId, device, gateZone);
  const staff = await hireStaff(stage, partner, event.eventId, role);
  await signInDevice(device, staff, event.eventId);
  return device;
}

export class BoxOffice {
  #lead;
  #seller;
  #simulator;
  #event;

  /** @param {{ event: any, lead: any, seller: any, simulator: ReturnType<typeof import('./payment.mjs').simulatorOf> }} o lead·seller는 staffDevice가 준 기기 */
  constructor({ event, lead, seller, simulator }) {
    this.#event = event;
    this.#lead = lead.client;
    this.#seller = seller.client;
    this.#simulator = simulator;
  }

  async view() {
    return (await this.#lead.call('매표소 상태', `GET /v1/scanner/box-offices/${this.#event.eventId}`)).body;
  }

  /** 열기·닫기는 현장 책임자만 한다 */
  change(status, { expected } = {}) {
    return this.#lead.call(status === 'OPEN' ? '매표소 열기' : '매표소 닫기', `PUT /v1/scanner/box-offices/${this.#event.eventId}`, { body: { status }, expected });
  }

  /** 온라인의 홀드와 주문이 모두 끝나 열 수 있을 때까지 기다린 뒤 연다 */
  async openWhenReady() {
    let blockers;
    await waitFor('매표소를 열 수 있는 때', async () => (blockers = (await this.view()).blockers ?? []).length === 0, { timeoutMs: 180_000, everyMs: 3_000, detail: () => blockers });
    return (await this.change('OPEN')).body;
  }

  async freeSeats() {
    return (await this.#seller.call('팔 수 있는 좌석', `GET /v1/scanner/box-offices/${this.#event.eventId}/seats`)).body.items;
  }

  hold(seatIds, { idempotencyKey = randomUUID(), expected = [201] } = {}) {
    return this.#seller.call('매표소 좌석 잡기', 'POST /v1/scanner/walkup-sales', { body: { seatIds }, headers: { 'idempotency-key': idempotencyKey }, expected });
  }

  /** 현장 책임자가 보는 판매. 고객 사정으로 취소할 때의 환불액(customerRefund)도 온다 */
  async sale(saleId) {
    return (await this.#lead.call('매표소 판매', `GET /v1/scanner/walkup-sales/${saleId}`)).body;
  }

  /**
   * 잡은 판매를 결제까지 끝낸다. 단말기에는 이 판매의 결제에만 카드를 댄다
   * @param {{ declineFirst?: boolean }} [o] 참이면 카드를 한 번 거절한 뒤 다른 카드로 승인한다
   * @returns {Promise<{ sale: any, declined?: any }>} declined는 거절된 직후의 판매
   */
  async pay(saleId, { declineFirst = false } = {}) {
    await this.#seller.call('단말기 결제 시작', `PUT /v1/scanner/walkup-sales/${saleId}/payment`, { expected: [202] });
    const { paymentKey } = await waitFor('단말기에 뜬 결제', async () => (await this.#simulator.onsiteWaiting()).find((p) => p.orderId === saleId), { timeoutMs: 30_000 });
    let declined;
    if (declineFirst) {
      await this.#simulator.tapOnsite(paymentKey, 'DECLINE');
      declined = await this.#waitForSale(saleId, '카드 거절 표시', (s) => s.cardDeclinedAt !== undefined);
    }
    await this.#simulator.tapOnsite(paymentKey, 'APPROVE');
    const sale = await this.#waitForSale(saleId, '매표소 판매와 발권', (s) => s.status === 'SOLD' && s.ticketsReady);
    return { sale, declined };
  }

  /** 좌석을 잡고 결제하고 표까지 뽑는다. 인쇄를 확인했다고 적는다 */
  async sell(seatIds, options) {
    const { body: held } = await this.hold(seatIds);
    const { sale, declined } = await this.pay(held.saleId, options);
    const papers = await this.papers(sale.saleId);
    await this.confirmPrint(sale.saleId);
    return { sale, declined, papers };
  }

  /** 담당자가 표를 뽑는다. 인쇄를 확인한 뒤에는 서버가 거절한다 */
  print(saleId, { expected } = {}) {
    return this.#seller.call('종이 표', `GET /v1/scanner/walkup-sales/${saleId}/tickets`, { expected });
  }

  /** 종이에 찍을 값. qr는 출력하지 않는다 */
  async papers(saleId) {
    return (await this.print(saleId)).body.items;
  }

  confirmPrint(saleId) {
    return this.#seller.call('인쇄 확인', `PUT /v1/scanner/walkup-sales/${saleId}/print-confirmation`);
  }

  async reissue(saleId, reason = 'DAMAGED') {
    return (await this.#lead.call('종이 표 다시 뽑기', `POST /v1/scanner/walkup-sales/${saleId}/ticket-reissues`, { body: { reason }, headers: { 'idempotency-key': randomUUID() } })).body.items;
  }

  /** @param {'seller' | 'lead'} by 담당자는 10분 안의 실수만, 책임자는 공연 전까지 */
  cancel(saleId, { by, reason, expected }) {
    const client = by === 'lead' ? this.#lead : this.#seller;
    return client.call('매표소 판매 취소', `PUT /v1/scanner/walkup-sales/${saleId}/cancellation`, { body: { reason, paperReturned: true }, expected });
  }

  waitForRefund(saleId) {
    return this.#waitForSale(saleId, '매표소 환불', (s) => s.status === 'CANCELED' && s.refundStatus !== 'PENDING');
  }

  #waitForSale(saleId, what, isDone) {
    let seen;
    return waitFor(
      what,
      async () => {
        const sale = await this.sale(saleId);
        seen = [sale.status, sale.refundStatus].filter(Boolean).join('/');
        return isDone(sale) ? sale : undefined;
      },
      { timeoutMs: 90_000, detail: () => seen },
    );
  }
}

/** 매표 담당이 받아 적는 예매자 정보. purchase.mjs의 주문이 적는 이름과 같다 */
export const bookerOf = (order) => ({ bookingNumber: order.paid.bookingNumber, name: '흐름 시험', phoneLast4: order.fan.person.phone.slice(-4) });

/** 온라인 표를 종이로 바꾼다. 신분증을 눈으로 확인했다고 보낸다 */
export function exchangeForPaper(device, booker, ticketIds, { expected } = {}) {
  return device.client.call('종이로 바꾸기', 'POST /v1/scanner/paper-exchange', { body: { booker, ticketIds, idChecked: true }, headers: { 'idempotency-key': randomUUID() }, expected });
}

export const lookUpBooking = (device, booker, { expected } = {}) => device.client.call('종이로 바꿀 예매 찾기', 'POST /v1/scanner/paper-exchange/lookups', { body: { booker }, expected });
export const confirmExchangePrint = (device, ticketIds) => device.client.call('바꾼 종이의 인쇄 확인', 'PUT /v1/scanner/paper-exchange/print-confirmation', { body: { ticketIds } });

/** 바꾼 종이를 다시 뽑는다(현장 책임자) */
export const reissueExchanged = (lead, booker, ticketIds) =>
  lead.client.call('바꾼 종이 다시 뽑기', 'POST /v1/scanner/paper-exchange/reissues', { body: { booker, ticketIds, idChecked: true, reason: 'LOST' }, headers: { 'idempotency-key': randomUUID() } });

/** 목록을 새로 받아 찍고 '통과/거절 까닭'을 글자로 준다. 통과한 기록은 나중에 upload로 올린다 */
export async function scanFresh(shift, raw) {
  await shift.loadPackage();
  const { result, reason } = await shift.scan(raw);
  return reason === undefined ? result : `${result}/${reason}`;
}
