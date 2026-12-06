// F-04-21 결정 기록 도메인 시험(계획 docs/review/plans/F-04-21-decisions.md §3.2·§4·§5.1).
// 정본: docs/features/analytics.md §8.2·§10.3(542행)·§16, docs/data.md decision_record,
// docs/api/openapi.yaml DecisionRecord·DecisionRecordInput, docs/security/asvs/analytics.md.
// 기준 트리에는 decisions 모듈이 없으므로 동적 import가 undefined가 되어 단언으로 실패한다.
// 파일이 있는데 안쪽 import가 깨지면 그 오류를 그대로 다시 던진다.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';

const MODULE_PATH = '../src/modules/decisions/index.js';
const MODULE_FILE = fileURLToPath(new URL(MODULE_PATH, import.meta.url));
const MODULE_TS_FILE = fileURLToPath(new URL('../src/modules/decisions/index.ts', import.meta.url));

type DecisionModule = {
  readonly DECISION_STAGES: readonly string[];
  createDecision(input: Record<string, any>, q: { id: string; actorId: string; nowMs: number }): Record<string, any>;
  patchedDecision(record: Record<string, any>, patch: Record<string, any>, nowMs: number): Record<string, any>;
  decisionChecksOf(decisions: readonly Record<string, any>[], report: { stage: string; metrics: readonly { name: string; value?: number }[] }): Record<string, any>[];
  withDecisionIds(ruleChecks: readonly { rule: string; decisionId?: string }[], idsByRule: ReadonlyMap<string, string>): { rule: string; decisionId?: string }[];
  triggerProblemOf(verdict: string | undefined): (Error & { readonly type: string; readonly status: number }) | null;
  MemoryDecisionTriggerSource: new (seeds?: ReadonlyMap<string, string>, o?: { fail?: boolean }) => {
    verdictOf(i: { eventId: string; stage: string; rule: string }): Promise<string | undefined>;
  };
  DecisionProblem: new (type: string, status: number, title: string, retryAfterSeconds?: number) => Error & { readonly type: string; readonly status: number };
};

let decisions: DecisionModule | undefined;

beforeAll(async () => {
  if (!existsSync(MODULE_FILE) && !existsSync(MODULE_TS_FILE)) return;
  decisions = (await import(/* @vite-ignore */ new URL(MODULE_PATH, import.meta.url).href)) as DecisionModule;
});

const api = (): DecisionModule => {
  expect(decisions, `${MODULE_PATH}가 아직 없다(decisions 모듈이 아직 없다)`).toBeDefined();
  return decisions!;
};

const EVENT = '0194f042-0000-7000-8000-000000000101';
const DECISION = '0194f042-0000-7000-8000-000000000111';
const ACTOR = '0194f042-0000-7000-8000-000000000121';
const NOW = Date.parse('2026-12-06T01:30:00+09:00');

const INPUT = {
  eventId: EVENT,
  triggerRule: 'HOLD_LOSS_RATE',
  triggerStage: 'R1',
  kind: 'PRODUCT',
  summary: 'VIP 등급 좌석 경합 패배율이 기준선을 넘었다',
  decision: '다음 같은 규모 회차부터 자동 배정을 켠다',
  evidenceStrength: 'STRONG',
  expectedEffect: { metric: 'first_hold_success_rate', target: '93% 이상', checkAfterEvents: 2 },
  revertCondition: '두 회차 연속 첫 홀드 성공률이 93% 미만이면 되돌린다',
  ref: 'ADR-0042',
} as const;

const newOf = (over: Record<string, unknown> = {}): Record<string, any> => ({ ...INPUT, ...over });

const createOf = (over: Record<string, unknown> = {}, q: { id?: string; actorId?: string; nowMs?: number } = {}): Record<string, any> => {
  const m = api();
  return m.createDecision(newOf(over), { id: q.id ?? DECISION, actorId: q.actorId ?? ACTOR, nowMs: q.nowMs ?? NOW });
};

/** 상태·확인 결과를 직접 넣은 응답 모양. 순수 함수가 읽는 칸만 채운다 */
const recordOf = (over: Record<string, unknown> = {}): Record<string, any> => ({
  decisionId: DECISION,
  eventId: EVENT,
  triggerRule: 'HOLD_LOSS_RATE',
  triggerStage: 'R0',
  kind: 'PRODUCT',
  summary: '요약',
  decision: '결정',
  evidenceStrength: 'STRONG',
  expectedEffect: { metric: 'first_hold_success_rate', target: '93% 이상', checkAfterEvents: 2 },
  revertCondition: '되돌릴 조건',
  partnerResponse: 'NONE',
  status: 'AWAITING_CHECK',
  decidedBy: ACTOR,
  decidedAtMs: NOW,
  version: 1,
  ...over,
});

function thrownBy(fn: () => unknown): Record<string, any> {
  try {
    fn();
  } catch (e) {
    return e as Record<string, any>;
  }
  throw new Error('오류를 던지지 않았다');
}

const problemOf = (fn: () => unknown): Record<string, any> => thrownBy(fn);

describe('F-04-21 결정 기록 도메인', () => {
  test('F-04-21 결정 기록은 계기 규칙이 판정 보류면 409 trigger-deferred다', () => {
    const m = api();
    expect(m.DECISION_STAGES).toEqual(['R0', 'R1', 'R2', 'R3']);

    const deferred = m.triggerProblemOf('DEFERRED');
    expect(deferred).toBeInstanceOf(m.DecisionProblem);
    expect(deferred).toMatchObject({ type: 'trigger-deferred', status: 409 });
    // 안 걸린 규칙도 결정의 계기가 될 수 있다
    expect(m.triggerProblemOf('TRIGGERED')).toBeNull();
    expect(m.triggerProblemOf('NOT_TRIGGERED')).toBeNull();
    // 원천에 규칙이 없을 때와 원천이 던진 때는 다르다(원천 던짐은 응용이 503, HTTP 시험)
    expect(m.triggerProblemOf(undefined)).toMatchObject({ type: 'decision-rule-unknown', status: 422 });
  });

  test('F-04-21 메모리 계기 원천은 씨앗 판정을 주고 없으면 undefined다', async () => {
    const m = api();
    const source = new m.MemoryDecisionTriggerSource(new Map([[`${EVENT}|R1|HOLD_LOSS_RATE`, 'DEFERRED']]));
    expect(await source.verdictOf({ eventId: EVENT, stage: 'R1', rule: 'HOLD_LOSS_RATE' })).toBe('DEFERRED');
    expect(await source.verdictOf({ eventId: EVENT, stage: 'R1', rule: 'NO_SUCH_RULE' })).toBeUndefined();

    const failing = new m.MemoryDecisionTriggerSource(new Map(), { fail: true });
    await expect(failing.verdictOf({ eventId: EVENT, stage: 'R1', rule: 'HOLD_LOSS_RATE' })).rejects.toThrow();
  });

  test('F-04-21 결정 상태는 AWAITING_CHECK에서만 CHECKED·WITHDRAWN으로 간다', () => {
    const m = api();
    const created = createOf();
    expect(created).toMatchObject({
      decisionId: DECISION,
      status: 'AWAITING_CHECK',
      partnerResponse: 'NONE',
      version: 1,
      decidedBy: ACTOR,
      decidedAtMs: NOW,
    });
    expect(created.checkResult).toBeUndefined();

    const checked = m.patchedDecision(created, { checkResult: 'MET' }, NOW + 1_000);
    expect(checked).toMatchObject({ status: 'CHECKED', checkResult: 'MET', version: 2 });
    expect(checked.decisionId).toBe(created.decisionId);
    expect(checked.expectedEffect).toEqual(created.expectedEffect);

    const withdrawn = m.patchedDecision(created, { status: 'WITHDRAWN' }, NOW + 1_000);
    expect(withdrawn).toMatchObject({ status: 'WITHDRAWN', version: 2 });
    expect(withdrawn.checkResult).toBeUndefined();

    const responseOnly = m.patchedDecision(created, { partnerResponse: 'ACCEPTED' }, NOW + 1_000);
    expect(responseOnly).toMatchObject({ status: 'AWAITING_CHECK', partnerResponse: 'ACCEPTED', version: 2 });

    for (const done of [checked, withdrawn]) {
      const e = problemOf(() => m.patchedDecision(done, { partnerResponse: 'DECLINED' }, NOW + 2_000));
      expect(e).toMatchObject({ type: 'decision-update-not-applicable', status: 409 });
    }

    expect(problemOf(() => m.patchedDecision(created, {}, NOW + 1_000))).toMatchObject({ type: 'invalid-body', status: 400 });
    expect(problemOf(() => m.patchedDecision(created, { status: 'WITHDRAWN', checkResult: 'MET' }, NOW + 1_000))).toMatchObject({
      type: 'invalid-body',
      status: 400,
    });
    expect(problemOf(() => m.patchedDecision(checked, {}, NOW + 2_000))).toMatchObject({
      type: 'decision-update-not-applicable',
      status: 409,
    });
  });

  test('F-04-21 결정을 고치면 version이 1씩 는다', () => {
    const m = api();
    const v1 = createOf();
    expect(v1.version).toBe(1);

    const v2 = m.patchedDecision(v1, { partnerResponse: 'ACCEPTED' }, NOW + 1_000);
    expect(v2.version).toBe(2);
    const v3 = m.patchedDecision(v2, { checkResult: 'NOT_MET' }, NOW + 2_000);
    expect(v3.version).toBe(3);
    expect(v3.status).toBe('CHECKED');

    // 순수 함수는 받은 판을 고치지 않는다
    expect(v1.version).toBe(1);
    expect(v2.version).toBe(2);
    expect(v3.checkResult).toBe('NOT_MET');
  });

  test('A-T15 확인 대기 결정의 기대 효과를 다음 단계 리포트에 붙인다', () => {
    const m = api();
    const report = {
      stage: 'R1',
      metrics: [
        { name: 'first_hold_success_rate', value: 0.93 },
        { name: 'entry_to_purchase', value: 0.78 },
      ],
    };
    const decisions = [
      recordOf({ decisionId: 'dec-r0-check', triggerStage: 'R0', expectedEffect: { metric: 'first_hold_success_rate', target: '93% 이상', checkAfterEvents: 2 } }),
      recordOf({ decisionId: 'dec-r0-zero', triggerStage: 'R0', expectedEffect: { metric: 'entry_to_purchase', target: '78% 이상', checkAfterEvents: 1 } }),
      // 같은 단계·뒤 단계·확인 완료는 붙이지 않는다
      recordOf({ decisionId: 'dec-same-stage', triggerStage: 'R1' }),
      recordOf({ decisionId: 'dec-later-stage', triggerStage: 'R2' }),
      recordOf({ decisionId: 'dec-checked', status: 'CHECKED', checkResult: 'MET' }),
      // 리포트에 같은 이름의 지표가 없거나 값이 없으면 뺀다
      recordOf({ decisionId: 'dec-missing-metric', expectedEffect: { metric: 'missing_metric', target: '1', checkAfterEvents: 1 } }),
      recordOf({ decisionId: 'dec-no-value', triggerStage: 'R0', expectedEffect: { metric: 'no_value', target: '1', checkAfterEvents: 1 } }),
    ];
    const view = m.decisionChecksOf(decisions, {
      stage: report.stage,
      metrics: [...report.metrics, { name: 'no_value' }],
    });

    expect(view).toEqual([
      { decisionId: 'dec-r0-check', metric: 'first_hold_success_rate', target: '93% 이상', observed: 0.93 },
      { decisionId: 'dec-r0-zero', metric: 'entry_to_purchase', target: '78% 이상', observed: 0.78 },
    ]);
  });

  test('F-04-21 리포트 규칙 판정 줄은 결정 ID를 잇는다', () => {
    const m = api();
    const ruleChecks = [
      { rule: 'HOLD_LOSS_RATE' },
      { rule: 'ENTRY_CONVERSION', decisionId: 'already-there' },
      { rule: 'NO_DECISION' },
    ];
    const ids = new Map([
      ['HOLD_LOSS_RATE', 'dec-hold'],
      ['ENTRY_CONVERSION', 'dec-conversion'],
    ]);
    const out = m.withDecisionIds(ruleChecks, ids);

    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ rule: 'HOLD_LOSS_RATE', decisionId: 'dec-hold' });
    expect(out[1]).toEqual({ rule: 'ENTRY_CONVERSION', decisionId: 'already-there' });
    expect(out[2]).toEqual({ rule: 'NO_DECISION' });
    // 입력은 그대로다
    expect(ruleChecks[0]).toEqual({ rule: 'HOLD_LOSS_RATE' });
  });

  test('F-04-21 결정 기록 응답에는 계정·pid·기기 가명·행 단위 값이 없다', () => {
    const m = api();
    const created = m.createDecision(
      newOf({
        accountId: 'acct-leak',
        pid: 'pid-leak',
        deviceId: 'device-leak',
        rowId: 'row-leak',
        seatId: 'seat-leak',
        partnerResponse: 'ACCEPTED',
        status: 'CHECKED',
        checkResult: 'MET',
        decidedBy: 'spoofed-actor',
        version: 9,
      } as Record<string, unknown>),
      { id: DECISION, actorId: ACTOR, nowMs: NOW },
    );

    const keys: string[] = [];
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) {
        for (const v of value) walk(v);
      } else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          keys.push(k);
          walk(v);
        }
      }
    };
    walk(created);

    for (const forbidden of ['accountId', 'pid', 'deviceId', 'journeyId', 'rowId', 'seatId', 'ticketId', 'orderId']) {
      expect(keys, `응답에 ${forbidden}가 있다`).not.toContain(forbidden);
    }
    // 서버가 채우는 칸은 입력이 덮지 못한다
    expect(created).toMatchObject({ status: 'AWAITING_CHECK', partnerResponse: 'NONE', decidedBy: ACTOR, version: 1 });
    expect(created.checkResult).toBeUndefined();
  });
});
