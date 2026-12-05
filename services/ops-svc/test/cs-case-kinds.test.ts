// F-07-16 G-2: ops-svc가 KOPIS_REPORT_FAILED를 받는 종류로 여는지.
import { describe, expect, test } from 'vitest';
import { ACCEPTED_KINDS } from '../src/modules/cases/index.js';

describe('F-07-16 G-2 KOPIS_REPORT_FAILED 수용', () => {
  test('R-T16 ACCEPTED_KINDS에 KOPIS_REPORT_FAILED가 있다', () => {
    expect(ACCEPTED_KINDS.has('KOPIS_REPORT_FAILED')).toBe(true);
  });
});
