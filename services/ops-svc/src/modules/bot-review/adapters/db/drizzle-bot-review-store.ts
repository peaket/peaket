// 표본 검토 Drizzle 저장소(ops DB, 마이그레이션 0020·0077).
// 판정 행과 표본 상태(RECORDED)를 같은 트랜잭션에 쓰고, 표본 ID 기본 키가 마지막 가드다.
// 멱등은 공용 idempotency_record(platform IdempotencyStore)를 업무 쓰기와 같은 트랜잭션에서 쓴다.
import { and, asc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, IdempotencyStore, idempotencyKeyReused } from '@peaket/platform';
import { alreadyRecorded, claimInProgress, type BotReviewBatch, type BotReviewJudgement, type BotReviewSample } from '../../domain/bot-review.js';
import type {
  BotReviewStore,
  BotReviewStorePage,
  ClaimSessionInput,
  JudgementIdempotency,
  LabelIntent,
  RecordJudgementCommand,
  RecordJudgementResult,
  ReviewSession,
  SessionClaim,
} from '../../domain/ports.js';
import { botReviewBatch, botReviewJudgement, botReviewSample, botReviewSessionClaim } from './schema.js';

const pgCode = (e: unknown): string | undefined => {
  const any = e as { code?: unknown; cause?: { code?: unknown } } | undefined;
  const c = any?.code ?? any?.cause?.code;
  return typeof c === 'string' ? c : undefined;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type BatchRow = typeof botReviewBatch.$inferSelect;
type SampleRow = typeof botReviewSample.$inferSelect;
type JudgementRow = typeof botReviewJudgement.$inferSelect;
type ClaimRow = typeof botReviewSessionClaim.$inferSelect;

/** 판정 멱등 기록의 작업 이름(0020의 CHECK 목록) */
const JUDGEMENT_OPERATION = 'CREATE_BOT_REVIEW_JUDGEMENT';

const batchOf = (r: BatchRow): BotReviewBatch => ({
  batchId: r.id,
  eventId: r.eventId,
  reviewKind: r.reviewKind,
  seed: r.seed,
  targetCount: r.targetCount,
  populationCount: r.populationCount,
  retentionUntilMs: r.retentionUntil.getTime(),
  r2DueAtMs: r.r2DueAt.getTime(),
  createdAtMs: r.createdAt.getTime(),
});

const sampleOf = (r: SampleRow): BotReviewSample => ({
  sampleId: r.id,
  batchId: r.batchId,
  sessionRef: r.sampleRef,
  verdictEventKey: r.verdictEventKey,
  status: r.status,
  riskBand: r.riskBand,
  behaviorSummaryBand: r.behaviorSummaryBand,
  timeline: r.timeline,
  evidenceAvailable: r.evidenceAvailable,
  ordinal: r.ordinal,
  createdAtMs: r.createdAt.getTime(),
  reviewBatch: r.reviewBatch,
  appliedVerdict: r.appliedVerdict,
});

const judgementOf = (r: JudgementRow): BotReviewJudgement => ({
  sampleId: r.sampleId,
  verdict: r.verdict as BotReviewJudgement['verdict'],
  evidenceKinds: r.evidenceKinds as BotReviewJudgement['evidenceKinds'],
  labelResult: r.labelResult as BotReviewJudgement['labelResult'],
  recordedAtMs: r.recordedAt.getTime(),
});

/** 남은 의도. 의도 칸은 모두 있거나 모두 비어 있다(0077 bot_review_session_claim_intent_check) */
const intentOf = (r: ClaimRow): LabelIntent | undefined =>
  r.verdict && r.evidenceKinds && r.accountRef && r.idempotencyKey && r.requestHash
    ? {
        sampleId: r.sampleId,
        verdict: r.verdict,
        evidenceKinds: r.evidenceKinds as LabelIntent['evidenceKinds'],
        idem: { accountRef: r.accountRef, operation: JUDGEMENT_OPERATION, key: r.idempotencyKey, requestHash: new Uint8Array(r.requestHash) },
      }
    : undefined;

const sessionIs = (s: ReviewSession) =>
  and(eq(botReviewSessionClaim.eventId, s.eventId.toLowerCase()), eq(botReviewSessionClaim.verdictEventKey, s.verdictEventKey.toLowerCase()));

export class DrizzleBotReviewStore implements BotReviewStore {
  readonly #idem: IdempotencyStore;

  constructor(
    private readonly db: Database,
    clock: Clock,
  ) {
    this.#idem = new IdempotencyStore({ clock });
  }

  async findBatch(eventId: string, reviewKind: BotReviewBatch['reviewKind']): Promise<BotReviewBatch | undefined> {
    if (!UUID.test(eventId)) return undefined;
    const rows = await this.db.db
      .select()
      .from(botReviewBatch)
      .where(and(eq(botReviewBatch.eventId, eventId.toLowerCase()), eq(botReviewBatch.reviewKind, reviewKind)))
      .limit(1);
    return rows[0] ? batchOf(rows[0]) : undefined;
  }

  async insertBatch(batch: BotReviewBatch, samples: readonly BotReviewSample[]): Promise<boolean> {
    try {
      return await this.db.transaction(async (tx) => {
        const seen = await tx.select({ id: botReviewBatch.id }).from(botReviewBatch).where(eq(botReviewBatch.id, batch.batchId)).limit(1);
        if (seen[0]) return false;
        const same = await tx
          .select({ id: botReviewBatch.id })
          .from(botReviewBatch)
          .where(and(eq(botReviewBatch.eventId, batch.eventId), eq(botReviewBatch.reviewKind, batch.reviewKind)))
          .limit(1);
        if (same[0]) return false;
        await tx.insert(botReviewBatch).values({
          id: batch.batchId,
          eventId: batch.eventId,
          reviewKind: batch.reviewKind,
          seed: batch.seed,
          targetCount: batch.targetCount,
          populationCount: batch.populationCount,
          retentionUntil: new Date(batch.retentionUntilMs),
          r2DueAt: new Date(batch.r2DueAtMs),
          createdAt: new Date(batch.createdAtMs),
        });
        if (samples.length > 0) {
          await tx.insert(botReviewSample).values(
            samples.map((s) => ({
              id: s.sampleId,
              batchId: batch.batchId,
              sampleRef: s.sessionRef,
              verdictEventKey: s.verdictEventKey,
              status: s.status,
              riskBand: s.riskBand,
              behaviorSummaryBand: s.behaviorSummaryBand,
              timeline: s.timeline,
              evidenceAvailable: [...s.evidenceAvailable],
              ordinal: s.ordinal,
              reviewBatch: s.reviewBatch,
              appliedVerdict: s.appliedVerdict,
              createdAt: new Date(s.createdAtMs),
            })),
          );
        }
        return true;
      });
    } catch (e) {
      // (event_id, review_kind) 유일 제약에 걸렸다: 다른 요청이 먼저 만들었다
      if (pgCode(e) === '23505') return false;
      throw e;
    }
  }

  async listSamples(query: {
    batchId: string;
    status?: BotReviewSample['status'];
    afterOrdinal?: number;
    limit: number;
  }): Promise<BotReviewStorePage> {
    const conditions = [eq(botReviewSample.batchId, query.batchId)];
    if (query.status !== undefined) conditions.push(eq(botReviewSample.status, query.status));
    if (query.afterOrdinal !== undefined) conditions.push(gt(botReviewSample.ordinal, query.afterOrdinal));
    const rows = await this.db.db
      .select()
      .from(botReviewSample)
      .where(and(...conditions))
      .orderBy(asc(botReviewSample.ordinal))
      .limit(query.limit + 1);
    const items = rows.slice(0, query.limit).map(sampleOf);
    const more = rows.length > query.limit;
    return { items, nextOrdinal: more ? (items[items.length - 1]?.ordinal ?? null) : null };
  }

  async findSample(sampleId: string): Promise<{ sample: BotReviewSample; batch: BotReviewBatch } | undefined> {
    if (!UUID.test(sampleId)) return undefined;
    const rows = await this.db.db
      .select({ sample: botReviewSample, batch: botReviewBatch })
      .from(botReviewSample)
      .innerJoin(botReviewBatch, eq(botReviewSample.batchId, botReviewBatch.id))
      .where(eq(botReviewSample.id, sampleId.toLowerCase()))
      .limit(1);
    const row = rows[0];
    return row ? { sample: sampleOf(row.sample), batch: batchOf(row.batch) } : undefined;
  }

  async findJudgement(sampleId: string): Promise<BotReviewJudgement | undefined> {
    if (!UUID.test(sampleId)) return undefined;
    const rows = await this.db.db.select().from(botReviewJudgement).where(eq(botReviewJudgement.sampleId, sampleId.toLowerCase())).limit(1);
    return rows[0] ? judgementOf(rows[0]) : undefined;
  }

  async countJudgements(batchId: string): Promise<{ human: number; bot: number; undecided: number }> {
    if (!UUID.test(batchId)) return { human: 0, bot: 0, undecided: 0 };
    const rows = await this.db.db
      .select({ verdict: botReviewJudgement.verdict })
      .from(botReviewJudgement)
      .innerJoin(botReviewSample, eq(botReviewJudgement.sampleId, botReviewSample.id))
      .where(eq(botReviewSample.batchId, batchId));
    let human = 0;
    let bot = 0;
    let undecided = 0;
    for (const row of rows) {
      if (row.verdict === 'HUMAN') human += 1;
      else if (row.verdict === 'BOT') bot += 1;
      else undecided += 1;
    }
    return { human, bot, undecided };
  }

  async claimSession(input: ClaimSessionInput): Promise<SessionClaim> {
    return this.db.transaction(async (tx) => {
      const claim = { claimId: input.claimId, claimExpiresAt: new Date(input.expiresAtMs) };
      // 세션 줄을 먼저 잠근다. 아래 조회는 이 잠금 뒤의 새 스냅숏이라, 방금 끝난 다른 요청의 판정을 놓치지 않는다
      const locked = await tx
        .insert(botReviewSessionClaim)
        .values({ eventId: input.session.eventId, verdictEventKey: input.session.verdictEventKey, sampleId: input.sampleId, ...claim })
        .onConflictDoUpdate({
          target: [botReviewSessionClaim.eventId, botReviewSessionClaim.verdictEventKey],
          set: claim,
          setWhere: or(isNull(botReviewSessionClaim.claimId), lte(botReviewSessionClaim.claimExpiresAt, new Date(input.nowMs))),
        })
        .returning();
      const row = locked[0];
      if (!row) return { kind: 'BUSY' };

      const judged = (
        await tx
          .select({ judgement: botReviewJudgement })
          .from(botReviewBatch)
          .innerJoin(botReviewSample, eq(botReviewSample.batchId, botReviewBatch.id))
          .innerJoin(botReviewJudgement, eq(botReviewJudgement.sampleId, botReviewSample.id))
          .where(and(eq(botReviewBatch.eventId, input.session.eventId), eq(botReviewSample.verdictEventKey, input.session.verdictEventKey)))
          .orderBy(asc(botReviewJudgement.recordedAt))
      ).map((r) => judgementOf(r.judgement));
      if (judged.some((j) => j.sampleId === input.sampleId)) {
        await tx.delete(botReviewSessionClaim).where(sessionIs(input.session));
        return { kind: 'RECORDED' };
      }
      if (judged[0]) return { kind: 'REUSE', judgement: judged[0] };

      const pending = intentOf(row);
      if (pending) return { kind: 'RESUME', intent: pending };
      await tx
        .update(botReviewSessionClaim)
        .set({
          sampleId: input.sampleId,
          ...(input.intent
            ? {
                verdict: input.intent.verdict,
                evidenceKinds: [...input.intent.evidenceKinds],
                accountRef: input.intent.idem.accountRef,
                idempotencyKey: input.intent.idem.key,
                requestHash: Buffer.from(input.intent.idem.requestHash),
              }
            : {}),
        })
        .where(sessionIs(input.session));
      return { kind: 'NEW' };
    });
  }

  async releaseSession(input: { session: ReviewSession; claimId: string; keepIntent: boolean }): Promise<void> {
    const mine = and(sessionIs(input.session), eq(botReviewSessionClaim.claimId, input.claimId));
    if (input.keepIntent) await this.db.db.update(botReviewSessionClaim).set({ claimId: null, claimExpiresAt: null }).where(mine);
    else await this.db.db.delete(botReviewSessionClaim).where(mine);
  }

  async recordJudgement(command: RecordJudgementCommand): Promise<RecordJudgementResult> {
    if (!UUID.test(command.sampleId)) throw alreadyRecorded();
    try {
      return await this.db.transaction(async (tx) => {
        const rows = await tx.select().from(botReviewJudgement).where(eq(botReviewJudgement.sampleId, command.sampleId)).limit(1);
        if (rows[0]) {
          if (!command.idem || !(await this.#replayOf(tx, command.idem, command.sampleId))) throw alreadyRecorded();
          return { kind: 'REPLAYED' as const, judgement: judgementOf(rows[0]) };
        }
        if (!command.idem) return { kind: 'RECORDED' as const, judgement: await this.#write(tx, command) };
        const judgement = await this.#idem.run(tx, command.idem, {
          execute: async () => ({ resultRef: command.sampleId, value: await this.#write(tx, command) }),
          replay: async () => {
            const again = await tx.select().from(botReviewJudgement).where(eq(botReviewJudgement.sampleId, command.sampleId)).limit(1);
            if (!again[0]) throw alreadyRecorded();
            return judgementOf(again[0]);
          },
        });
        return { kind: 'RECORDED' as const, judgement };
      });
    } catch (e) {
      // 같은 표본에 두 판정이 겹쳐 표본 ID 기본 키에 걸렸다: 하나만 남는다
      if (pgCode(e) === '23505') throw alreadyRecorded();
      throw e;
    }
  }

  /** 선점과 의도를 지우고 표본 상태와 판정 행을 쓴다 */
  async #write(tx: DbTransaction, command: RecordJudgementCommand): Promise<BotReviewJudgement> {
    // 선점이 아직 내 것이어야 한다. 수명이 지나 다른 요청이 가져갔으면 여기서 409다(라벨과 판정의 불일치 방지)
    if (!command.claim) throw claimInProgress();
    const claimed = await tx
      .delete(botReviewSessionClaim)
      .where(and(sessionIs(command.claim.session), eq(botReviewSessionClaim.claimId, command.claim.claimId)))
      .returning({ sampleId: botReviewSessionClaim.sampleId });
    if (!claimed[0]) throw claimInProgress();
    const updated = await tx
      .update(botReviewSample)
      .set({ status: 'RECORDED' })
      .where(and(eq(botReviewSample.id, command.sampleId), eq(botReviewSample.status, 'PENDING')))
      .returning({ id: botReviewSample.id });
    if (!updated[0]) throw alreadyRecorded();
    const inserted = await tx
      .insert(botReviewJudgement)
      .values({
        sampleId: command.sampleId,
        verdict: command.verdict,
        evidenceKinds: [...command.evidenceKinds],
        labelResult: command.labelResult,
        recordedAt: new Date(command.recordedAtMs),
      })
      .onConflictDoNothing()
      .returning();
    if (!inserted[0]) throw alreadyRecorded();
    return judgementOf(inserted[0]);
  }

  /** 이미 끝난 표본에 같은 키·같은 지문의 재시도인지 본다. 아니면 false(409)다 */
  async #replayOf(tx: DbTransaction, idem: JudgementIdempotency, sampleId: string): Promise<boolean> {
    const hash = Buffer.from(idem.requestHash);
    const rows = (
      await tx.execute(sql`select request_hash, result_ref from idempotency_record
        where account_ref = ${idem.accountRef} and operation = ${idem.operation} and idempotency_key = ${idem.key}`)
    ).rows as { request_hash: Buffer; result_ref: string | null }[];
    const row = rows[0];
    if (!row || row.result_ref !== sampleId) return false;
    const stored = Buffer.from(row.request_hash);
    if (stored.length !== hash.length || !stored.equals(hash)) throw idempotencyKeyReused();
    return true;
  }
}
