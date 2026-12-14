// 표본 후보 원장 실제 ClickHouse 통합 시험(BOT-080 잔여, FR-049, ADR-0406, 계획 F-11-2 '잔여 2026-12-03').
// data/clickhouse/analytics/0001_users.sql → 0004_bot_sample_review.sql을 실제 ClickHouse 24.12에 적용하고,
// 사본 적재 싱크(작업자가 묶음마다 부르는 것) → 원장 만들기 → 읽기 어댑터(an_ops_reader) → 배정까지 왕복한다.
// Kafka 소비 자체는 플랫폼 runBatchWorker 몫이라 여기서는 묶음(ClosedBatch)을 싱크에 바로 넘긴다.
// Docker가 필요하다. 잠금은 바깥에서 잡고, 컨테이너는 끝나면 rm -f -v로 지운다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClosedBatch } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { BotSampleSink, type DecodedBotSampleEvent } from '../src/modules/bot-review/adapters/bot-sample-sink.js';
import { ClickHouseBotReviewSource } from '../src/modules/bot-review/adapters/clickhouse-bot-review-source.js';
import { ClickHouseBotSampleLedger } from '../src/modules/bot-review/adapters/clickhouse-bot-sample-ledger.js';
import { MemoryBotReviewStore } from '../src/modules/bot-review/adapters/memory-bot-review-store.js';
import { AssignBotReviewSamples } from '../src/modules/bot-review/application/assign-samples.js';
import { RunDueBotReviewAssignments } from '../src/modules/bot-review/application/bot-sample-ledger.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WRITER_PASSWORD = 'bot-sample-writer-test';
const READER_PASSWORD = 'ops-reader-test';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 어제 10:00 UTC. 날짜를 못박으면 표의 TTL(30일)이 지난 날부터 시험 행이 지워지므로 실제 시계에서 만든다 */
const T0 = Math.floor(Date.now() / DAY) * DAY - DAY + 10 * HOUR;
const EVENT = '0194b080-0000-7000-8000-0000000000e1';
const FRESH_EVENT = '0194b080-0000-7000-8000-0000000000e2';
const OLD_EVENT = '0194b080-0000-7000-8000-0000000000e3';
const key = (n: number) => `0194b080-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

let ch: ClickHouseContainer | undefined;

const statements = (sql: string) =>
  sql
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.split('\n').every((l) => l.trim().startsWith('--') || l.trim() === ''));
const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const asUser = async (user: string, pass: string, sql: string) => {
  const res = await fetch(`${ch!.url}/`, { method: 'POST', headers: { authorization: basic(user, pass) }, body: sql });
  return { ok: res.ok, text: await res.text() };
};
const rowsOf = async <T>(sql: string): Promise<T[]> => (JSON.parse(await ch!.exec(`${sql} FORMAT JSON`)) as { data: T[] }).data;

const writer = () => new ClickHouseBotSampleLedger({ baseUrl: ch!.url, user: 'bot_sample_writer', password: WRITER_PASSWORD });
const reader = () => new ClickHouseBotReviewSource({ baseUrl: ch!.url, user: 'an_ops_reader', password: READER_PASSWORD });

let offset = 0;
function batchOf(topic: string, records: DecodedBotSampleEvent[]): ClosedBatch<DecodedBotSampleEvent> {
  const first = offset;
  offset += records.length;
  return {
    topic,
    partition: 0,
    firstOffset: String(first),
    lastOffset: String(offset - 1),
    dedupToken: `${topic}:0:${first}:${offset - 1}`,
    records: records.map((value, i) => ({ topic, partition: 0, offset: String(first + i), timestamp: String(T0), value })),
    rejected: [],
  };
}

const verdict = (o: Record<string, unknown>): DecodedBotSampleEvent => ({
  record: 'TrustVerdict',
  value: {
    eventId: EVENT,
    queueEntryId: null,
    pid: null,
    journeyId: null,
    deviceRef: 'k1.must-not-load',
    refMissing: false,
    category: 'PASS',
    action: 'ALLOW',
    source: 'REALTIME',
    shadow: false,
    reviewBatch: null,
    appliedVerdict: null,
    pairedEventKey: null,
    occurredAt: T0,
    ...o,
  },
});
const queued = (eventId: string, queueEntryId: string, pid: string, enteredAt: number, n: number): DecodedBotSampleEvent => ({
  record: 'QueueEntryRecord',
  value: { eventId, queueEntryId, journeyId: key(0xf000 + n), pid, number: n, entryMode: 'ONSALE', enteredAt, admittedAt: enteredAt + 60_000, verifyRoute: 'NONE', eventKey: key(0xe000 + n) },
});

// 회차 EVENT의 사건들. q1은 판정 두 번(늦은 A1이 후보), q2는 그림자도 통과, q3은 적용 통과·그림자 추가 검증,
// q4는 적용·그림자 모두 추가 검증에 근거(추가 검증 실패·사후 봇 라벨)가 둘, q5는 적용 추가 검증만(후보 아님), q6은 대기 기록 없음(후보 아님)
const verdicts: DecodedBotSampleEvent[] = [
  verdict({ queueEntryId: 'q1', eventKey: key(0xa0), occurredAt: T0 }),
  verdict({ queueEntryId: 'q1', eventKey: key(0xa1), occurredAt: T0 + 2 * 60_000 }),
  verdict({ queueEntryId: 'q2', eventKey: key(0xa2), occurredAt: T0 + 3 * 60_000 }),
  verdict({ queueEntryId: 'q2', eventKey: key(0xb2), shadow: true, action: 'NONE', pairedEventKey: key(0xa2), occurredAt: T0 + 3 * 60_000 }),
  verdict({ queueEntryId: 'q3', eventKey: key(0xa3), occurredAt: T0 + 4 * 60_000 }),
  verdict({ queueEntryId: 'q3', eventKey: key(0xb3), shadow: true, category: 'CHALLENGED', action: 'NONE', pairedEventKey: key(0xa3), occurredAt: T0 + 4 * 60_000 }),
  verdict({ queueEntryId: 'q4', eventKey: key(0xa4), category: 'CHALLENGED', action: 'CHALLENGE', occurredAt: T0 + 5 * 60_000 }),
  verdict({ queueEntryId: 'q4', eventKey: key(0xb4), shadow: true, category: 'CHALLENGED', action: 'NONE', pairedEventKey: key(0xa4), occurredAt: T0 + 5 * 60_000 }),
  verdict({ queueEntryId: 'q4', eventKey: key(0xc4), category: 'CHALLENGE_FAILED', action: 'BLOCK', occurredAt: T0 + 6 * 60_000 }),
  verdict({ queueEntryId: null, pid: 'pid-4', eventKey: key(0xd4), category: 'LABELED_BOT', action: 'NONE', source: 'POST_LABEL', occurredAt: T0 + 2 * DAY }),
  verdict({ queueEntryId: 'q5', eventKey: key(0xa5), category: 'CHALLENGED', action: 'CHALLENGE', occurredAt: T0 + 7 * 60_000 }),
  verdict({ queueEntryId: 'q6', eventKey: key(0xa6), occurredAt: T0 + 8 * 60_000 }),
  // 다른 회차: 방금 열린 회차(배정 시점 전)
  verdict({ eventId: FRESH_EVENT, queueEntryId: 'f1', eventKey: key(0xaf1), occurredAt: T0 + 25 * HOUR - HOUR }),
];
const queues: DecodedBotSampleEvent[] = [
  queued(EVENT, 'q1', 'pid-1', T0 + 10 * 60_000, 1),
  queued(EVENT, 'q2', 'pid-2', T0 + 11 * 60_000, 2),
  queued(EVENT, 'q3', 'pid-3', T0 + 12 * 60_000, 3),
  queued(EVENT, 'q4', 'pid-4', T0 + 13 * 60_000, 4),
  queued(EVENT, 'q5', 'pid-5', T0 + 14 * 60_000, 5),
  queued(FRESH_EVENT, 'f1', 'pid-f1', T0 + 25 * HOUR - HOUR, 6),
];

beforeAll(async () => {
  ch = await startClickHouse({ name: `${process.env.PEAKET_TEST_CONTAINER_PREFIX ?? 'w7-BOT080-'}ch-${Math.random().toString(36).slice(2, 8)}` });
  // 0001의 비밀번호 자리는 시험 값으로 채운다(운영은 배포가 Secrets Manager 값으로 채운다)
  const users = readFileSync(join(ROOT, 'data/clickhouse/analytics/0001_users.sql'), 'utf8')
    .replace('${PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD}', READER_PASSWORD)
    .replace(/\$\{PEAKET_ANALYTICS_[A-Z_]+_PASSWORD\}/g, 'unused-test');
  for (const s of statements(users)) await ch.exec(s);
  const ledger = readFileSync(join(ROOT, 'data/clickhouse/analytics/0004_bot_sample_review.sql'), 'utf8').replace('${PEAKET_ANALYTICS_BOT_SAMPLE_WRITER_PASSWORD}', WRITER_PASSWORD);
  // 재적용해도 같은 결과(IF NOT EXISTS)인지 두 번 돌린다
  for (let i = 0; i < 2; i++) for (const s of statements(ledger)) await ch.exec(s);

  const sink = new BotSampleSink({ ledger: writer() });
  const vBatch = batchOf('telemetry.trust-verdicts', verdicts);
  const qBatch = batchOf('telemetry.queue', queues);
  await sink.write(vBatch);
  await sink.write(qBatch);
  // 적어도 한 번 전달: 같은 묶음을 다시 받아도 사본이 늘지 않는다
  await sink.write(vBatch);
  await sink.write(qBatch);
}, 180_000);

afterAll(() => {
  ch?.stop();
});

describe('FR-049 BOT-080 표본 후보 원장(실제 ClickHouse)', () => {
  test('FR-049 BOT-080 ④ DDL·적재·원장 만들기·읽기 어댑터 왕복: 묶음·적용 판정·pid·타임라인·근거가 맞다', async () => {
    // 사본에는 근거·적용·그림자 판정 13건과 대기 기록 6건만 있다(다시 받은 묶음은 걸렀다). 조사 칸은 없다
    expect(await rowsOf<{ n: string }>('SELECT count() AS n FROM trust.bot_sample_verdict FINAL')).toEqual([{ n: '13' }]);
    expect(await rowsOf<{ n: string }>('SELECT count() AS n FROM trust.bot_sample_queue FINAL')).toEqual([{ n: '6' }]);
    expect(await ch!.exec("SELECT count() FROM system.columns WHERE database = 'trust' AND name IN ('journey_id', 'device_ref')")).toBe('0\n');

    const built = await writer().build(EVENT);
    expect(built).toEqual({ built: true, rows: 4 });

    const source = reader();
    expect(await source.population({ eventId: EVENT, reviewKind: 'PASSED_SAMPLE' })).toBe(2);
    expect(await source.population({ eventId: EVENT, reviewKind: 'HUMAN_BASELINE', bundle: 'SHADOW_CHALLENGED' })).toBe(2);
    const all = [
      ...(await source.candidates({ eventId: EVENT, reviewKind: 'HUMAN_BASELINE', bundle: 'PASSED', limit: 10 })),
      ...(await source.candidates({ eventId: EVENT, reviewKind: 'HUMAN_BASELINE', bundle: 'SHADOW_CHALLENGED', limit: 10 })),
    ].sort((a, b) => a.verdictEventKey.localeCompare(b.verdictEventKey));
    expect(all.map((c) => [c.verdictEventKey, c.reviewBatch, c.appliedVerdict, c.pid])).toEqual([
      [key(0xa1), 'PASSED', 'ALLOW', 'pid-1'],
      [key(0xa2), 'PASSED', 'ALLOW', 'pid-2'],
      [key(0xa3), 'SHADOW_CHALLENGED', 'ALLOW', 'pid-3'],
      [key(0xa4), 'SHADOW_CHALLENGED', 'CHALLENGE', 'pid-4'],
    ]);
    for (const c of all) {
      expect(c.sessionRef).toMatch(/^s_[0-9a-f]{16}$/);
      expect(c.openAtMs).toBe(T0);
      expect(c.riskBand).toBeNull();
      expect(c.behaviorSummaryBand).toBeNull();
    }
    expect(new Set(all.map((c) => c.sessionRef)).size).toBe(4);
    const q1 = all[0]!;
    expect(q1.occurredAtMs).toBe(T0 + 2 * 60_000);
    expect(q1.timeline).toEqual([{ step: 'ENTRY', atMs: T0 + 10 * 60_000 }]);
    expect(q1.evidenceAvailable).toEqual([]);
    expect(all[3]!.evidenceAvailable).toEqual(['POST_LABEL', 'VERIFICATION_FAILED']);
    // pid는 판정할 때 판정 키로만 읽는다
    expect(await source.pidOf({ eventId: EVENT, verdictEventKey: key(0xa3) })).toBe('pid-3');
    expect(await source.pidOf({ eventId: EVENT, verdictEventKey: key(0xa5) })).toBeUndefined();
    // 보존 기한은 오픈 + 30일이다
    expect(await rowsOf<{ d: string }>(`SELECT DISTINCT toUnixTimestamp64Milli(retain_until) - toUnixTimestamp64Milli(open_at) AS d FROM trust.bot_sample_review WHERE event_id = '${EVENT}'`)).toEqual([{ d: String(30 * DAY) }]);
  });

  test('FR-049 BOT-080 ⑤ 원장 만들기는 회차마다 한 번이고 다시 돌려도 행이 늘지 않는다', async () => {
    const again = await writer().build(EVENT);
    expect(again).toEqual({ built: false, rows: 4 });
    expect(await rowsOf<{ n: string }>(`SELECT count() AS n FROM trust.bot_sample_review WHERE event_id = '${EVENT}'`)).toEqual([{ n: '4' }]);
    // 후보가 없는 회차는 만들 것이 없다
    expect(await writer().build(key(0x9999))).toEqual({ built: false, rows: 0 });
  });

  test('FR-049 BOT-080 ⑥ 보존(오픈 + 30일)이 지나면 세션 가명·pid를 지우고 묶음·적용 판정별 수만 남는다', async () => {
    const old = T0 - 40 * DAY;
    const iso = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');
    const row = (n: number, batch: string, applied: string) =>
      `('${OLD_EVENT}', '${batch}', '${applied}', '${key(0x7000 + n)}', 's_${n.toString(16).padStart(16, '0')}', 'pid-old-${n}', '', '', '[{"step":"ENTRY","atMs":${old}}]', ['VERIFICATION_FAILED'], '${iso(old)}', '${iso(old)}', '${iso(old + 30 * DAY)}', 1)`;
    const insert = `INSERT INTO trust.bot_sample_review (event_id, review_batch, applied_verdict, verdict_event_key, session_ref, pid, risk_band, behavior_summary_band, timeline, evidence_available, occurred_at, open_at, retain_until, sessions) VALUES ${[
      row(1, 'PASSED', 'ALLOW'),
      row(2, 'PASSED', 'ALLOW'),
      row(3, 'PASSED', 'ALLOW'),
      row(4, 'SHADOW_CHALLENGED', 'CHALLENGE'),
    ].join(', ')}`;
    const w = await asUser('bot_sample_writer', WRITER_PASSWORD, insert);
    expect(w.ok, w.text).toBe(true);
    await ch!.exec('OPTIMIZE TABLE trust.bot_sample_review FINAL');
    const left = await rowsOf<Record<string, unknown>>(
      `SELECT review_batch, applied_verdict, toString(verdict_event_key) AS k, session_ref, pid, timeline, evidence_available, sessions
       FROM trust.bot_sample_review WHERE event_id = '${OLD_EVENT}' ORDER BY review_batch`,
    );
    expect(left).toEqual([
      { review_batch: 'PASSED', applied_verdict: 'ALLOW', k: '00000000-0000-0000-0000-000000000000', session_ref: '', pid: '', timeline: '', evidence_available: [], sessions: '3' },
      { review_batch: 'SHADOW_CHALLENGED', applied_verdict: 'CHALLENGE', k: '00000000-0000-0000-0000-000000000000', session_ref: '', pid: '', timeline: '', evidence_available: [], sessions: '1' },
    ]);
    // 기한이 남은 회차는 그대로다
    expect(await rowsOf<{ n: string }>(`SELECT count() AS n FROM trust.bot_sample_review WHERE event_id = '${EVENT}' AND pid != ''`)).toEqual([{ n: '4' }]);
    // 읽기 어댑터는 접힌 줄을 후보로 내지 않는다
    const source = reader();
    expect(await source.candidates({ eventId: OLD_EVENT, reviewKind: 'PASSED_SAMPLE', limit: 10 })).toEqual([]);
    expect(await source.pidOf({ eventId: OLD_EVENT, verdictEventKey: key(0x7001) })).toBeUndefined();
  });

  test('FR-049 BOT-080 ⑦ an_ops_reader는 원장만 읽고, 쓰기 사용자는 trust의 세 표만 다룬다', async () => {
    const r = (sql: string) => asUser('an_ops_reader', READER_PASSWORD, sql);
    expect((await r('SELECT count() FROM trust.bot_sample_review')).ok).toBe(true);
    for (const sql of ['SELECT pid FROM trust.bot_sample_queue', 'SELECT pid FROM trust.bot_sample_verdict', `INSERT INTO trust.bot_sample_review (event_id) VALUES ('${EVENT}')`]) {
      const res = await r(sql);
      expect(res.ok, sql).toBe(false);
      expect(res.text, sql).toMatch(/ACCESS_DENIED|READONLY|Not enough privileges|readonly/i);
    }
    // 다른 층의 표가 있어도 쓰기 사용자는 읽지도 넣지도 못한다(표가 없어서가 아니라 권한으로 막히는지 보려고 먼저 만든다)
    await ch!.exec('CREATE TABLE IF NOT EXISTS gold.bot080_probe (a UInt8) ENGINE = Memory');
    await ch!.exec('CREATE TABLE IF NOT EXISTS bronze.bot080_probe (a UInt8) ENGINE = Memory');
    const w = (sql: string) => asUser('bot_sample_writer', WRITER_PASSWORD, sql);
    expect((await w('SELECT count() FROM trust.bot_sample_queue')).ok).toBe(true);
    for (const sql of [
      'CREATE TABLE trust.x (a UInt8) ENGINE = Memory',
      'ALTER TABLE trust.bot_sample_review DELETE WHERE 1',
      'DROP TABLE trust.bot_sample_queue',
      'SELECT count() FROM gold.bot080_probe',
      'INSERT INTO bronze.bot080_probe VALUES (1)',
    ]) {
      const res = await w(sql);
      expect(res.ok, sql).toBe(false);
      expect(res.text, sql).toMatch(/ACCESS_DENIED|Not enough privileges/);
    }
  });

  test('FR-049 BOT-080 ⑧ 배정 작업은 오픈 24시간 뒤의 회차만 원장을 만들고 두 종류 배치를 만든다', async () => {
    const store = new MemoryBotReviewStore();
    const source = reader();
    const now = T0 + 25 * HOUR;
    let seq = 0;
    const run = new RunDueBotReviewAssignments({
      ledger: writer(),
      source,
      assign: new AssignBotReviewSamples({ store, source, now: () => now, newSeed: () => 'seed-due', newId: () => key(0x5000 + seq++) }),
      now: () => now,
    });
    const results = await run.run();
    // 방금 열린 FRESH_EVENT는 아직이다. EVENT는 원장이 이미 있어 다시 만들지 않고 배치만 만든다
    expect(results).toEqual([
      {
        eventId: EVENT,
        built: false,
        ledgerRows: 4,
        assignments: [
          { reviewKind: 'PASSED_SAMPLE', batchId: expect.any(String), created: true, sampleCount: 2, populationCount: 2 },
          { reviewKind: 'HUMAN_BASELINE', batchId: expect.any(String), created: true, sampleCount: 4, populationCount: 4 },
        ],
      },
    ]);
    const batch = await store.findBatch(EVENT, 'PASSED_SAMPLE');
    expect(batch?.retentionUntilMs).toBe(T0 + 30 * DAY);
    expect(batch?.r2DueAtMs).toBe(T0 + 7 * DAY);
    // 다시 돌려도 배치는 그대로다
    const second = await run.run();
    expect(second[0]!.assignments.map((a) => a.created)).toEqual([false, false]);
    expect(await rowsOf<{ n: string }>(`SELECT count() AS n FROM trust.bot_sample_review WHERE event_id = '${FRESH_EVENT}'`)).toEqual([{ n: '0' }]);
  });
});
