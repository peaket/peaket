// 법정 통보 접수·목록·상세·차단·철회 유스케이스(F-07-11, LCH-160, POL-024, control-tower §9).
// 등록·차단·철회는 Idempotency-Key를 계정 범위로 보고, core-svc 내부 경로가 답하지 않으면 상태를 바꾸지 않고 503으로 닫는다.
import { createHash } from 'node:crypto';
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import {
  dueAtOf,
  isFullView,
  normalizeReason,
  normalizeSummary,
  type ComplianceActionRecord,
  type ComplianceDeadline,
  type ComplianceNoticeRecord,
  type ComplianceRequester,
  type ComplianceStatus,
} from '../domain/compliance-notice.js';
import type { ComplianceAuditInput, ComplianceAudit, ComplianceCore, ComplianceDocumentStore, ComplianceNoticeListQuery, ComplianceNoticeStore } from '../domain/ports.js';
import { ComplianceAuditUnavailable } from '../domain/ports.js';
import type { ComplianceDocumentRecord } from '../domain/compliance-document.js';
import { documentView } from './compliance-views.js';

export interface ComplianceActor {
  readonly accountId: string;
  readonly role: string;
}

export interface ComplianceNoticeView {
  readonly view: 'SUMMARY' | 'FULL';
  readonly noticeId: string;
  readonly requester: ComplianceRequester;
  readonly agencyName: string;
  readonly dueAt: string;
  readonly status: ComplianceStatus;
  readonly receivedAt?: string;
  readonly deadline?: ComplianceDeadline;
  readonly reviewIds?: readonly string[];
  readonly summary?: string;
  readonly documents?: readonly unknown[];
  readonly takenDownAt?: string | null;
  readonly sameContentHidden?: number | null;
  readonly withdrawnAt?: string | null;
}

export interface ComplianceNoticePageView {
  readonly items: ComplianceNoticeView[];
  readonly nextCursor: string | null;
}

export interface CreateNoticeInput {
  readonly requester: ComplianceRequester;
  readonly agencyName: string;
  readonly receivedAt: string;
  readonly deadline: ComplianceDeadline;
  readonly reviewIds: readonly string[];
  readonly summary?: string;
}

export interface ComplianceNoticesDeps {
  readonly store: ComplianceNoticeStore;
  readonly core: ComplianceCore;
  readonly audit: ComplianceAudit;
  readonly clock: Clock;
  /** 원본 문서 메타데이터. 없으면 빈 배열이다 */
  readonly documents?: ComplianceDocumentStore;
  /** 차단·철회 뒤 조치 결과서 자동 만들기(LCH-160). 던지지 않는다. 없으면 만들지 않는다 */
  readonly reports?: { afterAction(noticeId: string, actionId: string): Promise<unknown> };
}

const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
const iso = (ms: number | undefined): string | null => (ms === undefined ? null : new Date(ms).toISOString());
const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const conflict = (): ProblemError => new ProblemError({ type: 'compliance-notice-conflict', status: 409, title: '지금 통보 상태에서는 할 수 없습니다' });
const invalidKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-invalid', status: 400, title: '멱등 키(Idempotency-Key)가 없거나 형식이 맞지 않습니다' });
const reusedKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-reused', status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' });
const coreUnavailable = (): ProblemError => new ProblemError({ type: 'compliance-core-unavailable', status: 503, title: 'core-svc 통보 경로에 닿지 못했습니다', retryAfterSeconds: 5 });
const auditUnavailable = (): ProblemError => new ProblemError({ type: 'compliance-audit-unavailable', status: 503, title: '통보 감사 기록을 남기지 못했습니다', retryAfterSeconds: 5 });
const invalid = (type: string, title: string): ProblemError => new ProblemError({ type, status: 422, title });
/** PostgreSQL 유일 색인 위반. 같은 키의 동시 등록·차단을 500이 아니라 저장된 결과의 재생으로 돌린다 */
const isUniqueViolation = (e: unknown): boolean => {
  const code = (e as { code?: unknown; cause?: { code?: unknown } } | undefined)?.code ?? (e as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  return code === '23505';
};

function fullView(n: ComplianceNoticeRecord, documents: readonly ComplianceDocumentRecord[]): ComplianceNoticeView {
  return {
    view: 'FULL',
    noticeId: n.noticeId,
    requester: n.requester,
    agencyName: n.agencyName,
    dueAt: new Date(n.dueAtMs).toISOString(),
    status: n.status,
    receivedAt: new Date(n.receivedAtMs).toISOString(),
    deadline: n.deadline,
    reviewIds: n.reviewIds,
    summary: n.summary,
    documents: documents.map(documentView),
    takenDownAt: iso(n.takenDownAtMs),
    withdrawnAt: iso(n.withdrawnAtMs),
  };
}

function summaryView(n: ComplianceNoticeRecord): ComplianceNoticeView {
  return { view: 'SUMMARY', noticeId: n.noticeId, requester: n.requester, agencyName: n.agencyName, dueAt: new Date(n.dueAtMs).toISOString(), status: n.status };
}

/** 등록 답(201). 멱등 재생도 같은 모양이다 */
const createdReplyOf = (n: ComplianceNoticeRecord): { noticeId: string; dueAt: string } => ({ noticeId: n.noticeId, dueAt: new Date(n.dueAtMs).toISOString() });

/** 같은 키로 이미 등록한 통보의 답. 본문이 다르면 422다 */
function replayedReplyOf(stored: ComplianceNoticeRecord, requestHash: string): { noticeId: string; dueAt: string } {
  if (stored.requestHash !== requestHash) throw reusedKey();
  return createdReplyOf(stored);
}

export class ComplianceNotices {
  constructor(private readonly d: ComplianceNoticesDeps) {}

  async create(input: CreateNoticeInput, actor: ComplianceActor, rawKey: string | undefined): Promise<{ noticeId: string; dueAt: string }> {
    if (!rawKey) throw invalidKey();
    if (new Set(input.reviewIds).size !== input.reviewIds.length) {
      throw new ProblemError({ type: 'review-id-duplicate', status: 400, title: '중복된 후기 ID가 있습니다' });
    }
    const now = this.d.clock.now();
    const existing = await this.d.store.findByIdempotency(actor.accountId, rawKey);
    const requestHash = hashOf(input);
    if (existing) return replayedReplyOf(existing, requestHash);
    let summary: string;
    try {
      summary = normalizeSummary(input.summary);
    } catch {
      throw invalid('compliance-notice-invalid', '통보 요약이 너무 깁니다');
    }
    const receivedAtMs = Date.parse(input.receivedAt);
    const notice: ComplianceNoticeRecord = {
      noticeId: uuidv7(this.d.clock),
      requestedBy: actor.accountId,
      idempotencyKey: rawKey,
      requestHash,
      requester: input.requester,
      agencyName: input.agencyName,
      receivedAtMs,
      deadline: input.deadline,
      dueAtMs: dueAtOf(receivedAtMs, input.deadline),
      reviewIds: [...input.reviewIds],
      summary,
      status: 'OPEN',
      createdAtMs: now,
      updatedAtMs: now,
    };
    const audit: ComplianceAuditInput = { action: 'NOTICE_CREATED', noticeId: notice.noticeId, actorId: actor.accountId, role: actor.role, atMs: now };
    try {
      await this.#insertWithAudit(notice, audit);
    } catch (e) {
      if (e instanceof ComplianceAuditUnavailable) throw auditUnavailable();
      // 확인과 넣기 사이에 같은 키의 다른 요청이 먼저 커밋했다: 그 통보를 같은 201로 돌려준다
      if (isUniqueViolation(e)) {
        const again = await this.d.store.findByIdempotency(actor.accountId, rawKey);
        if (again) return replayedReplyOf(again, requestHash);
      }
      throw e;
    }
    return createdReplyOf(notice);
  }

  /** 운영은 통보 행과 감사를 한 트랜잭션에 쓴다. 메모리 시험은 감사를 먼저 써 실패 때 통보가 남지 않게 한다 */
  async #insertWithAudit(notice: ComplianceNoticeRecord, audit: ComplianceAuditInput): Promise<void> {
    if (this.d.store.insertNoticeWithAudit) {
      await this.d.store.insertNoticeWithAudit(notice, audit);
      return;
    }
    await this.#auditOr503(audit);
    await this.d.store.insertNotice(notice);
  }

  /** 감사를 먼저 남겨 실패하면 통보 상태를 바꾸지 않는다(메모리·시험 조립) */
  async #auditOr503(input: ComplianceAuditInput): Promise<void> {
    try {
      await this.d.audit.record(input);
    } catch {
      throw auditUnavailable();
    }
  }

  async list(q: ComplianceNoticeListQuery, role: string): Promise<ComplianceNoticePageView> {
    const page = await this.d.store.listNotices(q);
    const full = isFullView(role);
    if (!full) return { items: page.items.map((n) => summaryView(n)), nextCursor: page.nextCursor };
    const documents = this.d.documents ? await this.d.documents.documentsOfOwners('NOTICE', page.items.map((n) => n.noticeId)) : [];
    return {
      items: page.items.map((n) => fullView(n, documents.filter((d) => d.ownerId === n.noticeId))),
      nextCursor: page.nextCursor,
    };
  }

  async detail(noticeId: string, actor: ComplianceActor): Promise<ComplianceNoticeView> {
    const n = await this.d.store.findNotice(noticeId);
    if (!n) throw notFound();
    await this.d.audit.record({ action: 'NOTICE_VIEWED', noticeId, actorId: actor.accountId, role: actor.role, atMs: this.d.clock.now() });
    if (!isFullView(actor.role)) return summaryView(n);
    const documents = this.d.documents ? await this.d.documents.documentsOfOwner('NOTICE', noticeId) : [];
    return { ...fullView(n, documents), sameContentHidden: await this.#sameContentHidden(n) };
  }

  /** 이 통보와 같은 내용이라 올리자마자 저절로 숨긴 글 가운데 지금도 숨어 있는 수. 차단 전이거나 core를 읽지 못하면 null이다(0으로 적지 않는다) */
  async #sameContentHidden(n: ComplianceNoticeRecord): Promise<number | null> {
    if (n.status === 'OPEN' || !this.d.core.noticeReport) return null;
    try {
      return (await this.d.core.noticeReport(n.noticeId))?.counts.activeSameContent ?? 0;
    } catch {
      return null;
    }
  }

  async takedown(noticeId: string, rawReason: string, actor: ComplianceActor, rawKey: string | undefined): Promise<{ noticeId: string; status: 'TAKEN_DOWN'; takenDownAt: string; reason: string }> {
    if (!rawKey) throw invalidKey();
    const reason = normalizeReasonOrThrow(rawReason);
    const n = await this.d.store.findNotice(noticeId);
    if (!n) throw notFound();
    const requestHash = hashOf({ reason: rawReason });
    const replay = await this.d.store.findAction(noticeId, 'TAKEDOWN', rawKey);
    if (replay) {
      if (replay.requestHash !== requestHash) throw reusedKey();
      return { noticeId, status: 'TAKEN_DOWN', takenDownAt: new Date(replay.createdAtMs).toISOString(), reason: replay.reason };
    }
    if (n.status !== 'OPEN') throw conflict();
    try {
      await this.d.core.applyNotice({ noticeId, reviewIds: n.reviewIds, receivedAt: new Date(n.receivedAtMs).toISOString(), deadline: n.deadline, reason });
    } catch {
      throw coreUnavailable();
    }
    const now = this.d.clock.now();
    const patch = { status: 'TAKEN_DOWN' as const, takenDownAtMs: now, updatedAtMs: now };
    const action: ComplianceActionRecord = {
      actionId: uuidv7(this.d.clock),
      noticeId,
      action: 'TAKEDOWN',
      idempotencyKey: rawKey,
      requestHash,
      reason,
      actorRef: actor.accountId,
      createdAtMs: now,
    };
    const audit: ComplianceAuditInput = { action: 'NOTICE_TAKEN_DOWN', noticeId, actorId: actor.accountId, role: actor.role, atMs: now };
    try {
      if (this.d.store.recordNoticeActionWithAudit) await this.d.store.recordNoticeActionWithAudit(noticeId, patch, action, audit);
      else {
        await this.#auditOr503(audit);
        await this.d.store.updateNotice(noticeId, patch);
        await this.d.store.insertAction(action);
      }
    } catch (e) {
      if (e instanceof ComplianceAuditUnavailable) throw auditUnavailable();
      // 같은 키의 동시 차단은 유일 색인이 막는다: 먼저 커밋한 조치를 같은 200으로 돌려준다
      if (isUniqueViolation(e)) {
        const replay = await this.d.store.findAction(noticeId, 'TAKEDOWN', rawKey);
        if (replay) return { noticeId, status: 'TAKEN_DOWN', takenDownAt: new Date(replay.createdAtMs).toISOString(), reason: replay.reason };
      }
      throw e;
    }
    // 증적 보고서(조치 결과서)를 자동으로 만든다. 실패해도 차단은 그대로다(control-tower §9, LCH-160)
    await this.d.reports?.afterAction(noticeId, action.actionId);
    return { noticeId, status: 'TAKEN_DOWN', takenDownAt: new Date(now).toISOString(), reason };
  }

  async withdraw(noticeId: string, rawReason: string, actor: ComplianceActor, rawKey: string | undefined): Promise<{ noticeId: string; status: 'WITHDRAWN'; withdrawnAt: string; reason: string }> {
    if (!rawKey) throw invalidKey();
    const reason = normalizeReasonOrThrow(rawReason);
    const n = await this.d.store.findNotice(noticeId);
    if (!n) throw notFound();
    const requestHash = hashOf({ reason: rawReason });
    const replay = await this.d.store.findAction(noticeId, 'WITHDRAWAL', rawKey);
    if (replay) {
      if (replay.requestHash !== requestHash) throw reusedKey();
      return { noticeId, status: 'WITHDRAWN', withdrawnAt: new Date(replay.createdAtMs).toISOString(), reason: replay.reason };
    }
    if (n.status !== 'TAKEN_DOWN') throw conflict();
    try {
      await this.d.core.withdrawNotice({ noticeId, reason });
    } catch {
      throw coreUnavailable();
    }
    const now = this.d.clock.now();
    const patch = { status: 'WITHDRAWN' as const, withdrawnAtMs: now, updatedAtMs: now };
    const action: ComplianceActionRecord = {
      actionId: uuidv7(this.d.clock),
      noticeId,
      action: 'WITHDRAWAL',
      idempotencyKey: rawKey,
      requestHash,
      reason,
      actorRef: actor.accountId,
      createdAtMs: now,
    };
    const audit: ComplianceAuditInput = { action: 'NOTICE_WITHDRAWN', noticeId, actorId: actor.accountId, role: actor.role, atMs: now };
    try {
      if (this.d.store.recordNoticeActionWithAudit) await this.d.store.recordNoticeActionWithAudit(noticeId, patch, action, audit);
      else {
        await this.#auditOr503(audit);
        await this.d.store.updateNotice(noticeId, patch);
        await this.d.store.insertAction(action);
      }
    } catch (e) {
      if (e instanceof ComplianceAuditUnavailable) throw auditUnavailable();
      // 같은 키의 동시 철회는 유일 색인이 막는다: 먼저 커밋한 조치를 같은 200으로 돌려준다
      if (isUniqueViolation(e)) {
        const replay = await this.d.store.findAction(noticeId, 'WITHDRAWAL', rawKey);
        if (replay) return { noticeId, status: 'WITHDRAWN', withdrawnAt: new Date(replay.createdAtMs).toISOString(), reason: replay.reason };
      }
      throw e;
    }
    // 철회 뒤 결과서도 자동으로 다시 만든다(복원 시각이 실린다). 실패해도 철회는 그대로다
    await this.d.reports?.afterAction(noticeId, action.actionId);
    return { noticeId, status: 'WITHDRAWN', withdrawnAt: new Date(now).toISOString(), reason };
  }
}

function normalizeReasonOrThrow(raw: string): string {
  try {
    return normalizeReason(raw);
  } catch {
    throw invalid('compliance-notice-invalid', '통보 사유는 1~2,000자여야 합니다');
  }
}
