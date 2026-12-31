// 문의 메모리 저장소(local·ci·시험). 실제 저장소 시험이 이 클래스를 직접 쓴다.
// 접수 번호 규칙·하루 한도·상태 전이·Outbox 순서는 Drizzle 저장소와 같게 흉내 낸다.
import { ProblemError } from '@peaket/platform';
import {
  inquiryNumber,
  inquiryNumberPrefix,
  isUnanswered,
  inquiryPurgeable, inquiryPurgeAtMs, inquiryRetentionYears,
  type InquiryCaseRequest,
  type InquiryListPage,
  type InquiryListQuery,
  type InquiryMessageRecord,
  type InquiryRecord,
  type InquiryRetentionHold,
  type NewInquiry,
  type UnansweredQuery,
} from '../domain/inquiry.js';
import {
  InquiryClosedError,
  InquiryRequestConflictError,
  type AgentReplyInput,
  type AgentReplyResult,
  type CloseInquiryInput,
  type IdempotentWrite,
  type InquiryAppendInput,
  type InquiryCreateInput,
  type InquiryStore,
} from '../domain/ports.js';

const DAY = 24 * 60 * 60 * 1000;
const DAILY_LIMIT = 10;

const sameHash = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
};

interface IdemRow {
  readonly hash: Uint8Array;
  readonly ref: string;
}

const kstDayStart = (ms: number): number => Math.floor((ms + 9 * 60 * 60 * 1000) / DAY) * DAY - 9 * 60 * 60 * 1000;

export class MemoryInquiryStore implements InquiryStore {
  readonly rows = new Map<string, InquiryRecord>();
  readonly messageRows = new Map<string, InquiryMessageRecord>();
  readonly outbox: InquiryCaseRequest[] = [];
  private readonly idem = new Map<string, IdemRow>();
  /** request_id → 남긴 기록. ops gRPC 멱등 비교에 쓴다. */
  private readonly replyRequests = new Map<string, { inquiryId: string; hash: Uint8Array; messageId: string }>();
  /** request_id → 닫은 문의. */
  private readonly closeRequests = new Map<string, { inquiryId: string; hash: Uint8Array }>();
  private readonly keyOf = (i: IdempotentWrite): string => `${i.accountRef}:${i.operation}:${i.key}`;

  async createInquiry(i: InquiryCreateInput, idem?: IdempotentWrite): Promise<{ inquiry: InquiryRecord; replayed: boolean }> {
    if (idem) {
      const replay = this.#replay(idem);
      if (replay) {
        const row = this.rows.get(replay);
        if (!row) throw new Error('멱등 결과의 문의가 없다');
        return { inquiry: row, replayed: true };
      }
    }
    const created = this.#create(i);
    if (idem) this.#finish(idem, created.id);
    return { inquiry: created, replayed: false };
  }

  async appendMessage(i: InquiryAppendInput, idem?: IdempotentWrite): Promise<{ message: InquiryMessageRecord; replayed: boolean }> {
    if (idem) {
      const replay = this.#replay(idem);
      if (replay) {
        const row = this.messageRows.get(replay);
        if (!row) throw new Error('멱등 결과의 문의 기록이 없다');
        return { message: row, replayed: true };
      }
    }
    const current = this.rows.get(i.inquiry.id);
    if (!current || current.status === 'CLOSED') throw new InquiryClosedError();
    const next: InquiryRecord = { ...current, status: i.inquiry.status, answeredAtMs: i.inquiry.answeredAtMs, closedAtMs: null, purgeAtMs: null, caseId: i.inquiry.caseId };
    this.rows.set(next.id, next);
    this.messageRows.set(i.message.id, { ...i.message });
    this.outbox.push({ ...i.outbox });
    if (idem) this.#finish(idem, i.message.id);
    return { message: i.message, replayed: false };
  }

  async addAgentReply(i: AgentReplyInput): Promise<AgentReplyResult | null> {
    const current = this.rows.get(i.inquiryId);
    if (!current) return null;
    const seen = this.replyRequests.get(i.requestId);
    if (seen) {
      if (seen.inquiryId !== i.inquiryId || !sameHash(seen.hash, i.requestHash)) throw new InquiryRequestConflictError();
      const message = this.messageRows.get(seen.messageId);
      if (!message) throw new Error('멱등 결과의 문의 기록이 없다');
      return { inquiry: current, message, replayed: true };
    }
    if (current.status === 'CLOSED' || (i.onlyIfUnanswered && !isUnanswered(current.status))) return { inquiry: current, replayed: false };

    const next: InquiryRecord = {
      ...current,
      status: i.message.kind === 'ANSWER' ? 'ANSWERED' : 'IN_PROGRESS',
      answeredAtMs: i.message.kind === 'ANSWER' ? i.nowMs : current.answeredAtMs,
      closedAtMs: null,
      purgeAtMs: null,
    };
    this.rows.set(next.id, next);
    this.messageRows.set(i.message.id, { ...i.message });
    this.replyRequests.set(i.requestId, { inquiryId: i.inquiryId, hash: new Uint8Array(i.requestHash), messageId: i.message.id });
    return { inquiry: { ...next, lastAgentMessageAtMs: this.#lastAgent(next.id) }, message: i.message, replayed: false };
  }

  async closeByRequest(i: CloseInquiryInput): Promise<{ inquiry: InquiryRecord; replayed: boolean } | null> {
    const current = this.rows.get(i.inquiryId);
    if (!current) return null;
    if (current.status === 'CLOSED') return { inquiry: { ...current, lastAgentMessageAtMs: this.#lastAgent(current.id) }, replayed: this.closeRequests.get(i.requestId)?.inquiryId === i.inquiryId };
    const seen = this.closeRequests.get(i.requestId);
    if (seen) throw new InquiryRequestConflictError();

    const closed: InquiryRecord = { ...current, status: 'CLOSED', closedAtMs: i.nowMs, purgeAtMs: inquiryPurgeAtMs(i.nowMs, inquiryRetentionYears(current, i.generalConfirmed)) };
    this.rows.set(closed.id, closed);
    this.closeRequests.set(i.requestId, { inquiryId: i.inquiryId, hash: new Uint8Array(i.requestHash) });
    return { inquiry: { ...closed, lastAgentMessageAtMs: this.#lastAgent(closed.id) }, replayed: false };
  }

  #create(i: InquiryCreateInput): InquiryRecord {
    const draft: NewInquiry = i.inquiry;
    const day = kstDayStart(draft.createdAtMs);
    const today = [...this.rows.values()].filter((r) => r.accountId === draft.accountId && r.createdAtMs >= day && r.createdAtMs < day + DAY).length;
    if (today >= DAILY_LIMIT) {
      const retryAfterSeconds = Math.max(1, Math.ceil((day + DAY - draft.createdAtMs) / 1000));
      throw new ProblemError({ type: 'inquiry-daily-limit', status: 429, title: '오늘은 더 문의할 수 없습니다', retryAfterSeconds });
    }
    const prefix = inquiryNumberPrefix(draft.createdAtMs);
    let seq = 1;
    for (const row of this.rows.values()) {
      if (!row.number.startsWith(`${prefix}-`)) continue;
      seq = Math.max(seq, Number(row.number.slice(prefix.length + 1)) + 1);
    }
    if (seq > 9_999) throw new ProblemError({ type: 'inquiry-number-exhausted', status: 503, title: '이번 달 접수 번호를 모두 썼습니다' });
    const created: InquiryRecord = {
      ...draft,
      number: inquiryNumber(prefix, seq),
      status: 'RECEIVED',
      caseId: null,
      answeredAtMs: null,
      fanViewedAtMs: null,
      closedAtMs: null,
      purgeAtMs: null,
      lastAgentMessageAtMs: null,
    };
    this.rows.set(created.id, created);
    this.messageRows.set(i.message.id, { ...i.message });
    this.outbox.push({ ...i.outbox });
    return created;
  }

  async get(inquiryId: string): Promise<InquiryRecord | null> {
    const row = this.rows.get(inquiryId);
    if (!row) return null;
    return { ...row, lastAgentMessageAtMs: this.#lastAgent(inquiryId) };
  }

  async listByAccount(accountId: string, q: InquiryListQuery): Promise<InquiryListPage> {
    const statuses = q.statuses && q.statuses.length > 0 ? new Set(q.statuses) : null;
    const all = [...this.rows.values()]
      .filter((r) => r.accountId === accountId && (statuses === null || statuses.has(r.status)))
      .sort((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id));
    const start = (q.page - 1) * q.limit;
    return {
      items: all.slice(start, start + q.limit).map((r) => ({ ...r, lastAgentMessageAtMs: this.#lastAgent(r.id) })),
      total: all.length,
    };
  }

  async listUnanswered(q: UnansweredQuery): Promise<readonly InquiryRecord[]> {
    return [...this.rows.values()]
      .filter((r) => isUnanswered(r.status) && (q.category === null || r.category === q.category) && (q.eventId === null || r.eventId === q.eventId))
      .sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id))
      .slice(0, q.limit);
  }

  async messages(inquiryId: string): Promise<readonly InquiryMessageRecord[]> {
    return [...this.messageRows.values()].filter((m) => m.inquiryId === inquiryId).sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id));
  }

  async markViewed(inquiryId: string, nowMs: number): Promise<void> {
    const row = this.rows.get(inquiryId);
    if (!row) return;
    if (row.fanViewedAtMs !== null && row.fanViewedAtMs >= nowMs) return;
    this.rows.set(inquiryId, { ...row, fanViewedAtMs: nowMs });
  }

  async countCreatedSince(accountId: string, sinceMs: number): Promise<number> {
    return [...this.rows.values()].filter((r) => r.accountId === accountId && r.createdAtMs >= sinceMs).length;
  }

  async update(record: InquiryRecord): Promise<boolean> {
    if (!this.rows.has(record.id)) return false;
    this.rows.set(record.id, { ...record });
    return true;
  }

  async closeAnsweredBefore(answeredBeforeMs: number, nowMs: number, limit: number): Promise<number> {
    const due = [...this.rows.values()]
      .filter((r) => r.status === 'ANSWERED' && r.answeredAtMs !== null && r.answeredAtMs <= answeredBeforeMs)
      .sort((a, b) => (a.answeredAtMs ?? 0) - (b.answeredAtMs ?? 0) || a.id.localeCompare(b.id))
      .slice(0, Math.max(0, limit));
    for (const row of due) this.rows.set(row.id, { ...row, status: 'CLOSED', closedAtMs: nowMs, purgeAtMs: inquiryPurgeAtMs(nowMs, inquiryRetentionYears(row)) });
    return due.length;
  }

  async setRetentionHold(inquiryId: string, hold: InquiryRetentionHold | null, _nowMs: number): Promise<InquiryRecord | null> {
    const row = this.rows.get(inquiryId);
    if (!row) return null;
    const next = { ...row, retentionHold: hold };
    this.rows.set(inquiryId, next);
    return next;
  }

  async purgeExpired(nowMs: number, limit: number): Promise<readonly string[]> {
    const due = [...this.rows.values()].filter((r) => inquiryPurgeable(r, nowMs)).slice(0, Math.max(0, limit));
    for (const row of due) {
      this.rows.delete(row.id);
      for (const [id, m] of this.messageRows) if (m.inquiryId === row.id) this.messageRows.delete(id);
    }
    return due.map((r) => r.id);
  }

  #lastAgent(inquiryId: string): number | null {
    let last: number | null = null;
    for (const m of this.messageRows.values()) if (m.inquiryId === inquiryId && m.authorKind === 'AGENT' && (last === null || m.createdAtMs > last)) last = m.createdAtMs;
    return last;
  }

  #replay(idem: IdempotentWrite): string | null {
    const found = this.idem.get(this.keyOf(idem));
    if (!found) return null;
    if (!sameHash(found.hash, idem.requestHash)) throw new ProblemError({ type: 'idempotency-key-reused', status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' });
    return found.ref;
  }

  #finish(idem: IdempotentWrite, ref: string): void {
    this.idem.set(this.keyOf(idem), { hash: new Uint8Array(idem.requestHash), ref });
  }
}
