// 끝날 시각이 지난 입장 일시정지를 재는 지표(ADR-0721 결정 1, 시험 C-T81 ⑩). 경보 AdmissionPauseHeld가 ops-svc가 죽었을 때 이 값으로 부른다.
// 저장된 끝날 시각을 읽는 쪽은 test-int/leader-store.int.test.ts가 실제 Valkey로 본다.
import { PlatformMetrics } from '@peaket/platform';
import { expect, test } from 'vitest';
import { LeaderMetrics } from '../src/modules/leader/application/leader-metrics.js';

const CONTROL = { target: 5_000, decreases: [], suppressed: 0, ignored: [], staleKinds: [] };

test('C-T81 ⑩ 끝날 시각을 지난 시간을 회차마다 초로 내고, 리더를 내려놓거나 회차가 끝나면 지운다', async () => {
  const { registry } = new PlatformMetrics('admission-ctrl');
  const metrics = new LeaderMetrics().register(registry);
  const overdue = async () => Object.fromEntries([...(await registry.metrics()).matchAll(/^admission_pause_overdue_seconds\{event_id="(\w+)"\} (\S+)$/gm)].map((m) => [m[1], Number(m[2])]));
  metrics.control('e1', { ...CONTROL, pauseOverdueMs: 90_500 });
  metrics.control('e2', CONTROL);
  expect(await overdue()).toEqual({ e1: 90.5, e2: 0 });
  metrics.control('e1', CONTROL);
  expect(await overdue()).toEqual({ e1: 0, e2: 0 });
  metrics.forget('e2');
  expect(await overdue()).toEqual({ e1: 0 });
  metrics.leader(false);
  expect(await overdue()).toEqual({});
});
