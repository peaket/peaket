// 고객 문의 응용. 접수·목록·상세·추가 문의와 상태 전이·새 답변 표시·관련 주문 확인.
// 정본: docs/api/openapi.yaml 태그 support, docs/data.md inquiry·inquiry_message, docs/security/asvs/support.md.
import { ProblemError } from '@peaket/platform';
import {
  caseRequestFor,
  firstInquiryMessage,
  hasNewAnswer,
  inquiryCreatedResponse,
  inquiryMessage,
  inquiryMessageResponse,
  inquiryResponse,
  newInquiry,
  validateInquiryMessageBody,
  validateInquiryText,
  type InquiryCategory,
  type InquiryRecord,
} from '../domain/inquiry.js';
import { InquiryClosedError, type IdempotentWrite, type InquiryOrders, type InquiryStore } from '../domain/ports.js';

const problem = (type: string, status: number, title: string, extra: { retryAfterSeconds?: number } = {}) => new ProblemError({ type, status, title, ...extra });

export interface SupportInquiriesDeps {
  readonly store: InquiryStore;
  readonly orders?: InquiryOrders;
  readonly now: () => number;
}

export interface InquiryCreateBody {
  readonly category: InquiryCategory;
  readonly orderRef?: string;
  readonly title: string;
  readonly body: string;
}

export interface InquiryListParams {
  readonly status?: readonly InquiryRecord['status'][];
  readonly page: number;
  readonly limit: number;
}

export class SupportInquiries {
  constructor(private readonly d: SupportInquiriesDeps) {}

  async create(actor: { accountId: string }, idem: IdempotentWrite, body: InquiryCreateBody): Promise<Record<string, unknown>> {
    const checked = validateInquiryText({ title: body.title, body: body.body });
    if ('status' in checked) throw problem(checked.type, checked.status, checked.title);

    const orderRef = body.orderRef === undefined ? null : body.orderRef.trim();
    const eventId = orderRef !== null && orderRef.length > 0 ? await this.#eventOfOrder(actor.accountId, orderRef) : null;

    const nowMs = this.d.now();
    const inquiry = newInquiry({ accountId: actor.accountId, category: body.category, orderRef: orderRef === '' ? null : orderRef, eventId, title: checked.title, nowMs });
    const message = firstInquiryMessage(inquiry.id, checked.body, nowMs);
    const made = await this.d.store.createInquiry({ inquiry, message, outbox: caseRequestFor(inquiry, message, false) }, idem);
    return inquiryCreatedResponse(made.inquiry);
  }

  async list(actor: { accountId: string }, q: InquiryListParams): Promise<Record<string, unknown>> {
    const page = await this.d.store.listByAccount(actor.accountId, { statuses: q.status, page: q.page, limit: q.limit });
    // 한 페이지의 서로 다른 예매번호·주문 UUID를 한 번에 묻는다(예전에는 서로 다른 번호마다 한 번씩 셌다). 실패해도 목록은 그대로 보여 준다(표시만 빈다).
    const refs = [...new Set(page.items.flatMap((inquiry) => (inquiry.orderRef === null ? [] : [inquiry.orderRef])))];
    let summaries: ReadonlyMap<string, { summary: string }> = new Map();
    if (refs.length > 0 && this.d.orders) {
      try {
        summaries = await this.d.orders.resolveMany(actor.accountId, refs);
      } catch {
        // 표시만 빈다.
      }
    }
    const items = page.items.map((inquiry) => {
      const summary = inquiry.orderRef === null ? undefined : summaries.get(inquiry.orderRef)?.summary;
      return inquiryResponse(inquiry, summary === undefined ? {} : { orderSummary: summary });
    });
    return { items, total: page.total, page: q.page, limit: q.limit };
  }

  async get(actor: { accountId: string }, inquiryId: string): Promise<Record<string, unknown>> {
    const inquiry = await this.d.store.get(inquiryId);
    if (!inquiry || inquiry.accountId !== actor.accountId) throw problem('not-found', 404, '문의를 찾을 수 없습니다');

    const messages = await this.d.store.messages(inquiryId);
    const lastAgent = messages.filter((m) => m.authorKind === 'AGENT').at(-1)?.createdAtMs ?? null;
    const newAnswer = hasNewAnswer(inquiry, lastAgent);
    const orderSummary = await this.#orderSummary(inquiry);

    // 상세를 열면 팬이 본 시각을 남겨 다음 목록의 '새 답변'을 끈다(민감한 상태 변경이 아니다).
    await this.d.store.markViewed(inquiryId, this.d.now());
    return inquiryResponse(inquiry, { messages, hasNewAnswer: newAnswer, ...(orderSummary === null ? {} : { orderSummary }) });
  }

  async appendMessage(actor: { accountId: string }, inquiryId: string, idem: IdempotentWrite, rawBody: string): Promise<Record<string, unknown>> {
    const checked = validateInquiryMessageBody(rawBody);
    if ('status' in checked) throw problem(checked.type, checked.status, checked.title);

    const inquiry = await this.d.store.get(inquiryId);
    if (!inquiry || inquiry.accountId !== actor.accountId) throw problem('not-found', 404, '문의를 찾을 수 없습니다');
    if (inquiry.status === 'CLOSED') throw problem('inquiry-closed', 409, '닫힌 문의에는 추가 문의를 남길 수 없습니다');

    const nowMs = this.d.now();
    const message = inquiryMessage({ inquiryId, authorKind: 'FAN', kind: 'MESSAGE', body: checked.body, nowMs });
    const next: InquiryRecord = { ...inquiry, status: 'IN_PROGRESS', closedAtMs: null, purgeAtMs: null };
    try {
      const made = await this.d.store.appendMessage({ inquiry: next, message, outbox: caseRequestFor(next, message, true) }, idem);
      return inquiryMessageResponse(made.message);
    } catch (e) {
      if (e instanceof InquiryClosedError) throw problem('inquiry-closed', 409, '닫힌 문의에는 추가 문의를 남길 수 없습니다');
      throw e;
    }
  }

  /** 접수할 때 관련 주문이 이 계정의 것인지 확인하고 그 회차를 준다(굿즈 주문이면 null). 확인하지 못하면 접수를 받지 않는다(503). */
  async #eventOfOrder(accountId: string, orderRef: string): Promise<string | null> {
    if (!this.d.orders) throw problem('order-lookup-unavailable', 503, '관련 주문을 확인할 수 없습니다');
    try {
      const found = await this.d.orders.resolve(accountId, orderRef);
      if (!found) throw problem('order-ref-invalid', 422, '관련 주문을 확인할 수 없습니다');
      return found.eventId ?? null;
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      throw problem('order-lookup-unavailable', 503, '관련 주문을 확인할 수 없습니다');
    }
  }

  /** 읽을 때는 주문 표시를 못 얻어도 문의를 보여 준다. 확인기가 없거나 실패하면 표시만 비운다. */
  async #orderSummary(inquiry: InquiryRecord): Promise<string | null> {
    if (inquiry.orderRef === null || !this.d.orders) return null;
    try {
      return (await this.d.orders.resolve(inquiry.accountId, inquiry.orderRef))?.summary ?? null;
    } catch {
      return null;
    }
  }
}
