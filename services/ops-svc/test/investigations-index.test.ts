// F-04-19 조사 모듈 공개 면 시험(동결 로컬, LCH-330·LCH-340, IR0419-09).
// 정본: 계획 docs/review/plans/F-04-19.md §1.2·§4.4·§4.5. 부정 예매 집계·용량 외삽 순수 함수를
// 다른 컨텍스트·시험이 investigations/index.ts로 꺼내 쓸 수 있어야 한다.
import { describe, expect, test } from 'vitest';
import * as investigations from '../src/modules/investigations/index.js';

describe('F-04-19 조사 모듈 공개 면', () => {
  test('IR0419-09 investigations 공개 면이 부정 예매 집계·용량 외삽 함수를 내보낸다', () => {
    expect(typeof investigations.fraudSummaryRows).toBe('function');
    expect(typeof investigations.fraudSummaryJsonLines).toBe('function');
    expect(typeof investigations.fraudAppealAcceptance).toBe('function');
    expect(typeof investigations.capacityEstimates).toBe('function');
    expect(investigations.fraudSummaryRows([])).toEqual([]);
    expect(investigations.fraudSummaryJsonLines([])).toBe('');
    expect(investigations.fraudAppealAcceptance([])).toEqual({ numerator: 0, denominator: 0, rate: null });
    expect(investigations.capacityEstimates([])).toEqual([]);
  });
});
