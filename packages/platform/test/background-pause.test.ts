// 명령 9 '배경 작업 멈춤'의 판정(ADR-0676). 모르는 값으로는 멈추지 않는다.
import { expect, test } from 'vitest';
import { isBackgroundWorkPaused, type SettingsStore } from '../src/index.js';

const settings = (value: unknown): Pick<SettingsStore, 'get'> => ({
  get: (key) => (key === 'PLATFORM:FEATURE_FLAG:webhook-retry' ? ({ value } as ReturnType<SettingsStore['get']>) : undefined),
});

test('C-T51 ADR-0676 끈 일만 멈추고, 값이 없거나 모양이 틀리면 멈추지 않는다', () => {
  expect(isBackgroundWorkPaused(settings({ enabled: false }), 'webhook-retry')).toBe(true);
  expect(isBackgroundWorkPaused(settings({ enabled: false }), 'refund-batches')).toBe(false);
  for (const value of [{ enabled: true }, {}, null, 'false', false]) expect(isBackgroundWorkPaused(settings(value), 'webhook-retry')).toBe(false);
  expect(isBackgroundWorkPaused(undefined, 'webhook-retry')).toBe(false);
});
