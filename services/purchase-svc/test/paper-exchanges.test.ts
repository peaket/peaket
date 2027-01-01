// 휴대폰을 못 쓰는 온라인 예매자에게 종이 표 주기(ADR-0708, docs/features/box-office.md §7.4): 예매자 견주기, 시도 제한, 바꾸기.
import { describe, expect, test } from 'vitest';
import { isBooker, RedisBookerAttempts, PaperTicketsUnavailable } from '../src/modules/box-office/index.js';
import { BOOKING, boxOfficeWorld, LEAD, OTHER_SELLER, seatId, SELLER } from './box-office-world.js';

const TEN_MINUTES = 10 * 60_000;
const wrong = { ...BOOKING, phoneLast4: '0000' };

describe('예매자 견주기', () => {
  const order = { buyerName: '홍길동', buyerPhone: '010-1234-5678' };

  test.each([
    ['빈칸이 섞인 이름', '홍 길 동', '5678', true],
    ['다른 이름', '홍길순', '5678', false],
    ['이름의 일부', '홍길', '5678', false],
    ['번호의 앞자리', '홍길동', '1234', false],
    ['빈칸뿐인 이름', ' ', '5678', false],
  ])('BX-T28 ① %s', (_case, name, phoneLast4, expected) => {
    expect(isBooker(order, { name, phoneLast4 })).toBe(expected);
  });

  test('BX-T28 ② 영문 이름은 대소문자를 가리지 않고, 이름이나 번호를 지운 주문은 누구와도 맞지 않는다', () => {
    expect(isBooker({ ...order, buyerName: 'John Smith' }, { name: 'JOHNSMITH', phoneLast4: '5678' })).toBe(true);
    expect(isBooker({ buyerPhone: order.buyerPhone }, { name: '홍길동', phoneLast4: '5678' })).toBe(false);
    expect(isBooker({ buyerName: order.buyerName }, { name: '홍길동', phoneLast4: '5678' })).toBe(false);
  });
});

describe('예매 찾기와 바꾸기', () => {
  const find = (w: ReturnType<typeof boxOfficeWorld>, actor = SELLER, claim = BOOKING) => w.exchanges.find(actor, claim);

  test('BX-T28 ③ 없는 예매번호와 틀린 정보는 같은 답이고, 한 스태프가 다섯 번 틀리면 10분 동안 맞는 정보도 받지 않는다', async () => {
    const w = boxOfficeWorld();
    for (const claim of [wrong, { ...BOOKING, bookingNumber: '2026120199999' }, wrong, wrong, { ...BOOKING, name: '남' }]) await expect(find(w, SELLER, claim)).rejects.toMatchObject({ type: 'booker-not-matched' });
    await expect(find(w)).rejects.toMatchObject({ type: 'booker-check-limited' });
    expect(w.signals.bookerChecks).toEqual([...Array.from({ length: 5 }, () => 'mismatched'), 'limited']);
    w.clock.advance(TEN_MINUTES);
    expect((await find(w)).map((t) => t.state)).toEqual(['READY', 'READY']);
  });

  test('BX-T28 ④ 여러 스태프가 한 예매번호를 나눠 틀려도 그 예매번호가 막힌다', async () => {
    const w = boxOfficeWorld();
    for (const actor of [SELLER, OTHER_SELLER, LEAD, SELLER, OTHER_SELLER]) await expect(find(w, actor, wrong)).rejects.toMatchObject({ type: 'booker-not-matched' });
    await expect(find(w, LEAD)).rejects.toMatchObject({ type: 'booker-check-limited' });
  });

  test('BX-T28 ⑦ 바꿀 때도 예매자를 다시 견주고, 그 예매에 없는 표가 섞이면 부르지 않는다', async () => {
    const w = boxOfficeWorld();
    const ticketIds = (await find(w)).map((t) => t.ticketId);
    await expect(w.exchanges.exchange({ actor: SELLER, claim: wrong, ticketIds })).rejects.toMatchObject({ type: 'booker-not-matched' });
    await expect(w.exchanges.exchange({ actor: SELLER, claim: BOOKING, ticketIds: [...ticketIds, '0194f065-0000-7000-8000-00000000dead'] })).rejects.toMatchObject({ type: 'paper-exchange-not-available' });
    expect(w.exchangeTickets.calls).toEqual([]);
    await w.exchanges.exchange({ actor: SELLER, claim: BOOKING, ticketIds: [ticketIds[0]!] });
    expect(w.exchangeTickets.calls.map((c) => [c.ticketIds, c.actor.accountId, c.reissueReason])).toEqual([[[ticketIds[0]], SELLER.accountId, undefined]]);
  });

  test('BX-T32 ② 온라인 표를 바꾼 종이에도 시야 제한을 싣는다', async () => {
    const w = boxOfficeWorld();
    const [first, second] = (await find(w)).map((t) => t.ticketId);
    const exchange = () => w.exchanges.exchange({ actor: SELLER, claim: BOOKING, ticketIds: [first!, second!] });
    expect((await exchange()).map((t) => t.restrictedView)).toEqual([undefined, undefined]);
    w.restrictedView.add(1);
    expect((await exchange()).filter((t) => t.restrictedView).map((t) => t.seatId)).toEqual([seatId(1)]);
  });

  test('BX-T28 ⑧ 티켓 서비스나 시도 수를 세는 저장소가 답하지 않으면 바꾸지 않는다', async () => {
    const w = boxOfficeWorld();
    w.exchangeTickets.down = true;
    await expect(find(w)).rejects.toMatchObject({ type: 'dependency-unavailable' });
    const attempts = new RedisBookerAttempts({ command: async () => Promise.reject(new Error('연결 끊김')) });
    await expect(attempts.isAllowed('staff:1')).rejects.toThrow(PaperTicketsUnavailable);
  });

  test('BX-T28 ⑨ Redis에는 예매번호를 그대로 두지 않고, 첫 실패에만 10분 기한을 건다', async () => {
    const sent: string[][] = [];
    let count = 0;
    const attempts = new RedisBookerAttempts({
      command: async (args) => {
        sent.push(args as string[]);
        return args[0] === 'INCR' ? (count += 1) : null;
      },
    });
    await attempts.failed(`booking:ev:${BOOKING.bookingNumber}`);
    await attempts.failed(`booking:ev:${BOOKING.bookingNumber}`);
    expect(sent.map((args) => args[0])).toEqual(['INCR', 'PEXPIRE', 'INCR']);
    expect(sent[1]![2]).toBe(String(TEN_MINUTES));
    expect(JSON.stringify(sent)).not.toContain(BOOKING.bookingNumber);
  });
});
