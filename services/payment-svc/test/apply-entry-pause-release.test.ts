// 명령 6 해제를 받은 파드가 '적용했다'고 답하는 때(ADR-0366 결정 9, ADR-0725, C-T44 ②). 정지 캐시를 새로 읽지 못했는데 적용했다고 답하면 그 파드는 마지막 값(정지)으로 새 결제를 더 막는다.
import { fakeClock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { ApplyEntryPauseRelease } from '../src/modules/payment/application/apply-entry-pause-release.js';
import { CachedEntryPauseReader } from '../src/modules/payment/application/entry-pause-cache.js';
import type { EntryPauseRow } from '../src/modules/payment/domain/entry-pause.js';

const NOW = Date.UTC(2027, 0, 2, 3, 0, 0);

test('C-T44 ② 해제 뒤 정지 행을 다시 읽지 못하면 적용했다고 답하지 않고, 같은 판을 다시 받으면 읽어서 바로 연다(ADR-0725)', async () => {
  const clock = fakeClock({ now: NOW });
  let stage: EntryPauseRow['stage'] = 'PROBING';
  let readFails = false;
  const cache = new CachedEntryPauseReader({
    clock,
    signals: { entryPauseReadFailed: () => undefined },
    reader: {
      read: async () => {
        if (readFails) throw new Error('새 연결을 100ms 안에 맺지 못함');
        return new Map([['TOSS' as const, { pg: 'TOSS' as const, stage, reason: 'PG_FAILURE' as const, sinceMs: NOW, version: 1 }]]);
      },
    },
  });
  const stageSeen = async () => (await cache.read()).get('TOSS')?.stage;
  expect(await stageSeen()).toBe('PROBING');

  let closed = 0;
  const apply = new ApplyEntryPauseRelease({
    release: {
      execute: async () => {
        const kind = stage === 'OPEN' ? 'ALREADY_OPEN' : 'RELEASED';
        stage = 'OPEN';
        return { kind } as const;
      },
    },
    pauses: cache,
    closeCircuit: () => void (closed += 1),
  });
  const command = { desired: { pg: 'TOSS' as const, actor: 'admin-1' }, version: 7 };

  readFails = true;
  await expect(apply.run(command)).rejects.toThrow('새 연결을 100ms 안에 맺지 못함');
  expect(apply.appliedVersion('TOSS')).toBe(0);

  readFails = false;
  expect(await apply.run(command)).toEqual({ appliedVersion: 7, replayed: false, outcome: 'ALREADY_OPEN' });
  // 1초 캐시를 기다리지 않는다(시계를 움직이지 않았다)
  expect(await stageSeen()).toBe('OPEN');
  expect(closed).toBe(1);
});
