// ops-svc → core-svc SupportCaseService(core.proto)의 응용. 팬 경로와 달리 관리자 본인 확인 없이 ops 내부 호출만 받는다.
// request_id는 ops 감사 기록 ID이고, 같은 request_id에 같은 내용이면 처음 결과, 다른 내용이면 InquiryRequestConflictError다.
import { createHash } from 'node:crypto';
import { graphemeLength, inquiryMessage, normalizeInquiryText, type InquiryCategory, type InquiryMessageRecord, type InquiryRecord, type InquiryRetentionHold } from '../domain/inquiry.js';
import type { InquiryReplyNotifier, InquiryStore } from '../domain/ports.js';

export type InquiryReplyKind = 'ANSWER' | 'PROGRESS';

export class SupportCaseInvalidRequest extends Error {
  constructor(message = '문의 요청이 올바르지 않습니다') {
    super(message);
    this.name = 'SupportCaseInvalidRequest';
  }
}

export class SupportCaseNotFound extends Error {
  constructor() {
    super('문의를 찾을 수 없습니다');
    this.name = 'SupportCaseNotFound';
  }
}

export interface SupportCaseInquiry {
  readonly inquiry: InquiryRecord;
  readonly messages: readonly InquiryMessageRecord[];
}

export interface SupportCaseReplyResult {
  readonly result: 'RECORDED' | 'INQUIRY_CLOSED' | 'INQUIRY_ANSWERED';
  readonly inquiry: InquiryRecord;
  readonly message?: InquiryMessageRecord;
}

export interface SupportCasesDeps {
  readonly store: InquiryStore;
  /** 답변·진행 경과를 팬에게 한 번 알린다. 같은 request_id 재시도는 notify의 중복 키가 거른다 */
  readonly notifier: InquiryReplyNotifier;
  readonly now: () => number;
}

/** 요청 지문. request_id 하나에 다른 문의·종류·본문·담당자가 오면 ALREADY_EXISTS로 가리기 위해 요청 칸 전부를 넣는다. */
function requestHash(parts: readonly string[]): Uint8Array {
  return new Uint8Array(createHash('sha256').update(JSON.stringify(parts), 'utf8').digest());
}

export class SupportCases {
  #notifier: InquiryReplyNotifier;

  constructor(private readonly d: SupportCasesDeps) {
    this.#notifier = d.notifier;
  }

  /** main.ts가 notify 모듈의 NotificationIntake를 서비스 조립 뒤에 붙인다(모듈 사이 순환 없이). */
  attachNotifier(notifier: InquiryReplyNotifier): void {
    this.#notifier = notifier;
  }

  /** ops 내부 읽기. 본인 확인은 ops가 하고, 여기서는 문의와 기록 전부를 돌려준다. */
  async get(inquiryId: string): Promise<SupportCaseInquiry | null> {
    const inquiry = await this.d.store.get(inquiryId);
    if (!inquiry) return null;
    return { inquiry, messages: await this.d.store.messages(inquiryId) };
  }

  /** 답을 기다리는 문의를 오래된 차례로 limit건까지 준다. 더 있으면 hasMore가 true다 */
  async unanswered(q: { category: InquiryCategory | null; eventId: string | null; limit: number }): Promise<{ items: readonly InquiryRecord[]; hasMore: boolean }> {
    const rows = await this.d.store.listUnanswered({ ...q, limit: q.limit + 1 });
    return { items: rows.slice(0, q.limit), hasMore: rows.length > q.limit };
  }

  async addReply(i: { inquiryId: string; requestId: string; kind: InquiryReplyKind; body: string; actedBy: string; onlyIfUnanswered?: boolean }): Promise<SupportCaseReplyResult> {
    const body = normalizeInquiryText(i.body);
    const length = graphemeLength(body);
    if (length < 1 || length > 2_000) throw new SupportCaseInvalidRequest('답변은 1~2,000자여야 합니다');

    const nowMs = this.d.now();
    const message = inquiryMessage({ inquiryId: i.inquiryId, authorKind: 'AGENT', kind: i.kind, body, nowMs });
    const out = await this.d.store.addAgentReply({
      inquiryId: i.inquiryId,
      requestId: i.requestId,
      requestHash: requestHash(['inquiry-reply', i.inquiryId, i.kind, body, i.actedBy]),
      onlyIfUnanswered: i.onlyIfUnanswered === true,
      message,
      nowMs,
    });
    if (!out) throw new SupportCaseNotFound();
    if (!out.message) return { result: out.inquiry.status === 'CLOSED' ? 'INQUIRY_CLOSED' : 'INQUIRY_ANSWERED', inquiry: out.inquiry };
    // 기록을 저장한 뒤 알린다. 알림 적재가 실패하면 INTERNAL로 답해 ops가 같은 request_id로 다시 보내고,
    // notify의 중복 키가 같은 답변의 알림을 하나로 만든다(응답을 잃은 재시도에도 두 번 가지 않는다).
    await this.#notifier.notify({
      inquiryId: out.inquiry.id,
      accountId: out.inquiry.accountId,
      number: out.inquiry.number,
      replyKind: i.kind,
      requestId: i.requestId,
    });
    return { result: 'RECORDED', inquiry: out.inquiry, message: out.message };
  }

  /** 분쟁·수사가 끝날 때까지 지우지 않게 표시하거나(까닭) 푼다(null). 닫힌 문의도 받는다. 이미 지웠거나 없으면 SupportCaseNotFound */
  async setRetentionHold(i: { inquiryId: string; hold: InquiryRetentionHold | null }): Promise<InquiryRecord> {
    const out = await this.d.store.setRetentionHold(i.inquiryId, i.hold, this.d.now());
    if (!out) throw new SupportCaseNotFound();
    return out;
  }

  /** 담당자가 문의를 닫는다. 이미 닫혔으면 지금 상태를 그대로 돌려준다(다시 닫아도 오류가 아니다). */
  async close(i: { inquiryId: string; requestId: string; actedBy: string; generalConfirmed?: boolean }): Promise<{ inquiry: InquiryRecord; replayed: boolean }> {
    const out = await this.d.store.closeByRequest({
      inquiryId: i.inquiryId,
      requestId: i.requestId,
      requestHash: requestHash(['inquiry-close', i.inquiryId, i.actedBy, ...(i.generalConfirmed ? ['general'] : [])]),
      ...(i.generalConfirmed ? { generalConfirmed: true } : {}),
      nowMs: this.d.now(),
    });
    if (!out) throw new SupportCaseNotFound();
    return out;
  }
}
