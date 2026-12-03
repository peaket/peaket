// 규모 올리기 규칙(ADR-0078 결정 1, POL-030). 순수 함수만 시험한다. 수요 예측 식은 ops-svc 시험(test/demand-forecast.test.ts)이 본다(ADR-0416).
import { describe, expect, test } from 'vitest';
import { checkScaleChange } from '../src/modules/catalog/domain/scale-change.js';

const NOW = new Date('2026-11-01T00:00:00.000Z');
const OPEN = new Date('2026-11-20T11:00:00.000Z');

describe('규모 올리기(ADR-0078 결정 1)', () => {
  const base = {
    saleReview: 'APPROVED',
    currentScale: 'SMALL' as const,
    openAt: OPEN,
    now: NOW,
    newScale: 'MEDIUM' as const,
    intervalException: false,
    role: 'operator',
    otherLargeOpenAt: [] as Date[],
  };

  test('C-T43 판매 승인 뒤 더 큰 규모로는 올릴 수 있다', () => {
    expect(checkScaleChange(base)).toEqual({ ok: true });
  });

  test('C-T43 판매 승인 전이면 422다', () => {
    expect(checkScaleChange({ ...base, saleReview: 'SUBMITTED' })).toMatchObject({ ok: false, problem: { type: 'scale-change-not-approved', status: 422 } });
  });

  test('C-T43 T-30분 점검이 시작되면 409다', () => {
    const now = new Date(OPEN.getTime() - 30 * 60_000);
    expect(checkScaleChange({ ...base, now })).toMatchObject({ ok: false, problem: { type: 'scale-change-closed', status: 409 } });
    expect(checkScaleChange({ ...base, now: new Date(now.getTime() - 1) })).toEqual({ ok: true });
  });

  test('C-T43 같거나 낮은 규모, 규모가 없는 회차는 올릴 수 없다', () => {
    expect(checkScaleChange({ ...base, newScale: 'SMALL' })).toMatchObject({ ok: false, problem: { type: 'scale-change-not-up', status: 422 } });
    expect(checkScaleChange({ ...base, newScale: 'LARGE', currentScale: 'LARGE' })).toMatchObject({ ok: false, problem: { type: 'scale-change-not-up' } });
    expect(checkScaleChange({ ...base, currentScale: undefined })).toMatchObject({ ok: false, problem: { type: 'scale-change-not-up' } });
  });

  test('C-T43 간격 예외는 commander만 쓴다', () => {
    expect(checkScaleChange({ ...base, intervalException: true })).toMatchObject({ ok: false, problem: { type: 'commander-required', status: 403 } });
    expect(checkScaleChange({ ...base, intervalException: true, role: 'commander' })).toEqual({ ok: true });
  });

  test('C-T43 LARGE로 올릴 때 다른 LARGE와 30분 안이면 409이고 commander 예외로만 통과한다', () => {
    const otherLargeOpenAt = [new Date(OPEN.getTime() + 30 * 60_000 - 1)];
    expect(checkScaleChange({ ...base, newScale: 'LARGE', otherLargeOpenAt })).toMatchObject({ ok: false, problem: { type: 'open-interval-conflict', status: 409 } });
    expect(checkScaleChange({ ...base, newScale: 'LARGE', otherLargeOpenAt: [new Date(OPEN.getTime() + 30 * 60_000)] })).toEqual({ ok: true });
    expect(checkScaleChange({ ...base, newScale: 'LARGE', otherLargeOpenAt, intervalException: true, role: 'commander' })).toEqual({ ok: true });
    expect(checkScaleChange({ ...base, newScale: 'MEDIUM', otherLargeOpenAt })).toEqual({ ok: true });
  });
});
