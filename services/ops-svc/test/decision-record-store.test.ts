// F-04-21 메모리 결정 저장소 시험(계획 docs/review/plans/F-04-21-decisions.md §3.3·§3.5·§5.1).
// 정본: docs/api/openapi.yaml DecisionRecordPage, docs/api/guidelines.md §3(커서)·§4(멱등)·§12(낙관적 잠금),
// docs/data.md decision_record, docs/features/analytics.md §10.3.
// 기준 트리에는 decisions 모듈이 없으므로 동적 import가 undefined가 되어 단언으로 실패한다.
// 파일이 있는데 안쪽 import가 깨지면 그 오류를 그대로 다시 던진다.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';

const MODULE_PATH = '../src/modules/decisions/index.js';
const MODULE_FILE = fileURLToPath(new URL(MODULE_PATH, import.meta.url));
const MODULE_TS_FILE = fileURLToPath(new URL('../src/modules/decisions/index.ts', import.meta.url));

type Decision = Record<string, any> & { decisionId: string; decidedAtMs: number; version: number };
type DecisionStore = {
  list(i: Record<string, any>): Promise<{ items: Decision[]; nextCursor: string | null }>;
  get(decisionId: string): Promise<Decision | null>;
  findIdempotent(idem: Record<string, any>): Promise<Decision | null>;
  create(input: Record<string, any>, idem: Record<string, any>): Promise<Decision>;
  update(next: Decision, expectedVersion: number): Promise<Decision | null>;
  awaitingForEvent(eventId: string): Promise<Decision[]>;
  decisionIdFor(i: { eventId: string; triggerStage: string; triggerRule: string }): Promise<string | null>;
};
type DecisionModule = {
  MemoryDecisionStore: new (clock?: { now(): number; monotonicMs(): number }) => DecisionStore;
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
const EVENT = '0194f042-0000-7000-8000-000000000201';
const OTHER_EVENT = '0194f042-0000-7000-8000-000000000202';
const ACTOR = '0194f042-0000-7000-8000-000000000221';
const NOW = Date.parse('2026-12-06T01:30:00+09:00');
let nowMs = NOW;
const clock = { now: () => nowMs, monotonicMs: () => nowMs - NOW };
const advance = (ms = 1): void => {
  nowMs += ms;
};
const storeOf = (): DecisionStore => new (api().MemoryDecisionStore)(clock);

const newOf = (over: Record<string, unknown> = {}): Record<string, any> => ({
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
  ...over,
});

const idemOf = (key: string, fill = 1): Record<string, any> => ({
  accountRef: ACTOR,
  operation: 'CREATE_OPS_DECISION',
  key,
  requestHash: new Uint8Array(32).fill(fill),
});

const byDesc = (a: Decision, b: Decision): number => b.decidedAtMs - a.decidedAtMs || b.decisionId.localeCompare(a.decisionId);

describe('F-04-21 메모리 결정 저장소', () => {
  test('F-04-21 메모리 결정 저장소는 version 낙관적 잠금을 지킨다', async () => {
    const store = storeOf();
    const created = await store.create(newOf(), idemOf(randomUUID()));
    expect(created).toMatchObject({ eventId: EVENT, status: 'AWAITING_CHECK', version: 1, decidedBy: ACTOR });

    expect(await store.get(created.decisionId)).toMatchObject({ decisionId: created.decisionId, version: 1 });
    expect(await store.get(randomUUID())).toBeNull();

    const v2 = await store.update({ ...created, summary: '고친 요약', version: 2 }, 1);
    expect(v2).toMatchObject({ decisionId: created.decisionId, summary: '고친 요약', version: 2 });

    // 지난 판으로는 고치지 못하고 저장된 값도 바뀌지 않는다
    const stale = await store.update({ ...created, summary: '늦은 요약', version: 2 }, 1);
    expect(stale).toBeNull();
    expect(await store.get(created.decisionId)).toMatchObject({ summary: '고친 요약', version: 2 });

    expect(await store.update({ ...created, decisionId: randomUUID(), version: 2 }, 1)).toBeNull();
  });

  test('F-04-21 메모리 결정 저장소는 같은 멱등키를 한 번만 만든다', async () => {
    const store = storeOf();
    const key = randomUUID();
    const idem = idemOf(key);

    const first = await store.create(newOf(), idem);
    expect(await store.findIdempotent(idem)).toEqual(first);

    // 같은 키·같은 지문은 처음 결과를 그대로 준다
    const replay = await store.create(newOf({ summary: '같은 지문이면 본문이 달라도 재생이다' }), idem);
    expect(replay).toEqual(first);
    const listed = await store.list({ eventId: EVENT, limit: 100 });
    expect(listed.items.filter((d) => d.decisionId === first.decisionId)).toHaveLength(1);

    // 같은 키·다른 지문은 422다
    await expect(store.findIdempotent(idemOf(key, 2))).rejects.toMatchObject({ type: 'idempotency-key-reused', status: 422 });
    await expect(store.create(newOf(), idemOf(key, 2))).rejects.toMatchObject({ type: 'idempotency-key-reused', status: 422 });

    // 첫 요청을 커밋 전에 붙잡는 장벽: 같은 키·같은 지문이 처리 중이면 409다
    const Base = api().MemoryDecisionStore as any;
    class HeldStore extends Base {
      private releaseGate!: () => void;
      private readonly gate = new Promise<void>((resolve) => {
        this.releaseGate = resolve;
      });
      async create(input: Record<string, any>, idem: Record<string, any>): Promise<Decision> {
        // super.create를 먼저 부른 뒤 반환 약속을 붙잡는다. 저장소가 in-flight를 표시한 뒤 둘째 요청이 들어온다
        const result = super.create(input, idem);
        await this.gate;
        return result;
      }
      release(): void {
        this.releaseGate();
      }
    }

    const held = new HeldStore();
    const heldKey = randomUUID();
    const firstHeld = held.create(newOf({ summary: '먼저 온 요청' }), idemOf(heldKey, 3));
    const secondHeld = held.create(newOf({ summary: '같은 지문 동시 요청' }), idemOf(heldKey, 3));
    held.release();
    const heldOutcomes = await Promise.allSettled([firstHeld, secondHeld]);
    expect(heldOutcomes[0]!.status).toBe('fulfilled');
    expect(heldOutcomes[1]!.status).toBe('rejected');
    expect((heldOutcomes[1] as PromiseRejectedResult).reason).toMatchObject({ type: 'idempotency-request-in-progress', status: 409 });

    // 다른 지문은 같은 키라도 처리 중 409가 아니라 422다
    const mismatched = new HeldStore();
    const mismatchKey = randomUUID();
    const firstMismatch = mismatched.create(newOf({ summary: '처음 지문' }), idemOf(mismatchKey, 4));
    const secondMismatch = mismatched.create(newOf({ summary: '다른 지문' }), idemOf(mismatchKey, 5));
    mismatched.release();
    const mismatchOutcomes = await Promise.allSettled([firstMismatch, secondMismatch]);
    expect(mismatchOutcomes[0]!.status).toBe('fulfilled');
    expect(mismatchOutcomes[1]!.status).toBe('rejected');
    expect((mismatchOutcomes[1] as PromiseRejectedResult).reason).toMatchObject({ type: 'idempotency-key-reused', status: 422 });
  });

  test('F-04-21 메모리 결정 저장소는 확인 대기 결정만 회차별로 준다', async () => {
    const store = storeOf();
    const eventA = [1, 2, 3].map((n) => ({ eventId: EVENT, summary: `A-${n}` }));
    const createdA: Decision[] = [];
    for (const input of eventA) {
      advance();
      createdA.push(await store.create(newOf(input), idemOf(randomUUID())));
    }
    advance();
    const createdB = await store.create(newOf({ eventId: OTHER_EVENT, summary: 'B-1' }), idemOf(randomUUID()));
    // RV-02: decisionIdFor는 가장 최근 decided_at만 본다. id tie-break에 기대지 않게 시각을 1ms씩 벌린다
    expect(new Set(createdA.map((d) => d.decidedAtMs)).size).toBe(3);

    const checked = await store.update({ ...createdA[1]!, status: 'CHECKED', checkResult: 'MET', version: 2 }, 1);
    expect(checked).not.toBeNull();

    const awaiting = await store.awaitingForEvent(EVENT);
    expect(awaiting.map((d) => d.decisionId).sort()).toEqual([createdA[0]!.decisionId, createdA[2]!.decisionId].sort());
    expect(awaiting.every((d) => d.eventId === EVENT && d.status === 'AWAITING_CHECK')).toBe(true);
    for (let i = 1; i < awaiting.length; i += 1) {
      expect(awaiting[i - 1]!.decidedAtMs).toBeLessThanOrEqual(awaiting[i]!.decidedAtMs);
    }
    expect((await store.awaitingForEvent(OTHER_EVENT)).map((d) => d.decisionId)).toEqual([createdB.decisionId]);
    expect(await store.awaitingForEvent(randomUUID())).toEqual([]);

    expect(await store.decisionIdFor({ eventId: EVENT, triggerStage: 'R1', triggerRule: 'HOLD_LOSS_RATE' })).toBe(createdA[2]!.decisionId);
    expect(await store.decisionIdFor({ eventId: EVENT, triggerStage: 'R2', triggerRule: 'HOLD_LOSS_RATE' })).toBeNull();
    expect(await store.decisionIdFor({ eventId: EVENT, triggerStage: 'R1', triggerRule: 'NO_SUCH_RULE' })).toBeNull();
  });

  test('F-04-21 결정 목록 커서는 decided_at·id 내림차순 keyset이다', async () => {
    const store = storeOf();
    const mine: Decision[] = [];
    for (let i = 0; i < 5; i += 1) {
      advance();
      mine.push(await store.create(newOf({ summary: `A-${i}` }), idemOf(randomUUID())));
    }
    advance();
    const other = await store.create(newOf({ eventId: OTHER_EVENT, summary: 'B' }), idemOf(randomUUID()));
    const checked = await store.update({ ...mine[2]!, status: 'CHECKED', checkResult: 'MET', version: 2 }, 1);
    expect(checked).not.toBeNull();

    const all = [...mine, other].sort(byDesc);
    const pages: Decision[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 4; page += 1) {
      const r = await store.list({ limit: 2, ...(cursor ? { cursor } : {}) });
      expect(r.items.length).toBeLessThanOrEqual(2);
      pages.push(...r.items);
      if (!r.nextCursor) break;
      const decoded = Buffer.from(r.nextCursor, 'base64url').toString('utf8');
      expect(decoded).toBe(`${r.items[r.items.length - 1]!.decidedAtMs}|${r.items[r.items.length - 1]!.decisionId}`);
      cursor = r.nextCursor;
    }
    expect(pages.map((d) => d.decisionId)).toEqual(all.map((d) => d.decisionId));

    // 필터 조합
    const onlyA = await store.list({ eventId: EVENT, limit: 100 });
    expect(onlyA.items.map((d) => d.decisionId)).toEqual([...mine].sort(byDesc).map((d) => d.decisionId));
    expect(onlyA.nextCursor).toBeNull();
    expect((await store.list({ eventId: OTHER_EVENT, limit: 100 })).items.map((d) => d.decisionId)).toEqual([other.decisionId]);
    expect((await store.list({ eventId: EVENT, status: 'AWAITING_CHECK', limit: 100 })).items).toHaveLength(4);
    expect((await store.list({ eventId: EVENT, status: 'CHECKED', limit: 100 })).items.map((d) => d.decisionId)).toEqual([mine[2]!.decisionId]);
    expect((await store.list({ eventId: EVENT, checkResult: 'MET', limit: 100 })).items.map((d) => d.decisionId)).toEqual([mine[2]!.decisionId]);
    expect(
      (await store.list({ eventId: EVENT, status: 'CHECKED', checkResult: 'MET', limit: 100 })).items.map((d) => d.decisionId),
    ).toEqual([mine[2]!.decisionId]);
    expect(await store.list({ eventId: randomUUID(), limit: 100 })).toEqual({ items: [], nextCursor: null });

    await expect(store.list({ limit: 100, cursor: '%%%not-a-cursor%%%' })).rejects.toMatchObject({ status: 400 });
  });
});
