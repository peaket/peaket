// F-07-16 G-2: ops-svc가 KOPIS_REPORT_FAILED를 받는 종류로 여는지.
import { describe, expect, test } from 'vitest';
import { ACCEPTED_KINDS, detailFor } from '../src/modules/cases/index.js';

describe('F-04-14 부정 예매 이의 보상 건', () => {
  test('R-T35 받는 종류이고 사건 번호가 든 글은 cs_lead·commander에게만 보인다', () => {
    expect(ACCEPTED_KINDS.has('FRAUD_OBJECTION_COMPENSATION')).toBe(true);
    const c = { kind: 'FRAUD_OBJECTION_COMPENSATION', detail: '사건 번호' } as const;
    expect(['cs_lead', 'commander', 'cs_agent', 'operator'].map((role) => detailFor(c, role).detail !== undefined)).toEqual([true, true, false, false]);
  });
});

describe('F-07-16 G-2 KOPIS_REPORT_FAILED 수용', () => {
  test('R-T16 ACCEPTED_KINDS에 KOPIS_REPORT_FAILED가 있다', () => {
    expect(ACCEPTED_KINDS.has('KOPIS_REPORT_FAILED')).toBe(true);
  });
});
