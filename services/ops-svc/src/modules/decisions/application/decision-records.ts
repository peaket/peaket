// 결정 기록 작성·조회·고치기·목록 유스케이스(docs/features/analytics.md §10.3, openapi /v1/ops/decisions*, A-T20 ③·OPS-250).
// - 작성: commander. 서버가 요구하는 칸을 확인하고(400), 계기 회차·단계의 저장된 판에서 규칙 판정을 읽는다.
//   규칙 돌려 보기를 계기로 쓰면 그 회차의 끝난 시험인지만 본다(ADR-0701).
//   판정 보류 409 trigger-deferred, 안 걸림·규칙 없음·판 없음 422 decision-input-invalid, 판을 읽지 못함 503.
//   판 읽기(버킷)는 트랜잭션 밖에서 먼저 하고, 저장·멱등 기록·감사는 저장소가 한 트랜잭션에 넣는다.
// - 고치기: If-Match 없음 428, 본문 뜻 없음 422, 없는 결정 404, 판 다름 412, 끝난 기록 409(guidelines §12).
// - 목록: decided_at 내림차순·같으면 ID 내림차순, limit 기본 20 [가정].
import { ProblemError, uuidv7 } from '@peaket/platform';
import {
  applyPatch,
  changedFieldsOf,
  draftOf,
  ifMatchVersionOf,
  isUuid,
  patchOf,
  TRIAL_TRIGGER,
  type CheckResult,
  type DecisionDraft,
  type DecisionRecord,
  type DecisionStatus,
  type PartnerResponse,
} from '../domain/decision.js';
import type { DecisionAudit, DecisionIdempotency, DecisionRecordsDeps, TriggerVerdict } from '../domain/ports.js';

/** limit을 빼면 받는 건수(analytics §10.3 [가정]) */
export const DECISION_PAGE_DEFAULT = 20;
export const DECISION_CREATED = 'DECISION_RECORD_CREATED';
export const DECISION_UPDATED = 'DECISION_RECORD_UPDATED';

export interface DecisionActor {
  readonly accountId: string;
  readonly role: string;
}

export interface DecisionPage {
  readonly items: readonly DecisionRecord[];
  readonly nextCursor: string | null;
}

const invalidBody = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
const invalidQuery = (): ProblemError => new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const triggerDeferred = (): ProblemError => new ProblemError({ type: 'trigger-deferred', status: 409, title: '판정 보류 중인 지표입니다' });
const inputInvalid = (): ProblemError => new ProblemError({ type: 'decision-input-invalid', status: 422, title: '결정 기록 입력이 업무 규칙에 맞지 않습니다' });
const stateConflict = (): ProblemError => new ProblemError({ type: 'decision-state-conflict', status: 409, title: '이미 확인했거나 철회한 결정입니다' });
const preconditionRequired = (): ProblemError => new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
const preconditionFailed = (): ProblemError => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
const triggerUnavailable = (): ProblemError =>
  new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', retryAfterSeconds: 5 });

function encodeCursor(r: DecisionRecord): string {
  return Buffer.from(JSON.stringify({ d: r.decidedAtMs, i: r.decisionId }), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): { decidedAtMs: number; id: string } {
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { d?: unknown; i?: unknown };
    if (typeof v.d !== 'number' || !Number.isSafeInteger(v.d) || typeof v.i !== 'string' || !isUuid(v.i)) throw new Error('bad');
    return { decidedAtMs: v.d, id: v.i.toLowerCase() };
  } catch {
    throw invalidQuery();
  }
}

export class DecisionRecords {
  constructor(private readonly d: DecisionRecordsDeps) {}

  async create(input: Readonly<Record<string, unknown>>, actor: DecisionActor, idem: DecisionIdempotency): Promise<DecisionRecord> {
    const draft = draftOf(input);
    if (!draft) throw invalidBody();

    let verdict;
    try {
      verdict = await this.#verdictOf(draft);
    } catch {
      throw triggerUnavailable();
    }
    if (verdict === 'DEFERRED') throw triggerDeferred();
    if (verdict !== 'TRIGGERED') throw inputInvalid();

    const now = this.d.clock.now();
    const record: DecisionRecord = { ...draft, decisionId: uuidv7(this.d.clock), status: 'AWAITING_CHECK', decidedBy: actor.accountId, decidedAtMs: now, version: 1 };
    const audit: DecisionAudit = {
      recordType: DECISION_CREATED,
      payload: {
        eventId: record.eventId,
        triggerRule: record.triggerRule,
        triggerStage: record.triggerStage,
        ...(record.fraudRuleTrialId !== undefined ? { fraudRuleTrialId: record.fraudRuleTrialId } : {}),
        kind: record.kind,
        evidenceStrength: record.evidenceStrength,
        status: record.status,
        version: record.version,
        actorId: actor.accountId,
        role: actor.role,
      },
      nowMs: now,
    };
    return this.d.store.create(record, idem, audit);
  }

  async #verdictOf(draft: DecisionDraft): Promise<TriggerVerdict | undefined> {
    const { eventId, triggerStage, triggerRule, fraudRuleTrialId } = draft;
    if (triggerStage !== TRIAL_TRIGGER) return this.d.triggers.verdictOf({ eventId, stage: triggerStage, rule: triggerRule });
    return (await this.d.trials?.isFinished({ eventId, trialId: fraudRuleTrialId! })) ? 'TRIGGERED' : undefined;
  }

  async get(id: string): Promise<DecisionRecord> {
    if (!isUuid(id)) throw notFound();
    const found = await this.d.store.get(id.toLowerCase());
    if (!found) throw notFound();
    return found;
  }

  async update(
    id: string,
    body: { readonly checkResult?: CheckResult; readonly partnerResponse?: PartnerResponse; readonly status?: 'WITHDRAWN' },
    rawIfMatch: string | undefined,
    actor: DecisionActor,
  ): Promise<DecisionRecord> {
    const expected = ifMatchVersionOf(rawIfMatch);
    if (expected === null) throw preconditionRequired();
    const patch = patchOf(body);
    if (!patch) throw inputInvalid();

    const current = await this.get(id);
    if (current.version !== expected) throw preconditionFailed();
    const now = this.d.clock.now();
    const next = applyPatch(current, patch, now);
    if (!next) throw stateConflict();

    const audit: DecisionAudit = {
      recordType: DECISION_UPDATED,
      payload: { eventId: next.eventId, changed: changedFieldsOf(patch), status: next.status, version: next.version, actorId: actor.accountId, role: actor.role },
      nowMs: now,
    };
    const saved = await this.d.store.update(next, expected, audit);
    if (saved) return saved;
    // 그사이 다른 고치기가 이겼다: 다시 읽어 가른다
    const again = await this.d.store.get(current.decisionId);
    if (!again) throw notFound();
    if (again.version !== expected) throw preconditionFailed();
    throw stateConflict();
  }

  async list(q: { eventId?: string; status?: DecisionStatus; checkResult?: CheckResult; cursor?: string; limit?: number }): Promise<DecisionPage> {
    if (q.eventId !== undefined && !isUuid(q.eventId)) throw invalidQuery();
    const limit = q.limit ?? DECISION_PAGE_DEFAULT;
    const after = q.cursor !== undefined ? decodeCursor(q.cursor) : undefined;
    const rows = await this.d.store.list({
      ...(q.eventId !== undefined ? { eventId: q.eventId.toLowerCase() } : {}),
      ...(q.status !== undefined ? { status: q.status } : {}),
      ...(q.checkResult !== undefined ? { checkResult: q.checkResult } : {}),
      ...(after ? { after } : {}),
      limit: limit + 1,
    });
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? encodeCursor(items[items.length - 1]!) : null };
  }
}
