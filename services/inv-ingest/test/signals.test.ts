// 조사 적재 신호의 지표 시험(F-04-10-unknown-fields, docs/streaming.md §6.4 '정해 두지 않은 칸', docs/observability.md §5 조사 수집 신호).
// signals.ts는 이 묶음이 새로 만드는 파일이라 시험 안에서 가져온다(없으면 파일이 아니라 시험마다 실패한다).
import { Registry } from '@prometheus-io/client';
import { describe, expect, test } from 'vitest';

const create = async () => {
  const { createInvSignals } = await import('../src/signals.js');
  const registry = new Registry();
  const signals = createInvSignals(registry);
  /** 그 이름의 값 줄(설명·형 줄 제외) */
  const lines = async (name: string) => (await registry.metrics()).split('\n').filter((l) => l.startsWith(name));
  return { signals, registry, lines };
};

describe('조사 적재 신호', () => {
  test('ST-T21 ⑬-8 정해 두지 않은 칸의 지표는 라벨 없이 0에서 시작한다', async () => {
    const { signals, registry, lines } = await create();
    expect(await lines('inv_request_unknown_fields_total')).toEqual(['inv_request_unknown_fields_total 0']);
    signals.unknownRequestFields(3);
    expect(await lines('inv_request_unknown_fields_total')).toEqual(['inv_request_unknown_fields_total 3']);
    signals.unknownRequestFields(4);
    expect(await lines('inv_request_unknown_fields_total')).toEqual(['inv_request_unknown_fields_total 7']);
    expect(await registry.metrics()).toContain('# TYPE inv_request_unknown_fields_total counter');
  });

  test('ST-T21 ⑬-8 공연 날짜가 없어 버린 수는 옮긴 뒤에도 같은 이름으로 0에서 시작해 알린 만큼 는다', async () => {
    const { signals, lines } = await create();
    expect(await lines('inv_event_date_missing_total')).toEqual(['inv_event_date_missing_total 0']);
    signals.eventDateMissing(2);
    expect(await lines('inv_event_date_missing_total')).toEqual(['inv_event_date_missing_total 2']);
    // 다른 신호는 이 두 수를 건드리지 않는다
    signals.loaded('inv.inv_request', 5);
    signals.skipped('NO_EVENT');
    signals.rejected('MISSING_FIELD');
    expect(await lines('inv_event_date_missing_total')).toEqual(['inv_event_date_missing_total 2']);
    expect(await lines('inv_request_unknown_fields_total')).toEqual(['inv_request_unknown_fields_total 0']);
  });
});
