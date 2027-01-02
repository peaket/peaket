// 표본 판정 기록(POST /v1/ops/bot-review-samples/{sampleId}/judgement, SCR-067).
// - 표본마다 한 번이다. Idempotency-Key 재시도는 같은 200, 같은 표본에 다른 본문은 409다(저장소가 가른다).
// - 판정과 라벨은 세션(회차 × 판정 사건 키)마다 한 번이다(ADR-0529). 두 배치에 같은 세션이 들 수 있어서다.
//   ApplyLabel 전에 세션 선점(claim)을 잡고 보낼 라벨(의도)을 적는다. 선점을 못 잡으면 409 bot-review-claim-in-progress다.
//   외부 호출 동안 DB 트랜잭션을 열어 두지 않는다(선점과 기록이 각각 짧은 트랜잭션 하나).
// - 같은 세션의 앞 판정이 있으면 그 판정을 옮겨 적고 라벨을 부르지 않는다(F-11-2 §3.1.3).
// - HUMAN·BOT은 trust-svc ApplyLabel(source SAMPLE_REVIEW, 판 1, review_batch, applied_verdict, verdict_event_key)을 부른다.
//   UNDECIDED는 부르지 않고 판정 행에만 남긴다(ADR-0258 결정 3).
// - ApplyLabel이 실패하면 판정 행을 커밋하지 않고 503 bot-review-label-unavailable이다(B15).
//   보내지 못했거나 trust가 거절했으면 의도를 지운다. 결과를 모르면(무응답, 저장 전 중단) 의도를 남기고,
//   다음 요청이 누구의 것이든 같은 건 ID·라벨·처리자로 먼저 끝낸 뒤 제 차례를 이어 간다.
//   trust가 이미 반영한 의도는 같은 판 1이라 changed false이고, 그때 판정 행을 UNCHANGED로 쓴다.
import { randomUUID } from 'node:crypto';
import {
  BotReviewLabelFailure,
  BotReviewProblem,
  claimInProgress,
  evidenceRequired,
  isUuid,
  JUDGEMENT_CLAIM_MS,
  JUDGEMENT_EVIDENCE_KINDS,
  labelUnavailable,
  notFound,
  retentionEnded,
  BOT_REVIEW_VERDICTS,
  type BotReviewJudgement,
  type BotReviewVerdict,
  type JudgementEvidenceKind,
  type LabelResultValue,
} from '../domain/bot-review.js';
import type { BotReviewLog, BotReviewSignals, BotReviewSource, BotReviewStore, LabelIntent, RecordJudgementCommand, ReviewSession, TrustLabels } from '../domain/ports.js';
import { ProblemError, type IdempotencyRequest } from '@peaket/platform';

export interface RecordJudgementInput {
  readonly sampleId: string;
  readonly verdict: string;
  readonly evidenceKinds?: readonly string[];
  /** Principal의 관리 계정 ID. 본문에서 받지 않는다 */
  readonly actedBy: string;
  readonly idem: IdempotencyRequest;
}

export interface RecordJudgementDeps {
  readonly store: BotReviewStore;
  readonly source: BotReviewSource;
  /** 없으면 HUMAN·BOT 판정이 503이다(UNDECIDED는 그대로 기록) */
  readonly labels?: TrustLabels | undefined;
  readonly now: () => number;
  readonly signals?: BotReviewSignals | undefined;
  readonly log?: BotReviewLog | undefined;
  /** 처리자 원문 ID를 로그 가명으로 바꾼다. 없으면 로그에 처리자를 싣지 않는다 */
  readonly accountRef?: ((accountId: string) => string | undefined) | undefined;
}

type FoundSample = NonNullable<Awaited<ReturnType<BotReviewStore['findSample']>>>;

/** ApplyLabel의 답. unknown이면 trust-svc가 받아 반영했는지 모른다 */
type LabelOutcome = { readonly kind: 'done'; readonly result: LabelResultValue } | { readonly kind: 'not-applied' } | { readonly kind: 'unknown' };

/** 앞 의도를 끝내면 그 세션에 판정이 생기므로 두 번째에는 옮겨 적거나 끝난다. 하나는 그사이 끝난 다른 요청의 몫이다 */
const MAX_ROUNDS = 3;

export class RecordBotReviewJudgement {
  constructor(private readonly deps: RecordJudgementDeps) {}

  async run(input: RecordJudgementInput): Promise<BotReviewJudgement> {
    const verdict = verdictOf(input.verdict);
    const evidenceKinds = evidenceOf(input.evidenceKinds);
    if (!isUuid(input.sampleId)) throw notFound();
    const found = await this.deps.store.findSample(input.sampleId.toLowerCase());
    if (!found) throw notFound();
    if (this.deps.now() > found.batch.retentionUntilMs) throw retentionEnded();
    const { sampleId } = found.sample;
    const session: ReviewSession = { eventId: found.batch.eventId, verdictEventKey: found.sample.verdictEventKey };
    const needsEvidence = verdict === 'BOT' && evidenceKinds.length === 0;
    const intent: LabelIntent | undefined = verdict === 'UNDECIDED' || needsEvidence ? undefined : { sampleId, verdict, evidenceKinds, idem: input.idem };

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const existing = await this.deps.store.findJudgement(sampleId);
      if (existing) {
        // 이미 끝난 표본이다. 저장소가 같은 키의 재시도면 같은 판정을, 아니면 409를 돌려준다. 라벨은 다시 부르지 않는다
        return (await this.deps.store.recordJudgement({ ...existing, idem: input.idem })).judgement;
      }
      const claimId = randomUUID();
      const now = this.deps.now();
      const claim = await this.deps.store.claimSession({
        session,
        sampleId,
        claimId,
        nowMs: now,
        expiresAtMs: now + JUDGEMENT_CLAIM_MS,
        ...(intent ? { intent } : {}),
      });
      switch (claim.kind) {
        case 'BUSY':
          // 그사이 다른 요청이 이 표본의 기록을 끝냈으면 그 판정으로 이어간다. 아직 반영하는 중이면 409다
          if (await this.deps.store.findJudgement(sampleId)) continue;
          throw claimInProgress();
        case 'RECORDED':
          continue;
        case 'RESUME':
          await this.#resume(session, claimId, claim.intent);
          continue;
        case 'REUSE': {
          // 새 라벨을 만들지 않으므로 근거 필수 검사를 하지 않는다
          const { verdict: v, evidenceKinds: kinds, labelResult } = claim.judgement;
          const command = { sampleId, verdict: v, evidenceKinds: kinds, labelResult, recordedAtMs: now, claim: { session, claimId }, idem: input.idem };
          return this.#record(found, command, input.actedBy, claim.judgement.sampleId);
        }
        case 'NEW': {
          if (needsEvidence) {
            await this.#release(session, claimId, false);
            throw evidenceRequired();
          }
          const labelResult = intent ? await this.#label(found, session, claimId, intent, false) : 'SKIPPED';
          return this.#record(found, { sampleId, verdict, evidenceKinds, labelResult, recordedAtMs: now, claim: { session, claimId }, idem: input.idem }, input.actedBy);
        }
      }
    }
    throw claimInProgress();
  }

  /** 앞 요청이 남긴 의도를 처음 검토자의 이름으로 끝낸다: 같은 라벨을 이어 보내고 그 표본의 판정을 적는다 */
  async #resume(session: ReviewSession, claimId: string, intent: LabelIntent): Promise<void> {
    const found = await this.deps.store.findSample(intent.sampleId);
    // 의도 줄은 표본을 외래 키로 가리켜 표본이 지워지면 함께 지워진다. 그사이 지워졌으면 다음 차례가 새로 시작한다
    if (!found) return this.#release(session, claimId, false);
    const labelResult = await this.#label(found, session, claimId, intent, true);
    const { sampleId, verdict, evidenceKinds, idem } = intent;
    const command = { sampleId, verdict, evidenceKinds, labelResult, recordedAtMs: this.deps.now(), claim: { session, claimId } };
    try {
      await this.#record(found, { ...command, idem }, idem.accountRef);
    } catch (e) {
      if (!(e instanceof ProblemError && e.type.endsWith('idempotency-key-reused'))) throw e;
      // 처음 검토자가 그 키를 이미 다른 요청에 썼다. 키 때문에 세션이 막히지 않게 멱등 기록 없이 판정만 적는다.
      // 실패한 기록이 선점을 풀었으므로 의도가 남은 채 다시 잡는다
      const now = this.deps.now();
      const again = await this.deps.store.claimSession({ session, sampleId, claimId, nowMs: now, expiresAtMs: now + JUDGEMENT_CLAIM_MS });
      if (again.kind !== 'RESUME') return;
      await this.#record(found, command, idem.accountRef);
    }
  }

  /** 의도대로 라벨을 보낸다. 실패하면 선점을 풀고 503이다. 이어 보내는 의도(resumed)는 앞에서 반영됐을 수 있어 늘 남긴다 */
  async #label(found: FoundSample, session: ReviewSession, claimId: string, intent: LabelIntent, resumed: boolean): Promise<LabelResultValue> {
    const outcome = await this.#applyLabel(found, intent.verdict, intent.idem.accountRef);
    if (outcome.kind === 'done') return outcome.result;
    await this.#release(session, claimId, resumed || outcome.kind === 'unknown');
    throw labelUnavailable();
  }

  /** 판정을 적고 지표·로그를 남긴다. 적지 못하면 선점만 풀고 의도는 남긴다(라벨은 이미 나갔을 수 있다) */
  async #record(found: FoundSample, command: RecordJudgementCommand & { readonly claim: { readonly session: ReviewSession; readonly claimId: string } }, actedBy: string, reusedFromSampleId?: string): Promise<BotReviewJudgement> {
    const labelled = reusedFromSampleId === undefined && command.verdict !== 'UNDECIDED';
    let recorded: Awaited<ReturnType<BotReviewStore['recordJudgement']>>;
    try {
      recorded = await this.deps.store.recordJudgement(command);
    } catch (e) {
      await this.#release(command.claim.session, command.claim.claimId, labelled);
      throw e;
    }
    if (recorded.kind === 'RECORDED') {
      this.deps.signals?.judgement(recorded.judgement.verdict, recorded.judgement.labelResult);
      const accountRef = this.deps.accountRef?.(actedBy);
      this.deps.log?.judgement({
        sampleId: found.sample.sampleId,
        verdict: recorded.judgement.verdict,
        reviewBatch: found.sample.reviewBatch,
        label: recorded.judgement.labelResult,
        atMs: recorded.judgement.recordedAtMs,
        ...(accountRef ? { accountRef } : {}),
        ...(reusedFromSampleId ? { reusedFromSampleId } : {}),
      });
    }
    return recorded.judgement;
  }

  /** 선점을 푼다. 풀지 못해도 수명이 지나면 다시 잡을 수 있으므로 원래 오류를 가리지 않는다 */
  async #release(session: ReviewSession, claimId: string, keepIntent: boolean): Promise<void> {
    try {
      await this.deps.store.releaseSession({ session, claimId, keepIntent });
    } catch {
      // 판정 기록 오류나 503이 이미 사용자에게 갈 답이다
    }
  }

  async #applyLabel(found: FoundSample, label: LabelIntent['verdict'], actedBy: string): Promise<LabelOutcome> {
    const { sampleId, verdictEventKey, reviewBatch, appliedVerdict } = found.sample;
    const { eventId } = found.batch;
    const failed = (reason: BotReviewLabelFailure['reason']): void => {
      this.deps.signals?.labelFailure(reason);
      this.deps.log?.labelFailure({ sampleId, reason, atMs: this.deps.now() });
    };
    const labels = this.deps.labels;
    if (!labels) {
      failed('unavailable');
      return { kind: 'not-applied' };
    }
    let pid: string | undefined;
    try {
      pid = await this.deps.source.pidOf({ eventId, verdictEventKey });
    } catch {
      // 라벨을 부르려면 원장의 pid가 필요하다. 읽지 못하면 라벨 실패로 보고 판정 행을 쓰지 않는다
      failed('unavailable');
      return { kind: 'not-applied' };
    }
    if (!pid) {
      failed('device-not-found');
      return { kind: 'not-applied' };
    }
    try {
      return { kind: 'done', result: labelResultOf(await labels.apply({ sampleId, label, eventId, pid, reviewBatch, appliedVerdict, verdictEventKey, actedBy })) };
    } catch (e) {
      const reason = e instanceof BotReviewLabelFailure ? e.reason : 'unavailable';
      failed(reason);
      // 거절(INVALID_ARGUMENT·ALREADY_EXISTS·NOT_FOUND)은 trust-svc가 아무것도 바꾸지 않은 답이다. 나머지는 반영했는지 모른다
      return { kind: reason === 'unavailable' ? 'unknown' : 'not-applied' };
    }
  }
}

function verdictOf(raw: string): BotReviewVerdict {
  if ((BOT_REVIEW_VERDICTS as readonly string[]).includes(raw)) return raw as BotReviewVerdict;
  throw invalidBody();
}

function evidenceOf(raw: readonly string[] | undefined): readonly JudgementEvidenceKind[] {
  const values = raw ?? [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!(JUDGEMENT_EVIDENCE_KINDS as readonly string[]).includes(value)) throw invalidBody();
    if (seen.has(value)) throw invalidBody();
    seen.add(value);
  }
  return values as readonly JudgementEvidenceKind[];
}

function labelResultOf(applied: { readonly changed: boolean; readonly blockList: 'NONE' | 'ADDED' | 'REMOVED' | 'DEVICE_NOT_FOUND' }): LabelResultValue {
  // changed false를 먼저 본다. trust는 성공한 판 1을 다시 부를 때 DONE(changed false)과 처음 결과(ADDED/REMOVED)를
  // 함께 주므로, 응답을 잃은 재시도는 APPLIED가 아니라 UNCHANGED다(계획 B15·§7.3).
  if (!applied.changed) return 'UNCHANGED';
  if (applied.blockList === 'DEVICE_NOT_FOUND') return 'DEVICE_NOT_FOUND';
  return 'APPLIED';
}

const invalidBody = (): BotReviewProblem => new BotReviewProblem('invalid-body', { detail: '판정 본문이 올바르지 않습니다' });
