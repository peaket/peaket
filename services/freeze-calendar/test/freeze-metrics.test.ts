// 변경 동결 지표(docs/devops.md §8.2 '지표', C-T25 ①, ADR-0677 결정 1). 관제 T-30분 점검의 '동결 창 적용'과 '진행 중 배포 0건'이 읽는 값이다.
import { describe, expect, it } from 'vitest';
import { parseSchedule, renderCalendar, runCalendarOnce } from '../src/calendar.js';
import { runGuardOnce, type RolloutView } from '../src/guard.js';
import { PushgatewayMetrics } from '../src/adapters/pushgateway.js';
import type { FreezeMetric, FreezeMetrics } from '../src/metrics.js';

const schedule = (scale: 'large' | 'small') =>
  JSON.stringify({ revision: 1, generatedAt: '2026-11-24T10:25:00Z', onsales: [{ eventId: '0192f3a4-1111-7abc-8def-0123456789ab', opensAt: '2026-11-24T20:00:00+09:00', scale }] });
const T30 = Date.parse('2026-11-24T10:30:00Z');
const rollout = (workload: string, phase: RolloutView['phase']): RolloutView => ({ name: `${workload}-canary`, namespace: 'purchase', workload, phase });

class Recorded implements FreezeMetrics {
  readonly pushed: FreezeMetric[] = [];
  async push(metrics: readonly FreezeMetric[]): Promise<void> {
    this.pushed.push(...metrics);
  }
  value(name: string, scope?: string): number | undefined {
    return this.pushed.find((m) => m.name === name && m.scope === scope)?.value;
  }
}

async function guardAt(nowMs: number, scale: 'large' | 'small', rollouts: RolloutView[], metrics: FreezeMetrics) {
  return runGuardOnce({
    now: () => nowMs,
    calendar: { read: async () => renderCalendar(parseSchedule(schedule(scale)), nowMs).calendar },
    rollouts: { list: async () => rollouts },
    aborter: { abort: async () => {} },
    metrics,
  });
}

describe('C-T25 ① 변경 동결 지표', () => {
  it('달력을 그리면 오픈 30분 전에 대형 창은 1, 핫패스 창은 0으로 낸다', async () => {
    const metrics = new Recorded();
    await runCalendarOnce({ source: { read: async () => ({ text: schedule('large') }) }, writer: { write: async () => {} }, metrics, now: () => T30 });
    expect(metrics.value('freeze_window_active', 'all')).toBe(1);
    expect(metrics.value('freeze_window_active', 'hotpath')).toBe(0);
    expect(metrics.value('freeze_calendar_last_render_timestamp')).toBe(T30 / 1000);
  });

  it('소형은 자동 중단 전인 오픈 30분 전에도 핫패스의 진행 중 배포를 센다', async () => {
    const metrics = new Recorded();
    const run = await guardAt(T30, 'small', [rollout('queue-svc', 'Progressing'), rollout('ticket-svc', 'Progressing')], metrics);
    expect(run).toEqual({ result: 'no-window', aborted: [] });
    expect(metrics.value('freeze_rollouts_in_progress')).toBe(1);
    expect(metrics.value('freeze_guard_last_check_timestamp_seconds')).toBe(T30 / 1000);
  });

  it('자동 중단한 배포는 진행 중에서 뺀다', async () => {
    const metrics = new Recorded();
    await guardAt(T30, 'large', [rollout('purchase-svc', 'Progressing'), rollout('ticket-svc', 'Healthy')], metrics);
    expect(metrics.value('freeze_rollouts_in_progress')).toBe(0);
  });

  it('지표를 내지 못해도 중단 결과는 그대로다', async () => {
    const run = await guardAt(T30, 'large', [rollout('purchase-svc', 'Progressing')], { push: async () => Promise.reject(new Error('pushgateway down')) });
    expect(run).toEqual({ result: 'aborted', aborted: ['purchase-svc-canary'] });
  });

  it('작업마다 제 묶음을 갈아 끼우고, 2xx가 아니면 던진다', async () => {
    const sent: unknown[] = [];
    let status = 200;
    const gateway = new PushgatewayMetrics({ request: async ({ method, path, params, body }) => (sent.push({ method, path, params, body }), new Response(null, { status })) }, 'freeze-guard');
    await gateway.push([{ name: 'freeze_window_active', scope: 'all', value: 1 }, { name: 'freeze_rollouts_in_progress', value: 0 }]);
    expect(sent).toEqual([{ method: 'PUT', path: '/metrics/job/{job}', params: { job: 'freeze-guard' }, body: 'freeze_window_active{scope="all"} 1\nfreeze_rollouts_in_progress 0\n' }]);
    status = 400;
    await expect(gateway.push([])).rejects.toThrow('400');
  });
});
