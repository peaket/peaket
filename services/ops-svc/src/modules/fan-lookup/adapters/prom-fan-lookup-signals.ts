// 팬 조회 지표(FR-064 대량 조회 점검). registers: []로 만들고 register(registry)로 서비스 레지스트리에 붙인다.
// - ops_fan_lookup_total{role,lookup_kind,result}: 찾기 결과(found·not-found·denied·limited·unavailable)
// - ops_fan_unmask_total{role,result}: 가림 열람 결과(recorded·denied·retention-ended·failed)
// - ops_fan_lookup_bulk_total{role}: 5분 창에서 대량 조회 기준을 넘은 횟수
import { Counter, type Registry } from '@peaket/platform';
import type { FanLookupKey, FanSearchKey } from '../domain/fan-lookup.js';
import type { FanLookupSignals } from '../domain/ports.js';

export class PromFanLookupSignals implements FanLookupSignals {
  readonly #lookup = new Counter({ name: 'ops_fan_lookup_total', help: '팬 찾기 결과(FR-064 대량 조회 점검)', labelNames: ['role', 'lookup_kind', 'result'], registers: [] });
  readonly #unmask = new Counter({ name: 'ops_fan_unmask_total', help: '가린 값 열람 결과(사유 필수, 접속기록)', labelNames: ['role', 'result'], registers: [] });
  readonly #bulk = new Counter({ name: 'ops_fan_lookup_bulk_total', help: '짧은 시간에 팬 찾기가 많았던 횟수(대량 조회 점검 경고)', labelNames: ['role'], registers: [] });

  lookup(role: string, kind: FanLookupKey | FanSearchKey, result: 'found' | 'not-found' | 'denied' | 'limited' | 'unavailable'): void {
    this.#lookup.inc({ role, lookup_kind: kind, result });
  }

  unmask(role: string, result: 'recorded' | 'denied' | 'retention-ended' | 'failed'): void {
    this.#unmask.inc({ role, result });
  }

  bulkLookup(role: string, _count: number): void {
    this.#bulk.inc({ role });
  }

  register(registry: Registry): this {
    registry.registerMetric(this.#lookup);
    registry.registerMetric(this.#unmask);
    registry.registerMetric(this.#bulk);
    return this;
  }
}
