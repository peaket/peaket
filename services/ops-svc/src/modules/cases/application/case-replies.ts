// CS 문의 답변·진행 경과(openapi createOpsCaseReply, F-06-5). cs_agent·cs_lead만 하고 문의가 이어진 건만 받는다.
// 받는 차례: (Idempotency-Key·본문 모양은 받는 층) → 없는 건 404 → CS 담당자가 아니면 403 case-update-not-allowed
// → 문의가 이어진 건이 아니면 409 case-not-inquiry → 해결된 건 409 case-already-resolved → 본문 1~2,000자 밖 400.
// core-svc SupportCaseService.AddInquiryReply가 문의 기록(AGENT)·문의 상태·팬 알림을 맡는다. request_id는 Idempotency-Key다.
// 같은 Idempotency-Key의 다시 보내기는 감사 기록(CS_CASE_REPLIED)의 requestId·본문 SHA-256으로 찾아 처음 응답을 그대로 준다.
// 감사에는 본문을 남기지 않는다(본문 해시·길이·기록 ID만). core가 없거나 닿지 않으면 503 support-unavailable이고 성공 감사를 남기지 않는다.
import { createHash } from 'node:crypto';
import { ProblemError, idempotencyKeyReused } from '@peaket/platform';
import type { AuditChain, AuditChainReader, AuditEntry } from '../../audit/index.js';
import type { CsActor } from '../domain/cs-case.js';
import { isInquiryCase } from '../domain/merch-return.js';
import { SupportCaseCallError, type InquiryReplyKind, type SupportCaseReplyPort } from '../domain/support-case.js';
import { isCsRole, type CsCases } from './cs-cases.js';

export const CASE_REPLY_MAX = 2_000;

const problem = (type: string, status: number, title: string): ProblemError => new ProblemError({ type, status, title });
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** NFC 뒤 보이지 않는 문자·양방향 제어·제어 문자를 지우고 앞뒤 공백을 지운다(core support와 같은 규칙) */
export function normalizeReplyBody(input: string): string {
  return input.normalize('NFC').replace(ZERO_WIDTH, '').replace(BIDI, '').replace(CONTROL, '').trim();
}

export function graphemeLength(input: string): number {
  let n = 0;
  for (const _ of segmenter.segment(input)) n += 1;
  return n;
}

/**
 * 다듬은 답변 글과 그 글자 수
 * @throws ProblemError 400 invalid-body(1~2,000자 밖)
 */
export function assertReplyBody(rawBody: string): { readonly body: string; readonly length: number } {
  const body = normalizeReplyBody(rawBody);
  const length = graphemeLength(body);
  if (length < 1 || length > CASE_REPLY_MAX) throw problem('invalid-body', 400, '답변은 1~2,000자입니다');
  return { body, length };
}

const bodySha256 = (body: string): string => createHash('sha256').update(body, 'utf8').digest('hex');
const iso = (ms: number): string => new Date(ms).toISOString();

export interface CaseReplyAuditPayload {
  readonly [key: string]: unknown;
  readonly caseId: string;
  readonly inquiryId: string;
  readonly replyKind: InquiryReplyKind;
  readonly requestId: string;
  readonly messageId: string;
  readonly messageCreatedAtMs: number;
  readonly bodySha256: string;
  readonly bodyLength: number;
  readonly actorAdminAccountId: string;
  readonly actorRole: string;
  readonly groupKey?: string;
}

/** 묶어 답하기에서만 나온다. 이미 답한 문의라 남기지 않았다(ADR-0709) */
export class InquiryAlreadyAnswered extends Error {}

export interface GroupReplyMark {
  /** 한 번에 보낸 묶음(그 요청의 Idempotency-Key). 감사에 남는다 */
  readonly groupKey: string;
}

export interface CaseRepliesDeps {
  readonly cases: CsCases;
  /** core SupportCaseService.AddInquiryReply. 없으면 답변 경로가 503 support-unavailable이다 */
  readonly supportCases?: SupportCaseReplyPort;
  readonly audit: AuditChain & Partial<Pick<AuditChainReader, 'entriesOfRecord'>>;
  readonly clock: { now(): number };
  readonly log?: { warn(obj: object, msg: string): void };
}

/** core 호출 실패를 계약의 Problem으로 옮긴다. 모르는 실패는 503으로 닫는다 */
function callProblem(err: SupportCaseCallError): ProblemError {
  switch (err.code) {
    case 'INVALID_ARGUMENT':
      return problem('invalid-body', 400, '답변은 1~2,000자입니다');
    case 'NOT_FOUND':
      return problem('not-found', 404, '문의를 찾을 수 없습니다');
    case 'ALREADY_EXISTS':
      return idempotencyKeyReused();
    case 'FAILED_PRECONDITION':
      return problem('inquiry-closed', 409, '닫힌 문의입니다');
    default:
      return problem('support-unavailable', 503, '문의 연결을 사용할 수 없습니다');
  }
}

const payloadOf = (e: AuditEntry): Record<string, unknown> | undefined => e.payload ?? e.record?.payload;

export class CaseReplies {
  constructor(private readonly d: CaseRepliesDeps) {}

  /** group이 있으면 아직 답하지 않은 문의에만 남긴다. 이미 답했으면 InquiryAlreadyAnswered를 던진다 */
  async reply(actor: CsActor, caseId: string, requestId: string, kind: InquiryReplyKind, rawBody: string, group?: GroupReplyMark): Promise<Record<string, unknown>> {
    const c = await this.d.cases.visible(actor, caseId);
    if (!isCsRole(actor.role)) throw problem('case-update-not-allowed', 403, '답변은 CS 담당자가 합니다');
    if (!isInquiryCase(c)) throw problem('case-not-inquiry', 409, '문의가 이어진 건이 아닙니다');
    if (c.status === 'RESOLVED') throw problem('case-already-resolved', 409, '이미 해결한 건입니다');

    const { body, length } = assertReplyBody(rawBody);
    const hash = bodySha256(body);

    // 같은 키의 다시 보내기: 처음 커밋한 응답을 그대로 준다(본문은 지문이 같아 이 요청 값으로 되살린다)
    const replay = await this.#findReplay(caseId, requestId);
    if (replay) {
      if (replay.bodySha256 !== hash) throw idempotencyKeyReused();
      return this.#view(replay.messageId, replay.replyKind, body, replay.messageCreatedAtMs);
    }

    if (!this.d.supportCases) throw problem('support-unavailable', 503, '문의 연결을 사용할 수 없습니다');
    let out: Awaited<ReturnType<SupportCaseReplyPort['reply']>>;
    try {
      out = await this.d.supportCases.reply({ requestId, inquiryId: c.targetRef, kind, body, actedBy: actor.accountId, ...(group ? { onlyIfUnanswered: true } : {}) });
    } catch (err) {
      if (err instanceof SupportCaseCallError) {
        this.d.log?.warn({ event: 'cs-case-reply-core-failed', caseId, code: err.code }, 'core 문의 답변 호출이 실패했다');
        throw callProblem(err);
      }
      throw problem('support-unavailable', 503, '문의 연결을 사용할 수 없습니다');
    }
    if (out.result === 'INQUIRY_ANSWERED') throw new InquiryAlreadyAnswered();
    if (out.result === 'INQUIRY_CLOSED') throw problem('inquiry-closed', 409, '닫힌 문의입니다');
    const message = out.message;
    if (!message || message.messageId === '') throw problem('support-unavailable', 503, '문의 기록을 받지 못했습니다');

    const nowMs = this.d.clock.now();
    const createdAtMs = message.createdAtMs > 0 ? message.createdAtMs : nowMs;
    const payload: CaseReplyAuditPayload = {
      caseId,
      inquiryId: c.targetRef,
      replyKind: kind,
      requestId,
      messageId: message.messageId,
      messageCreatedAtMs: createdAtMs,
      bodySha256: hash,
      bodyLength: length,
      actorAdminAccountId: actor.accountId,
      actorRole: actor.role,
      ...(group ? { groupKey: group.groupKey } : {}),
    };
    try {
      await this.d.audit.append({ recordType: 'CS_CASE_REPLIED', recordId: caseId, payload, nowMs });
    } catch (err) {
      // 본문이 fan에게 이미 갔으므로 성공을 실패로 돌리지 않는다. 다시 보내기는 core의 request_id 멱등이 막는다
      this.d.log?.warn({ event: 'cs-case-reply-audit-failed', caseId, err: err instanceof Error ? err.name : 'unknown' }, '답변 감사 기록을 남기지 못했다');
    }
    return this.#view(message.messageId, kind, message.body || body, createdAtMs);
  }

  /** 감사 기록에서 같은 requestId의 답변을 찾는다(없거나 읽을 수 없으면 undefined) */
  async #findReplay(caseId: string, requestId: string): Promise<CaseReplyAuditPayload | undefined> {
    if (!this.d.audit.entriesOfRecord) return undefined;
    try {
      const page = await this.d.audit.entriesOfRecord(caseId, { limit: 100 });
      for (const e of page.entries) {
        if (e.recordType !== 'CS_CASE_REPLIED') continue;
        const p = payloadOf(e);
        if (!p || p.requestId !== requestId) continue;
        if (
          typeof p.caseId !== 'string' ||
          typeof p.inquiryId !== 'string' ||
          (p.replyKind !== 'ANSWER' && p.replyKind !== 'PROGRESS') ||
          typeof p.messageId !== 'string' ||
          typeof p.messageCreatedAtMs !== 'number' ||
          typeof p.bodySha256 !== 'string' ||
          typeof p.bodyLength !== 'number' ||
          typeof p.actorAdminAccountId !== 'string' ||
          typeof p.actorRole !== 'string'
        ) {
          return undefined;
        }
        return {
          caseId: p.caseId,
          inquiryId: p.inquiryId,
          replyKind: p.replyKind,
          requestId,
          messageId: p.messageId,
          messageCreatedAtMs: p.messageCreatedAtMs,
          bodySha256: p.bodySha256,
          bodyLength: p.bodyLength,
          actorAdminAccountId: p.actorAdminAccountId,
          actorRole: p.actorRole,
        };
      }
    } catch (err) {
      this.d.log?.warn({ event: 'cs-case-reply-replay-read-failed', caseId, err: err instanceof Error ? err.name : 'unknown' }, '답변 다시 보내기를 감사 기록에서 찾지 못했다(core 멱등이 막는다)');
    }
    return undefined;
  }

  #view(messageId: string, kind: InquiryReplyKind, body: string, createdAtMs: number): Record<string, unknown> {
    return { messageId, authorKind: 'AGENT', authorDisplay: '피켓 고객센터', kind, body, createdAt: iso(createdAtMs) };
  }
}

/** 테스트·다른 조립이 쓰는 편의 함수: 이 건이 문의가 이어진 건인가 */
export { isInquiryCase };
