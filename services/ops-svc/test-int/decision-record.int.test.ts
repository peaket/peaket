// F-04-21 결정 기록 PostgreSQL 통합 시험(계획 docs/review/plans/F-04-21-decisions.md §3.7·§5.3).
// 0061_decision_record.sql·idempotency_record CHECK·낙관적 잠금·keyset 커서를 실제 PostgreSQL 18에서 본다.
// 이 계획의 시험 커밋에서는 실행하지 않는다(Docker 잠금은 게이트에서 잡는다, docs/architecture.md §8.6 8).
// 기준 트리에는 decisions 모듈과 0061 마이그레이션이 없어 동적 import 단언이 먼저 실패한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-06T01:30:00+09:00');
const ACTOR = '0194f042-0000-7000-8000-000000000401';
const EVENT = '0194f042-0000-7000-8000-000000000402';

let pgc: PostgresContainer | undefined;
let db: Database | undefined;
let decisions: Record<string, any> | undefined;
let store: any;
const clock = fakeClock({ now: NOW });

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

beforeAll(async () => {
  pgc = await startPostgres();
  await migrateOps(pgc.url);
  db = createDatabase({ url: pgc.url, applicationName: 'ops-svc-decisions-it' });
  decisions = (await import(/* @vite-ignore */ new URL('../src/modules/decisions/index.js', import.meta.url).href)) as Record<string, any>;
  expect(decisions?.DrizzleDecisionStore, 'DrizzleDecisionStore가 아직 없다').toBeDefined();
  store = new decisions!.DrizzleDecisionStore(db, clock);
}, 240_000);

afterAll(async () => {
  const bounded = (p: Promise<unknown> | undefined) => Promise.race([Promise.resolve(p), new Promise((r) => setTimeout(r, 15_000).unref())]);
  await Promise.allSettled([bounded(db?.close())]);
  pgc?.stop();
}, 120_000);

describe('F-04-21 결정 기록 PostgreSQL', () => {
  test('F-04-21 실제 PostgreSQL에서 결정 기록·낙관적 잠금·커서', async () => {
    expect(store, 'DrizzleDecisionStore를 만들지 못했다').toBeDefined();

    const first = await store.create(newOf({ summary: '첫 결정' }), idemOf(randomUUID()));
    clock.advance(1_000);
    const second = await store.create(newOf({ summary: '둘째 결정' }), idemOf(randomUUID()));
    clock.advance(1_000);
    const third = await store.create(newOf({ summary: '셋째 결정' }), idemOf(randomUUID()));

    expect(await store.get(first.decisionId)).toMatchObject({ decisionId: first.decisionId, version: 1, decidedBy: ACTOR });

    const v2 = await store.update({ ...first, summary: '고친 결정', version: 2 }, 1);
    expect(v2).toMatchObject({ decisionId: first.decisionId, summary: '고친 결정', version: 2 });
    expect(await store.update({ ...first, summary: '늦은 결정', version: 2 }, 1)).toBeNull();
    expect(await store.get(first.decisionId)).toMatchObject({ summary: '고친 결정', version: 2 });

    const checked = await store.update({ ...second, status: 'CHECKED', checkResult: 'MET', version: 2 }, 1);
    expect(checked).not.toBeNull();

    const page1 = await store.list({ eventId: EVENT, limit: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toEqual(expect.any(String));
    const page2 = await store.list({ eventId: EVENT, limit: 2, cursor: page1.nextCursor });
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    expect([...page1.items, ...page2.items].map((d: { decisionId: string }) => d.decisionId)).toEqual([
      third.decisionId,
      second.decisionId,
      first.decisionId,
    ]);

    expect((await store.list({ eventId: EVENT, status: 'CHECKED', checkResult: 'MET', limit: 100 })).items.map((d: any) => d.decisionId)).toEqual([
      second.decisionId,
    ]);
    expect(await store.list({ eventId: randomUUID(), limit: 100 })).toEqual({ items: [], nextCursor: null });

    const awaiting = await store.awaitingForEvent(EVENT);
    expect(awaiting.map((d: any) => d.decisionId).sort()).toEqual([first.decisionId, third.decisionId].sort());
    expect(await store.decisionIdFor({ eventId: EVENT, triggerStage: 'R1', triggerRule: 'HOLD_LOSS_RATE' })).toBe(third.decisionId);
    expect(await store.decisionIdFor({ eventId: EVENT, triggerStage: 'R2', triggerRule: 'HOLD_LOSS_RATE' })).toBeNull();
  });

  test('F-04-21 실제 PostgreSQL에서 같은 멱등키가 한 번만 만든다', async () => {
    expect(store, 'DrizzleDecisionStore를 만들지 못했다').toBeDefined();
    const key = randomUUID();
    const idem = idemOf(key);
    const created = await store.create(newOf({ summary: '멱등 첫 요청' }), idem);

    expect(await store.findIdempotent(idem)).toMatchObject({ decisionId: created.decisionId });
    expect(await store.create(newOf({ summary: '같은 지문 재생' }), idem)).toMatchObject({ decisionId: created.decisionId });
    await expect(store.create(newOf({ summary: '다른 지문' }), idemOf(key, 2))).rejects.toMatchObject({
      type: 'idempotency-key-reused',
      status: 422,
    });

    const list = await store.list({ eventId: EVENT, limit: 100 });
    expect(list.items.filter((d: any) => d.decisionId === created.decisionId)).toHaveLength(1);
  });
});
