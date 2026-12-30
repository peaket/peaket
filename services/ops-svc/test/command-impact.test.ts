// 명령이 한 일을 보이는 두 자리: 명령 4·5의 효과(상세·SEV2 경보)와 명령 3·11 사후 검토 보고서의 영향 칸(ADR-0678 결정 2·3).
// 정본 값(control-tower §3·§6): 앞 5분과 뒤 10분을 견주고, 추가 검증 통과율이 10%p 넘게 떨어지거나 이의가 5건을 넘으면 SEV2, 세지 못한 칸은 0이 아니라 까닭으로 남는다.
// 지표 창고만 CommandMetrics를 구현한 가짜로 바꾼다. 실제 원천은 command-metrics.test.ts와 promtool 시험이 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { CommandMaintenanceJob, type CommandExecutor, type CommandMetrics } from '../src/modules/commands/index.js';
import { FakeAdminIdentity, reauthKit } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-31T11:00:00.000Z');
const MIN = 60_000;
type Effect = Awaited<ReturnType<CommandMetrics['effect']>>;
type Impact = Awaited<ReturnType<CommandMetrics['stopImpact']>>;
const CALM: Effect = { blockedRatio: 0.02, passRate: 0.94, objections: 0 };

class FakeMetrics implements CommandMetrics {
  before: Effect = CALM;
  after: Effect = CALM;
  impact: Impact = {};
  isDown = false;
  readonly ranges: { fromMs: number; toMs: number }[] = [];
  constructor(private readonly appliedAtMs: () => number) {}
  async effect(range: { fromMs: number; toMs: number }): Promise<Effect> {
    if (this.isDown) throw new Error('prometheus-http-503');
    this.ranges.push(range);
    return range.toMs <= this.appliedAtMs() ? this.before : this.after;
  }
  async stopImpact(range: { fromMs: number; toMs: number }): Promise<Impact> {
    if (this.isDown) throw new Error('prometheus-http-503');
    this.ranges.push(range);
    return this.impact;
  }
}

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

async function harness({ withMetrics = true } = {}) {
  const clock = fakeClock({ now: NOW });
  const identity = new FakeIdentity();
  const admin = new FakeAdminIdentity();
  const kit = reauthKit(() => clock.now());
  const alerts = new MemoryOpsAlertStore();
  let appliedAtMs = NOW;
  const metrics = new FakeMetrics(() => appliedAtMs);
  const executor: CommandExecutor = { execute: async () => ({ status: 'ACKED', ackedAtMs: (appliedAtMs = clock.now()) }), revert: async () => ({ status: 'ACKED', ackedAtMs: clock.now() }) };
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, executor, adminAccounts: { identity: admin, reauth: kit.verifier }, commandExtras: { postReviews: { alerts }, ...(withMetrics ? { metrics } : {}) } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  closing.push(() => svc.close());
  const who = identity.ops('commander');
  admin.seed({ adminAccountId: who['x-user-id']!, role: 'commander' });
  const call = async (method: 'GET' | 'POST', url: string, body?: unknown) => {
    const headers = {
      ...who,
      'x-reauth-token': kit.token({ accountId: who['x-user-id']!, sessionId: who['x-session-id']!, act: 'OPS_COMMAND' }),
      ...(method === 'POST' ? { 'content-type': 'application/json', 'idempotency-key': randomUUID() } : {}),
    };
    const r = await svc.http.inject({ method, url, headers, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) });
    expect(r.statusCode, r.payload).toBeLessThan(300);
    return JSON.parse(r.payload) as Record<string, unknown>;
  };
  const send = async (body: Record<string, unknown>) => (await call('POST', '/v1/ops/commands', { reason: '시험', ...body })).commandId as string;
  return {
    clock,
    metrics,
    send,
    block: () => send({ type: 'BLOCK_ASN_IP', params: { cidrs: ['203.0.113.0/24'], expiresAt: new Date(NOW + 60 * MIN).toISOString() } }),
    detail: (id: string) => call('GET', `/v1/ops/commands/${id}`),
    revert: (id: string) => call('POST', `/v1/ops/commands/${id}/reversions`, { reason: '풀기' }),
    postReview: (id: string) => call('GET', `/v1/ops/commands/${id}/post-review`),
    tick: () => svc.app.get(CommandMaintenanceJob, { strict: false }).tick(),
    openAlerts: () => alerts.openKeys('block-effect-people'),
    alert: async () => (await alerts.list({ resolvedSinceMs: 0, limit: 10 })).find((a) => a.kind === 'block-effect-people'),
  };
}

describe('C-T33 명령 4·5의 효과', () => {
  test('건 뒤 10분까지 앞 5분과 견준 값을 상세에 싣고, 그 뒤에는 싣지 않는다', async () => {
    const h = await harness();
    const id = await h.block();
    h.metrics.after = { blockedRatio: 0.31, passRate: 0.9, objections: 1 };
    h.clock.advance(4 * MIN);
    expect((await h.detail(id)).effect).toEqual({ appliedAt: new Date(NOW).toISOString(), measuredAt: new Date(NOW + 4 * MIN).toISOString(), before: CALM, after: h.metrics.after, isBlockingPeople: false });
    expect(h.metrics.ranges).toEqual([{ fromMs: NOW - 5 * MIN, toMs: NOW }, { fromMs: NOW, toMs: NOW + 4 * MIN }]);
    h.clock.advance(6 * MIN + 1);
    expect(await h.detail(id)).not.toHaveProperty('effect');
  });

  test.each([
    ['통과율이 꼭 10%p 떨어지면 아니다', { blockedRatio: 0.3, passRate: 0.84, objections: 0 }, false],
    ['통과율이 10%p를 넘게 떨어지면 맞다', { blockedRatio: 0.3, passRate: 0.8399, objections: 0 }, true],
    ['이의가 5건이면 아니다', { blockedRatio: 0.3, passRate: 0.94, objections: 5 }, false],
    ['이의가 6건이면 맞다', { blockedRatio: 0.3, passRate: null, objections: 6 }, true],
  ])('사람을 막고 있을 수 있는가: %s', async (_name, after, expected) => {
    const h = await harness();
    const id = await h.block();
    h.metrics.after = after;
    h.clock.advance(MIN);
    expect((await h.detail(id)).effect).toMatchObject({ isBlockingPeople: expected });
  });

  test('지표를 읽지 못하면 상세는 그대로 주고 효과만 null이다. 다른 명령에는 효과 칸이 없다', async () => {
    const h = await harness();
    const id = await h.block();
    h.metrics.isDown = true;
    h.clock.advance(MIN);
    expect(await h.detail(id)).toMatchObject({ commandId: id, state: 'ACKED', effect: null });
    const pause = await h.send({ type: 'ADMISSION_PAUSE', params: { eventId: randomUUID() } });
    h.clock.advance(MIN);
    expect(await h.detail(pause)).not.toHaveProperty('effect');
  });

  test('사람을 막고 있을 수 있으면 SEV2 경보를 한 건 열고, 명령을 풀면 경보도 풀린다', async () => {
    const h = await harness();
    const id = await h.block();
    h.clock.advance(MIN);
    await h.tick();
    expect(await h.openAlerts()).toEqual([]);
    h.metrics.after = { blockedRatio: 0.4, passRate: 0.7, objections: 8 };
    await h.tick();
    await h.tick();
    expect(await h.openAlerts()).toEqual([id]);
    expect(await h.alert()).toMatchObject({ severity: 'SEV2', reason: expect.stringContaining('차단이 사람을 막고 있을 수 있습니다') });
    // 볼 때가 지나도 명령이 걸려 있는 동안은 경보를 남긴다
    h.clock.advance(20 * MIN);
    await h.tick();
    expect(await h.openAlerts()).toEqual([id]);
    await h.revert(id);
    await h.tick();
    expect(await h.openAlerts()).toEqual([]);
  });
});

describe('C-T10 ② 사후 검토 보고서의 영향', () => {
  const STOP = { type: 'AUTOMATION_STOP', params: {} };

  test('명령 11은 정지 구간의 목표·예산·차례 전 입장·대기 오차를 싣고, 재인증 시각을 남긴다', async () => {
    const h = await harness();
    const id = await h.send(STOP);
    h.metrics.impact = {
      completedPayments: 7,
      admissionTargets: [{ eventId: 'e-1', before: 1_500, after: 1_000 }],
      errorBudget: [{ journey: 'payment_confirm', allowed: 12, usedBefore: 3, usedAfter: 9 }],
      preTurnAdmissions: 0,
      etaRatioP90: 0.3,
    };
    h.clock.advance(30 * MIN);
    const { completedPayments: _forKillSwitch, ...impact } = h.metrics.impact;
    expect(await h.postReview(id)).toMatchObject({ execution: { reauthAt: new Date(NOW).toISOString() }, unavailable: [] });
    expect((await h.postReview(id)).impact).toEqual({ stopped: true, stopDurationSec: null, ...impact });
    expect(h.metrics.ranges.at(-1)).toMatchObject({ fromMs: NOW, toMs: NOW + 30 * MIN });
  });

  test('명령 3은 끝난 결제 수를 싣고, 세는 곳이 없는 셋은 까닭으로 남는다', async () => {
    const h = await harness();
    const id = await h.send({ type: 'KILL_SWITCH', params: { scope: 'PLATFORM' } });
    h.metrics.impact = { completedPayments: 42, preTurnAdmissions: 0 };
    const r = await h.postReview(id);
    expect(r.impact).toEqual({ stopped: true, stopDurationSec: null, completedPayments: 42 });
    expect(r.unavailable).toEqual(['impact.blockedHolds', 'impact.blockedPaymentAttempts', 'impact.waitingDuringStop'].map((key) => ({ key, source: 'not-wired', reason: 'source-not-wired' })));
  });

  test.each([
    ['표본이 없으면 no-sample', {}, 'no-sample'],
    ['지표를 읽지 못하면 source-unavailable', { isDown: true }, 'source-unavailable'],
    ['정지한 지 14일이 넘어 지표가 지워졌으면 expired', { daysLater: 15 }, 'expired'],
  ])('0으로 적지 않는다: %s', async (_name, { isDown = false, daysLater = 0 }: { isDown?: boolean; daysLater?: number }, reason) => {
    const h = await harness();
    const id = await h.send(STOP);
    h.metrics.isDown = isDown;
    h.clock.advance(daysLater * 24 * 60 * MIN + MIN);
    const r = await h.postReview(id);
    expect(r.impact).toEqual({ stopped: true, stopDurationSec: null });
    expect(r.unavailable).toEqual(['admissionTargets', 'errorBudget', 'preTurnAdmissions', 'etaRatioP90'].map((key) => ({ key: `impact.${key}`, source: 'prometheus', reason })));
  });

  test('지표 원천이 없는 환경에서는 모두 원천 없음이다', async () => {
    const h = await harness({ withMetrics: false });
    const r = await h.postReview(await h.send(STOP));
    expect(new Set((r.unavailable as { reason: string }[]).map((u) => u.reason))).toEqual(new Set(['source-not-wired']));
  });
});
