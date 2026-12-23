// 봇 표본 검토 표·REST의 PostgreSQL 18 통합 시험(BAT-197 BOT-080, FR-049, 계획 §8).
// 마이그레이션 0020의 표 셋에 실제로 쓰고, 카드·판정 행에 pid·기기 가명·IP·점수 원값·메모 칸이 없는지 정보 스키마까지 본다.
// 같은 표본 두 판정·같은 Idempotency-Key 재시도·HUMAN_BASELINE 근거 422·기한 지남 410을 실제 표와 실제 멱등 기록으로 본다.
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleBotReviewStore } from '../src/modules/bot-review/adapters/db/drizzle-bot-review-store.js';
import { FixtureBotReviewSource } from '../src/modules/bot-review/adapters/fixture-bot-review-source.js';
import type { BotReviewBatch, BotReviewCandidate, BotReviewSample, ApplySampleLabelInput, TrustLabels } from '../src/modules/bot-review/index.js';
import { RecordBotReviewJudgement } from '../src/modules/bot-review/application/record-judgement.js';
import { BotReviewLabelFailure, JUDGEMENT_CLAIM_MS } from '../src/modules/bot-review/domain/bot-review.js';
import type { AppliedSampleLabel, BotReviewStore } from '../src/modules/bot-review/domain/ports.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-11-21T07:00:00.000Z');
const DAY = 86_400_000;
const EVENT = '0194b197-0000-7000-8000-0000000000d1';
const EXPIRED_EVENT = '0194b197-0000-7000-8000-0000000000d2';
const RACE_EVENT = '0194b197-0000-7000-8000-0000000000d3';
const id = (n: number) => `0194b197-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

class FakeLabels implements TrustLabels {
  readonly calls: ApplySampleLabelInput[] = [];
  /** 첫 ApplyLabel만 붙잡는 자리(동시 판정 시험). 없으면 바로 답한다 */
  holdFirst: (() => Promise<void>) | null = null;
  async apply(input: ApplySampleLabelInput): Promise<AppliedSampleLabel> {
    this.calls.push(input);
    const hold = this.holdFirst;
    this.holdFirst = null;
    if (hold) await hold();
    return { changed: true, blockList: 'ADDED' };
  }
}

const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });
const labels = new FakeLabels();
let container: PostgresContainer | undefined;
let db: Database;
let adminDb: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;
let store: DrizzleBotReviewStore;
const candidates: BotReviewCandidate[] = [];

const batchOf = (o: Partial<BotReviewBatch> = {}): BotReviewBatch => ({
  batchId: randomUUID(),
  eventId: EVENT,
  reviewKind: 'PASSED_SAMPLE',
  seed: 'seed-int',
  targetCount: 200,
  populationCount: 3,
  retentionUntilMs: NOW + 30 * DAY,
  r2DueAtMs: NOW + 7 * DAY,
  createdAtMs: NOW,
  ...o,
});

const sampleOf = (batch: BotReviewBatch, ordinal: number, o: Partial<BotReviewSample> = {}): BotReviewSample => ({
  sampleId: randomUUID(),
  batchId: batch.batchId,
  sessionRef: `sess-${ordinal}`,
  verdictEventKey: randomUUID(),
  status: 'PENDING',
  riskBand: 'HIGH',
  behaviorSummaryBand: 'ENTRY_FAST',
  timeline: [{ step: 'ENTRY', atMs: NOW - 2_000 }],
  evidenceAvailable: ['CONFIRMED_SIGNAL'],
  ordinal,
  createdAtMs: NOW,
  reviewBatch: 'PASSED',
  appliedVerdict: 'ALLOW',
  ...o,
});

let passedSamples: BotReviewSample[];
let humanSamples: BotReviewSample[];
let expiredSample: BotReviewSample;
let raceSample: BotReviewSample;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-bot-review-it' });
  adminDb = new pg.Client({ connectionString: container.url });
  await adminDb.connect();
  store = new DrizzleBotReviewStore(db, clock);
  const passed = batchOf({ batchId: id(1), targetCount: 200 });
  const human = batchOf({ batchId: id(2), reviewKind: 'HUMAN_BASELINE', targetCount: 400 });
  const expired = batchOf({ batchId: id(3), eventId: EXPIRED_EVENT, retentionUntilMs: NOW - 1, r2DueAtMs: NOW - 20 * DAY });
  const race = batchOf({ batchId: id(4), eventId: RACE_EVENT, targetCount: 1, populationCount: 1 });
  passedSamples = [sampleOf(passed, 0), sampleOf(passed, 1), sampleOf(passed, 2)];
  humanSamples = [
    sampleOf(human, 0, { riskBand: 'HIGH', behaviorSummaryBand: 'ENTRY_FAST', reviewBatch: 'SHADOW_CHALLENGED', appliedVerdict: 'CHALLENGE' }),
    sampleOf(human, 1, { riskBand: 'LOW', behaviorSummaryBand: 'SLOW' }),
  ];
  expiredSample = sampleOf(expired, 0);
  raceSample = sampleOf(race, 0);
  await store.insertBatch(passed, passedSamples);
  await store.insertBatch(human, humanSamples);
  await store.insertBatch(expired, [expiredSample]);
  await store.insertBatch(race, [raceSample]);
  for (const s of [...passedSamples, ...humanSamples, expiredSample, raceSample]) {
    candidates.push({
      sessionRef: s.sessionRef,
      verdictEventKey: s.verdictEventKey,
      pid: `pid-${s.sampleId.slice(-4)}`,
      reviewBatch: s.reviewBatch,
      appliedVerdict: s.appliedVerdict,
      riskBand: s.riskBand,
      behaviorSummaryBand: s.behaviorSummaryBand,
      timeline: s.timeline,
      evidenceAvailable: s.evidenceAvailable,
      occurredAtMs: NOW,
      openAtMs: NOW - 3_600_000,
    });
  }
  svc = await createService({
    name: 'ops-svc-bot-review-it',
    module: AppModule.register({ database: db, botReview: { source: new FixtureBotReviewSource(candidates), labels } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await adminDb?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

const AGENT = identity.ops('cs_agent');
const get = (url: string) => svc.http.inject({ method: 'GET', url, headers: AGENT });
const post = (sampleId: string, body: unknown, key = randomUUID()) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/bot-review-samples/${sampleId}/judgement`, headers: { ...AGENT, 'idempotency-key': key, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

describe('FR-049 표본 검토(PostgreSQL)', () => {
  test('FR-049 표본 카드에는 pid·계정 ID·IP·기기 가명·점수 원값·가중치가 없다', async () => {
    const r = await get(`/v1/ops/events/${EVENT}/bot-review-samples?limit=100`);
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const items = (json(r) as { items: Record<string, unknown>[] }).items;
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(['behaviorSummaryBand', 'evidenceAvailable', 'riskBand', 'sampleId', 'sessionRef', 'status', 'timeline']);
    }
    // 표에도 그런 칸이 아예 없다(앱이 안 싣는 것과 저장하지 않는 것을 함께 본다)
    const { rows } = (await adminDb.query(
      `select table_name, column_name from information_schema.columns
       where table_schema = 'public' and table_name in ('bot_review_batch', 'bot_review_sample', 'bot_review_judgement')
       order by table_name, ordinal_position`,
    )) as { rows: { table_name: string; column_name: string }[] };
    const columns = rows.map((x) => `${x.table_name}.${x.column_name}`);
    for (const forbidden of ['pid', 'device_ref', 'ip', 'account_id', 'account_ref', 'memo', 'note', 'risk_score', 'score', 'weight', 'weights', 'criteria']) {
      expect(columns.some((c) => c.endsWith(`.${forbidden}`)), `${forbidden} 칸`).toBe(false);
    }
    // 카드 표는 가명 세션·판정 사건 키·범주·타임라인만 둔다
    expect(columns).toEqual(
      expect.arrayContaining([
        'bot_review_sample.sample_ref',
        'bot_review_sample.verdict_event_key',
        'bot_review_sample.risk_band',
        'bot_review_sample.behavior_summary_band',
        'bot_review_sample.timeline',
        'bot_review_sample.evidence_available',
      ]),
    );
  });

  test('FR-049 HUMAN_BASELINE 카드는 위험 점수 범주·행동 요약 범주·묶음·적용 판정을 싣지 않는다', async () => {
    const r = await get(`/v1/ops/events/${EVENT}/bot-review-samples?reviewKind=HUMAN_BASELINE`);
    expect(r.statusCode, r.payload).toBe(200);
    const items = (json(r) as { items: Record<string, unknown>[] }).items;
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.riskBand).toBeNull();
      expect(item.behaviorSummaryBand).toBeNull();
      expect(item).not.toHaveProperty('reviewBatch');
      expect(item).not.toHaveProperty('appliedVerdict');
    }
    // 표에는 ApplyLabel에 실을 묶음·적용 판정이 남아 있지만(사람 기준 표본도 섞여 있어 필요하다) API로는 나가지 않는다
    expect((await adminDb.query('select review_batch, applied_verdict from bot_review_sample where batch_id = $1 order by ordinal', [id(2)])).rows).toEqual([
      { review_batch: 'SHADOW_CHALLENGED', applied_verdict: 'CHALLENGE' },
      { review_batch: 'PASSED', applied_verdict: 'ALLOW' },
    ]);
    const progress = await get(`/v1/ops/events/${EVENT}/bot-review?reviewKind=HUMAN_BASELINE`);
    expect(json(progress)).toMatchObject({ reviewKind: 'HUMAN_BASELINE', targetCount: 400, interim: null });
  });

  test('FR-049 판정 기록에는 세션 가명·판정·근거 종류만 남고 pid·기기 가명·메모가 없다', async () => {
    const r = await post(humanSamples[0]!.sampleId, { verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL', 'OTHER'] });
    expect(r.statusCode, r.payload).toBe(200);
    expect(json(r)).toEqual({ sampleId: humanSamples[0]!.sampleId, verdict: 'BOT', recordedAt: new Date(NOW).toISOString() });
    const { rows } = (await adminDb.query('select sample_id, verdict, evidence_kinds, label_result from bot_review_judgement where sample_id = $1', [humanSamples[0]!.sampleId])) as {
      rows: { sample_id: string; verdict: string; evidence_kinds: string[]; label_result: string }[];
    };
    expect(rows).toEqual([{ sample_id: humanSamples[0]!.sampleId, verdict: 'BOT', evidence_kinds: ['CONFIRMED_SIGNAL', 'OTHER'], label_result: 'APPLIED' }]);
    const { rows: status } = (await adminDb.query('select status from bot_review_sample where id = $1', [humanSamples[0]!.sampleId])) as { rows: { status: string }[] };
    expect(status).toEqual([{ status: 'RECORDED' }]);
    // 멱등 기록은 공용 표에 작업 이름으로 남는다
    const { rows: idem } = (await adminDb.query("select operation from idempotency_record where operation = 'CREATE_BOT_REVIEW_JUDGEMENT'")) as { rows: { operation: string }[] };
    expect(idem.length).toBeGreaterThanOrEqual(1);
  });

  test('FR-049 같은 표본에 두 번째 판정은 409이고 같은 Idempotency-Key 재시도는 같은 200이다', async () => {
    const key = randomUUID();
    const a = await post(passedSamples[0]!.sampleId, { verdict: 'HUMAN' }, key);
    expect(a.statusCode, a.payload).toBe(200);
    const replay = await post(passedSamples[0]!.sampleId, { verdict: 'HUMAN' }, key);
    expect(replay.statusCode, replay.payload).toBe(200);
    expect(json(replay)).toEqual(json(a));
    const otherKey = await post(passedSamples[0]!.sampleId, { verdict: 'HUMAN' });
    expect(otherKey.statusCode).toBe(409);
    expect(String(json(otherKey).type)).toMatch(/bot-review-already-recorded/);
    // 같은 키·다른 본문은 422다
    const reused = await post(passedSamples[0]!.sampleId, { verdict: 'BOT' }, key);
    expect(reused.statusCode).toBe(422);
    expect(String(json(reused).type)).toMatch(/idempotency-key-reused/);
    const { rows } = (await adminDb.query('select count(*)::int as n from bot_review_judgement where sample_id = $1', [passedSamples[0]!.sampleId])) as { rows: { n: number }[] };
    expect(rows).toEqual([{ n: 1 }]);
  });

  test('FR-049 HUMAN_BASELINE의 BOT은 근거 종류가 하나 이상일 때만 200이고 없으면 422다', async () => {
    const bad = await post(humanSamples[1]!.sampleId, { verdict: 'BOT' });
    expect(bad.statusCode).toBe(422);
    const { rows } = (await adminDb.query('select count(*)::int as n from bot_review_judgement where sample_id = $1', [humanSamples[1]!.sampleId])) as { rows: { n: number }[] };
    expect(rows).toEqual([{ n: 0 }]);
    expect((await post(humanSamples[1]!.sampleId, { verdict: 'BOT', evidenceKinds: ['VERIFICATION_FAILED'] })).statusCode).toBe(200);
  });

  test('FR-049 PASSED_SAMPLE의 BOT도 근거 종류가 없으면 422이고 판정 행·라벨 호출·선점을 남기지 않는다', async () => {
    const target = passedSamples[1]!.sampleId;
    const calls = labels.calls.length;
    const bad = await post(target, { verdict: 'BOT' });
    expect(bad.statusCode, bad.payload).toBe(422);
    expect(String(json(bad).type)).toMatch(/bot-review-evidence-required$/);
    expect(labels.calls).toHaveLength(calls);
    const { rows } = (await adminDb.query('select count(*)::int as n from bot_review_judgement where sample_id = $1', [target])) as { rows: { n: number }[] };
    expect(rows).toEqual([{ n: 0 }]);
    // 표본은 처음 그대로 열려 있다. 뒤의 진행 시험이 같은 표본을 근거와 함께 BOT으로 판정한다
    const sample = (await adminDb.query('select s.status, c.claim_id from bot_review_sample s left join bot_review_session_claim c on c.verdict_event_key = s.verdict_event_key where s.id = $1', [target])) as {
      rows: { status: string; claim_id: string | null }[];
    };
    expect(sample.rows).toEqual([{ status: 'PENDING', claim_id: null }]);
  });

  test('FR-049 기한이 지난 배치는 진행·목록·판정이 410이고 열린 배치는 200이다', async () => {
    expect((await get(`/v1/ops/events/${EVENT}/bot-review`)).statusCode).toBe(200);
    for (const path of [`/v1/ops/events/${EXPIRED_EVENT}/bot-review`, `/v1/ops/events/${EXPIRED_EVENT}/bot-review-samples`]) {
      const r = await get(path);
      expect(r.statusCode, path).toBe(410);
      expect(String(json(r).type)).toMatch(/retention-ended/);
    }
    expect((await post(expiredSample.sampleId, { verdict: 'HUMAN' })).statusCode).toBe(410);
    expect(labels.calls.some((c) => c.sampleId === expiredSample.sampleId)).toBe(false);
  });

  test('FR-049 같은 표본에 두 검토자가 동시에 오면 한 요청만 ApplyLabel을 부르고 다른 요청은 409다', async () => {
    let started!: () => void;
    const startedAt = new Promise<void>((resolve) => {
      started = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const before = labels.calls.length;
    labels.holdFirst = async () => {
      started();
      await gate;
    };
    const first = post(raceSample.sampleId, { verdict: 'HUMAN' });
    await startedAt;
    // 첫 요청이 라벨을 부르는 동안 두 번째 검토자(다른 계정·다른 본문·다른 키)가 들어온다
    // BOT은 근거가 있어야 근거 검사(422)를 지나 선점 경합까지 간다
    const second = await post(raceSample.sampleId, { verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL'] }, randomUUID());
    release();
    const firstDone = await first;
    expect(second.statusCode, second.payload).toBe(409);
    expect(String(json(second).type)).toMatch(/bot-review-(claim-in-progress|already-recorded)$/);
    expect(firstDone.statusCode, firstDone.payload).toBe(200);
    // 판정 행 하나, 라벨도 한 번뿐이다
    expect(labels.calls.filter((c) => c.sampleId === raceSample.sampleId)).toHaveLength(1);
    const { rows } = (await adminDb.query('select verdict, count(*)::int as n from bot_review_judgement where sample_id = $1 group by verdict', [raceSample.sampleId])) as {
      rows: { verdict: string; n: number }[];
    };
    expect(rows).toEqual([{ verdict: 'HUMAN', n: 1 }]);
    // 선점 줄은 기록과 함께 지워진다
    const sample = (await adminDb.query('select s.status, c.claim_id from bot_review_sample s left join bot_review_session_claim c on c.verdict_event_key = s.verdict_event_key where s.id = $1', [raceSample.sampleId])) as {
      rows: { status: string; claim_id: string | null }[];
    };
    expect(sample.rows).toEqual([{ status: 'RECORDED', claim_id: null }]);
  });

  test('FR-049 진행은 실제 판정 행을 세고 UNDECIDED를 분모에서 뺀 잠정 중간 결과를 준다', async () => {
    // 지금까지: HUMAN_BASELINE BOT 2(HUMAN_BASELINE), PASSED HUMAN 1
    expect((await post(passedSamples[1]!.sampleId, { verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL'] })).statusCode).toBe(200);
    expect((await post(passedSamples[2]!.sampleId, { verdict: 'UNDECIDED' })).statusCode).toBe(200);
    const view = json(await get(`/v1/ops/events/${EVENT}/bot-review`));
    expect(view).toMatchObject({ reviewKind: 'PASSED_SAMPLE', reviewedCount: 3, targetCount: 200 });
    expect(view.interim).toMatchObject({ missedBotRate: 0.5 });
    expect((view.interim as { ci95Low: number }).ci95Low).toBeCloseTo(0.09453120573423068, 10);
    const pending = json(await get(`/v1/ops/events/${EVENT}/bot-review-samples?status=PENDING`)) as { items: unknown[] };
    expect(pending.items).toEqual([]);
    const recorded = json(await get(`/v1/ops/events/${EVENT}/bot-review-samples?status=RECORDED`)) as { items: { sampleId: string }[] };
    expect(recorded.items.map((x) => x.sampleId).sort()).toEqual([passedSamples[0]!.sampleId, passedSamples[1]!.sampleId, passedSamples[2]!.sampleId].sort());
  });
});

// 두 배치(PASSED_SAMPLE·HUMAN_BASELINE)에 같은 세션이 함께 든 회차. 세션마다 라벨은 한 건 ID·한 값으로만 나가야 한다(ADR-0529).
describe('BOT-080 같은 세션의 동시 판정(PostgreSQL)', () => {
  const LEAD = identity.ops('cs_lead');
  const judge = (headers: Record<string, string>, sampleId: string, body: unknown, key = randomUUID()) =>
    svc.http.inject({ method: 'POST', url: `/v1/ops/bot-review-samples/${sampleId}/judgement`, headers: { ...headers, 'idempotency-key': key, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
  const BOT = { verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL'] };
  const HUMAN = { verdict: 'HUMAN' };

  /** 새 회차에 세션 n개를 두 배치에 함께 넣는다 */
  async function sharedSessions(n: number): Promise<{ passed: BotReviewSample; baseline: BotReviewSample }[]> {
    const eventId = randomUUID();
    const passed = batchOf({ eventId });
    const baseline = batchOf({ eventId, reviewKind: 'HUMAN_BASELINE' });
    const pairs = Array.from({ length: n }, (_, i) => {
      const verdictEventKey = randomUUID();
      return { passed: sampleOf(passed, i, { verdictEventKey }), baseline: sampleOf(baseline, i, { verdictEventKey }) };
    });
    await store.insertBatch(passed, pairs.map((p) => p.passed));
    await store.insertBatch(baseline, pairs.map((p) => p.baseline));
    for (const { passed: s } of pairs) {
      candidates.push({ sessionRef: s.sessionRef, verdictEventKey: s.verdictEventKey, pid: `pid-${s.sampleId}`, reviewBatch: s.reviewBatch, appliedVerdict: s.appliedVerdict, riskBand: null, behaviorSummaryBand: null, timeline: [], evidenceAvailable: [], occurredAtMs: NOW, openAtMs: NOW - 3_600_000 });
    }
    return pairs;
  }
  const callsOf = (s: BotReviewSample) => labels.calls.filter((c) => c.verdictEventKey === s.verdictEventKey);
  const verdictsOf = async (pair: { passed: BotReviewSample; baseline: BotReviewSample }) => {
    const { rows } = (await adminDb.query('select sample_id, verdict, evidence_kinds from bot_review_judgement where sample_id = any($1::uuid[])', [[pair.passed.sampleId, pair.baseline.sampleId]])) as {
      rows: { sample_id: string; verdict: string; evidence_kinds: string[] }[];
    };
    return Object.fromEntries(rows.map((r) => [r.sample_id === pair.passed.sampleId ? 'passed' : 'baseline', r.verdict]));
  };
  const app = (over: { store?: BotReviewStore; labels?: TrustLabels; now?: () => number } = {}) =>
    new RecordBotReviewJudgement({ store, source: new FixtureBotReviewSource(candidates), labels, now: () => NOW, ...over });
  const input = (sampleId: string, body: { verdict: string; evidenceKinds?: string[] }, actedBy: string = randomUUID(), key: string = randomUUID()) => ({
    sampleId,
    ...body,
    actedBy,
    idem: { accountRef: actedBy, operation: 'CREATE_BOT_REVIEW_JUDGEMENT', key, requestHash: createHash('sha256').update(sampleId + JSON.stringify(body)).digest() },
  });

  test('BOT-080 ① 두 검토자가 두 배치의 같은 세션을 동시에 판정하면 라벨은 한 번이고 진 쪽은 409, 다시 보내면 앞 판정을 받는다', async () => {
    const [pair] = await sharedSessions(1);
    let started!: () => void;
    const startedAt = new Promise<void>((resolve) => (started = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    labels.holdFirst = async () => {
      started();
      await gate;
    };
    const first = judge(AGENT, pair!.passed.sampleId, HUMAN);
    await startedAt;
    const key = randomUUID();
    const second = await judge(LEAD, pair!.baseline.sampleId, BOT, key);
    release();
    expect((await first).statusCode).toBe(200);
    expect(callsOf(pair!.passed)).toHaveLength(1);
    expect(second.statusCode, second.payload).toBe(409);
    expect(String(json(second).type)).toMatch(/bot-review-claim-in-progress$/);
    expect(second.headers['retry-after']).toBe('1');

    const again = await judge(LEAD, pair!.baseline.sampleId, BOT, key);
    expect(again.statusCode, again.payload).toBe(200);
    expect(json(again)).toMatchObject({ sampleId: pair!.baseline.sampleId, verdict: 'HUMAN' });
    expect(callsOf(pair!.passed)).toHaveLength(1);
    expect(await verdictsOf(pair!)).toEqual({ passed: 'HUMAN', baseline: 'HUMAN' });
  });

  test('BOT-080 ② 세션 스무 개를 두 검토자가 한꺼번에 판정해도 세션마다 라벨은 한 번이고 판정이 서로 다르지 않다', async () => {
    const pairs = await sharedSessions(20);
    const answers = await Promise.all(pairs.flatMap((p) => [judge(AGENT, p.passed.sampleId, HUMAN), judge(LEAD, p.baseline.sampleId, BOT)]));
    for (const r of answers) expect([200, 409], r.payload).toContain(r.statusCode);
    for (const [i, pair] of pairs.entries()) {
      expect(callsOf(pair.passed), `세션 ${i}`).toHaveLength(1);
      expect([answers[2 * i]!.statusCode, answers[2 * i + 1]!.statusCode], `세션 ${i}`).toContain(200);
      expect(new Set(Object.values(await verdictsOf(pair))).size, `세션 ${i}`).toBe(1);
    }
  });

  test('BOT-080 ③ 라벨 결과를 모르면 다른 검토자의 다른 판정도 먼저 보낸 건 ID·라벨을 이어 끝낸 뒤 그 판정을 받는다', async () => {
    const [pair] = await sharedSessions(1);
    const lost: TrustLabels = {
      apply: async (q) => {
        await labels.apply(q);
        throw new BotReviewLabelFailure('unavailable');
      },
    };
    const agent = randomUUID();
    const first = input(pair!.passed.sampleId, BOT, agent);
    await expect(app({ labels: lost }).run(first)).rejects.toMatchObject({ status: 503, type: 'bot-review-label-unavailable' });
    expect(await verdictsOf(pair!)).toEqual({});

    const other = await app().run(input(pair!.baseline.sampleId, HUMAN));
    expect(other).toMatchObject({ sampleId: pair!.baseline.sampleId, verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL'] });
    // 이어 보낸 요청은 처음과 글자까지 같다(건 ID·라벨·처리자). trust-svc가 같은 판으로 보고 한 번만 바꾼다
    expect(callsOf(pair!.passed)).toHaveLength(2);
    expect(callsOf(pair!.passed)[1]).toEqual(callsOf(pair!.passed)[0]);
    expect(callsOf(pair!.passed)[0]).toMatchObject({ sampleId: pair!.passed.sampleId, label: 'BOT', actedBy: agent });
    // 처음 검토자가 같은 키로 다시 보내면 제 판정을 받고 라벨은 더 나가지 않는다
    expect(await app().run(first)).toMatchObject({ sampleId: pair!.passed.sampleId, verdict: 'BOT' });
    expect(callsOf(pair!.passed)).toHaveLength(2);
    expect(await verdictsOf(pair!)).toEqual({ passed: 'BOT', baseline: 'BOT' });
  });

  test('BOT-080 ④ 라벨을 보낸 뒤 저장 전에 프로세스가 죽으면 선점 수명까지 409이고, 그 뒤 요청이 앞 라벨을 이어 끝낸다', async () => {
    const [pair] = await sharedSessions(1);
    let dead = false;
    const dyingStore = new Proxy(store, {
      get(target, name) {
        const value = Reflect.get(target, name, target) as unknown;
        if (typeof value !== 'function') return value;
        return async (...args: unknown[]) => {
          if (dead) throw new Error('프로세스가 죽었다');
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const dying: TrustLabels = {
      apply: async (q) => {
        const answer = await labels.apply(q);
        dead = true;
        return answer;
      },
    };
    await expect(app({ store: dyingStore, labels: dying }).run(input(pair!.passed.sampleId, BOT))).rejects.toThrow('프로세스가 죽었다');

    const next = input(pair!.baseline.sampleId, HUMAN);
    await expect(app().run(next)).rejects.toMatchObject({ status: 409, type: 'bot-review-claim-in-progress' });
    expect(callsOf(pair!.passed)).toHaveLength(1);
    const later = () => NOW + JUDGEMENT_CLAIM_MS;
    expect(await app({ now: later }).run(next)).toMatchObject({ verdict: 'BOT' });
    expect(callsOf(pair!.passed)).toHaveLength(2);
    expect(callsOf(pair!.passed)[1]).toEqual(callsOf(pair!.passed)[0]);
    expect(await verdictsOf(pair!)).toEqual({ passed: 'BOT', baseline: 'BOT' });
  });

  test('BOT-080 ⑤ trust-svc가 분명히 거절한 라벨은 남지 않아 다른 검토자가 제 판정을 새로 보낸다', async () => {
    const [pair] = await sharedSessions(1);
    const rejecting: TrustLabels = {
      apply: async () => {
        throw new BotReviewLabelFailure('invalid-argument');
      },
    };
    await expect(app({ labels: rejecting }).run(input(pair!.passed.sampleId, BOT))).rejects.toMatchObject({ status: 503 });
    expect(await app().run(input(pair!.baseline.sampleId, HUMAN))).toMatchObject({ verdict: 'HUMAN' });
    expect(callsOf(pair!.passed)).toEqual([expect.objectContaining({ sampleId: pair!.baseline.sampleId, label: 'HUMAN' })]);
  });

  test('BOT-080 ⑥ 남은 라벨의 멱등 키를 처음 검토자가 다른 요청에 썼어도 세션이 막히지 않는다', async () => {
    const [pair, other] = await sharedSessions(2);
    const lost: TrustLabels = {
      apply: async (q) => {
        await labels.apply(q);
        throw new BotReviewLabelFailure('unavailable');
      },
    };
    const agent = randomUUID();
    const key = randomUUID();
    await expect(app({ labels: lost }).run(input(pair!.passed.sampleId, BOT, agent, key))).rejects.toMatchObject({ status: 503 });
    expect(await app().run(input(other!.passed.sampleId, HUMAN, agent, key))).toMatchObject({ verdict: 'HUMAN' });

    expect(await app().run(input(pair!.baseline.sampleId, HUMAN))).toMatchObject({ verdict: 'BOT' });
    expect(new Set(callsOf(pair!.passed).map((c) => `${c.sampleId} ${c.label}`))).toEqual(new Set([`${pair!.passed.sampleId} BOT`]));
    expect(await verdictsOf(pair!)).toEqual({ passed: 'BOT', baseline: 'BOT' });
  });

  test('BOT-080 ⑦ 판정이 끝나거나 근거 없는 봇 판정이 거절되면 선점 줄과 처리자 ID가 남지 않고, 표본이 지워지면 남은 의도도 지워진다', async () => {
    const [done, refused, pending] = await sharedSessions(3);
    await app().run(input(done!.passed.sampleId, HUMAN));
    await expect(app().run(input(refused!.passed.sampleId, { verdict: 'BOT' }))).rejects.toMatchObject({ status: 422 });
    const lost: TrustLabels = {
      apply: async () => {
        throw new BotReviewLabelFailure('unavailable');
      },
    };
    await expect(app({ labels: lost }).run(input(pending!.passed.sampleId, HUMAN))).rejects.toMatchObject({ status: 503 });
    const left = async () =>
      (
        (await adminDb.query('select sample_id, claim_id, verdict from bot_review_session_claim where verdict_event_key = any($1::uuid[])', [[done!, refused!, pending!].map((p) => p.passed.verdictEventKey)])) as {
          rows: unknown[];
        }
      ).rows;
    expect(await left()).toEqual([{ sample_id: pending!.passed.sampleId, claim_id: null, verdict: 'HUMAN' }]);
    await adminDb.query('delete from bot_review_batch where id = $1', [pending!.passed.batchId]);
    expect(await left()).toEqual([]);
  });
});
