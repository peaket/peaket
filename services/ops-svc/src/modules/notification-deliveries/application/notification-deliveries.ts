// F-06-9 CS 다시 보내기·알림 미도달 목록의 쓰임새(openapi createOpsNotificationResend·listOpsNotificationDeliveries, notify §4.10.1, ADR-0389).
// 받는 차례: 재인증(받는 층) → cs_lead인가 → 사유 1~200자 → 같은 Idempotency-Key 다시 보내기(감사 기록) → core 호출.
// core가 503이면 CS 건(NOTIFICATION_UNDELIVERED)을 남기고 503 notify-sender-unavailable, 409/422/429는 그대로 옮긴다.
// 감사 체인에는 NOTIFICATION_RESEND_REQUESTED 한 줄을 남긴다(사유·행위자·배송·결과, 받는 사람 원문은 없다).
// 받는 사람 원문은 목록에도 감사에도 싣지 않는다(서버가 가린 값만 준다).
// F-06-9-queue: 목록 한 줄의 CS 건 열기 상태(csCaseQueue)를 늘 싣고(없으면 null), DEAD 대기열 행의 다시 열기(cs_agent·cs_lead)를 둔다.
// 다시 열기는 본문·재인증·Idempotency-Key가 없고(같은 요청을 다시 보내도 결과가 같다), 감사에 NOTIFICATION_CS_CASE_REQUEUED 한 줄을 남긴다.
import { createHash } from 'node:crypto';
import { ProblemError, idempotencyKeyReused } from '@peaket/platform';
import {
  NotificationCoreProblem,
  NOTIFICATION_DELIVERY_STATUSES,
  type NotificationAudit,
  type NotificationCsCaseRequeueResult,
  type NotificationDeliveryCore,
  type NotificationDeliveryPage,
  type NotificationUndeliveredCases,
} from '../domain/ports.js';

export const RESEND_REASON_MAX = 200;
export const DELIVERY_LIST_LIMIT_DEFAULT = 50;
export const DELIVERY_LIST_LIMIT_MAX = 100;
export const NOTIFICATION_RESEND_REQUESTED = 'NOTIFICATION_RESEND_REQUESTED';
export const NOTIFICATION_CS_CASE_REQUEUED = 'NOTIFICATION_CS_CASE_REQUEUED';
/** CS 건 다시 열기를 할 수 있는 역할(notify §4.10.1) */
export const CS_CASE_RETRY_ROLES: ReadonlySet<string> = new Set(['cs_agent', 'cs_lead']);

export interface NotificationActor {
  readonly accountId: string;
  readonly role: string;
  readonly sessionId?: string;
}

export interface NotificationDeliveriesDeps {
  /** core-svc notify 내부 HTTP. 없으면 503 notify-sender-unavailable */
  readonly core?: NotificationDeliveryCore;
  readonly audit: NotificationAudit;
  /** 503일 때 CS 건을 남긴다. 없으면 감사 기록만 남긴다 */
  readonly cases?: NotificationUndeliveredCases;
  readonly clock: { now(): number };
  readonly log?: { warn(obj: object, msg: string): void };
}

export interface NotificationResendAuditPayload {
  readonly [key: string]: unknown;
  readonly deliveryId: string;
  readonly requestId: string;
  readonly reason: string;
  readonly reasonSha256: string;
  readonly reasonLength: number;
  readonly actorAdminAccountId: string;
  readonly actorRole: string;
  readonly result: 'CREATED' | 'DUPLICATE' | 'REJECTED' | 'RATE_LIMITED' | 'UNAVAILABLE';
  readonly code?: string;
  readonly caseId?: string;
}

/** CS 건 다시 열기 감사 한 줄. 받는 사람 원문·사유는 없다(ASVS 16.3·14.2) */
export interface NotificationCsCaseRequeueAuditPayload {
  readonly [key: string]: unknown;
  readonly deliveryId: string;
  readonly result: 'REQUEUED' | 'ALREADY_PENDING' | 'ALREADY_OPEN' | 'NOT_FOUND' | 'UNAVAILABLE';
  readonly actorAdminAccountId: string;
  readonly actorRole: string;
}

const AUDIT_RESULT_OF: Readonly<Record<NotificationCsCaseRequeueResult, NotificationCsCaseRequeueAuditPayload['result']>> = {
  REQUEUED: 'REQUEUED',
  ALREADY_PENDING: 'ALREADY_PENDING',
  ALREADY_DONE: 'ALREADY_OPEN',
  NOT_FOUND: 'NOT_FOUND',
};

const problem = (type: string, status: number, title: string): ProblemError => new ProblemError({ type, status, title });
const csCaseUnavailable = (retryAfterSeconds = 5): ProblemError => new ProblemError({ type: 'notify-sender-unavailable', status: 503, title: '알림 발송기를 쓸 수 없습니다', retryAfterSeconds });
const NORMALIZE_ZW = /[\u200b-\u200d\u2060\ufeff]/g;

/** CS가 적은 사유: NFC·보이지 않는 문자 제거·앞뒤 공백 제거. 글자 수는 코드 포인트로 센다 */
export function normalizeResendReason(raw: string): string {
  return raw.normalize('NFC').replace(NORMALIZE_ZW, '').trim();
}

export function resendReasonOf(raw: unknown): string {
  if (typeof raw !== 'string') throw problem('invalid-reason', 422, '다시 보내는 사유를 적어 주세요');
  const reason = normalizeResendReason(raw);
  const length = [...reason].length;
  if (length < 1 || length > RESEND_REASON_MAX) throw problem('invalid-reason', 422, '다시 보내는 사유는 1~200자입니다');
  return reason;
}

const reasonSha256 = (reason: string): string => createHash('sha256').update(reason, 'utf8').digest('hex');

/** core 실패를 계약의 Problem으로 옮긴다. 모르는 실패는 503으로 닫는다 */
export function resendProblemOf(e: NotificationCoreProblem): ProblemError {
  switch (e.code) {
    case 'FORBIDDEN':
      return problem('forbidden', 403, '다시 보내기는 CS 책임자(cs_lead)만 합니다');
    case 'NOT_FOUND':
      // 받는 층의 배송 ID 형식 404와 같은 응답이다(목록 제목, 까닭은 detail, PRF-192)
      return new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다', detail: '알림 배송을 찾을 수 없습니다' });
    case 'INVALID':
      return problem('invalid-reason', 422, '다시 보내는 사유는 1~200자입니다');
    case 'RATE_LIMITED':
      return new ProblemError({ type: 'notification-resend-rate-limited', status: 429, title: '다시 보내기 한도를 넘었습니다', retryAfterSeconds: e.retryAfterSeconds ?? 60 });
    case 'NOT_ALLOWED':
      return problem('notification-resend-not-allowed', 409, '지금은 다시 보낼 수 없습니다');
    default:
      return new ProblemError({ type: 'notify-sender-unavailable', status: 503, title: '알림 발송기를 쓸 수 없습니다', retryAfterSeconds: e.retryAfterSeconds ?? 5 });
  }
}

const payloadOf = (e: { payload?: Record<string, unknown>; record?: { payload: Record<string, unknown> } }): Record<string, unknown> | undefined => e.payload ?? e.record?.payload;

export class NotificationDeliveries {
  constructor(private readonly d: NotificationDeliveriesDeps) {}

  /** CS 처리함의 알림 미도달 건. 조건이 틀리면 400 invalid-query다(모르는 상태·limit·커서) */
  async list(actor: NotificationActor, q: { status?: string | undefined; limit?: string | number | undefined; cursor?: string | undefined }) {
    if (actor.role !== 'cs_agent' && actor.role !== 'cs_lead' && actor.role !== 'operator' && actor.role !== 'commander') throw problem('forbidden', 403, '알림 배송 목록을 볼 수 있는 역할이 아닙니다');
    const status = q.status;
    if (status !== undefined && !(NOTIFICATION_DELIVERY_STATUSES as readonly string[]).includes(status)) throw problem('invalid-query', 400, '모르는 배송 상태입니다');
    const limit = typeof q.limit === 'number' ? q.limit : q.limit === undefined || q.limit === '' ? DELIVERY_LIST_LIMIT_DEFAULT : Number(q.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > DELIVERY_LIST_LIMIT_MAX) throw problem('invalid-query', 400, 'limit은 1~100입니다');
    if (!this.d.core) throw problem('notification-deliveries-unavailable', 503, '알림 배송 목록을 읽을 수 없습니다');
    let page: NotificationDeliveryPage;
    try {
      page = await this.d.core.list({ ...(status !== undefined ? { status } : {}), limit, ...(q.cursor ? { cursor: q.cursor } : {}) });
    } catch (e) {
      const code = (e as Partial<NotificationCoreProblem>).code;
      if (code === 'INVALID_QUERY' || code === 'INVALID_CURSOR') throw problem('invalid-query', 400, '목록 조건이 올바르지 않습니다');
      this.d.log?.warn({ event: 'notification-deliveries-list-failed', code }, 'core 알림 배송 목록 호출이 실패했다');
      throw problem('notification-deliveries-unavailable', 503, '알림 배송 목록을 읽을 수 없습니다');
    }
    // 칸이 없으면(제공자 웹훅이 연 건·예전 core) null로 채워 응답에 늘 싣는다(openapi OpsNotificationDelivery.csCaseQueue)
    return { ...page, items: page.items.map((i) => ({ ...i, csCaseQueue: i.csCaseQueue ?? null })) };
  }

  /**
   * CS 건 다시 열기(DEAD 대기열 행 되돌림). 202는 되돌렸거나 이미 처리 중, 409는 이미 연 건(DONE), 404는 대기열 기록 없음,
   * 503은 core에 닿지 못함이다. 결과마다 감사 한 줄을 남긴다(받는 층에서 막힌 역할·형식은 core를 부르지 않고 남기지 않는다)
   */
  async requeueCsCase(actor: NotificationActor, deliveryId: string): Promise<{ status: 'PENDING' }> {
    if (!CS_CASE_RETRY_ROLES.has(actor.role)) throw problem('forbidden', 403, 'CS 건 다시 열기는 CS 담당자(cs_agent·cs_lead)만 합니다');
    const nowMs = this.d.clock.now();
    if (!this.d.core?.requeueCsCase) {
      await this.#recordRequeue(actor, deliveryId, nowMs, 'UNAVAILABLE');
      throw csCaseUnavailable();
    }
    let result: NotificationCsCaseRequeueResult;
    try {
      result = await this.d.core.requeueCsCase(deliveryId);
    } catch (e) {
      this.d.log?.warn({ event: 'notification-cs-case-requeue-failed', code: (e as Partial<NotificationCoreProblem>).code }, 'core CS 건 다시 열기 호출이 실패했다');
      await this.#recordRequeue(actor, deliveryId, nowMs, 'UNAVAILABLE');
      throw csCaseUnavailable(e instanceof NotificationCoreProblem ? e.retryAfterSeconds : undefined);
    }
    await this.#recordRequeue(actor, deliveryId, nowMs, AUDIT_RESULT_OF[result]);
    if (result === 'ALREADY_DONE') throw problem('notification-cs-case-already-open', 409, '이미 CS 건이 열렸습니다');
    if (result === 'NOT_FOUND') throw new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다', detail: 'CS 건 열기 대기열 기록이 없습니다' });
    return { status: 'PENDING' };
  }

  async #recordRequeue(actor: NotificationActor, deliveryId: string, nowMs: number, result: NotificationCsCaseRequeueAuditPayload['result']): Promise<void> {
    const payload: NotificationCsCaseRequeueAuditPayload = { deliveryId, result, actorAdminAccountId: actor.accountId, actorRole: actor.role };
    try {
      await this.d.audit.append({ recordType: NOTIFICATION_CS_CASE_REQUEUED, recordId: deliveryId, payload, nowMs });
    } catch (err) {
      this.d.log?.warn({ event: 'notification-cs-case-requeue-audit-failed', deliveryId, err: err instanceof Error ? err.name : 'unknown' }, 'CS 건 다시 열기 감사 기록을 남기지 못했다');
    }
  }

  /** CS 책임자의 다시 보내기. 같은 Idempotency-Key·같은 배송·같은 사유는 첫 응답(202)을 그대로 준다 */
  async resend(actor: NotificationActor, deliveryId: string, requestId: string, rawReason: unknown): Promise<{ status: 'PENDING' }> {
    if (actor.role !== 'cs_lead') throw problem('forbidden', 403, '다시 보내기는 CS 책임자(cs_lead)만 합니다');
    const reason = resendReasonOf(rawReason);
    const hash = reasonSha256(reason);

    const replay = await this.#findReplay(deliveryId, requestId);
    if (replay) {
      if (replay.reasonSha256 !== hash) throw idempotencyKeyReused();
      return { status: 'PENDING' };
    }
    if (!this.d.core) throw problem('notify-sender-unavailable', 503, '알림 발송기를 쓸 수 없습니다');
    const nowMs = this.d.clock.now();
    try {
      const out = await this.d.core.resend({ deliveryId, reason, actorId: actor.accountId, actorRole: actor.role, idempotencyKey: requestId });
      await this.#record(actor, deliveryId, requestId, reason, hash, nowMs, { result: 'CREATED' });
      return out;
    } catch (e) {
      if (e instanceof NotificationCoreProblem) {
        const code = e.code;
        // 실패한 시도도 감사에 남긴다. 다만 403·404·422처럼 업무 사건이 아닌 거절은 남기지 않는다
        if (code === 'NOT_ALLOWED') await this.#record(actor, deliveryId, requestId, reason, hash, nowMs, { result: 'REJECTED', code });
        if (code === 'RATE_LIMITED') await this.#record(actor, deliveryId, requestId, reason, hash, nowMs, { result: 'RATE_LIMITED', code });
        if (code === 'UNAVAILABLE') {
          const caseId = await this.#ensureCase(actor, deliveryId, nowMs);
          await this.#record(actor, deliveryId, requestId, reason, hash, nowMs, { result: 'UNAVAILABLE', code, ...(caseId ? { caseId } : {}) });
        }
        throw resendProblemOf(e);
      }
      const caseId = await this.#ensureCase(actor, deliveryId, nowMs);
      await this.#record(actor, deliveryId, requestId, reason, hash, nowMs, { result: 'UNAVAILABLE', code: 'UNAVAILABLE', ...(caseId ? { caseId } : {}) });
      throw new ProblemError({ type: 'notify-sender-unavailable', status: 503, title: '알림 발송기를 쓸 수 없습니다', retryAfterSeconds: 5 });
    }
  }

  /** 감사 기록에서 같은 requestId의 다시 보내기를 찾는다(없거나 읽을 수 없으면 undefined) */
  async #findReplay(deliveryId: string, requestId: string): Promise<NotificationResendAuditPayload | undefined> {
    if (!this.d.audit.entriesOfRecord) return undefined;
    try {
      const page = await this.d.audit.entriesOfRecord(deliveryId, { limit: 100 });
      for (const e of page.entries) {
        if (e.recordType !== NOTIFICATION_RESEND_REQUESTED) continue;
        const p = payloadOf(e);
        if (!p || p.requestId !== requestId) continue;
        if (
          typeof p.reasonSha256 !== 'string' ||
          typeof p.actorAdminAccountId !== 'string' ||
          typeof p.actorRole !== 'string' ||
          typeof p.result !== 'string'
        ) {
          return undefined;
        }
        // 실패한 기록(거절·한도·발송기 장애)은 다시 보내기를 끝내지 않았다. 같은 키로 다시 부를 수 있게 replay로 보지 않는다
        if (p.result !== 'CREATED' && p.result !== 'DUPLICATE') return undefined;
        return { ...(p as unknown as NotificationResendAuditPayload) };
      }
    } catch (err) {
      this.d.log?.warn({ event: 'notification-resend-replay-read-failed', deliveryId, err: err instanceof Error ? err.name : 'unknown' }, '다시 보내기 다시 보내기를 감사 기록에서 찾지 못했다');
    }
    return undefined;
  }

  async #record(actor: NotificationActor, deliveryId: string, requestId: string, reason: string, hash: string, nowMs: number, extra: Pick<NotificationResendAuditPayload, 'result'> & { code?: string; caseId?: string }): Promise<void> {
    const payload: NotificationResendAuditPayload = {
      deliveryId,
      requestId,
      reason,
      reasonSha256: hash,
      reasonLength: [...reason].length,
      actorAdminAccountId: actor.accountId,
      actorRole: actor.role,
      ...extra,
    };
    try {
      await this.d.audit.append({ recordType: NOTIFICATION_RESEND_REQUESTED, recordId: deliveryId, payload, nowMs });
    } catch (err) {
      this.d.log?.warn({ event: 'notification-resend-audit-failed', deliveryId, err: err instanceof Error ? err.name : 'unknown' }, '다시 보내기 감사 기록을 남기지 못했다');
    }
  }

  /** 503이면 CS 건을 남긴다. 실패해도 503 응답은 그대로다 */
  async #ensureCase(actor: NotificationActor, deliveryId: string, nowMs: number): Promise<string | undefined> {
    if (!this.d.cases) return undefined;
    try {
      const out = await this.d.cases.ensure({ deliveryId, nowMs });
      return out?.caseId;
    } catch (err) {
      this.d.log?.warn({ event: 'notification-resend-case-failed', deliveryId, actor: actor.accountId, err: err instanceof Error ? err.name : 'unknown' }, '알림 미도달 CS 건을 남기지 못했다');
      return undefined;
    }
  }
}
