// F-06-5 ⑩ 팬 조회 지표(FR-064 대량 조회 점검)가 서비스 레지스트리에 붙는지 본다.
// 정본: docs/observability.md §3, docs/features/control-tower.md §9 '접속기록 점검'.
import { PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { PromFanLookupSignals } from '../src/modules/fan-lookup/index.js';

describe('F-06-5 ⑩ 팬 조회 지표', () => {
  test('F-06-5 ⑩ 찾기·열람·대량 조회 지표를 레지스트리에 등록하고 라벨에 값·계정 ID를 싣지 않는다', async () => {
    const registry = new PlatformMetrics('ops-svc').registry;
    const signals = new PromFanLookupSignals().register(registry);
    signals.lookup('cs_agent', 'memberCode', 'found');
    signals.lookup('cs_agent', 'memberCode', 'not-found');
    signals.unmask('cs_agent', 'recorded');
    signals.unmask('cs_agent', 'denied');
    signals.bulkLookup('operator', 21);

    const text = await registry.metrics();
    expect(text).toContain('ops_fan_lookup_total{role="cs_agent",lookup_kind="memberCode",result="found"} 1');
    expect(text).toContain('ops_fan_lookup_total{role="cs_agent",lookup_kind="memberCode",result="not-found"} 1');
    expect(text).toContain('ops_fan_unmask_total{role="cs_agent",result="recorded"} 1');
    expect(text).toContain('ops_fan_unmask_total{role="cs_agent",result="denied"} 1');
    expect(text).toContain('ops_fan_lookup_bulk_total{role="operator"} 1');
    expect(text).not.toContain('PK7-42Q9');
  });
});
