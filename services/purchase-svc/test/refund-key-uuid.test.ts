// 글에서 정해지는 환불 쪽 ID가 받는 쪽의 UUID 검사를 통과하는지 본다. 해시를 그대로 잘라 붙인 값은 여덟에 일곱이 거절돼
// 회차 취소·연기 알림이 팬에게 가지 않고, 연기 환급의 취소 상세가 400이었다(2026-12-31 로컬 서버 흐름에서 찾음).
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { eventRefundNoticeKey } from '../src/modules/refund/adapters/outbox-event-refund-fan-notifier.js';
import { accountNoticeKey } from '../src/modules/refund/domain/account-request.js';
import { caseEventKey } from '../src/modules/refund/domain/case-event-key.js';
import { eventRefundCancellationId } from '../src/modules/refund/domain/event-refund.js';

const uuid = z.uuid();
const SEEDS = Array.from({ length: 64 }, (_, i) => `0190f3a1-7c2e-7a00-8000-${String(i).padStart(12, '0')}`);
const KEYS: readonly (readonly [string, (seed: string) => string])[] = [
  ['회차 취소·연기 알림', (s) => eventRefundNoticeKey(s, s, 'EVENT_POSTPONED')],
  ['계좌 요청 알림', (s) => accountNoticeKey('REFUND', s, 1)],
  ['CS 건 요청', (s) => caseEventKey('refund-account', s)],
  ['연기·취소 환급의 취소 ID', (s) => eventRefundCancellationId(s, s)],
];

describe('R-T24 정해진 글로 만든 환불 ID', () => {
  test.each(KEYS)('R-T24 %s는 늘 받는 쪽의 UUID 검사를 통과하고, 같은 글이면 같고 다른 글이면 다르다', (_name, make) => {
    const ids = SEEDS.map(make);
    expect(ids.filter((id) => !uuid.safeParse(id).success)).toEqual([]);
    expect(SEEDS.map(make)).toEqual(ids);
    expect(new Set(ids).size).toBe(SEEDS.length);
  });
});
