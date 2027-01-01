// 매표소 HTTP 경로의 권한과 응답(ADR-0648, docs/security/asvs/box-office.md V2·V8·V14·V15, docs/security/authz-matrix.md §3.4). 기기 증명과 역할 가드는 진짜를 지난다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, MemoryDpopReplayStore } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryPurchaseSessions } from '../src/modules/inventory/index.js';
import { BOOKING, boxOfficeWorld, ENTRY_OPENS_AT, EVENT, LEAD, OTHER_SELLER, PROMOTER, seatId, SELLER } from './box-office-world.js';
import { Admins, Devices, scannerCaller, Sessions, type Staff } from './scanner-http.js';

const OFFICE = `/v1/scanner/box-offices/${EVENT}`;
const SALES = '/v1/scanner/walkup-sales';
const PARTNER = `/v1/partner/events/${EVENT}/box-office`;

const lead: Staff = { accountId: LEAD.accountId, role: 'gate_lead' };
const seller: Staff = { accountId: SELLER.accountId, role: 'box_office' };
const otherSeller: Staff = { accountId: OTHER_SELLER.accountId, role: 'box_office' };
const scanner: Staff = { accountId: '0194f065-0000-7000-8000-00000000e001', role: 'gate_staff' };

async function stage() {
  const world = boxOfficeWorld();
  const sessions = new Sessions();
  const devices = new Devices();
  const admins = new Admins();
  const purchaseSessions = new MemoryPurchaseSessions();
  const svc = await createService({
    name: 'purchase-svc',
    module: AppModule.register({ memory: true, sessions: purchaseSessions, boxOffice: world }),
    purchaseSessions,
    env: { PEAKET_ENV: 'ci' },
    clock: world.clock,
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
    adminAuthz: admins,
    scanner: { devices, sessions, replay: new MemoryDpopReplayStore(world.clock) },
  });
  const call = scannerCaller({ svc, sessions, clock: world.clock });
  const partner = async (method: 'GET' | 'PUT', body?: object, session = 'p1', path = '') => {
    const r = await svc.http.inject({
      method,
      url: `${PARTNER}${path}`,
      headers: { 'x-user-id': LEAD.accountId, 'x-session-id': session, 'x-user-aud': 'partner', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { payload: JSON.stringify(body) } : {}),
    });
    return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown> };
  };
  /** 운영 콘솔의 서버(ops-svc)가 부르는 내부 경로 */
  const ops = async (method: 'GET' | 'POST', path: string, body?: object, caller = 'ops-svc') => {
    const r = await svc.http.inject({ method, url: `/internal/v1${path}`, headers: { 'x-peaket-caller': caller, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { payload: JSON.stringify(body) } : {}) });
    return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown> };
  };
  const hold = (staff: Staff, numbers: readonly number[], extra: object = {}) => call(staff, 'POST', SALES, { seatIds: numbers.map(seatId), ...extra }, { 'idempotency-key': randomUUID() });
  return { world, sessions, devices, admins, call, partner, ops, hold, close: () => svc.close() };
}

let s: Awaited<ReturnType<typeof stage>>;
// 첫 조립은 계약 스키마를 모두 읽어 느리다. 기본 10초는 바쁜 기계에서 모자랐다
beforeEach(async () => {
  s = await stage();
}, 30_000);
afterEach(async () => {
  await s.close();
});

const typeOf = (r: { body: Record<string, unknown> }): string => String(r.body.type).replace('https://peaket.example/problems/', '');

describe('매표소 경로', () => {
  test('BX-T9 ⑤ [ASVS v5.0.0-8.2.1] 팔기는 매표 담당만, 열기는 책임자만 한다. 검표 담당은 매표 경로를 하나도 쓰지 못한다', async () => {
    await s.world.openOffice();
    expect((await s.hold(lead, [1])).status).toBe(403);
    expect((await s.hold(scanner, [1])).status).toBe(403);
    expect((await s.call(scanner, 'GET', OFFICE)).status).toBe(403);
    expect((await s.call(scanner, 'GET', SALES)).status).toBe(403);
    expect((await s.call(seller, 'PUT', OFFICE, { status: 'CLOSED' })).status).toBe(403);
    expect((await s.hold(seller, [1])).status).toBe(201);
    expect((await s.call(lead, 'GET', OFFICE)).body).toMatchObject({ status: 'OPEN', unsettledCount: 1, maxSeatsPerSale: 4 });
  });

  test('BX-T9 ⑥ [ASVS v5.0.0-8.2.2] 다른 회차의 매표소는 403이고, 남의 판매는 없는 판매와 같은 404다', async () => {
    await s.world.openOffice();
    const sale = await s.hold(seller, [1]);
    const url = `${SALES}/${String(sale.body.saleId)}`;
    const others = await s.call(otherSeller, 'GET', url);
    const missing = await s.call(otherSeller, 'GET', `${SALES}/0194f065-0000-7000-8000-00000000dead`);
    expect([others.status, typeOf(others)]).toEqual([404, 'not-found']);
    expect({ ...others.body, instance: null, traceId: null }).toEqual({ ...missing.body, instance: null, traceId: null });
    expect((await s.call(lead, 'GET', '/v1/scanner/box-offices/0194f065-0000-7000-8000-0000000000e2')).status).toBe(403);
  });

  test('BX-T10 ① [ASVS v5.0.0-7.4.1] 기기를 폐기하면 다음 요청부터, 세션을 끝내면 5초 뒤부터 거절한다', async () => {
    await s.world.openOffice();
    expect((await s.call(seller, 'GET', OFFICE)).status).toBe(200);
    s.sessions.valid = false;
    s.world.clock.advance(5_000);
    expect((await s.call(seller, 'GET', OFFICE)).status).toBe(401);
    s.sessions.valid = true;
    s.world.clock.advance(5_000);
    s.devices.record = { ...s.devices.record, status: 'REVOKED' };
    expect((await s.call(seller, 'GET', OFFICE)).status).toBe(403);
  });

  test('BX-T6 ⑤ [ASVS v5.0.0-2.2.2] 금액·상태를 본문에 실으면 거절하고, 잡기에서 취소까지 서버가 정한 값으로 답한다', async () => {
    await s.world.openOffice();
    expect((await s.hold(seller, [1], { amount: 1 })).status).toBe(400);
    const held = await s.hold(seller, [1, 2]);
    expect([held.status, held.body.amount, held.body.status, held.headers['cache-control']]).toEqual([201, 100_000, 'HELD', 'no-store']);
    const url = `${SALES}/${String(held.body.saleId)}`;
    const paying = await s.call(seller, 'PUT', `${url}/payment`);
    expect([paying.status, paying.body.status]).toEqual([202, 'COLLECTING']);
    const early = await s.call(seller, 'GET', `${url}/tickets`);
    expect([early.status, typeOf(early)]).toEqual([409, 'walkup-sale-state-conflict']);
    s.world.payments.ledger.set(String(held.body.saleId), 'APPROVED');
    await s.world.advance(1_000);
    expect((await s.call(seller, 'GET', url)).body).toMatchObject({ status: 'SOLD', ticketsReady: true, mine: true, cancellable: true });
    const tickets = await s.call(seller, 'GET', `${url}/tickets`);
    expect((tickets.body.items as { seatLabel: string; gateZone: string }[]).map((t) => [t.seatLabel, t.gateZone])).toEqual([['R구역 1열 1번', '서문'], ['R구역 1열 2번', '서문']]);
    expect((await s.call(seller, 'PUT', `${url}/print-confirmation`)).status).toBe(200);
    expect((await s.call(seller, 'PUT', `${url}/cancellation`, { reason: 'MISTAKE', paperReturned: false })).status).toBe(400);
    expect((await s.call(seller, 'PUT', `${url}/cancellation`, { reason: 'MISTAKE', paperReturned: true })).body).toMatchObject({ status: 'CANCELED', refundAmount: 100_000, refundStatus: 'DONE' });
  });

  test('BX-T32 ① 남은 좌석, 잡은 판매, 판매 목록, 종이 표가 시야 제한 좌석을 알린다', async () => {
    await s.world.openOffice();
    s.world.restrictedView.add(2);
    const marks = (items: unknown) => (items as { restrictedView?: boolean }[]).map((i) => i.restrictedView);
    expect(marks((await s.call(seller, 'GET', `${OFFICE}/seats`)).body.items)).toEqual([undefined, true, undefined, undefined, undefined, undefined]);
    expect(marks((await s.hold(seller, [1, 2])).body.seats)).toEqual([undefined, true]);
    const { saleId } = await s.world.sell([3], OTHER_SELLER);
    s.world.restrictedView.add(3);
    const sales = (await s.call(lead, 'GET', SALES)).body.items as { saleId: string; seats: unknown }[];
    expect(marks(sales.find((i) => i.saleId === saleId)?.seats)).toEqual([true]);
    expect(marks((await s.call(lead, 'GET', `${SALES}/${saleId}/tickets`)).body.items)).toEqual([true]);
  });

  test('BX-T12 ④ 현장 책임자는 고객 사정으로 취소할 때 돌려줄 금액을 미리 받고, 연기 전에 산 표는 전액이다. 매표 담당에게는 주지 않는다', async () => {
    await s.world.openOffice();
    const { saleId } = await s.world.sell([1]);
    const refundOf = async (staff: Staff) => ((await s.call(staff, 'GET', SALES)).body.items as { saleId: string; customerRefund?: object }[]).find((i) => i.saleId === saleId)?.customerRefund;
    expect(await refundOf(lead)).toEqual({ amount: 5_000, postponed: false });
    expect(await refundOf(seller)).toBeUndefined();
    s.world.clock.advance(1);
    s.world.postpone(7 * 86_400_000);
    expect(await refundOf(lead)).toEqual({ amount: 50_000, postponed: true });
    expect((await s.call(lead, 'GET', `${SALES}/${saleId}`)).body).toMatchObject({ customerRefund: { amount: 50_000, postponed: true } });
    expect((await s.call(lead, 'PUT', `${SALES}/${saleId}/cancellation`, { reason: 'CUSTOMER', paperReturned: true })).body).toMatchObject({ refundAmount: 50_000 });
  });

  test('BX-T1 ⑤ 열지 못하면 409와 까닭을 준다', async () => {
    await s.partner('PUT', { enabled: true });
    s.world.seats.holds.set(EVENT, 2);
    const r = await s.call(lead, 'PUT', OFFICE, { status: 'OPEN' });
    expect([r.status, typeOf(r), r.body.detail]).toEqual([409, 'box-office-not-ready', 'FAN_HOLDS_LEFT']);
  });

  test('BX-T9 ⑦ [ASVS v5.0.0-8.4.1] 파트너 관리자만 켜고, 다른 파트너의 회차는 404다', async () => {
    expect((await s.partner('PUT', { enabled: true })).body).toEqual({ eventId: EVENT, enabled: true, status: 'READY', soldCount: 0, soldAmount: 0, canceledCount: 0 });
    s.admins.answer = { valid: true, role: 'partner_member', tenantId: PROMOTER };
    expect((await s.partner('PUT', { enabled: false }, 'p2')).status).toBe(403);
    expect((await s.partner('GET', undefined, 'p2')).status).toBe(200);
    s.admins.answer = { valid: true, role: 'partner_admin', tenantId: 'other-promoter' };
    expect((await s.partner('GET', undefined, 'p3')).status).toBe(404);
  });

  test('BX-T24 ① 매표소 화면은 종이 표에 찍을 판매자 상호를 받는다', async () => {
    await s.world.openOffice();
    expect((await s.call(lead, 'GET', OFFICE)).body.sellerName).toBe('주식회사 겨울기획');
  });

  test('BX-T20 ④ [ASVS v5.0.0-8.4.1] 파트너는 자기 회차의 판매 기록을 끝까지 나눠 받는다. 담당자 계정은 없다', async () => {
    await s.world.openOffice();
    const [first, second] = [await s.world.sell([1]), await s.world.sell([2, 3])];
    await s.world.sales.cancel({ saleId: second.saleId, actor: LEAD, reason: 'MISTAKE' });
    const page1 = await s.partner('GET', undefined, 'p1', '-sales?limit=1');
    expect(page1.body.items).toEqual([{ saleId: first.saleId, soldAt: new Date(first.soldAtMs!).toISOString(), seats: [{ label: 'R구역 1열 1번', tierName: 'R석', price: 50_000 }], amount: 50_000, reissueCount: 0 }]);
    const page2 = await s.partner('GET', undefined, 'p1', `-sales?limit=2&cursor=${String(page1.body.nextCursor)}`);
    expect(page2.body).toMatchObject({ items: [{ saleId: second.saleId, amount: 100_000, cancellation: { reason: 'MISTAKE', refundAmount: 100_000, refundStatus: 'DONE' } }], nextCursor: null });
    expect((await s.partner('GET', undefined, 'p1', '-sales?cursor=abc')).status).toBe(400);
    s.admins.answer = { valid: true, role: 'partner_admin', tenantId: 'other-promoter' };
    expect((await s.partner('GET', undefined, 'p3', '-sales')).status).toBe(404);
  });

  test('BX-T16 ⑥ [ASVS v5.0.0-8.2.1] 거절된 환불의 운영 도구는 ops-svc만 부르고, 같은 승인을 다시 실행해도 한 번만 나간다', async () => {
    await s.world.openOffice();
    const sale = await s.world.sell([1]);
    s.world.refunds.answer = 'REJECTED';
    const { cancellation } = await s.world.sales.cancel({ saleId: sale.saleId, actor: SELLER, reason: 'MISTAKE' });
    const path = `/refund-ops/walkup-sales/${cancellation!.cancellationId}`;
    const target = { orderId: sale.saleId, cancellationId: cancellation!.cancellationId, attempt: 0, amount: 50_000 };
    const check = { ...target, action: 'REFUND_RESEND', domain: 'WALKUP', targetId: target.cancellationId };
    expect((await s.ops('POST', `${path}/refund-checks`, check, 'core-svc')).status).toBe(403);
    expect((await s.ops('POST', `${path}/refund-checks`, check)).body).toMatchObject({ eligible: true });
    expect((await s.ops('POST', `${path}/refund-checks`, { ...check, amount: 1 })).body).toMatchObject({ eligible: false, code: 'AMOUNT_MISMATCH' });
    s.world.refunds.answer = 'CANCELLED';
    const approvalId = randomUUID();
    for (let i = 0; i < 2; i += 1) expect((await s.ops('POST', `${path}/refund-resends`, { ...target, approvalId })).body).toMatchObject({ outcome: 'REARMED', paymentAttempt: 0, refundAttempt: 1 });
    await s.world.advance(1_000);
    expect(s.world.refunds.calls.map((c) => c.refundAttempt)).toEqual([0, 1]);
    const again = await s.ops('POST', `${path}/refund-resends`, { ...target, approvalId: randomUUID() });
    expect([again.status, typeOf(again), again.body.detail]).toEqual([409, 'refund-ops-conflict', 'REFUND_STATE']);
  });

  test('BX-T18 ④ 표 번호로 찾은 답에는 판매 금액과 결제 시각이 없고, 없는 표는 404, 영수증이 다르면 422다', async () => {
    await s.world.openOffice();
    const sale = await s.world.sell([1, 2]);
    const path = `/box-office/paper-tickets/${sale.seats[0]!.ticketId}`;
    s.world.clock.advance(1);
    s.world.postpone(7 * 86_400_000);
    expect((await s.ops('GET', path)).body).toEqual({
      eventId: EVENT,
      seatLabel: 'R구역 1열 1번',
      tierName: 'R석',
      ticketsInSale: 2,
      saleStatus: 'SOLD',
      refundWindowClosesAt: new Date(ENTRY_OPENS_AT + 3_600_000 + 7 * 86_400_000).toISOString(),
      claims: ['POSTPONEMENT_REFUND'],
    });
    expect((await s.ops('GET', `/box-office/paper-tickets/${randomUUID()}`)).status).toBe(404);
    const claim = (amount: number) => s.ops('POST', `${path}/postponement-refunds`, { receipt: { amount, paidAt: new Date(sale.soldAtMs!).toISOString() }, receivedBy: randomUUID() });
    const wrong = await claim(50_000);
    expect([wrong.status, typeOf(wrong)]).toEqual([422, 'paper-receipt-mismatch']);
    // 돌려준 금액도 싣지 않는다. 회차 취소 배상을 접수할 때 영수증과 견줄 값이다
    expect((await claim(100_000)).body).toMatchObject({ saleStatus: 'CANCELED', cancellation: { reason: 'EVENT_POSTPONED', refundStatus: 'DONE' }, claims: [] });
    expect(JSON.stringify((await s.ops('GET', path)).body)).not.toContain('100000');
  });

  test('BX-T19 ⑪ [ASVS v5.0.0-14.2.4] 배상 계좌의 모양이 틀리면 송금하지 않고, 답에는 끝 4자리만 있다', async () => {
    const compensation = await s.world.compensations.create({ requestId: randomUUID(), saleId: randomUUID(), eventId: EVENT, baseAmount: 100_000, amount: 10_000, receivedBy: randomUUID(), nowMs: 0 });
    const send = (accountNumber: string) => s.ops('POST', `/box-office/compensations/${compensation.compensationId}/account`, { account: { bankCode: '06', accountNumber, holderName: '김관객' }, sentBy: randomUUID() });
    expect((await send('계좌')).status).toBe(400);
    expect(s.world.sender.sent).toEqual([]);
    expect((await send('110123454321')).body).toEqual({ compensationId: compensation.compensationId, amount: 10_000, status: 'REQUESTED', accountLast4: '4321' });
  });

  test('BX-T28 ⑤ [ASVS v5.0.0-8.2.1] 매표 담당과 현장 책임자만 예매를 찾아 종이로 바꾸고, 다시 뽑기는 책임자만 한다', async () => {
    const PATH = '/v1/scanner/paper-exchange';
    const key = () => ({ 'idempotency-key': randomUUID() });
    expect((await s.call(scanner, 'POST', `${PATH}/lookups`, { booker: BOOKING })).status).toBe(403);
    // 매표소 판매를 켜지 않은 회차에서도 된다
    const found = await s.call(seller, 'POST', `${PATH}/lookups`, { booker: BOOKING });
    expect([found.status, found.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(JSON.stringify(found.body)).not.toMatch(/길동|5678|1234/);
    const ticketIds = (found.body.items as { ticketId: string; state: string }[]).map((t) => t.ticketId);
    const body = { booker: BOOKING, ticketIds, idChecked: true };
    expect((await s.call(seller, 'POST', PATH, { ...body, idChecked: false }, key())).status).toBe(400);
    const printed = await s.call(seller, 'POST', PATH, body, key());
    expect(printed.body.items).toEqual(ticketIds.map((ticketId, i) => ({ ticketId, seatLabel: `R구역 1열 ${i + 1}번`, tierName: 'R석', price: 77_000, gateZone: '서문', qr: `QR:${ticketId}` })));
    expect((await s.call(seller, 'PUT', `${PATH}/print-confirmation`, { ticketIds })).status).toBe(204);
    const refused = await s.call(seller, 'POST', PATH, body, key());
    expect([refused.status, typeOf(refused)]).toEqual([409, 'paper-exchange-not-available']);
    expect((await s.call(seller, 'POST', `${PATH}/reissues`, { ...body, reason: 'LOST' }, key())).status).toBe(403);
    expect((await s.call(lead, 'POST', `${PATH}/reissues`, { ...body, reason: 'LOST' }, key())).status).toBe(200);
  });

  test('BX-T28 ⑥ 여러 번 틀리면 429와 다시 할 수 있는 때를 준다', async () => {
    const wrong = () => s.call(seller, 'POST', '/v1/scanner/paper-exchange/lookups', { booker: { ...BOOKING, phoneLast4: '0000' } });
    for (let i = 0; i < 5; i += 1) expect(typeOf(await wrong())).toBe('booker-not-matched');
    const limited = await wrong();
    expect([limited.status, typeOf(limited), limited.headers['retry-after']]).toEqual([429, 'booker-check-limited', '600']);
  });

  test('BX-T1 ⑥ 단말기 결제가 준비되지 않은 환경에서는 켤 수 없다', async () => {
    s.world.payments.usable = false;
    const r = await s.partner('PUT', { enabled: true });
    expect([r.status, typeOf(r)]).toEqual([503, 'onsite-payment-unavailable']);
  });
});
