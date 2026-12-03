// OPS-275 ⑰ 접속기록 점검 지표(docs/observability.md §5 '접속기록 점검 신호', ADR-0405 결정 5).
// 원천은 지표 포트(AccessReviewSignalSource)의 고정 스냅샷이다. DB 집계 질의 자체는 test-int/access-review.int.test.ts가 실제 PostgreSQL로 본다.
import { PlatformMetrics, validateMetricRegistry } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { PromAccessReviewSignals, type AccessReviewSignalSnapshot } from '../src/modules/access-review/index.js';

const SNAPSHOT: AccessReviewSignalSnapshot = {
  overdue: true,
  findings: [
    { rule: 'OFF_HOURS', total: 4, open: 3 },
    { rule: 'REPEAT_DOWNLOAD', total: 2, open: 0 },
  ],
  runs: { SUCCESS: 30, FAILURE: 2, SKIPPED: 1 },
  lastSuccessAtMs: Date.parse('2026-12-03T16:00:05.900Z'),
  purge: { runs: { SUCCESS: 5, FAILURE: 1 }, purged: 42, lastSuccessAtMs: Date.parse('2026-12-03T16:00:05.900Z') },
};

describe('OPS-275 ⑰ 접속기록 점검 지표', () => {
  test('OPS-275 ⑰ 정본 지표 셋과 실행 지표 둘, 파기 지표 셋을 DB 스냅샷 값으로 내고, 라벨은 규칙·결과뿐이다', async () => {
    const registry = new PlatformMetrics('ops-svc').registry;
    let reads = 0;
    new PromAccessReviewSignals({ snapshot: async () => (reads++, SNAPSHOT) }, { now: () => 0 }).register(registry);
    expect(validateMetricRegistry(registry)).toEqual([]);

    const text = await registry.metrics();
    expect(text).toContain('access_review_overdue 1');
    expect(text).toContain('access_finding_open{rule="OFF_HOURS"} 3');
    expect(text).toContain('access_finding_total{rule="OFF_HOURS"} 4');
    expect(text).toContain('access_finding_open{rule="REPEAT_DOWNLOAD"} 0');
    expect(text).toContain('access_finding_total{rule="REPEAT_DOWNLOAD"} 2');
    // 스냅샷에 없는 규칙도 0으로 낸다(경보가 '없음'과 '0'을 헷갈리지 않게)
    expect(text).toContain('access_finding_total{rule="OUTSIDE_IP"} 0');
    expect(text).toContain('access_review_sweep_runs_total{result="success"} 30');
    expect(text).toContain('access_review_sweep_runs_total{result="failure"} 2');
    expect(text).toContain('access_review_sweep_runs_total{result="skipped"} 1');
    expect(text).toContain('access_review_sweep_last_success_timestamp_seconds 1796313605');
    // 보존 끝 파기(0056) 지표 셋
    expect(text).toContain('admin_data_access_purge_runs_total{result="success"} 5');
    expect(text).toContain('admin_data_access_purge_runs_total{result="failure"} 1');
    expect(text).toContain('admin_data_access_purged_total 42');
    expect(text).toContain('admin_data_access_purge_last_success_timestamp_seconds 1796313605');
    // 한 번 긁는 동안 여러 지표가 DB를 한 번만 읽는다
    expect(reads).toBe(1);
  });

  test('OPS-275 ⑰ 성공 기록이 없으면 마지막 성공 시각은 0이고, 읽기 실패는 직전 값을 두고 경고만 낸다', async () => {
    const registry = new PlatformMetrics('ops-svc').registry;
    let now = 0;
    let fail = false;
    const errors: unknown[] = [];
    new PromAccessReviewSignals(
      {
        snapshot: async () => {
          if (fail) throw new Error('DB 끊김');
          return { overdue: false, findings: [], runs: { SUCCESS: 0, FAILURE: 0, SKIPPED: 3 }, lastSuccessAtMs: null };
        },
      },
      { now: () => now, onError: (e) => errors.push(e) },
    ).register(registry);
    const first = await registry.metrics();
    expect(first).toContain('access_review_sweep_last_success_timestamp_seconds 0');
    expect(first).toContain('access_review_overdue 0');

    fail = true;
    now = 60_000;
    const second = await registry.metrics();
    expect(second).toContain('access_review_sweep_runs_total{result="skipped"} 3');
    expect(errors).toHaveLength(1);
  });
});
