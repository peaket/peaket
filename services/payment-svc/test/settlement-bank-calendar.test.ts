// 돈이 나가는 날의 은행 영업일(settlement §5.1, ADR-0673)
import { describe, expect, test } from 'vitest';
import { bankBusinessDaysAfter, earliestPayoutDate, isBankBusinessDay, nextBankBusinessDay, previousBankBusinessDay } from '../src/modules/settlement/domain/bank-calendar.js';

/** 2027년 설 연휴(2-6 토 ~ 2-8 월)와 대체공휴일(2-9 화) */
const SEOLLAL = new Set(['2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09']);
const kst = (text: string) => new Date(`${text}:00+09:00`);

describe('J-T34 은행 영업일', () => {
  test('주말과 이어진 연휴를 앞뒤로 건너뛴다', () => {
    expect(nextBankBusinessDay('2027-02-05', SEOLLAL)).toBe('2027-02-10');
    expect(previousBankBusinessDay('2027-02-10', SEOLLAL)).toBe('2027-02-05');
  });

  test('노동절은 공휴일 파일에 없어도 은행이 쉰다', () => {
    expect(isBankBusinessDay('2028-05-01', new Set())).toBe(false);
    expect(nextBankBusinessDay('2028-04-28', new Set())).toBe('2028-05-02');
  });

  test('회차가 자정을 넘겨 끝나면 한국 날짜로 센다', () => {
    // 2026-11-26(목) 00:30 KST는 UTC로 아직 25일이다
    expect(bankBusinessDaysAfter(kst('2026-11-26T00:30'), 5, new Set())).toBe('2026-12-03');
  });

  test.each([
    ['월요일 08:59는 그날 묶음에 든다', '2026-11-30T08:59', '2026-12-01'],
    ['월요일 09:00부터는 화요일 묶음이다', '2026-11-30T09:00', '2026-12-02'],
    ['토요일은 월요일 묶음이다', '2026-11-28T08:00', '2026-12-01'],
  ])('가장 이른 지급일: %s', (_name, now, expected) => {
    expect(earliestPayoutDate(kst(now), new Set())).toBe(expected);
  });

  test('공휴일 파일이 잘못돼 영업일이 없으면 끝없이 돌지 않고 던진다', () => {
    const everyDay = { has: () => true } as unknown as ReadonlySet<string>;
    expect(() => nextBankBusinessDay('2026-11-30', everyDay)).toThrow(RangeError);
  });
});
