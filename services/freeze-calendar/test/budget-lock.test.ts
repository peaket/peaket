// 28일 오류 예산의 승격 잠금 시험 C-T44 ④(docs/features/control-tower.md, docs/observability.md §4 POL-022 표, ADR-0078 결정 2).
import { describe, expect, it } from 'vitest';
import { MimirBudgetSource } from '../src/adapters/mimir-budget-source.js';
import { nextBudgetLock, type BudgetLock, type BudgetSource } from '../src/budget.js';
import { runCalendarOnce, type FreezeCalendar } from '../src/calendar.js';
import type { FreezeMetric } from '../src/metrics.js';

const T0 = Date.parse('2026-11-24T09:00:00Z');
const T1 = T0 + 10 * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const SCHEDULE = JSON.stringify({ revision: 1, generatedAt: '2026-11-24T08:55:00Z', onsales: [] });

async function render(o: { source: BudgetSource; previous?: BudgetLock; nowMs?: number }) {
  const written = new Map<string, string>();
  const pushed: FreezeMetric[] = [];
  await runCalendarOnce({
    source: { read: async () => ({ text: SCHEDULE }) },
    writer: { write: async (path, text) => void written.set(path, text) },
    budget: {
      source: o.source,
      previous: async () => {
        if (!o.previous) throw new Error('ENOENT');
        return { budgetLock: o.previous } as FreezeCalendar;
      },
    },
    metrics: { push: async (m) => void pushed.push(...m) },
    now: () => o.nowMs ?? T1,
  });
  const { budgetLock } = JSON.parse(written.get('deploy/calendar/freeze.json')!) as FreezeCalendar;
  return { budgetLock, metric: pushed.find((m) => m.name === 'deploy_budget_lock_active')?.value };
}
const budgets = (b: Record<string, number>): BudgetSource => ({ read: async () => b });
const down: BudgetSource = { read: async () => Promise.reject(new Error('mimir down')) };
const LOCKED: BudgetLock = { locked: true, journeys: ['hold'], since: iso(T0), checkedAt: iso(T0) };
const OPEN: BudgetLock = { locked: false, journeys: [], since: iso(T0), checkedAt: iso(T0) };

describe('C-T44 ④ 28일 오류 예산의 승격 잠금', () => {
  it('예산을 다 쓴 여정이 하나라도 있으면 잠그고, 다시 0보다 커지면 푼다', async () => {
    expect(await render({ source: budgets({ hold: 0, seat_status: 0.4 }), previous: OPEN })).toEqual({
      budgetLock: { locked: true, journeys: ['hold'], since: iso(T1), checkedAt: iso(T1) },
      metric: 1,
    });
    expect(await render({ source: budgets({ hold: 0.01, seat_status: 0.4 }), previous: LOCKED })).toEqual({
      budgetLock: { locked: false, journeys: [], since: iso(T1), checkedAt: iso(T1) },
      metric: 0,
    });
  });

  it('Mimir를 읽지 못하면 잠금 상태가 그대로다', async () => {
    expect((await render({ source: down, previous: LOCKED })).budgetLock).toEqual(LOCKED);
    expect((await render({ source: down, previous: OPEN })).budgetLock).toEqual(OPEN);
  });

  it('처음부터 읽지 못했으면 잠근다', async () => {
    expect(await render({ source: down })).toEqual({ budgetLock: { locked: true, journeys: [], since: iso(T1), checkedAt: null }, metric: 1 });
  });

  it('잠근 여정의 값이 사라진 것을 회복으로 읽지 않고, 이어지는 잠금의 시작 시각을 지킨다', () => {
    expect(nextBudgetLock(LOCKED, { seat_status: 0.9 }, T1)).toEqual({ locked: true, journeys: ['hold'], since: iso(T0), checkedAt: iso(T1) });
  });
});

describe('C-T44 ④ Mimir에서 남은 예산 읽기', () => {
  const answering = (body: unknown, status = 200) => {
    const asked: unknown[] = [];
    return { asked, source: new MimirBudgetSource({ request: async (r) => (asked.push(r), new Response(JSON.stringify(body), { status })) }) };
  };
  const samples = (rows: [string, string][]) => ({ status: 'success', data: { result: rows.map(([journey, v]) => ({ metric: { journey }, value: [1, v] })) } });

  it('raw 테넌트에서 15분 안의 값을 여정마다 읽고, 요청이 없던 여정(NaN)은 넘긴다', async () => {
    const { asked, source } = answering(samples([['hold', '-0.003'], ['seat_status', 'NaN']]));
    expect(await source.read(T0)).toEqual({ hold: -0.003 });
    expect(asked).toEqual([
      expect.objectContaining({
        path: '/api/v1/query',
        query: { query: 'min by (journey) (last_over_time(slo:error_budget_remaining:ratio28d[15m]))', time: T0 / 1000 },
        headers: { 'x-scope-orgid': 'raw' },
      }),
    ]);
  });

  it('값이 없거나 답이 틀리면 던진다', async () => {
    await expect(answering(samples([])).source.read(T0)).rejects.toThrow('15분');
    await expect(answering({}, 503).source.read(T0)).rejects.toThrow('503');
    await expect(answering({ status: 'error' }).source.read(T0)).rejects.toThrow('모양');
  });
});
