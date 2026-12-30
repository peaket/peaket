// 다른 서비스에서 정해진 일을 파트너 알림함에 넣는다: 정산서 통지·지급 완료(payment-svc 사건)와 회차 취소 판정(ops-svc 내부 호출).
// 정본: ADR-0517, docs/features/notify.md §4.17. 공연 이름·회차 시각은 core-svc의 표에서 읽고, 회차의 판매자가 다르면 넣지 않는다.
import type { Clock } from '@peaket/platform';
import { kstText } from '../domain/notice-text.js';
import { partnerNoticeExpiresAt, type PartnerNoticeInput, type PartnerNoticeStore } from '../domain/partner-notice.js';
import {
  type EventCancellationOutcome,
  eventCancellationDecidedEntry,
  PARTNER_INBOX_RETENTION_DAYS,
  type PartnerInboxEntry,
  type PartnerInboxRound,
  type PartnerInboxSubjects,
  type PartnerInboxWriter,
  payoutCompletedEntry,
  payoutFailedEntry,
  type PayoutHoldReason,
  payoutHeldEntry,
  payoutPostponedEntry,
  settlementNotifiedEntry,
  type StatementNoticeReason,
  type StatementSubject,
} from '../domain/partner-inbox.js';

const RETENTION_MS = PARTNER_INBOX_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/** 없는 회차·없는 판매자이거나 회차의 판매자가 다르다. 받은 값은 글에 싣지 않는다 */
export class PartnerInboxSubjectMismatch extends Error {
  constructor(what: 'round' | 'seller') {
    super(what === 'round' ? '회차가 없거나 그 판매자의 회차가 아니다' : '없는 판매자다');
    this.name = 'PartnerInboxSubjectMismatch';
  }
}

export interface SettlementNotice {
  readonly promoterId: string;
  readonly eventKey: string;
  readonly occurredAt: Date;
  readonly what:
    | { readonly type: 'STATEMENT_NOTIFIED'; readonly reason: StatementNoticeReason }
    | { readonly type: 'PAYOUT_COMPLETED' | 'PAYOUT_FAILED' }
    | { readonly type: 'PAYOUT_HELD'; readonly reason: PayoutHoldReason }
    /** 자동 전송 마감을 넘겨 지급일을 미뤘다(YYYY-MM-DD) */
    | { readonly type: 'PAYOUT_POSTPONED'; readonly payoutDate: string };
  readonly statement: { readonly kind: 'EVENT'; readonly eventId: string } | { readonly kind: 'PRODUCT'; readonly periodStart: string; readonly periodEnd: string };
}

export interface EventCancellationDecision {
  readonly requestId: string;
  readonly eventId: string;
  readonly promoterId: string;
  readonly outcome: EventCancellationOutcome;
}

/** 파트너가 손을 써야 풀리는 보류. 이메일로도 알린다 */
const MAILED_HOLDS: ReadonlySet<PayoutHoldReason> = new Set(['KYC', 'ACCOUNT_MISMATCH']);
/** 메일을 보낼 수 있는 기간 [가정]. 지나면 알림함에만 남는다 */
const MAIL_WITHIN_MS = 3 * 24 * 60 * 60 * 1000;

export class PartnerInboxSources {
  constructor(private readonly d: { readonly subjects: PartnerInboxSubjects; readonly writer: PartnerInboxWriter; readonly mails: Pick<PartnerNoticeStore, 'insert'>; readonly clock: Clock }) {}

  /**
   * 정산 사건 하나를 알림 한 줄로 넣는다. 보관 기간보다 오래된 사건은 회차를 찾지 않고 지나간다(ADR-0517 결정 6).
   * @throws PartnerInboxSubjectMismatch 없는 회차·판매자, 남의 회차
   */
  async settlement(n: SettlementNotice): Promise<void> {
    if (this.d.clock.now() - n.occurredAt.getTime() > RETENTION_MS) return;
    const occurrence = { promoterId: n.promoterId, eventKey: n.eventKey, occurredAt: n.occurredAt, subject: await this.#subjectOf(n) };
    const { what } = n;
    switch (what.type) {
      case 'STATEMENT_NOTIFIED':
        await this.d.writer.insert(settlementNotifiedEntry({ ...occurrence, reason: what.reason }));
        return;
      case 'PAYOUT_COMPLETED':
        await this.d.writer.insert(payoutCompletedEntry(occurrence));
        return;
      case 'PAYOUT_FAILED':
        await this.#mail({ kind: 'PAYOUT_FAILED', vars: { what: statementText(occurrence.subject) } }, payoutFailedEntry(occurrence));
        return;
      case 'PAYOUT_HELD': {
        const entry = payoutHeldEntry({ ...occurrence, reason: what.reason });
        if (MAILED_HOLDS.has(what.reason)) await this.#mail({ kind: 'PAYOUT_HELD', vars: { what: statementText(occurrence.subject), reason: what.reason } }, entry);
        else await this.d.writer.insert(entry);
        return;
      }
      case 'PAYOUT_POSTPONED': {
        // 한 묶음에 정산서가 여럿이어도 파트너에게는 바뀐 지급일 하나다
        const noticeId = `payout-postponed:auto:${n.promoterId}:${what.payoutDate}`;
        await this.#mail({ kind: 'PAYOUT_POSTPONED', vars: { payoutDate: what.payoutDate } }, payoutPostponedEntry({ promoterId: n.promoterId, noticeId, payoutDate: what.payoutDate, receivedAt: n.occurredAt }), partnerNoticeExpiresAt(what.payoutDate));
      }
    }
  }

  /** 이메일과 알림함에 함께 넣는다. 같은 열쇠는 둘 다 한 번이다 */
  async #mail(mail: Pick<PartnerNoticeInput, 'kind' | 'vars'>, entry: PartnerInboxEntry, expiresAt = new Date(this.d.clock.now() + MAIL_WITHIN_MS)): Promise<void> {
    await this.d.mails.insert({ ...mail, dedupKey: entry.logicalKey, promoterId: entry.promoterId, expiresAt }, new Date(this.d.clock.now()), entry);
  }

  /**
   * 끝난 회차 취소·연기 요청을 알림 한 줄로 넣는다. 같은 요청의 같은 결과는 한 줄이다.
   * @throws PartnerInboxSubjectMismatch 없는 회차, 남의 회차
   */
  async eventCancellationDecided(d: EventCancellationDecision): Promise<{ created: number; duplicate: number }> {
    const round = await this.#roundOf(d.eventId, d.promoterId);
    const created = await this.d.writer.insert(eventCancellationDecidedEntry({ requestId: d.requestId, round, outcome: d.outcome, receivedAt: new Date(this.d.clock.now()) }));
    return created ? { created: 1, duplicate: 0 } : { created: 0, duplicate: 1 };
  }

  async #subjectOf(n: SettlementNotice): Promise<StatementSubject> {
    if (n.statement.kind === 'EVENT') return { round: await this.#roundOf(n.statement.eventId, n.promoterId) };
    if (!(await this.d.subjects.hasSeller(n.promoterId))) throw new PartnerInboxSubjectMismatch('seller');
    return { periodStart: n.statement.periodStart, periodEnd: n.statement.periodEnd };
  }

  async #roundOf(eventId: string, promoterId: string): Promise<PartnerInboxRound> {
    const round = await this.d.subjects.findRound(eventId);
    if (!round || round.promoterId !== promoterId) throw new PartnerInboxSubjectMismatch('round');
    return round;
  }
}

/** 메일에 적는 정산서 한 줄 */
const statementText = (s: StatementSubject): string =>
  'round' in s ? `${s.round.productionTitle} · 회차 ${kstText(s.round.startsAt.toISOString())}` : `상품 정산 ${s.periodStart}~${s.periodEnd}`;
