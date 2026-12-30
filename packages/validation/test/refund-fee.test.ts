// 티켓 취소 공제율(POL-032, ADR-0695 결정 1). 서버의 환불 계산과 팬 화면의 공제표가 같은 함수를 쓴다.
// 기대값은 정본의 글로 적는다: 10일 전까지 0%, 7~9일 10%, 3~6일 20%, 1~2일 30%, 당일 90%.
import { describe, expect, it } from 'vitest';
import { refundFeeBandsOf, refundFeeRate, refundFeeTable } from '../src/refund-fee/index';

const band = (gte: number, lte: number, rate: number) => ({ daysLeft: { gte, lte }, rate });
const DAYS = [11, 10, 9, 7, 6, 3, 2, 1, 0];

describe('P-T100 취소 공제율', () => {
  it('P-T100 ① 판매자의 구간이 없으면 경계 날마다 기본 공제율이다', () => {
    expect(DAYS.map((d) => refundFeeRate([], d))).toEqual([0, 0, 10, 10, 20, 20, 30, 30, 90]);
  });

  it('P-T100 ① 구간의 양 끝 날에는 판매자가 낮춘 값을, 바로 바깥 날에는 기본값을 쓴다', () => {
    const bands = [band(7, 9, 5), band(4, 5, 0), band(0, 0, 50)];
    expect([10, 9, 8, 7, 6, 5, 4, 3, 1, 0].map((d) => refundFeeRate(bands, d))).toEqual([0, 5, 5, 5, 20, 0, 0, 20, 30, 50]);
  });

  it('P-T100 ② 저장된 값이 기본보다 높아도 기본을 넘겨 떼지 않는다', () => {
    const tooHigh = [band(0, 365, 100)];
    expect(DAYS.map((d) => refundFeeRate(tooHigh, d))).toEqual([0, 0, 10, 10, 20, 20, 30, 30, 90]);
  });

  it('P-T100 ③ 그 회차에 걸린 규칙의 구간만 남은 날이 많은 차례로 모은다', () => {
    const rules = [
      { rounds: 'ALL' as const, refundFee: [band(1, 2, 15)] },
      { rounds: ['e1'], refundFee: [band(7, 9, 5)] },
      { rounds: ['e2'], refundFee: [band(3, 6, 0)] },
      { rounds: 'ALL' as const },
    ];
    expect(refundFeeBandsOf(rules, 'e1')).toEqual([band(7, 9, 5), band(1, 2, 15)]);
    expect(refundFeeBandsOf(rules, 'e3')).toEqual([band(1, 2, 15)]);
  });
});

describe('P-T100 공제표', () => {
  it('P-T100 ④ 구간이 없으면 기본 공제표 다섯 줄이다', () => {
    expect(refundFeeTable([])).toEqual([
      { from: null, to: 10, rate: 0 },
      { from: 9, to: 7, rate: 10 },
      { from: 6, to: 3, rate: 20 },
      { from: 2, to: 1, rate: 30 },
      { from: 0, to: 0, rate: 90 },
    ]);
  });

  it('P-T100 ④ 공제율이 같은 이웃한 날은 묶고, 달라진 날은 나누고, 공연 당일은 늘 따로 둔다', () => {
    expect(refundFeeTable([band(8, 9, 0), band(1, 2, 20)])).toEqual([
      { from: null, to: 8, rate: 0 },
      { from: 7, to: 7, rate: 10 },
      { from: 6, to: 1, rate: 20 },
      { from: 0, to: 0, rate: 90 },
    ]);
    expect(refundFeeTable([band(0, 2, 20)]).at(-1)).toEqual({ from: 0, to: 0, rate: 20 });
  });
});
