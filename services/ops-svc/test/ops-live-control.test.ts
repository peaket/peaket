// 자동 제어 값의 일시정지 끝 시각(d5 §3.3 '일시정지 mm:ss', asyncapi OpsControl.pausedUntil)
import { describe, expect, test } from 'vitest';
import { controlOf } from '../src/modules/live/domain/control.js';

const NOW = Date.parse('2026-12-28T11:00:00.000Z');
const UNTIL = NOW + 8 * 60_000;
const paused = { admitPaused: '1', admitPausedUntil: String(UNTIL) };

describe('SCR-029 자동 제어 일시정지', () => {
  test('SCR-029 입장 일시정지는 끝날 시각을 싣고, 그 시각이 지나도 풀기가 올 때까지 일시정지다(ADR-0721)', () => {
    for (const now of [NOW, UNTIL, UNTIL + 60_000]) {
      expect(controlOf('e', paused, {}, now)).toEqual({ eventId: 'e', kind: 'paused', pausedUntil: new Date(UNTIL).toISOString(), updatedAt: new Date(now).toISOString() });
    }
  });

  test('SCR-029 사람이 풀어야 하는 정지가 함께 걸렸거나 만료가 없으면 끝 시각을 싣지 않는다', () => {
    const cases: [Record<string, string>, Record<string, string>][] = [
      [{ ...paused, paused: '1' }, {}],
      [{ ...paused, suspended: '1' }, {}],
      [paused, { allPaused: '1' }],
      [{ admitPaused: '1' }, {}],
    ];
    for (const [fields, platform] of cases) {
      const v = controlOf('e', fields, platform, NOW);
      expect(v.kind).toBe('paused');
      expect(v.pausedUntil).toBeUndefined();
    }
  });
});
