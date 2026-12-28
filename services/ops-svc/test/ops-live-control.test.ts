// 자동 제어 값의 일시정지 끝 시각(d5 §3.3 '일시정지 mm:ss', asyncapi OpsControl.pausedUntil)
import { describe, expect, test } from 'vitest';
import { controlOf } from '../src/modules/live/domain/control.js';

const NOW = Date.parse('2026-12-28T11:00:00.000Z');
const UNTIL = NOW + 8 * 60_000;
const paused = { admitPaused: '1', admitPausedUntil: String(UNTIL) };

describe('SCR-029 자동 제어 일시정지', () => {
  test('SCR-029 저절로 풀리는 일시정지는 끝 시각을 싣는다', () => {
    expect(controlOf('e', paused, {}, NOW)).toEqual({ eventId: 'e', kind: 'paused', pausedUntil: new Date(UNTIL).toISOString(), updatedAt: new Date(NOW).toISOString() });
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
