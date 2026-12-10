// 접속기록 하루 탐지 작업(OPS-275, FR-064, internal-management-plan §4.1~§4.3).
// 메모리 저장소로 점검 행 생성·재사용, BULK·REPEAT_DOWNLOAD 탐지, 같은 날 중복 방지, 경계(2회·9,999건)를 본다.
import { randomUUID } from 'node:crypto';
import type { PlatformLogger } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryAuditChain, MemoryAdminDataAccessStore, type AdminDataAccessRow } from '../src/modules/audit/index.js';
import { MemoryComplianceRecords } from '../src/modules/compliance/adapters/memory-compliance-records.js';
import { AccessReviewSweepJob, accessReviewPeriodBounds } from '../src/jobs/access-review.js';
import { MemoryAccessReviewStore, accessReviewPolicyFromEnv, pickReviewer } from '../src/modules/access-review/index.js';

const NOW = Date.parse('2026-12-03T03:00:00.000Z'); // 2026-12-03 12:00 KST
const HOUR = 60 * 60 * 1000;
const ADMIN = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';
const REVIEWER = '33333333-3333-4333-8333-333333333333';

function harness(reviewerId: string | null = REVIEWER) {
  const warns: { fields: unknown; msg: string }[] = [];
  const logger = {
    warn: (fields: unknown, msg: string) => void warns.push({ fields, msg }),
    error: () => undefined,
    info: () => undefined,
  } as unknown as PlatformLogger;
  const chain = new MemoryAuditChain();
  const access = new MemoryAdminDataAccessStore(chain);
  const records = new MemoryComplianceRecords();
  const job = new AccessReviewSweepJob({ access, records, reviewerId: reviewerId ?? undefined, logger });
  return { job, access, records, warns };
}

function download(over: Partial<AdminDataAccessRow> = {}): AdminDataAccessRow {
  const occurredAtMs = over.occurredAtMs ?? NOW - HOUR;
  return {
    id: randomUUID(),
    adminAccountId: ADMIN,
    actorRole: 'commander',
    promoterId: null,
    action: 'DOWNLOAD',
    targetKind: 'ATTENDEE_LIST',
    eventId: EVENT,
    filter: { status: 'PAID' },
    occurredAtMs,
    reason: '업무상 명단 확인',
    targetCount: 100,
    format: 'CSV',
    sourceIp: '203.0.113.10',
    sourceService: 'ops-svc',
    recordedAtMs: occurredAtMs,
    retainUntilMs: occurredAtMs + 2 * 365 * 24 * HOUR,
    ...over,
  };
}

describe('AccessReviewSweepJob', () => {
  test('OPS-275 ① PEAKET_ACCESS_REVIEW_REVIEWER가 없거나 UUID가 아니면 0행이고 경고만 남긴다', async () => {
    for (const reviewerId of [null, '', 'not-a-uuid']) {
      const { job, records, warns } = harness(reviewerId);
      const run = await job.runOnce(NOW);
      expect(run).toMatchObject({ period: null, reviewId: null, createdReview: false, findingsCreated: 0, findingsSkipped: 0 });
      expect(await records.listAccessReviews({})).toHaveLength(0);
      expect(records.findings.size).toBe(0);
      expect(warns.some((w) => w.msg.includes('PEAKET_ACCESS_REVIEW_REVIEWER'))).toBe(true);
    }
  });

  test('OPS-275 ② 이번 달 점검 행을 만들고, window_from은 직전 점검의 window_to·없으면 그달 1일 00:00 KST다', async () => {
    const first = harness();
    const created = await first.job.runOnce(NOW);
    expect(created).toMatchObject({ period: '2026-12', createdReview: true });
    const review = (await first.records.listAccessReviews({ period: '2026-12' }))[0]!;
    const bounds = accessReviewPeriodBounds('2026-12');
    expect(review).toMatchObject({
      reviewId: created.reviewId,
      period: '2026-12',
      windowFromMs: Date.parse('2026-12-01T00:00:00+09:00'),
      windowToMs: NOW,
      reviewerId: REVIEWER,
      dueAtMs: Date.parse('2026-12-31T23:59:59+09:00'),
      version: 1,
    });
    expect(review.windowFromMs).toBe(bounds.periodStartMs);
    expect(review.dueAtMs).toBe(bounds.dueAtMs);

    const previousWindowTo = Date.parse('2026-11-30T14:59:59.000Z');
    const second = harness();
    await second.records.insertAccessReview({
      reviewId: randomUUID(),
      period: '2026-11',
      windowFromMs: Date.parse('2026-11-01T00:00:00+09:00'),
      windowToMs: previousWindowTo,
      reviewerId: REVIEWER,
      dueAtMs: Date.parse('2026-11-30T23:59:59+09:00'),
      completedAtMs: Date.parse('2026-11-30T15:00:00.000Z'),
      version: 1,
      createdAtMs: previousWindowTo - HOUR,
      updatedAtMs: previousWindowTo,
    });
    await second.job.runOnce(NOW);
    expect((await second.records.listAccessReviews({ period: '2026-12' }))[0]!.windowFromMs).toBe(previousWindowTo);
  });

  test('OPS-275 ③ 같은 계정·회차·대상 종류·거른 조건의 DOWNLOAD가 24시간 안 3회면 REPEAT_DOWNLOAD 이상 건을 만든다', async () => {
    const { job, access, records } = harness();
    for (const at of [NOW - 3 * HOUR, NOW - 2 * HOUR, NOW - HOUR]) await access.record(download({ occurredAtMs: at }));
    const run = await job.runOnce(NOW);
    expect(run.findingsCreated).toBe(1);
    const findings = await records.findingsOfReview(run.reviewId!);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: 'REPEAT_DOWNLOAD', subjectAccountId: ADMIN, detectedAtMs: NOW, selfReviewDemo: false });
    expect(findings[0]!.reason).toBeUndefined();
  });

  test('OPS-275 ④ 한 번에 1만 건 이상 내려받으면 BULK_DOWNLOAD 이상 건을 만든다', async () => {
    const { job, access, records } = harness();
    await access.record(download({ targetCount: 10_000 }));
    const run = await job.runOnce(NOW);
    const findings = await records.findingsOfReview(run.reviewId!);
    expect(findings.map((f) => f.rule)).toEqual(['BULK_DOWNLOAD']);
    expect(findings[0]).toMatchObject({ subjectAccountId: ADMIN, detectedAtMs: NOW });
  });

  test('OPS-275 ⑤ 첫 실행 뒤에 쌓인 내려받기도 다음 날 실행에서 읽는다', async () => {
    const { job, access, records } = harness();
    await access.record(download({ occurredAtMs: NOW - 2 * HOUR }));
    await access.record(download({ occurredAtMs: NOW - HOUR }));
    expect((await job.runOnce(NOW)).findingsCreated).toBe(0);
    await access.record(download({ occurredAtMs: NOW + HOUR }));
    const nextDay = await job.runOnce(NOW + 2 * HOUR);
    expect(nextDay.findingsCreated).toBe(1);
    expect((await records.findingsOfReview(nextDay.reviewId!)).map((f) => f.rule)).toEqual(['REPEAT_DOWNLOAD']);
    // 같은 달에 다시 돌아도 같은 규칙·대상 finding을 또 만들지 않는다.
    const again = await job.runOnce(NOW + 4 * HOUR);
    expect(again).toMatchObject({ findingsCreated: 0, findingsSkipped: 1 });
    expect(await records.findingsOfReview(nextDay.reviewId!)).toHaveLength(1);
    // 읽은 끝을 전진시켜 다음 달 점검이 같은 구간을 다시 훑지 않는다.
    expect((await records.listAccessReviews({ period: '2026-12' }))[0]!.windowToMs).toBe(NOW + 4 * HOUR);
    const january = await job.runOnce(Date.parse('2027-01-02T03:00:00.000Z'));
    expect((await records.listAccessReviews({ period: '2027-01' }))[0]!.windowFromMs).toBe(NOW + 4 * HOUR);
    expect(january.reviewId).not.toBe(again.reviewId);
  });

  test('OPS-275 ⑨ window_from 경계를 걸친 REPEAT_DOWNLOAD는 세 번째 행이 구간 안이면 잡고, 전부 앞이면 잡지 않는다', async () => {
    const { job, access, records } = harness();
    const reviewId = randomUUID();
    await records.insertAccessReview({
      reviewId,
      period: '2026-12',
      windowFromMs: NOW - 2 * HOUR,
      windowToMs: NOW - HOUR,
      reviewerId: REVIEWER,
      dueAtMs: Date.parse('2026-12-31T23:59:59+09:00'),
      version: 1,
      createdAtMs: NOW - 2 * HOUR,
      updatedAtMs: NOW - 2 * HOUR,
    });
    // 경계 전 2건 + 구간 안 1건: lookback으로 세어 finding을 만든다.
    for (const at of [NOW - 2.5 * HOUR, NOW - 1.5 * HOUR, NOW - 0.5 * HOUR]) await access.record(download({ occurredAtMs: at }));
    const run = await job.runOnce(NOW);
    expect(run.findingsCreated).toBe(1);

    // 전부 구간 앞인 묶음은 이번 review의 finding이 아니다.
    const second = harness();
    const reviewId2 = randomUUID();
    await second.records.insertAccessReview({
      reviewId: reviewId2,
      period: '2026-12',
      windowFromMs: NOW - 2 * HOUR,
      windowToMs: NOW - HOUR,
      reviewerId: REVIEWER,
      dueAtMs: Date.parse('2026-12-31T23:59:59+09:00'),
      version: 1,
      createdAtMs: NOW - 2 * HOUR,
      updatedAtMs: NOW - 2 * HOUR,
    });
    for (const at of [NOW - 4 * HOUR, NOW - 3 * HOUR, NOW - 2.5 * HOUR]) await second.access.record(download({ occurredAtMs: at }));
    expect((await second.job.runOnce(NOW)).findingsCreated).toBe(0);
  });

  test('OPS-275 ⑩ window_to 전진은 앞으로만 하고 늦은 실행이 뒤로 돌리지 않는다', async () => {
    const { job, records } = harness();
    const run = await job.runOnce(NOW);
    await records.advanceAccessReviewWindow(run.reviewId!, NOW - HOUR);
    expect((await records.listAccessReviews({ period: '2026-12' }))[0]!.windowToMs).toBe(NOW);
  });

  test('OPS-275 ⑥ 같은 날 다시 실행해도 점검 행과 이상 건이 늘지 않는다', async () => {
    const { job, access, records } = harness();
    for (const at of [NOW - 3 * HOUR, NOW - 2 * HOUR, NOW - HOUR]) await access.record(download({ occurredAtMs: at }));
    const first = await job.runOnce(NOW);
    const second = await job.runOnce(NOW + 2 * HOUR);
    expect(first.findingsCreated).toBe(1);
    expect(second).toMatchObject({ reviewId: first.reviewId, createdReview: false, findingsCreated: 0, findingsSkipped: 1 });
    expect(await records.listAccessReviews({ period: '2026-12' })).toHaveLength(1);
    expect(await records.findingsOfReview(first.reviewId!)).toHaveLength(1);
  });

  test('OPS-275 ⑦ 경계(2회, 9,999건)는 이상 건이 아니고, 조건이 다르면 합산하지 않는다', async () => {
    const { job, access, records } = harness();
    await access.record(download({ occurredAtMs: NOW - 3 * HOUR }));
    await access.record(download({ occurredAtMs: NOW - 2 * HOUR }));
    await access.record(download({ occurredAtMs: NOW - HOUR, targetCount: 9_999, filter: { status: 'REFUNDED' } }));
    await access.record(download({ occurredAtMs: NOW - 30 * 60 * 1000, filter: { status: 'CANCELED' } }));
    await access.record(download({ occurredAtMs: NOW - 20 * 60 * 1000, filter: { status: 'CANCELED' } }));
    const run = await job.runOnce(NOW);
    expect(run.findingsCreated).toBe(0);
    expect(await records.findingsOfReview(run.reviewId!)).toHaveLength(0);
  });

  test('OPS-275 ⑧ DOWNLOAD가 아닌 행과 24시간을 넘긴 3회는 탐지하지 않는다', async () => {
    const { job, access, records } = harness();
    await access.record(download({ action: 'VIEW_UNMASKED', targetCount: 20_000 }));
    await access.record(download({ occurredAtMs: NOW - 26 * HOUR }));
    await access.record(download({ occurredAtMs: NOW - 2 * HOUR }));
    await access.record(download({ occurredAtMs: NOW - HOUR }));
    const run = await job.runOnce(NOW);
    expect(run.findingsCreated).toBe(0);
    expect(await records.findingsOfReview(run.reviewId!)).toHaveLength(0);
  });
});

describe('AccessReviewSweepJob — 근무 일정·허용 IP·근거·점검자·실행 기록(OPS-275 잔여)', () => {
  const OTHER = '55555555-5555-4555-8555-555555555555';
  const policy = accessReviewPolicyFromEnv({
    PEAKET_ACCESS_REVIEW_WORK_SCHEDULE: JSON.stringify({ roles: { commander: ['MON-FRI 09:00-18:00'] } }),
    PEAKET_OPS_ALLOWED_IPS: '203.0.113.0/24',
  });

  function full(o: { reviewers?: readonly string[] | Error; policy?: typeof policy } = {}) {
    const logger = { warn: () => undefined, error: () => undefined, info: () => undefined } as unknown as PlatformLogger;
    const chain = new MemoryAuditChain();
    const access = new MemoryAdminDataAccessStore(chain);
    const records = new MemoryComplianceRecords();
    const store = new MemoryAccessReviewStore();
    const reviewers = o.reviewers;
    const job = new AccessReviewSweepJob({
      access,
      records,
      reviewerId: REVIEWER, // 점검자 목록이 있으면 환경 값은 쓰지 않는다
      reviewers: {
        activeReviewers: async () => {
          if (reviewers instanceof Error) throw reviewers;
          return reviewers ?? [OTHER];
        },
      },
      policy: o.policy ?? policy,
      evidence: store,
      runs: store,
      runner: 'CRONJOB',
      logger,
    });
    return { job, access, records, store };
  }

  test('OPS-275 ⑫⑬ 근무 일정 밖·허용 IP 밖 접근을 OFF_HOURS·OUTSIDE_IP 이상 건과 근거로 남긴다', async () => {
    const { job, access, records, store } = full();
    // 2026-12-03(목) 02:00 KST, 허용 대역 밖에서 가린 값 열람
    const at = Date.parse('2026-12-03T02:00:00+09:00');
    const row = download({ action: 'VIEW_UNMASKED', targetKind: 'FAN_PROFILE', eventId: null, reason: '분쟁 확인', format: null, targetCount: 1, occurredAtMs: at, sourceIp: '198.51.100.23' });
    await access.record(row);
    const run = await job.runOnce(NOW);
    expect(run).toMatchObject({ result: 'SUCCESS', findingsCreated: 2, rulesUnconfigured: [] });
    const findings = await records.findingsOfReview(run.reviewId!);
    expect(findings.map((f) => f.rule).sort()).toEqual(['OFF_HOURS', 'OUTSIDE_IP']);
    for (const f of findings) {
      const e = await store.evidenceOf(f.findingId);
      expect(e).toMatchObject({ findingId: f.findingId, rule: f.rule, accessCount: 1, targetCountTotal: 1, firstOccurredAtMs: at, lastOccurredAtMs: at, accessIds: [row.id], updatedAtMs: NOW });
      expect(e!.kstHours).toEqual(f.rule === 'OFF_HOURS' ? [2] : []);
      expect(e!.sourceNetworks).toEqual(f.rule === 'OUTSIDE_IP' ? ['198.51.100.0/24'] : []);
      expect(JSON.stringify(e)).not.toContain('198.51.100.23');
    }
    expect(store.runs).toEqual([
      expect.objectContaining({ runner: 'CRONJOB', result: 'SUCCESS', period: '2026-12', findingsCreated: 2, findingsSkipped: 0, rulesUnconfigured: [], finishedAtMs: NOW }),
    ]);
  });

  test('OPS-275 ⑫ 설정이 없으면 두 규칙을 돌리지 않고 실행 기록에 설정 없음으로 남긴다', async () => {
    const { job, access, store } = full({ policy: accessReviewPolicyFromEnv({}) });
    await access.record(download({ occurredAtMs: Date.parse('2026-12-03T02:00:00+09:00'), sourceIp: '198.51.100.23' }));
    const run = await job.runOnce(NOW);
    expect(run).toMatchObject({ result: 'SUCCESS', findingsCreated: 0, rulesUnconfigured: ['OFF_HOURS', 'OUTSIDE_IP'] });
    expect(store.runs[0]).toMatchObject({ result: 'SUCCESS', rulesUnconfigured: ['OFF_HOURS', 'OUTSIDE_IP'] });
  });

  test('OPS-275 ⑭ 다음 날 근거는 누적 건수로 갱신되고, 이미 있는 이상 건은 다시 만들지 않는다', async () => {
    const { job, access, records, store } = full();
    for (const at of [NOW - 3 * HOUR, NOW - 2 * HOUR, NOW - HOUR]) await access.record(download({ occurredAtMs: at }));
    const first = await job.runOnce(NOW);
    const [repeat] = (await records.findingsOfReview(first.reviewId!)).filter((f) => f.rule === 'REPEAT_DOWNLOAD');
    expect(await store.evidenceOf(repeat!.findingId)).toMatchObject({ rule: 'REPEAT_DOWNLOAD', accessCount: 3, targetCountTotal: 300, firstOccurredAtMs: NOW - 3 * HOUR, lastOccurredAtMs: NOW - HOUR });

    await access.record(download({ occurredAtMs: NOW + HOUR }));
    const next = await job.runOnce(NOW + 20 * HOUR);
    expect(next).toMatchObject({ findingsCreated: 0, findingsSkipped: 1 });
    expect(await store.evidenceOf(repeat!.findingId)).toMatchObject({ accessCount: 4, targetCountTotal: 400, lastOccurredAtMs: NOW + HOUR, updatedAtMs: NOW + 20 * HOUR });
  });

  test('OPS-275 ⑮ 점검자는 살아 있는 ACCESS_REVIEWER 지정에서 달마다 돌려 고르고, 환경 값은 쓰지 않는다', async () => {
    const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const { job, records } = full({ reviewers: [b, a] });
    await job.runOnce(NOW); // 2026-12: (2026×12 + 12) mod 2 = 0 → a
    await job.runOnce(Date.parse('2027-01-02T03:00:00.000Z')); // 2027-01: 나머지 1 → b
    expect((await records.listAccessReviews({ period: '2026-12' }))[0]!.reviewerId).toBe(a);
    expect((await records.listAccessReviews({ period: '2027-01' }))[0]!.reviewerId).toBe(b);
    expect(pickReviewer([b, a], '2026-12')).toBe(a);
  });

  test('OPS-275 ⑮ 지정된 점검자가 없으면 점검 행을 만들지 않고 SKIPPED(NO_REVIEWER)로 남긴다', async () => {
    const { job, access, records, store } = full({ reviewers: [] });
    await access.record(download({ targetCount: 10_000 }));
    const run = await job.runOnce(NOW);
    expect(run).toMatchObject({ result: 'SKIPPED', period: null, reviewId: null, findingsCreated: 0 });
    expect(await records.listAccessReviews({})).toHaveLength(0);
    expect(store.runs).toEqual([expect.objectContaining({ result: 'SKIPPED', reason: 'NO_REVIEWER', findingsCreated: 0 })]);
  });

  test('OPS-275 ⑰ 실행이 실패하면 FAILURE(ERROR)를 남기고 오류를 그대로 던진다', async () => {
    const { job, store } = full({ reviewers: new Error('identity 끊김') });
    await expect(job.runOnce(NOW)).rejects.toThrow('identity 끊김');
    expect(store.runs).toEqual([expect.objectContaining({ result: 'FAILURE', reason: 'ERROR', findingsCreated: 0 })]);
  });
});
