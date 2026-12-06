// F-04-21 결정 기록 HTTP 시험(계획 docs/review/plans/F-04-21-decisions.md §2·§3.4·§5.2).
// 정본: docs/api/openapi.yaml listOpsDecisions·createOpsDecision·getOpsDecision·updateOpsDecision,
// docs/api/guidelines.md §2·§4·§6·§12, docs/features/analytics.md §8.2·§10.3,
// docs/security/asvs/analytics.md [ASVS v5.0.0-2.1.1]·2.1.3·8.2.1·14.3.2·15.3.3·15.3.6.
// 기준 트리에는 결정 경로가 없어 모든 요청이 404(about:blank)로 단언 실패한다. 구현이 경로를 열면 아래 단언이 판정한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { FakeIdentity } from './support.js';

const MODULE_PATH = '../src/modules/decisions/index.js';
const MODULE_FILE = fileURLToPath(new URL(MODULE_PATH, import.meta.url));
const MODULE_TS_FILE = fileURLToPath(new URL('../src/modules/decisions/index.ts', import.meta.url));

const NOW = Date.parse('2026-12-06T01:30:00+09:00');
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });
const commander = identity.ops('commander');
const viewer = identity.ops('viewer');
const operator = identity.ops('operator');
const csAgent = identity.ops('cs_agent');

type TriggerVerdict = 'TRIGGERED' | 'NOT_TRIGGERED' | 'DEFERRED';
type TriggerMode = TriggerVerdict | 'MISSING' | 'FAIL';
type DecisionTriggerSource = {
  verdictOf(i: { eventId: string; stage: string; rule: string }): Promise<TriggerVerdict | undefined>;
};
type DecisionStorePort = {
  list(i: Record<string, any>): Promise<{ items: Record<string, any>[]; nextCursor: string | null }>;
  get(decisionId: string): Promise<Record<string, any> | null>;
  findIdempotent(idem: Record<string, any>): Promise<Record<string, any> | null>;
  create(input: Record<string, any>, idem: Record<string, any>): Promise<Record<string, any>>;
  update(next: Record<string, any>, expectedVersion: number): Promise<Record<string, any> | null>;
  awaitingForEvent(eventId: string): Promise<Record<string, any>[]>;
  decisionIdFor(i: { eventId: string; triggerStage: string; triggerRule: string }): Promise<string | null>;
};

// RV-04: `this`에 기대지 않는 닫힌 가짜. 포트 모양을 지역 타입으로 고정한다
const triggerState: { mode: TriggerMode; calls: { eventId: string; stage: string; rule: string }[] } = { mode: 'TRIGGERED', calls: [] };
const triggerSource: DecisionTriggerSource = {
  async verdictOf(i) {
    triggerState.calls.push({ ...i });
    if (triggerState.mode === 'FAIL') throw new Error('trigger source down');
    if (triggerState.mode === 'MISSING') return undefined;
    return triggerState.mode;
  },
};

/** 기준 트리 전용 저장소. decisions 모듈이 없어도 서비스를 띄워 404 단언이 되게 한다. 구현 뒤에는 쓰이지 않는다 */
const fallbackStore = (): DecisionStorePort => ({
  async list() {
    return { items: [], nextCursor: null };
  },
  async get() {
    return null;
  },
  async findIdempotent() {
    return null;
  },
  async create(): Promise<never> {
    throw new Error('decisions 모듈이 아직 없어 결정을 저장할 수 없다');
  },
  async update() {
    return null;
  },
  async awaitingForEvent() {
    return [];
  },
  async decisionIdFor() {
    return null;
  },
});

const logChunks: string[] = [];
const logDestination = new Writable({
  write: (chunk, _encoding, callback) => {
    logChunks.push(String(chunk));
    callback();
  },
});
const logText = (): string => logChunks.join('');

let decisions: Record<string, any> | undefined;
let store: DecisionStorePort;
let svc: Awaited<ReturnType<typeof createService>>;

async function loadDecisions(): Promise<Record<string, any> | undefined> {
  if (!existsSync(MODULE_FILE) && !existsSync(MODULE_TS_FILE)) return undefined;
  return (await import(/* @vite-ignore */ new URL(MODULE_PATH, import.meta.url).href)) as Record<string, any>;
}

beforeAll(async () => {
  decisions = await loadDecisions();
  store = decisions?.MemoryDecisionStore ? (new decisions.MemoryDecisionStore(clock) as DecisionStorePort) : fallbackStore();
  svc = await createService({
    name: 'ops-svc-decisions',
    module: AppModule.register({ memory: true, decisions: { store, triggerSource } } as never),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination,
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close();
});

beforeEach(() => {
  triggerState.mode = 'TRIGGERED';
  triggerState.calls = [];
});

type Method = 'GET' | 'POST' | 'PATCH';
type Res = { statusCode: number; payload: string; headers: Record<string, string | string[] | undefined> };

const json = (r: { payload: string }): Record<string, any> => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, any>));
const header = (r: Res, name: string): string | undefined => {
  const found = Object.entries(r.headers).find(([k]) => k.toLowerCase() === name);
  return found ? String(found[1]) : undefined;
};
const typeOf = (r: Res): string => String(json(r).type ?? '');
const expectProblem = (r: Res, status: number, type: string): void => {
  expect(r.statusCode, r.payload).toBe(status);
  expect(typeOf(r), r.payload).toMatch(new RegExp(`${type}$`));
};

const req = (method: Method, url: string, headers: Record<string, string> = {}, body?: unknown): Promise<Res> =>
  svc.http.inject({
    method,
    url,
    headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  }) as Promise<Res>;

const decisionBody = (over: Record<string, any> = {}): Record<string, any> => ({
  eventId: randomUUID(),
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

const postDecision = (who: Record<string, string>, body: Record<string, any>, key?: string): Promise<Res> =>
  req('POST', '/v1/ops/decisions', { ...who, ...(key ? { 'idempotency-key': key } : {}) }, body);

const getDetail = (who: Record<string, string>, decisionId: string): Promise<Res> => req('GET', `/v1/ops/decisions/${decisionId}`, who);

const patchDecision = (who: Record<string, string>, decisionId: string, ifMatch: string | undefined, body: Record<string, any>): Promise<Res> =>
  req('PATCH', `/v1/ops/decisions/${decisionId}`, { ...who, ...(ifMatch ? { 'if-match': ifMatch } : {}) }, body);

const createOk = async (body = decisionBody()): Promise<{ id: string; etag: string | undefined; body: Record<string, any> }> => {
  const r = await postDecision(commander, body, randomUUID());
  expect(r.statusCode, r.payload).toBe(201);
  const created = json(r);
  return { id: String(created.decisionId), etag: header(r, 'etag'), body: created };
};

const keysOf = (value: unknown): string[] => {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        out.push(k);
        walk(x);
      }
  };
  walk(value);
  return out;
};

describe('F-04-21 결정 기록 HTTP', () => {
  test('F-04-21 결정 목록·단건은 viewer 이상이 읽고 404·no-store를 지킨다 [ASVS v5.0.0-14.3.2]', async () => {
    const eventId = randomUUID();
    const created = await createOk(decisionBody({ eventId }));

    for (const who of [viewer, operator, commander]) {
      const list = await req('GET', `/v1/ops/decisions?eventId=${eventId}`, who);
      expect(list.statusCode, list.payload).toBe(200);
      expect(header(list, 'cache-control')).toBe('no-store');
      expect(json(list).items.map((d: { decisionId: string }) => d.decisionId)).toContain(created.id);

      const one = await getDetail(who, created.id);
      expect(one.statusCode, one.payload).toBe(200);
      expect(header(one, 'cache-control')).toBe('no-store');
      expect(header(one, 'etag')).toBe('"1"');
      expect(json(one)).toMatchObject({ decisionId: created.id, version: 1, status: 'AWAITING_CHECK' });
    }

    // 관제 결정 경로 역할이 아닌 cs_agent는 403이다
    expect((await req('GET', `/v1/ops/decisions?eventId=${eventId}`, csAgent)).statusCode).toBe(403);
    expect((await getDetail(csAgent, created.id)).statusCode).toBe(403);

    expectProblem(await getDetail(viewer, randomUUID()), 404, 'not-found');

    const one = await getDetail(viewer, created.id);
    for (const forbidden of ['accountId', 'pid', 'deviceId', 'rowId', 'seatId', 'ticketId', 'orderId']) {
      expect(keysOf(json(one)), `응답에 ${forbidden}가 있다`).not.toContain(forbidden);
    }
  });

  test('F-04-21 결정 작성은 commander만 하고 Idempotency-Key를 지킨다 [ASVS v5.0.0-2.1.1] [ASVS v5.0.0-8.2.1] [ASVS v5.0.0-15.3.3] [ASVS v5.0.0-15.3.6]', async () => {
    const summary = `로그 누출 금지 요약 ${randomUUID()}`;
    const decision = `로그 누출 금지 결정 ${randomUUID()}`;
    const body = decisionBody({ summary, decision });
    const key = randomUUID();
    const created = await postDecision(commander, body, key);
    expect(created.statusCode, created.payload).toBe(201);
    expect(header(created, 'cache-control')).toBe('no-store');
    expect(header(created, 'etag')).toBe('"1"');
    const made = json(created);
    expect(header(created, 'location')).toBe(`/v1/ops/decisions/${made.decisionId}`);
    expect(made).toMatchObject({
      eventId: body.eventId,
      status: 'AWAITING_CHECK',
      partnerResponse: 'NONE',
      version: 1,
      decidedBy: commander['x-user-id'],
    });
    expect(made.checkResult).toBeUndefined();
    // RV-05: 본문 원문은 로그로 새지 않는다(캡처 스트림)
    expect(logText()).not.toContain(summary);
    expect(logText()).not.toContain(decision);

    // 키가 없거나 UUID v4가 아니면 400이다
    expectProblem(await postDecision(commander, decisionBody()), 400, 'idempotency-key-invalid');
    expectProblem(await postDecision(commander, decisionBody(), 'not-a-uuid'), 400, 'idempotency-key-invalid');
    expect((await postDecision(viewer, decisionBody(), randomUUID())).statusCode).toBe(403);
    expect((await postDecision(operator, decisionBody(), randomUUID())).statusCode).toBe(403);

    // 닫힌 요청 스키마: 정의 밖 칸·빠진 필수 칸·빈 글은 400이다
    expect((await postDecision(commander, { ...decisionBody(), accountId: 'acct-leak' }, randomUUID())).statusCode).toBe(400);
    const { summary: _drop, ...withoutSummary } = decisionBody();
    expect((await postDecision(commander, withoutSummary, randomUUID())).statusCode).toBe(400);
    expect((await postDecision(commander, decisionBody({ summary: '' }), randomUUID())).statusCode).toBe(400);
    expectProblem(await postDecision(commander, decisionBody({ eventId: 'not-a-uuid' }), randomUUID()), 400, 'invalid-body');
    expect(
      (await postDecision(commander, decisionBody({ expectedEffect: { metric: 'x', target: 'y', checkAfterEvents: 0 } }), randomUUID())).statusCode,
    ).toBe(400);

    // 같은 키·같은 본문은 처음 결과를 201로 재생하고, 계기 원천을 다시 읽지 않는다
    const callsBefore = triggerState.calls.length;
    triggerState.mode = 'FAIL';
    const replay = await postDecision(commander, body, key);
    expect(replay.statusCode, replay.payload).toBe(201);
    expect(json(replay).decisionId).toBe(made.decisionId);
    expect(header(replay, 'etag')).toBe('"1"');
    expect(header(replay, 'location')).toBe(`/v1/ops/decisions/${made.decisionId}`);
    expect(triggerState.calls).toHaveLength(callsBefore);

    // 같은 키·다른 본문은 422다
    expectProblem(await postDecision(commander, { ...body, summary: '다른 본문' }, key), 422, 'idempotency-key-reused');
    expect(triggerState.calls).toHaveLength(callsBefore);
  });

  test('F-04-21 판정 보류 규칙을 계기로 한 결정은 409 TRIGGER_DEFERRED다', async () => {
    triggerState.mode = 'DEFERRED';
    const deferredEvent = randomUUID();
    expectProblem(await postDecision(commander, decisionBody({ eventId: deferredEvent }), randomUUID()), 409, 'trigger-deferred');
    expect(json(await req('GET', `/v1/ops/decisions?eventId=${deferredEvent}`, viewer)).items).toHaveLength(0);

    triggerState.mode = 'MISSING';
    expectProblem(await postDecision(commander, decisionBody(), randomUUID()), 422, 'decision-rule-unknown');

    triggerState.mode = 'FAIL';
    const unavailable = await postDecision(commander, decisionBody(), randomUUID());
    expectProblem(unavailable, 503, 'dependency-unavailable');
    expect(header(unavailable, 'retry-after')).toBe('60');

    // 안 걸린 규칙도 결정 기록의 계기가 될 수 있다
    triggerState.mode = 'TRIGGERED';
    expect((await postDecision(commander, decisionBody(), randomUUID())).statusCode).toBe(201);
    triggerState.mode = 'NOT_TRIGGERED';
    expect((await postDecision(commander, decisionBody(), randomUUID())).statusCode).toBe(201);

    expect(triggerState.calls[0]).toMatchObject({ stage: 'R1', rule: 'HOLD_LOSS_RATE' });
  });

  test('F-04-21 결정 단건·PATCH는 ETag·If-Match를 지킨다 [ASVS v5.0.0-14.3.2]', async () => {
    const first = await createOk();
    expect(header(await getDetail(viewer, first.id), 'etag')).toBe('"1"');

    // If-Match가 없거나 강한 태그 꼴이 아니면 428이다(400이 아니다)
    expectProblem(await patchDecision(commander, first.id, undefined, { checkResult: 'MET' }), 428, 'precondition-required');
    expectProblem(await patchDecision(commander, first.id, '1', { checkResult: 'MET' }), 428, 'precondition-required');
    expectProblem(await patchDecision(commander, first.id, 'W/"1"', { checkResult: 'MET' }), 428, 'precondition-required');
    // 지금 판과 다르면 412다
    expectProblem(await patchDecision(commander, first.id, '"9"', { checkResult: 'MET' }), 412, 'precondition-failed');
    // 역할이 아니면 403이다
    expect((await patchDecision(viewer, first.id, '"1"', { checkResult: 'MET' })).statusCode).toBe(403);
    expect((await patchDecision(operator, first.id, '"1"', { checkResult: 'MET' })).statusCode).toBe(403);
    expectProblem(await patchDecision(commander, randomUUID(), '"1"', { checkResult: 'MET' }), 404, 'not-found');

    const checked = await patchDecision(commander, first.id, '"1"', { checkResult: 'MET' });
    expect(checked.statusCode, checked.payload).toBe(200);
    expect(header(checked, 'etag')).toBe('"2"');
    expect(header(checked, 'cache-control')).toBe('no-store');
    expect(json(checked)).toMatchObject({ decisionId: first.id, status: 'CHECKED', checkResult: 'MET', version: 2 });

    const after = await getDetail(viewer, first.id);
    expect(header(after, 'etag')).toBe('"2"');
    expect(json(after)).toMatchObject({ status: 'CHECKED', checkResult: 'MET', version: 2 });

    // 지난 판·이미 끝난 기록
    expectProblem(await patchDecision(commander, first.id, '"1"', { partnerResponse: 'ACCEPTED' }), 412, 'precondition-failed');
    expectProblem(await patchDecision(commander, first.id, '"2"', { partnerResponse: 'ACCEPTED' }), 409, 'decision-update-not-applicable');

    // 빈 본문·철회와 확인 결과 동시·정의 밖 칸은 400이다
    const empty = await createOk();
    expectProblem(await patchDecision(commander, empty.id, '"1"', {}), 400, 'invalid-body');
    const both = await createOk();
    expectProblem(await patchDecision(commander, both.id, '"1"', { status: 'WITHDRAWN', checkResult: 'MET' }), 400, 'invalid-body');
    const extra = await createOk();
    expect((await patchDecision(commander, extra.id, '"1"', { summary: '고치지 못하는 칸' })).statusCode).toBe(400);
    const wrongStatus = await createOk();
    expect((await patchDecision(commander, wrongStatus.id, '"1"', { status: 'CHECKED' })).statusCode).toBe(400);

    // 철회는 확인 결과 없이 WITHDRAWN이 되고 판이 오른다
    const withdrawn = await createOk();
    const out = await patchDecision(commander, withdrawn.id, '"1"', { status: 'WITHDRAWN' });
    expect(out.statusCode, out.payload).toBe(200);
    expect(header(out, 'etag')).toBe('"2"');
    expect(json(out)).toMatchObject({ status: 'WITHDRAWN', version: 2 });
    expect(json(out).checkResult).toBeUndefined();
    expectProblem(await patchDecision(commander, withdrawn.id, '"2"', { checkResult: 'MET' }), 409, 'decision-update-not-applicable');
  });

  test('F-04-21 결정 목록 필터·커서가 계약대로다 [ASVS v5.0.0-2.1.3]', async () => {
    const eventId = randomUUID();
    const made: { id: string; etag: string | undefined; decidedAt: string }[] = [];
    for (let i = 0; i < 3; i += 1) {
      clock.advance(1_000);
      const created = await createOk(decisionBody({ eventId, summary: `목록 ${i}` }));
      made.push({ id: created.id, etag: created.etag, decidedAt: String(created.body.decidedAt) });
    }
    const otherEvent = randomUUID();
    await createOk(decisionBody({ eventId: otherEvent, summary: '다른 회차' }));
    const checked = await patchDecision(commander, made[1]!.id, made[1]!.etag, { checkResult: 'MET' });
    expect(checked.statusCode, checked.payload).toBe(200);

    const expected = [...made]
      .sort((a, b) => Date.parse(b.decidedAt) - Date.parse(a.decidedAt) || b.id.localeCompare(a.id))
      .map((d) => d.id);
    const all = await req('GET', `/v1/ops/decisions?eventId=${eventId}`, viewer);
    expect(all.statusCode, all.payload).toBe(200);
    expect(header(all, 'cache-control')).toBe('no-store');
    const items = json(all).items as { decisionId: string; decidedAt: string }[];
    expect(items.map((d) => d.decisionId)).toEqual(expected);
    expect(items.map((d) => Date.parse(d.decidedAt))).toEqual([...items.map((d) => Date.parse(d.decidedAt))].sort((a, b) => b - a));
    expect(json(all).nextCursor).toBeNull();

    expect((json(await req('GET', `/v1/ops/decisions?eventId=${eventId}&status=AWAITING_CHECK`, viewer)).items as unknown[]).length).toBe(2);
    expect((json(await req('GET', `/v1/ops/decisions?eventId=${eventId}&status=CHECKED`, viewer)).items as unknown[]).length).toBe(1);
    expect((json(await req('GET', `/v1/ops/decisions?eventId=${eventId}&checkResult=MET`, viewer)).items as unknown[]).length).toBe(1);
    expect(
      (json(await req('GET', `/v1/ops/decisions?eventId=${eventId}&status=CHECKED&checkResult=MET`, viewer)).items as unknown[]).length,
    ).toBe(1);
    expect((json(await req('GET', `/v1/ops/decisions?eventId=${otherEvent}`, viewer)).items as unknown[]).length).toBe(1);

    // keyset 페이지
    const page1 = await req('GET', `/v1/ops/decisions?eventId=${eventId}&limit=2`, viewer);
    expect(page1.statusCode, page1.payload).toBe(200);
    expect((json(page1).items as unknown[]).length).toBe(2);
    expect(typeof json(page1).nextCursor).toBe('string');
    const cursor = String(json(page1).nextCursor);
    expect(Buffer.from(cursor, 'base64url').toString('utf8')).toMatch(/^\d+\|/);
    const page2 = await req('GET', `/v1/ops/decisions?eventId=${eventId}&limit=2&cursor=${encodeURIComponent(cursor)}`, viewer);
    expect(page2.statusCode, page2.payload).toBe(200);
    expect((json(page2).items as unknown[]).length).toBe(1);
    expect(json(page2).nextCursor).toBeNull();
    const paged = [...(json(page1).items as { decisionId: string }[]), ...(json(page2).items as { decisionId: string }[])].map((d) => d.decisionId);
    expect(paged).toEqual(expected);

    // 잘못된 필터·커서는 400이다
    for (const query of ['limit=0', 'limit=101', 'limit=abc', 'eventId=not-a-uuid', 'status=BOGUS', 'checkResult=BOGUS', 'cursor=%25%25%25']) {
      expect((await req('GET', `/v1/ops/decisions?${query}`, viewer)).statusCode).toBe(400);
    }
    expect((await req('GET', `/v1/ops/decisions?eventId=${randomUUID()}`, viewer)).statusCode).toBe(200);
  });
});
