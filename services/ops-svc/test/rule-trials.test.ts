// 규칙 돌려 보기와 걸린 목록의 확인(docs/features/forensic-replay.md §2.4·§3.3·§6.5, FX-T26·FX-T28, ADR-0701).
// 계산기만 가짜다. 규칙의 계산 자체는 services/inv-forensics/test/rule-trial.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { PROBLEM_TYPE_BASE } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { RuleTrialWorker, ruleTrialEnabledFromEnv } from '../src/modules/investigations/index.js';
import { FraudCaseViews } from '../src/modules/investigations/application/fraud-case-views.js';
import { actionRequestDecision } from '../src/modules/investigations/domain/fraud-action.js';
import { acceptedChanges, compareCandidates, kstDayStartMs, RULE_TRIAL_DAILY_LIMIT, RULE_TRIAL_STALE_MS } from '../src/modules/investigations/domain/rule-trial.js';
import { CURRENT_RULES, DAY, candidate, frozenEvent, hex, NOW, SALE_ENDS, seedCase, startPostSale } from './post-sale-support.js';

const REASON = '결제 수단 기준을 올리면 가족 예매가 빠지는지 본다';
const BODY = { thresholds: { paymentStrongMinAccounts: 10 }, reason: REASON };
const [A, B, C, D, E, F] = Array.from({ length: 6 }, () => randomUUID()).sort() as [string, string, string, string, string, string];

const problemOf = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    return error;
  }
};

describe('바꿀 값과 두 계산의 차이', () => {
  test('FX-T26 ⑥ 범위 안에서 실제로 달라지는 값만 받는다', () => {
    expect(acceptedChanges(CURRENT_RULES, { syncWindowMs: 1_000, syncMinSteps: 3 })).toEqual({ syncWindowMs: 1_000 });
    expect(acceptedChanges(CURRENT_RULES, { timingPercent: 0.01 })).toEqual({ timingPercent: 0.01 });
    for (const bad of [{}, { syncWindowMs: 200 }, { syncWindowMs: 49 }, { syncWindowMs: 1_001 }, { syncMinSteps: 2.5 }, { timingPercent: 0.009 }, { weakGroupMaxAccounts: Number.NaN }]) {
      expect(acceptedChanges(CURRENT_RULES, bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  test('FX-T26 ② FX-T28 ① 빠진 묶음의 사건이 조치로 끝났으면 놓친 것으로, 정상으로 끝난 계정을 다시 걸면 다시 건 것으로 센다', () => {
    const caseOf = (accounts: string[], status: 'ACTIONED' | 'CLEARED' | 'REVERSED' | 'INVESTIGATING') => ({ caseId: `case-${status}`, status, createdAtMs: 0, members: accounts.map((accountId) => ({ accountId })) as never });
    const kept = candidate([A, B]);
    const lost = candidate([C]);
    const widened = candidate([A, B, D], { scoreBand: 'MEDIUM' });
    const fresh = candidate([E, F], { scoreBand: 'HIGH' });
    const out = compareCandidates([kept, lost], [widened, fresh], [caseOf([C], 'ACTIONED'), caseOf([D], 'CLEARED'), caseOf([randomUUID()], 'REVERSED'), caseOf([A], 'INVESTIGATING')]);
    expect(out.counts).toEqual({ baseClusterCount: 2, changedClusterCount: 2, addedCount: 2, droppedCount: 1, actionedCaseCount: 1, actionedCaseFound: 0, clearedCaseCount: 2, clearedCaseCaught: 1, unknownAddedCount: 1 });
    // 점수 범주가 높은 묶음부터 보인다
    expect(out.rows.map((r) => [r.kind, r.position, r.members.map((m) => m.accountId), r.existingCaseId])).toEqual([
      ['ADDED', 0, [E, F], null],
      ['ADDED', 1, [A, B, D], 'case-CLEARED'],
      ['DROPPED', 0, [C], 'case-ACTIONED'],
    ]);
  });

  test('FX-T26 ① 두 계산이 같으면 새로 걸린 수와 빠진 수가 0이고, 묶음이 합쳐지기만 한 것은 차이가 아니다', () => {
    const same = [candidate([A, B]), candidate([C, D])];
    expect(compareCandidates(same, same, []).counts).toMatchObject({ addedCount: 0, droppedCount: 0 });
    expect(compareCandidates(same, [candidate([A, B, C, D])], [])).toMatchObject({ counts: { addedCount: 0, droppedCount: 0 }, rows: [] });
  });

  test('FX-T26 하루는 한국 날짜로 세고, 끄는 값을 잘못 적으면 꺼진다', () => {
    expect(new Date(kstDayStartMs(Date.parse('2026-12-31T14:59:59.999Z'))).toISOString()).toBe('2026-12-30T15:00:00.000Z');
    expect(new Date(kstDayStartMs(Date.parse('2026-12-31T15:00:00.000Z'))).toISOString()).toBe('2026-12-31T15:00:00.000Z');
    expect([{}, { PEAKET_FRAUD_RULE_TRIAL: 'on' }, { PEAKET_FRAUD_RULE_TRIAL: 'off' }, { PEAKET_FRAUD_RULE_TRIAL: 'true' }].map(ruleTrialEnabledFromEnv)).toEqual([true, true, false, false]);
  });
});

describe('규칙 돌려 보기 API', () => {
  let t: Awaited<ReturnType<typeof startPostSale>>;
  let eventId = '';
  const opsEvents: unknown[] = [];
  const url = () => `/v1/ops/events/${eventId}/fraud-rule-trials`;
  const listUrl = (trialId: string) => `/v1/ops/fraud-rule-trials/${trialId}/clusters`;
  const verdictUrl = (rowId: string) => `/v1/ops/fraud-rule-trial-clusters/${rowId}/verdicts`;
  const workerOf = (busy = false) => new RuleTrialWorker({ trials: t.trials, store: t.store, schedule: t.schedule, runner: t.runner, keepReduced: true, now: () => t.clock.now(), events: { emit: (e) => void opsEvents.push(e) }, candidateRunBusy: () => busy });
  /** 접수하고 끝까지 계산한다 */
  const finishedTrial = async (who = t.investigator()) => {
    const started = await t.send('POST', url(), who, BODY);
    expect(started.status, JSON.stringify(started.body)).toBe(202);
    expect(await workerOf().tick()).toBe(true);
    return started.body.trialId as string;
  };

  beforeAll(async () => {
    t = await startPostSale();
  });
  afterAll(() => t.service.close());
  beforeEach(async () => {
    t.clock.advance(NOW - t.clock.now());
    eventId = await frozenEvent(t.store);
    t.runner.fingerprint = hex('c');
    t.runner.base = [candidate([A, B])];
    t.runner.changed = [candidate([C, D])];
  });

  test('FX-T26 ④⑤ 접수·계산·목록까지 가고, 수를 보이는 응답과 감사 기록에는 계정이 없으며 저장된 후보와 사건은 그대로다', async () => {
    const actioned = await seedCase(t.store, eventId, [A], 'ACTIONED');
    const before = structuredClone({ clusters: [...t.store.clusters], cases: [...t.store.cases] });
    const who = t.investigator();
    const trialId = await finishedTrial(who);
    expect(t.runner.calls.at(-1)).toMatchObject({ eventId, snapshotVersion: 1, ruleVersion: 'fraud-rules-v1', limitPerPerson: 4, changes: { paymentStrongMinAccounts: 10 } });
    const listed = await t.send('GET', url(), who);
    expect(listed.status).toBe(200);
    expect(listed.body.items[0]).toMatchObject({
      trialId,
      status: 'DONE',
      reason: REASON,
      changes: [{ name: 'paymentStrongMinAccounts', from: 3, to: 10 }],
      result: { baseClusterCount: 1, changedClusterCount: 1, addedCount: 1, droppedCount: 1, actionedCaseCount: 1, actionedCaseFound: 0, unknownAddedCount: 1, verdicts: { fraud: 0, normal: 0, unknown: 0 } },
      listAvailable: true,
    });
    expect(listed.body.rules).toMatchObject({ ruleVersion: 'fraud-rules-v1', startable: 'READY', remainingToday: RULE_TRIAL_DAILY_LIMIT - 1 });
    expect(listed.body.rules.thresholds).toContainEqual({ name: 'syncWindowMs', current: 200, min: 50, max: 1_000, integer: true });
    const audits = t.audit.entries.filter((r: any) => r.recordId === trialId);
    expect(audits.map((r: any) => r.recordType)).toEqual(['FRAUD_RULE_TRIAL_STARTED', 'FRAUD_RULE_TRIAL_FINISHED']);
    expect(opsEvents.at(-1)).toMatchObject({ opsEvent: 'FRAUD_RULE_TRIAL', eventId, result: 'DONE', clusterCount: 1, changedClusterCount: 1 });
    const text = JSON.stringify([listed.body, audits, opsEvents]);
    for (const secret of [A, B, C, D, actioned.caseId, actioned.clusterId]) expect(text).not.toContain(secret);
    expect({ clusters: [...t.store.clusters], cases: [...t.store.cases] }).toEqual(before);
  });

  test('FX-T28 ①② 걸린 목록에는 계정과 까닭만 있고, 확인 결과는 시험의 수에만 더해진다', async () => {
    const who = t.investigator();
    const trialId = await finishedTrial(who);
    const before = structuredClone({ clusters: [...t.store.clusters], cases: [...t.store.cases] });
    const list = await t.send('GET', listUrl(trialId), who);
    expect(list.status).toBe(200);
    expect(list.body.items.map((r: any) => [r.kind, r.members.map((m: any) => m.accountId), r.signals, r.sharedAttributes, r.verdict])).toEqual([
      ['ADDED', [C, D], ['LINK_GRAPH'], ['PAYMENT_METHOD'], null],
      ['DROPPED', [A, B], ['LINK_GRAPH'], ['PAYMENT_METHOD'], null],
    ]);
    expect(t.access.records.at(-1)).toMatchObject({ action: 'FRAUD_RULE_TRIAL_CLUSTERS', eventId, rows: 2, accounts: 4, outcome: 'ALLOWED' });
    const [added, dropped] = list.body.items as { rowId: string }[];
    const pick = (rowId: string, verdict: string) => t.send('POST', verdictUrl(rowId), who, { verdict });
    expect((await pick(added!.rowId, 'FRAUD')).body.verdict).toBe('FRAUD');
    // 고쳐 고르면 앞의 수는 빠진다
    await pick(added!.rowId, 'NORMAL');
    await pick(dropped!.rowId, 'UNKNOWN');
    expect((await t.send('GET', url(), who)).body.items[0].result.verdicts).toEqual({ fraud: 0, normal: 1, unknown: 1 });
    expect((await pick(added!.rowId, 'BAN')).status).toBe(400);
    expect((await pick(randomUUID(), 'FRAUD')).status).toBe(404);
    expect({ clusters: [...t.store.clusters], cases: [...t.store.cases] }).toEqual(before);
    expect(t.sentLocks).toEqual([]);
  });

  test('FX-T28 ③ [사건 만들기]로 만든 사건에 시험 번호가 남고, 소명 없이 조치를 요청하면 409이며, 같은 줄로 두 번 만들 수 없다', async () => {
    const who = t.investigator();
    const trialId = await finishedTrial(who);
    const { rowId } = (await t.send('GET', listUrl(trialId), who)).body.items[0];
    const made = await t.send('POST', '/v1/ops/fraud-cases', who, { ruleTrialClusterId: rowId, reasonCategory: 'LIMIT_EVASION' });
    expect([made.status, made.body.ruleTrialId, made.body.accountCount]).toEqual([201, trialId, 2]);
    const opened = await t.send('GET', `/v1/ops/fraud-cases/${made.body.caseId}`, who);
    expect(opened.body).toMatchObject({ ruleTrialId: trialId, reasonCategory: 'LIMIT_EVASION' });
    expect((await t.send('POST', '/v1/ops/fraud-cases', who, { ruleTrialClusterId: rowId })).body.type).toBe(`${PROBLEM_TYPE_BASE}fraud-case-exists`);
    expect((await t.send('GET', listUrl(trialId), who)).body.items[0].caseId).toBe(made.body.caseId);
    // 아직 채택하지 않은 규칙의 묶음은 정식 후보 목록에 나오지 않는다
    const candidates = await t.send('GET', `/v1/ops/fraud-clusters?eventId=${eventId}`, who);
    expect(candidates.body.items).toEqual([]);
    const stored = (await t.store.getCase(made.body.caseId))!;
    // 규칙에 걸렸다는 것만으로는 조치할 수 없다. 소명을 거쳐야 한다
    expect(problemOf(() => actionRequestDecision({ case: stored, action: 'RESTRICT', accountIds: [C], nowMs: t.clock.now(), tickets: [], openApproval: false, priorActionDone: false }))).toMatchObject({ status: 409, type: 'fraud-case-state' });
    const approval = { approvalId: randomUUID(), caseId: stored.caseId, eventId, action: 'RESTRICT', accountIds: [C], targets: [], reason: '', requestedBy: randomUUID(), dueAtMs: NOW, status: 'PENDING_APPROVAL', approvals: [], closeReason: null } as unknown as Parameters<FraudCaseViews['approvalView']>[0];
    const summary = await new FraudCaseViews({ store: t.store, now: () => t.clock.now() }).approvalView(approval, stored);
    expect(summary.fraudCaseSummary).toMatchObject({ ruleTrialId: trialId, accountCount: 2 });
  });

  test('FX-T28 후보 묶음과 걸린 줄을 함께 보내거나 둘 다 빼면 400, 빠진 묶음으로는 만들 수 없다', async () => {
    const who = t.investigator();
    const trialId = await finishedTrial(who);
    const { rowId } = (await t.send('GET', listUrl(trialId), who)).body.items[1];
    for (const body of [{}, { clusterId: randomUUID(), ruleTrialClusterId: rowId }]) expect((await t.send('POST', '/v1/ops/fraud-cases', who, body)).status).toBe(400);
    expect((await t.send('POST', '/v1/ops/fraud-cases', who, { ruleTrialClusterId: rowId })).status).toBe(404);
  });

  test('FX-T26 ⑥ 범위 밖은 422, 후보 계산 전은 409, 도는 중이면 409, 하루 10번을 넘으면 429다', async () => {
    const who = t.investigator();
    const typeOf = async (body: unknown = BODY) => {
      const r = await t.send('POST', url(), who, body);
      return [r.status, r.body.type?.replace(PROBLEM_TYPE_BASE, '') ?? r.body.status];
    };
    expect(await typeOf({ ...BODY, thresholds: { syncWindowMs: 1_001 } })).toEqual([422, 'fraud-rule-trial-invalid']);
    expect(await typeOf()).toEqual([202, 'RUNNING']);
    expect(await typeOf()).toEqual([409, 'fraud-rule-trial-in-progress']);
    expect((await t.send('GET', url(), who)).body.rules.startable).toBe('IN_PROGRESS');
    await workerOf().tick();
    for (let n = 1; n < RULE_TRIAL_DAILY_LIMIT; n += 1) await finishedTrial(who);
    expect(await typeOf()).toEqual([429, 'fraud-rule-trial-rate-limited']);
    eventId = await frozenEvent(t.store, { runDone: false });
    const other = t.investigator();
    expect((await t.send('POST', url(), other, BODY)).body.type).toBe(`${PROBLEM_TYPE_BASE}fraud-run-not-done`);
  });

  test('FX-T26 ⑧ 지금 규칙의 결과가 저장된 지문과 다르면 까닭을 남기고 실패하며 걸린 목록을 만들지 않는다', async () => {
    const who = t.investigator();
    t.runner.fingerprint = hex('e');
    const trialId = await finishedTrial(who);
    const [item] = (await t.send('GET', url(), who)).body.items;
    expect(item).toMatchObject({ trialId, status: 'FAILED', failureReason: 'BASE_MISMATCH', result: null, listAvailable: false });
    expect(await t.trials.clusters(trialId)).toEqual([]);
  });

  test('FX-T26 정식 후보 계산이 도는 동안은 시작하지 않고, 도는 도중에 죽은 시험은 실패로 닫아 다음 시험을 막지 않는다', async () => {
    const who = t.investigator();
    const { trialId } = (await t.send('POST', url(), who, BODY)).body;
    expect(await workerOf(true).tick()).toBe(false);
    expect(await t.trials.claim(t.clock.now())).toMatchObject({ trialId });
    expect(await workerOf().tick()).toBe(false);
    t.clock.advance(RULE_TRIAL_STALE_MS);
    await workerOf().tick();
    expect(await t.trials.get(trialId)).toMatchObject({ status: 'FAILED', failureReason: 'TIMEOUT' });
  });

  test('[ASVS v5.0.0-8.2.1] FX-T26 ⑦ FX-T28 ④ 지정이 없으면 모두 403, 없는 시험 번호와 줄 번호는 404다', async () => {
    const who = t.investigator();
    const trialId = await finishedTrial(who);
    const { rowId } = (await t.send('GET', listUrl(trialId), who)).body.items[0];
    const outsider = t.investigator('commander', []);
    const calls = (by: Record<string, string>, ids = { trialId, rowId }) => [t.send('GET', listUrl(ids.trialId), by), t.send('POST', verdictUrl(ids.rowId), by, { verdict: 'FRAUD' })];
    for (const r of await Promise.all([t.send('GET', url(), outsider), t.send('POST', url(), outsider, BODY), ...calls(outsider)])) expect([r.status, r.body.type]).toEqual([403, `${PROBLEM_TYPE_BASE}investigator-required`]);
    expect((await t.send('POST', '/v1/ops/fraud-cases', outsider, { ruleTrialClusterId: rowId })).status).toBe(403);
    for (const r of await Promise.all(calls(who, { trialId: randomUUID(), rowId: randomUUID() }))) expect(r.status).toBe(404);
  });

  test('FX-T28 ⑤ FX-T26 ⑥ 90일이 지나면 목록은 410이고 수는 남으며, 원천이 만료되면 새로 돌릴 수 없어도 지난 결과는 읽는다', async () => {
    const who = t.investigator();
    const trialId = await finishedTrial(who);
    const { rowId } = (await t.send('GET', listUrl(trialId), who)).body.items[0];
    t.clock.advance(90 * DAY);
    for (const r of [await t.send('GET', listUrl(trialId), who), await t.send('POST', verdictUrl(rowId), who, { verdict: 'FRAUD' }), await t.send('POST', '/v1/ops/fraud-cases', who, { ruleTrialClusterId: rowId })]) {
      expect([r.status, r.body.type]).toEqual([410, `${PROBLEM_TYPE_BASE}fraud-rule-trial-list-expired`]);
    }
    t.clock.advance(SALE_ENDS + 366 * DAY - t.clock.now());
    expect((await t.send('POST', url(), who, BODY)).body.type).toBe(`${PROBLEM_TYPE_BASE}investigation-source-expired`);
    const listed = await t.send('GET', url(), who);
    expect(listed.body.items[0]).toMatchObject({ trialId, listAvailable: false, result: { addedCount: 1 } });
    expect(listed.body.rules.startable).toBe('SOURCE_EXPIRED');
  });

  test('FX-T26 결정 기록은 그 회차의 끝난 시험만 계기로 받고, 응답에 리포트 단계를 지어내지 않는다', async () => {
    const commander = t.investigator('commander');
    const trialId = await finishedTrial(commander);
    const base = { eventId, kind: 'BOT_POLICY', summary: '가족 예매가 빠진다', decision: '다음 회차부터 10으로 올린다', evidenceStrength: 'WEAK', expectedEffect: { metric: '정상으로 끝난 사건 수', target: '절반' } };
    const made = await t.send('POST', '/v1/ops/decisions', commander, { ...base, fraudRuleTrialId: trialId });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ fraudRuleTrialId: trialId, triggerRule: 'fraud-rule-trial', kind: 'BOT_POLICY' });
    expect(made.body).not.toHaveProperty('triggerStage');
    for (const [body, status] of [
      [{ ...base, fraudRuleTrialId: randomUUID() }, 422],
      [{ ...base, eventId: randomUUID(), fraudRuleTrialId: trialId }, 422],
      [{ ...base, kind: 'PRODUCT', fraudRuleTrialId: trialId }, 400],
      [{ ...base, fraudRuleTrialId: trialId, triggerRule: 'x', triggerStage: 'R1' }, 400],
    ] as const) expect((await t.send('POST', '/v1/ops/decisions', commander, body)).status, JSON.stringify(body)).toBe(status);
  });
});

test('FX-T26 ⑥ 꺼진 환경은 지정된 조사관에게 403 fraud-rule-trial-disabled, 지정이 없으면 그보다 먼저 investigator-required다', async () => {
  const t = await startPostSale({ enabled: false });
  try {
    const eventId = await frozenEvent(t.store);
    const url = `/v1/ops/events/${eventId}/fraud-rule-trials`;
    for (const r of [await t.send('GET', url, t.investigator()), await t.send('POST', url, t.investigator(), BODY)]) expect([r.status, r.body.type]).toEqual([403, `${PROBLEM_TYPE_BASE}fraud-rule-trial-disabled`]);
    expect((await t.send('GET', url, t.investigator('cs_lead', []))).body.type).toBe(`${PROBLEM_TYPE_BASE}investigator-required`);
  } finally {
    await t.service.close();
  }
});
