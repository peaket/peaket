// BOT-080-t1 표본 검토 잔여 시험(BAT-197 BOT-080, FR-049, ADR-0406).
// ② HUMAN_BASELINE의 PASSED 표본은 이미 판정한 세션의 판정을 재사용하고 ApplyLabel을 두 번 부르지 않는다.
// ③ sampleView는 PASSED_SAMPLE도 위험 점수 범주·행동 요약 범주를 null로 준다.
// ④ 두 reviewKind 모두 BOT 판정에 근거 종류가 하나 이상 필요하고, 없으면 422이며 라벨을 부르지 않는다.
// 실제 MemoryBotReviewStore·RecordBotReviewJudgement·sampleView를 부르고, 라벨만 대역으로 둔다.
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { FixtureBotReviewSource } from '../src/modules/bot-review/adapters/fixture-bot-review-source.js';
import { MemoryBotReviewStore } from '../src/modules/bot-review/adapters/memory-bot-review-store.js';
import { RecordBotReviewJudgement } from '../src/modules/bot-review/application/record-judgement.js';
import {
  BotReviewLabelFailure,
  BotReviewProblem,
  sampleView,
  type BotReviewBatch,
  type BotReviewSample,
  type ReviewKind,
} from '../src/modules/bot-review/domain/bot-review.js';
import type {
  ApplySampleLabelInput,
  AppliedSampleLabel,
  BotReviewLog,
  TrustLabels,
} from '../src/modules/bot-review/domain/ports.js';

const NOW = Date.parse('2026-12-07T00:00:00.000Z');
const DAY = 86_400_000;
const EVENT = '0194b197-0000-7000-8000-0000000000f1';
const ACTOR = '0194b045-0000-7000-8000-0000000000a1';
const OPERATION = 'CREATE_BOT_REVIEW_JUDGEMENT';

const id = (n: number) => `0194b197-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

class FakeLabels implements TrustLabels {
  readonly calls: ApplySampleLabelInput[] = [];
  async apply(input: ApplySampleLabelInput): Promise<AppliedSampleLabel> {
    this.calls.push(input);
    return { changed: true, blockList: 'ADDED' };
  }
}

class RecordingLog implements BotReviewLog {
  readonly judgements: unknown[] = [];
  readonly failures: unknown[] = [];
  judgement(e: Parameters<BotReviewLog['judgement']>[0]): void {
    this.judgements.push(e);
  }
  labelFailure(e: Parameters<BotReviewLog['labelFailure']>[0]): void {
    this.failures.push(e);
  }
}

const batchOf = (reviewKind: ReviewKind, o: Partial<BotReviewBatch> = {}): BotReviewBatch => ({
  batchId: id(reviewKind === 'PASSED_SAMPLE' ? 0x10 : 0x11),
  eventId: EVENT,
  reviewKind,
  seed: `seed-${reviewKind}`,
  targetCount: 4,
  populationCount: 4,
  retentionUntilMs: NOW + 30 * DAY,
  r2DueAtMs: NOW + 7 * DAY,
  createdAtMs: NOW,
  ...o,
});

const sampleOf = (batch: BotReviewBatch, ordinal: number, o: Partial<BotReviewSample> = {}): BotReviewSample => ({
  sampleId: id(0x200 + ordinal),
  batchId: batch.batchId,
  sessionRef: `sess-${ordinal}`,
  verdictEventKey: id(0x900 + ordinal),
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

const hashOf = (body: unknown) => new Uint8Array(createHash('sha256').update(JSON.stringify(body), 'utf8').digest());
const idem = (body: unknown) => ({ accountRef: ACTOR, operation: OPERATION, key: randomUUID(), requestHash: hashOf(body) });

function candidateOf(sample: BotReviewSample) {
  return {
    sessionRef: sample.sessionRef,
    verdictEventKey: sample.verdictEventKey,
    pid: `pid-${sample.sampleId.slice(-4)}`,
    reviewBatch: sample.reviewBatch,
    appliedVerdict: sample.appliedVerdict,
    riskBand: sample.riskBand,
    behaviorSummaryBand: sample.behaviorSummaryBand,
    timeline: sample.timeline,
    evidenceAvailable: sample.evidenceAvailable,
    occurredAtMs: NOW,
    openAtMs: NOW - 3_600_000,
  };
}

async function rejectionOf(p: Promise<unknown>): Promise<BotReviewProblem> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(BotReviewProblem);
    return e as BotReviewProblem;
  }
  throw new Error('거절을 기대했는데 성공했다');
}

/** 같은 회차·같은 verdict_event_key를 가진 두 배치(PASSED_SAMPLE·HUMAN_BASELINE)와 판정기를 만든다 */
async function sharedSession() {
  const store = new MemoryBotReviewStore();
  const passed = batchOf('PASSED_SAMPLE', { batchId: id(0x11) });
  const baseline = batchOf('HUMAN_BASELINE', { batchId: id(0x12) });
  const key = id(0x910);
  const passedSample = sampleOf(passed, 1, {
    sampleId: id(0x211),
    sessionRef: 'sess-shared',
    verdictEventKey: key,
    reviewBatch: 'PASSED',
    appliedVerdict: 'ALLOW',
  });
  const baselineSample = sampleOf(baseline, 1, {
    sampleId: id(0x311),
    sessionRef: 'sess-shared',
    verdictEventKey: key,
    reviewBatch: 'PASSED',
    appliedVerdict: 'ALLOW',
  });
  await store.insertBatch(passed, [passedSample]);
  await store.insertBatch(baseline, [baselineSample]);
  const labels = new FakeLabels();
  const log = new RecordingLog();
  const app = new RecordBotReviewJudgement({
    store,
    source: new FixtureBotReviewSource([candidateOf(passedSample)]),
    labels,
    now: () => NOW,
    log,
  });
  return { store, labels, log, app, passedSample, baselineSample };
}

describe('BOT080-T1 표본 검토 잔여', () => {
  test('BOT080-T1 ② HUMAN_BASELINE PASSED 표본은 PASSED_SAMPLE에서 이미 판정한 세션의 판정을 재사용하고 ApplyLabel을 두 번 부르지 않는다', async () => {
    // PASSED_SAMPLE을 사람으로 먼저 판정한 뒤, 같은 세션의 HUMAN_BASELINE PASSED 표본을 봇으로 판정한다
    const first = await sharedSession();
    const earlier = await first.app.run({
      sampleId: first.passedSample.sampleId,
      verdict: 'HUMAN',
      evidenceKinds: [],
      actedBy: ACTOR,
      idem: idem({ sampleId: first.passedSample.sampleId }),
    });
    expect(earlier).toMatchObject({ verdict: 'HUMAN', evidenceKinds: [], labelResult: 'APPLIED' });
    expect(first.labels.calls).toHaveLength(1);
    const earlierCalls = first.labels.calls.length;

    const reused = await first.app.run({
      sampleId: first.baselineSample.sampleId,
      verdict: 'BOT',
      evidenceKinds: ['CONFIRMED_SIGNAL'],
      actedBy: ACTOR,
      idem: idem({ sampleId: first.baselineSample.sampleId }),
    });
    // 새 라벨을 부르지 않고, 앞 판정의 verdict·evidenceKinds·labelResult를 그대로 복사한다
    expect(first.labels.calls).toHaveLength(earlierCalls);
    expect(reused).toMatchObject({
      sampleId: first.baselineSample.sampleId,
      verdict: 'HUMAN',
      evidenceKinds: [],
      labelResult: 'APPLIED',
      recordedAtMs: NOW,
    });
    // 두 표본 모두 RECORDED이고 보안 로그에 어느 표본에서 재사용했는지 남는다
    expect((await first.store.findSample(first.passedSample.sampleId))?.sample.status).toBe('RECORDED');
    expect((await first.store.findSample(first.baselineSample.sampleId))?.sample.status).toBe('RECORDED');
    const logged = first.log.judgements.at(-1) as { reusedFromSampleId?: string; sampleId?: string } | undefined;
    expect(logged?.sampleId).toBe(first.baselineSample.sampleId);
    expect(logged?.reusedFromSampleId).toBe(first.passedSample.sampleId);

    // 반대 순서(사람 기준 먼저 → 통과 표본)도 라벨 1회다
    const second = await sharedSession();
    await second.app.run({
      sampleId: second.baselineSample.sampleId,
      verdict: 'HUMAN',
      evidenceKinds: [],
      actedBy: ACTOR,
      idem: idem({ sampleId: second.baselineSample.sampleId }),
    });
    expect(second.labels.calls).toHaveLength(1);
    const reverse = await second.app.run({
      sampleId: second.passedSample.sampleId,
      verdict: 'BOT',
      evidenceKinds: ['VERIFICATION_FAILED'],
      actedBy: ACTOR,
      idem: idem({ sampleId: second.passedSample.sampleId }),
    });
    expect(second.labels.calls).toHaveLength(1);
    expect(reverse).toMatchObject({
      sampleId: second.passedSample.sampleId,
      verdict: 'HUMAN',
      evidenceKinds: [],
      labelResult: 'APPLIED',
    });
    expect((await second.store.findJudgement(second.passedSample.sampleId))).toMatchObject({ verdict: 'HUMAN', evidenceKinds: [] });
  });

  test('BOT080-T1 ③ PASSED_SAMPLE 카드도 위험 점수 범주와 행동 요약 범주를 null로 준다', () => {
    const batch = batchOf('PASSED_SAMPLE', { batchId: id(0x13) });
    const sample = sampleOf(batch, 2, {
      sampleId: id(0x212),
      riskBand: 'HIGH',
      behaviorSummaryBand: 'ENTRY_FAST',
      reviewBatch: 'SHADOW_CHALLENGED',
      appliedVerdict: 'CHALLENGE',
    });
    for (const kind of ['PASSED_SAMPLE', 'HUMAN_BASELINE'] as const) {
      const view = sampleView(sample, kind);
      expect(view.riskBand, kind).toBeNull();
      expect(view.behaviorSummaryBand, kind).toBeNull();
      // 묶음·적용 판정은 API 카드에 싣지 않는다
      expect(view, kind).not.toHaveProperty('reviewBatch');
      expect(view, kind).not.toHaveProperty('appliedVerdict');
    }
  });

  test('BOT080-T1 ④ PASSED_SAMPLE의 BOT 판정도 근거 종류가 하나 이상이어야 하고 없으면 422다', async () => {
    const store = new MemoryBotReviewStore();
    const passed = batchOf('PASSED_SAMPLE', { batchId: id(0x14) });
    const baseline = batchOf('HUMAN_BASELINE', { batchId: id(0x15) });
    const passedSample = sampleOf(passed, 1, { sampleId: id(0x213), sessionRef: 'sess-passed', verdictEventKey: id(0x920) });
    const baselineSample = sampleOf(baseline, 1, { sampleId: id(0x313), sessionRef: 'sess-baseline', verdictEventKey: id(0x921), reviewBatch: 'SHADOW_CHALLENGED', appliedVerdict: 'CHALLENGE' });
    await store.insertBatch(passed, [passedSample]);
    await store.insertBatch(baseline, [baselineSample]);
    const labels = new FakeLabels();
    const app = new RecordBotReviewJudgement({
      store,
      source: new FixtureBotReviewSource([candidateOf(passedSample), candidateOf(baselineSample)]),
      labels,
      now: () => NOW,
    });

    const before = labels.calls.length;
    const missing = await rejectionOf(
      app.run({ sampleId: passedSample.sampleId, verdict: 'BOT', evidenceKinds: [], actedBy: ACTOR, idem: idem({ sampleId: passedSample.sampleId, verdict: 'BOT' }) }),
    );
    expect(missing).toMatchObject({ status: 422, type: 'bot-review-evidence-required' });
    expect(labels.calls).toHaveLength(before);
    expect(await store.findJudgement(passedSample.sampleId)).toBeUndefined();
    expect((await store.findSample(passedSample.sampleId))?.sample.status).toBe('PENDING');

    // HUMAN_BASELINE의 기존 422도 그대로다
    const baselineMissing = await rejectionOf(
      app.run({ sampleId: baselineSample.sampleId, verdict: 'BOT', evidenceKinds: [], actedBy: ACTOR, idem: idem({ sampleId: baselineSample.sampleId, verdict: 'BOT' }) }),
    );
    expect(baselineMissing).toMatchObject({ status: 422, type: 'bot-review-evidence-required' });
    expect(labels.calls).toHaveLength(before);

    // 근거 하나를 주면 200이고 라벨을 1회 부른다
    const ok = await app.run({
      sampleId: passedSample.sampleId,
      verdict: 'BOT',
      evidenceKinds: ['CONFIRMED_SIGNAL'],
      actedBy: ACTOR,
      idem: idem({ sampleId: passedSample.sampleId, verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL'] }),
    });
    expect(ok).toMatchObject({ sampleId: passedSample.sampleId, verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL'] });
    expect(labels.calls).toHaveLength(before + 1);
    expect(await store.findJudgement(passedSample.sampleId)).toMatchObject({
      verdict: 'BOT',
      evidenceKinds: ['CONFIRMED_SIGNAL'],
      labelResult: 'APPLIED',
    });
    expect((await store.findSample(passedSample.sampleId))?.sample.status).toBe('RECORDED');
  });

  test('BOT-080 라벨 결과를 모르면 다른 배치의 다른 판정도 먼저 보낸 라벨을 이어 끝낸 뒤 그 판정을 받는다', async () => {
    const { store, labels, app, log, passedSample, baselineSample } = await sharedSession();
    const lost: TrustLabels = {
      apply: async (q) => {
        await labels.apply(q);
        throw new BotReviewLabelFailure('unavailable');
      },
    };
    const source = new FixtureBotReviewSource([candidateOf(passedSample)]);
    const first = { sampleId: passedSample.sampleId, verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL'], actedBy: ACTOR, idem: idem({ first: true }) };
    const failed = await rejectionOf(new RecordBotReviewJudgement({ store, source, labels: lost, now: () => NOW }).run(first));
    expect(failed).toMatchObject({ status: 503, type: 'bot-review-label-unavailable' });

    const other = await app.run({ sampleId: baselineSample.sampleId, verdict: 'HUMAN', evidenceKinds: [], actedBy: id(0xa2), idem: { ...idem({ second: true }), accountRef: id(0xa2) } });
    expect(other).toMatchObject({ sampleId: baselineSample.sampleId, verdict: 'BOT', evidenceKinds: ['CONFIRMED_SIGNAL'] });
    expect(labels.calls).toHaveLength(2);
    expect(labels.calls[1]).toEqual(labels.calls[0]);
    // 이어 끝낸 판정과 옮겨 적은 판정이 따로 로그에 남는다
    expect(log.judgements.map((j) => (j as { sampleId: string }).sampleId)).toEqual([passedSample.sampleId, baselineSample.sampleId]);
    expect(await app.run(first)).toMatchObject({ sampleId: passedSample.sampleId, verdict: 'BOT' });
    expect(labels.calls).toHaveLength(2);
  });
});
