// 예매 취소 공제율·환급액 계산(POL-032, docs/features/payment.md §4.1, BUILD_ORDER GAT-070).
// 한국 날짜의 달력일수, 공제 구간(10일 전 0% ~ 당일 90%), 원 미만 버림, 환급액 = 티켓 금액 − 공제액,
// 영업일 계산(주말·공휴일)과 잘못된 입력 거절을 본다.
import { describe, expect, test } from 'vitest';
import {
  businessHoursBetween,
  calendarDaysBefore,
  deductionBpFor,
  parseHolidayCalendar,
  quoteRefund,
  seoulDateKey,
  WeekendBusinessCalendar,
} from '../src/modules/refund/index.js';

const kst = (s: string): number => Date.parse(`${s}+09:00`);
const EVENT = kst('2026-11-20T19:00:00');
const SALE_ENDS = EVENT - 24 * 60 * 60 * 1000;
const calendar = new WeekendBusinessCalendar();

describe('POL-032 공제 구간과 끝수', () => {
  test('공연일까지 남은 달력일수를 한국 날짜로 센다', () => {
    expect(seoulDateKey(EVENT)).toBe('2026-11-20');
    expect(calendarDaysBefore(EVENT, kst('2026-11-13T10:00:00'))).toBe(7);
    expect(calendarDaysBefore(EVENT, kst('2026-11-19T23:59:59'))).toBe(1);
    expect(calendarDaysBefore(EVENT, kst('2026-11-20T10:00:00'))).toBe(0);
    expect(calendarDaysBefore(EVENT, kst('2026-11-21T10:00:00'))).toBe(0);
  });

  test('10일 전까지 0%, 7~9일 10%, 3~6일 20%, 1~2일 30%, 당일 90%다', () => {
    expect(deductionBpFor(10, false)).toBe(0);
    expect(deductionBpFor(9, false)).toBe(1000);
    expect(deductionBpFor(7, false)).toBe(1000);
    expect(deductionBpFor(6, false)).toBe(2000);
    expect(deductionBpFor(3, false)).toBe(2000);
    expect(deductionBpFor(2, false)).toBe(3000);
    expect(deductionBpFor(1, false)).toBe(3000);
    expect(deductionBpFor(0, false)).toBe(9000);
    expect(deductionBpFor(4, true)).toBe(0);
  });

  test('공제액은 원 미만을 버리고, 환급액은 티켓 금액 − 공제액이다', () => {
    const q = quoteRefund({
      ticketPrice: 33_333,
      eventStartsAtMs: EVENT,
      bookedAtMs: kst('2026-11-01T10:00:00'),
      nowMs: kst('2026-11-13T10:00:00'),
      calendar,
    });
    expect(q.status).toBe('OK');
    if (q.status !== 'OK') return;
    expect(q.quote.daysBefore).toBe(7);
    expect(q.quote.deductionRate).toBe(0.1);
    expect(q.quote.deductionAmount).toBe(3_333);
    expect(q.quote.refundAmount).toBe(30_000);

    const q20 = quoteRefund({
      ticketPrice: 33_333,
      eventStartsAtMs: EVENT,
      bookedAtMs: kst('2026-11-01T10:00:00'),
      nowMs: kst('2026-11-15T10:00:00'),
      calendar,
    });
    expect(q20.status).toBe('OK');
    if (q20.status !== 'OK') return;
    expect(q20.quote.daysBefore).toBe(5);
    expect(q20.quote.deductionAmount).toBe(6_666);
    expect(q20.quote.refundAmount).toBe(26_667);
  });

  test('공연이 시작됐거나 금액이 틀리면 견적을 내지 않는다', () => {
    expect(quoteRefund({ ticketPrice: 10_000, eventStartsAtMs: EVENT, bookedAtMs: SALE_ENDS, nowMs: EVENT, calendar })).toEqual({ status: 'EVENT_STARTED' });
    expect(quoteRefund({ ticketPrice: -1, eventStartsAtMs: EVENT, bookedAtMs: SALE_ENDS, nowMs: EVENT - 1, calendar })).toEqual({ status: 'INVALID_AMOUNT' });
  });

  test('입장 시작 뒤 취소는 환급을 입장 기록 마감 뒤로 미룬다', () => {
    const q = quoteRefund({
      ticketPrice: 10_000,
      eventStartsAtMs: EVENT,
      bookedAtMs: kst('2026-11-01T10:00:00'),
      nowMs: kst('2026-11-20T18:30:00'),
      calendar,
      entryOpensAtMs: kst('2026-11-20T18:00:00'),
    });
    expect(q.status).toBe('OK');
    if (q.status !== 'OK') return;
    expect(q.quote.refundAfterEntryClose).toBe(true);
    expect(q.quote.deductionAmount).toBe(9_000);
  });

  test('POL-032 입장 시작을 모르면 공연 시작 24시간 전부터 환급을 미룬다(ADR-0543)', () => {
    const deferredAt = (nowMs: number) => {
      const q = quoteRefund({ ticketPrice: 10_000, eventStartsAtMs: EVENT, bookedAtMs: kst('2026-11-01T10:00:00'), nowMs, calendar });
      return q.status === 'OK' && q.quote.refundAfterEntryClose;
    };
    expect(deferredAt(EVENT - 24 * 3_600_000 - 1)).toBe(false);
    expect(deferredAt(EVENT - 24 * 3_600_000)).toBe(true);
  });
});

describe('P-T100 판매자가 낮춘 공제율(ADR-0695)', () => {
  const refundFees = [
    { daysLeft: { gte: 7, lte: 9 }, rate: 5 },
    { daysLeft: { gte: 0, lte: 0 }, rate: 50 },
  ];
  /** 공연일이 11월 20일이라 '일'이 바뀌면 남은 날이 하루씩 준다 */
  const refundAt = (now: string, fees?: typeof refundFees) => {
    const q = quoteRefund({ ticketPrice: 33_333, eventStartsAtMs: EVENT, bookedAtMs: kst('2026-11-01T10:00:00'), nowMs: kst(now), calendar, refundFees: fees });
    if (q.status !== 'OK') throw new Error(q.status);
    return { daysBefore: q.quote.daysBefore, rate: q.quote.deductionRate, deduction: q.quote.deductionAmount, refund: q.quote.refundAmount };
  };

  test('P-T100 ⑤ 구간이 시작하고 끝나는 날의 자정에서 공제액이 바뀐다', () => {
    expect(refundAt('2026-11-10T23:59:59', refundFees)).toEqual({ daysBefore: 10, rate: 0, deduction: 0, refund: 33_333 });
    expect(refundAt('2026-11-11T00:00:00', refundFees)).toEqual({ daysBefore: 9, rate: 0.05, deduction: 1_666, refund: 31_667 });
    expect(refundAt('2026-11-13T23:59:59', refundFees)).toEqual({ daysBefore: 7, rate: 0.05, deduction: 1_666, refund: 31_667 });
    expect(refundAt('2026-11-14T00:00:00', refundFees)).toEqual({ daysBefore: 6, rate: 0.2, deduction: 6_666, refund: 26_667 });
    expect(refundAt('2026-11-19T23:59:59', refundFees)).toEqual({ daysBefore: 1, rate: 0.3, deduction: 9_999, refund: 23_334 });
    expect(refundAt('2026-11-20T00:00:00', refundFees)).toEqual({ daysBefore: 0, rate: 0.5, deduction: 16_666, refund: 16_667 });
  });

  test('P-T100 ⑤ 공제율을 적지 않은 옛 주문은 기본 공제표 그대로다', () => {
    expect(refundAt('2026-11-11T00:00:00')).toEqual({ daysBefore: 9, rate: 0.1, deduction: 3_333, refund: 30_000 });
    expect(refundAt('2026-11-20T00:00:00')).toEqual({ daysBefore: 0, rate: 0.9, deduction: 29_999, refund: 3_334 });
  });

  test('P-T100 ⑤ 예매 뒤 24시간 안의 취소와 공제하지 않는 사유는 판매자의 구간과 상관없이 0원이다', () => {
    const base = { ticketPrice: 33_333, eventStartsAtMs: EVENT, nowMs: kst('2026-11-12T15:00:00'), calendar, refundFees };
    expect(quoteRefund({ ...base, bookedAtMs: kst('2026-11-12T10:00:00') })).toMatchObject({ quote: { within24h: true, deductionAmount: 0 } });
    expect(quoteRefund({ ...base, bookedAtMs: kst('2026-11-01T10:00:00'), zeroDeduction: true })).toMatchObject({ quote: { deductionAmount: 0 } });
  });
});

describe('영업시간 24시간과 공휴일', () => {
  test('금요일 18시 예매, 월요일 10시 취소는 영업시간 16시간이라 24시간 이내다', () => {
    expect(businessHoursBetween(kst('2026-11-13T18:00:00'), kst('2026-11-16T10:00:00'), calendar)).toBe(16);
    expect(businessHoursBetween(kst('2026-11-13T10:00:00'), kst('2026-11-16T11:00:00'), calendar)).toBe(25);
  });

  test('공휴일은 영업시간에서 빼고, 24시간 이내이면서 3일 전까지면 공제하지 않는다', () => {
    const withHoliday = parseHolidayCalendar('{"holidays":["2026-11-17"]}');
    expect(businessHoursBetween(kst('2026-11-16T18:00:00'), kst('2026-11-18T10:00:00'), withHoliday)).toBe(16);
    const q = quoteRefund({
      ticketPrice: 50_000,
      eventStartsAtMs: kst('2026-11-23T19:00:00'),
      bookedAtMs: kst('2026-11-16T18:00:00'),
      nowMs: kst('2026-11-18T10:00:00'),
      calendar: withHoliday,
    });
    expect(q.status).toBe('OK');
    if (q.status !== 'OK') return;
    expect(q.quote.daysBefore).toBe(5);
    expect(q.quote.within24h).toBe(true);
    expect(q.quote.deductionBp).toBe(0);
    expect(q.quote.refundAmount).toBe(50_000);

    // 같은 16시간이라도 공연이 2일 뒤면 24시간 특례(3일 전까지) 밖이라 30% 공제다.
    const near = quoteRefund({
      ticketPrice: 50_000,
      eventStartsAtMs: EVENT,
      bookedAtMs: kst('2026-11-16T18:00:00'),
      nowMs: kst('2026-11-18T10:00:00'),
      calendar: withHoliday,
    });
    expect(near.status).toBe('OK');
    if (near.status !== 'OK') return;
    expect(near.quote.daysBefore).toBe(2);
    expect(near.quote.within24h).toBe(false);
    expect(near.quote.deductionBp).toBe(3000);
  });

  test('공휴일 파일이 틀리면 시작하지 않는다', () => {
    expect(() => parseHolidayCalendar('not json')).toThrow('JSON');
    expect(() => parseHolidayCalendar('{"holidays":["2026-1-1"]}')).toThrow('YYYY-MM-DD');
    expect(() => parseHolidayCalendar('{"days":[]}')).toThrow('holidays');
  });
});
