// ops-svc → core-svc SupportCaseService(core.proto)의 응용. 팬 경로와 달리 관리자 본인 확인 없이 ops 내부 호출만 받는다.
// request_id는 ops 감사 기록 ID이고, 같은 request_id에 같은 내용이면 처음 결과, 다른 내용이면 InquiryRequestConflictError다.
import { createHash } from 'node:crypto';
import { graphemeLength, inquiryMessage, normalizeInquiryText, type InquiryMessageRecord, type InquiryRecord } from '../domain/inquiry.js';
import type { InquiryStore } from '../domain/ports.js';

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
  readonly result: 'RECORDED' | 'INQUIRY_CLOSED';
  readonly inquiry: InquiryRecord;
  readonly message?: InquiryMessageRecord;
}

export interface SupportCasesDeps {
  readonly store: InquiryStore;
  readonly now: () => number;
}

/** 요청 지문. request_id 하나에 다른 문의·종류·본문·담당자가 오면 ALREADY_EXISTS로 가리기 위해 요청 칸 전부를 넣는다. */
function requestHash(parts: readonly string[]): Uint8Array {
  return new Uint8Array(createHash('sha256').update(JSON.stringify(parts), 'utf8').digest());
}

export class SupportCases {
  constructor(private readonly d: SupportCasesDeps) {}

  /** ops 내부 읽기. 본인 확인은 ops가 하고, 여기서는 문의와 기록 전부를 돌려준다. */
  async get(inquiryId: string): Promise<SupportCaseInquiry | null> {
    const inquiry = await this.d.store.get(inquiryId);
    if (!inquiry) return null;
    return { inquiry, messages: await this.d.store.messages(inquiryId) };
  }

  async addReply(i: { inquiryId: string; requestId: string; kind: InquiryReplyKind; body: string; actedBy: string }): Promise<SupportCaseReplyResult> {
    const body = normalizeInquiryText(i.body);
    const length = graphemeLength(body);
    if (length < 1 || length > 2_000) throw new SupportCaseInvalidRequest('답변은 1~2,000자여야 합니다');

    const nowMs = this.d.now();
    const message = inquiryMessage({ inquiryId: i.inquiryId, authorKind: 'AGENT', kind: i.kind, body, nowMs });
    const out = await this.d.store.addAgentReply({
      inquiryId: i.inquiryId,
      requestId: i.requestId,
      requestHash: requestHash(['inquiry-reply', i.inquiryId, i.kind, body, i.actedBy]),
      message,
      nowMs,
    });
    if (!out) throw new SupportCaseNotFound();
    return out.message ? { result: 'RECORDED', inquiry: out.inquiry, message: out.message } : { result: 'INQUIRY_CLOSED', inquiry: out.inquiry };
  }

  /** 담당자가 문의를 닫는다. 이미 닫혔으면 지금 상태를 그대로 돌려준다(다시 닫아도 오류가 아니다). */
  async close(i: { inquiryId: string; requestId: string; actedBy: string }): Promise<{ inquiry: InquiryRecord; replayed: boolean }> {
    const out = await this.d.store.closeByRequest({
      inquiryId: i.inquiryId,
      requestId: i.requestId,
      requestHash: requestHash(['inquiry-close', i.inquiryId, i.actedBy]),
      nowMs: this.d.now(),
    });
    if (!out) throw new SupportCaseNotFound();
    return out;
  }
}
