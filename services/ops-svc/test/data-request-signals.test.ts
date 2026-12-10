// 자료 추출 지표 단위 시험(C-T78 ② ⓔ, docs/features/control-tower.md §16 '자료 추출' 줄, docs/observability.md §5,
// 계획 docs/review/plans/F-03-8-ops-retry.md §3.3·§4·§5, 감독 결정 R-3: 제안 지표 셋 + ops_data_request_approved_due_in_seconds, result에 storage-error,
// 머문 시간은 승인 결정 시각부터).
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - 원천은 진짜 메모리 저장소(MemoryComplianceRecords.approvedExtractionBacklog)이고, 그 안의 건은 진짜 DataRequests 흐름(접수 → 추출 요청 → 승인)으로 만든다.
//   가짜는 시계·재인증·추출기(배선 없음 = undefined, 뽑지 못해 APPROVED에 남는 건)뿐이다. Drizzle 질의는 통합 시험 몫이다.
// - 등록 방법은 PromAccessReviewSignals와 같다(registers: [], register(registry), 시계 now 주입, 읽기 실패는 onError).
import { PlatformMetrics, validateMetricRegistry } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryComplianceRecords, PromDataRequestSignals, type AuthorityExtractor } from '../src/modules/compliance/index.js';
import { approvedRequest, CLAIM_WINDOW_MS, HOUR, MINUTE, NOW, pod, SECOND, stage, T1 } from './data-request-retry-support.js';

const RESULTS = ['ok', 'source-error', 'out-of-scope', 'over-limit', 'storage-error'] as const;
const unwired: AuthorityExtractor = { extract: async () => undefined };

/** 이름표 없는 시계열 하나의 값(없으면 undefined) */
const valueOf = (text: string, name: string): number | undefined => {
  const m = new RegExp(`^${name} (\\S+)$`, 'm').exec(text);
  return m ? Number(m[1]) : undefined;
};
const near = (actual: number | undefined, want: number) => ({ near: actual !== undefined && Math.abs(actual - want) <= 1, actual });

describe('C-T78 ② ⓔ 자료 추출 지표', () => {
  test('C-T78 ② ⓔ 긁기 글에 게이지 셋과 계수기 값 다섯(0 포함)이 있고, 승인 90분 전·기한 5시간 뒤인 APPROVED 하나면 waiting 1·oldest 5400·due_in 18000이다', async () => {
    // 승인 시각 = NOW − 90분, 기한 = NOW + 5시간
    const s = stage({ now: NOW - 90 * MINUTE });
    const a = pod(s, { extractor: unwired });
    const id = await approvedRequest(a, s, { dueInMs: 5 * HOUR + 90 * MINUTE });
    expect((await s.records.findDataRequest(id))!.status).toBe('APPROVED');
    s.clock.advance(90 * MINUTE);

    const registry = new PlatformMetrics('ops-svc').registry;
    const errors: unknown[] = [];
    const signals = new PromDataRequestSignals(s.records, { now: () => s.clock.now(), onError: (e) => errors.push(e) }).register(registry);
    expect(validateMetricRegistry(registry)).toEqual([]);

    const first = await registry.metrics();
    for (const result of RESULTS) expect({ result, line: first.includes(`ops_data_request_extract_total{result="${result}"} 0`) }).toEqual({ result, line: true });
    expect(valueOf(first, 'ops_data_request_approved_waiting')).toBe(1);
    expect(near(valueOf(first, 'ops_data_request_approved_oldest_seconds'), 5400)).toMatchObject({ near: true });
    expect(near(valueOf(first, 'ops_data_request_approved_due_in_seconds'), 18000)).toMatchObject({ near: true });
    expect(errors).toEqual([]);

    // 계수기: 결과별로 센다
    signals.extracted('ok');
    signals.extracted('ok');
    signals.extracted('storage-error');
    const second = await registry.metrics();
    expect(second).toContain('ops_data_request_extract_total{result="ok"} 2');
    expect(second).toContain('ops_data_request_extract_total{result="storage-error"} 1');
    expect(second).toContain('ops_data_request_extract_total{result="source-error"} 0');

    // 이름표에 요청 ID·대상자 값이 없다
    expect(second).not.toContain(id);
    expect(second).not.toContain(T1);
  });

  test('C-T78 ② ⓔ 다시 뽑기의 선점이 updatedAt을 바꿔도 oldest는 승인 결정 시각부터 잰 값 그대로다(R7)', async () => {
    const s = stage({ now: NOW - 90 * MINUTE });
    const a = pod(s, { extractor: unwired });
    const id = await approvedRequest(a, s, { dueInMs: 5 * HOUR + 90 * MINUTE });
    s.clock.advance(90 * MINUTE);
    // 선점 창이 지났으니 다시 뽑기가 이 건을 선점한다(뽑지는 못해 APPROVED에 남는다)
    expect(await a.dataRequests.retryExtractions()).toEqual({ picked: 1, extracted: 0, failed: 1 });
    const after = (await s.records.findDataRequest(id))!;
    expect({ status: after.status, updatedAtMs: after.updatedAtMs }).toEqual({ status: 'APPROVED', updatedAtMs: NOW });

    const registry = new PlatformMetrics('ops-svc').registry;
    new PromDataRequestSignals(s.records, { now: () => s.clock.now() }).register(registry);
    const text = await registry.metrics();
    expect(near(valueOf(text, 'ops_data_request_approved_oldest_seconds'), 5400)).toMatchObject({ near: true });
    expect(near(valueOf(text, 'ops_data_request_approved_due_in_seconds'), 18000)).toMatchObject({ near: true });
    expect(CLAIM_WINDOW_MS).toBeLessThan(90 * MINUTE);
  });

  test('C-T78 ② ⓔ APPROVED가 없으면 waiting 0·oldest 0이고 due_in 시계열은 없다(양성 짝: 하나 생기면 나타난다)', async () => {
    const s = stage();
    const registry = new PlatformMetrics('ops-svc').registry;
    new PromDataRequestSignals(s.records, { now: () => s.clock.now() }).register(registry);
    const empty = await registry.metrics();
    expect(valueOf(empty, 'ops_data_request_approved_waiting')).toBe(0);
    expect(valueOf(empty, 'ops_data_request_approved_oldest_seconds')).toBe(0);
    expect(empty).not.toMatch(/^ops_data_request_approved_due_in_seconds(\{[^}]*\})? /m);

    const a = pod(s, { extractor: unwired });
    await approvedRequest(a, s, { dueInMs: 10 * HOUR });
    s.clock.advance(10 * SECOND);
    const one = await registry.metrics();
    expect(valueOf(one, 'ops_data_request_approved_waiting')).toBe(1);
    expect(near(valueOf(one, 'ops_data_request_approved_due_in_seconds'), 10 * 3600 - 10)).toMatchObject({ near: true });
  });

  test('C-T78 ② ⓔ 저장소 읽기가 던지면 긁기는 성공하고 onError가 한 번 불리며 계수기는 그대로 나온다', async () => {
    class FailingRecords extends MemoryComplianceRecords {
      override async approvedExtractionBacklog(): Promise<never> {
        throw new Error('CANARY-DB-DOWN');
      }
    }
    const registry = new PlatformMetrics('ops-svc').registry;
    const errors: unknown[] = [];
    new PromDataRequestSignals(new FailingRecords(), { now: () => NOW, onError: (e) => errors.push(e) }).register(registry);
    const text = await registry.metrics();
    expect(text).toContain('ops_data_request_extract_total{result="ok"} 0');
    expect(errors).toHaveLength(1);
  });
});
