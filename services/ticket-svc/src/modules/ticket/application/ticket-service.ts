// 티켓 발권·취소·월렛 목록 유스케이스(BUILD_ORDER HOT-160, docs/features/payment.md §2·§4.1).
// 저장소가 멱등·행 잠금을 맡고, 여기서는 입력 검사·티켓 키/QR 만들기·목록 커서만 다룬다.
import { uuidv7, type Clock } from '@peaket/platform';
import type { FraudTicketView, PaperTicketSigner, TicketStore } from '../domain/ports.js';
import {
  type BlockTicketIssuanceInput,
  type BlockTicketIssuanceResult,
  type CancelTicketOutcome,
  type CancelTicketsInput,
  type EntryRecord,
  type EventCancelInput,
  type EventCancelOutcome,
  EVENT_CANCEL_ENDED_STATUSES,
  HELD_TICKET_STATUSES,
  type HeldTicket,
  isAccountTicket,
  type IssueTicketsInput,
  type IssueTicketsResult,
  issueFingerprint,
  type ListHeldTicketsInput,
  type ListTicketsInput,
  type ListTicketsResult,
  PaperTicketKeyMissingError,
  TicketInputError,
  type VoidOrderTicketsInput,
  type OperatorCancelInput,
  type OperatorCancelOutcome,
  newTicketKey,
  normalizeBlockIssueInput,
  normalizeCancelInput,
  normalizeEntryRecordsInput,
  normalizeEventCancelInput,
  normalizeIssueInput,
  normalizeListHeldTicketsInput,
  normalizeListInput,
  normalizeOperatorCancelInput,
  normalizeReviewEligibilityInput,
  normalizeVoidOrderTicketsInput,
  qrPayloadOf,
  type ReviewEligibilityInput,
  type ReviewEligibilityResult,
  reviewEligibilityOf,
  type TicketRecord,
  ticketKeyHash,
  TicketReclaimError,
  MAX_FRAUD_SEAT_LABELS,
  seatKeyOf,
} from '../domain/ticket.js';

export interface TicketServiceDeps {
  readonly store: TicketStore;
  readonly clock: Clock;
  /**
   * 퍼널 단계 issued(docs/observability.md §5 '처리량 급감 신호', OPS-140). 주문·발권 세대의 새 발권이 커밋된 뒤 주문마다 한 번(좌석 수와 무관) 센다.
   * 같은 주문·세대의 되풀이(replayed)와 실패는 세지 않는다. 운영은 @peaket/platform FunnelStageSignals다. 없으면 세지 않는다
   */
  readonly funnel?: IssuedFunnel;
  /** 종이 표 QR v2 서명(ADR-0648). 없으면 종이 표를 발권하지 않는다(PaperTicketKeyMissingError) */
  readonly paperSigner?: PaperTicketSigner;
}

/** 퍼널 단계 issued를 세는 포트. 던지지 않는다 */
export interface IssuedFunnel {
  count(eventId: string, stage: 'issued'): void;
}

export class TicketService {
  constructor(private readonly deps: TicketServiceDeps) {}

  /**
   * 양도 회수(F-06-3). 마감이 지났으면 아무것도 바꾸지 않고 실패한다. 승인 ID 멱등·기대 값 대조는 저장소가
   * 티켓 행 잠금 안에서 한다(입장 시작·입장 기록·보유자·결제자 재확인).
   */
  async reclaimBasis(ticketId: string): Promise<import('../domain/ticket.js').ReclaimBasis | undefined> {
    return this.deps.store.reclaimBasis?.({ ticketId, nowMs: this.deps.clock.now() });
  }

  async reclaimTransfer(input: { approvalId: string; ticketId: string; expectedPayerAccountId: string; expectedHolderAccountId: string; deadlineMs: number }): Promise<import('../domain/ticket.js').TransferReclaimOutcome> {
    const nowMs = this.deps.clock.now();
    if (!Number.isFinite(input.deadlineMs) || nowMs >= input.deadlineMs) throw new TicketReclaimError('FAILED_PRECONDITION', '회수 마감이 지났습니다');
    if (!this.deps.store.reclaimTransfer) throw new TicketReclaimError('FAILED_PRECONDITION', '양도 회수를 지원하지 않는 저장소입니다');
    return this.deps.store.reclaimTransfer({ approvalId: input.approvalId, ticketId: input.ticketId, expectedPayerAccountId: input.expectedPayerAccountId, expectedHolderAccountId: input.expectedHolderAccountId, nowMs });
  }

  /**
   * 주문 ID·발권 세대 단위 멱등 발권. 새 발권에만 ticketKey를 싣는다.
   * 종이 표는 부를 때마다 새로 서명한 paperQr을 싣고(다시 불러도), 월렛이 없어 ticketKey를 싣지 않는다. @throws PaperTicketKeyMissingError 서명 키 없음
   */
  async issue(input: IssueTicketsInput): Promise<IssueTicketsResult> {
    const n = normalizeIssueInput(input);
    // 표를 만든 뒤에 서명하지 못하면 표만 남는다. 키부터 본다
    if (n.paper && !this.deps.paperSigner) throw new PaperTicketKeyMissingError();
    const fingerprint = issueFingerprint(n);
    const now = this.deps.clock.now();
    const candidates: TicketRecord[] = n.seatIds.map((seatId, index) => {
      const ticketId = uuidv7(this.deps.clock);
      const ticketKey = newTicketKey();
      return {
        ticketId,
        ...(n.paper ? { paper: true, ...(n.invitation ? { invitation: true } : {}), accountId: null, payerAccountId: null } : { accountId: n.payerAccountId, payerAccountId: n.payerAccountId, ticketKey }),
        orderId: n.orderId,
        eventId: n.eventId,
        seatId,
        ...(n.seatLabels?.[index] !== undefined ? { seatLabel: n.seatLabels[index] } : {}),
        ...(n.bookingNo !== undefined ? { bookingNo: n.bookingNo } : {}),
        gateZone: n.gateZones?.[index] ?? '',
        status: 'ISSUED',
        issueGeneration: n.issueGeneration,
        qrPayload: qrPayloadOf(ticketId),
        keyHash: ticketKeyHash(ticketKey),
        transferPending: false,
        version: 0,
        issuedAtMs: now,
        ...(n.eventStartsAtMs === undefined ? {} : { eventStartsAtMs: n.eventStartsAtMs }),
      };
    });
    // 저장소가 같은 주문·세대의 경합을 하나로 모은다. 지문은 저장소가 비교한다.
    const result = await this.deps.store.issue({ ...n, fingerprint, nowMs: now }, candidates);
    // 커밋된 새 발권만 센다(퍼널 issued, OPS-140). 셈은 발권 결과를 바꾸지 않는다
    if (!result.replayed) {
      try {
        this.deps.funnel?.count(n.eventId, 'issued');
      } catch {
        // 삼킨다
      }
    }
    return { ...result, tickets: result.tickets.map((t) => this.#withPaperQr(t)) };
  }

  /** 끝난 종이 표에는 새 QR을 주지 않는다: 끊긴 스캐너는 서명만 보고 통과시킨다 */
  #withPaperQr(t: TicketRecord): TicketRecord {
    if (isAccountTicket(t) || !this.deps.paperSigner || EVENT_CANCEL_ENDED_STATUSES.has(t.status)) return t;
    return { ...t, paperQr: this.deps.paperSigner.sign(t) };
  }

  /** 요청자=결제자=보유자, 양도 요청 없음, 입장 전/후를 저장소 행 잠금 안에서 본다. */
  async cancel(input: CancelTicketsInput): Promise<readonly CancelTicketOutcome[]> {
    return this.deps.store.cancel(normalizeCancelInput(input));
  }

  /**
   * 주문 단위 발권 막기(BAT-011, ticket.proto BlockTicketIssuance). 입력을 정규화한 뒤 저장소가 guard 행·티켓 행 잠금 안에서
   * 이미 만든 티켓을 VOIDED로 바꾸고 입장 기록 수를 센다. 주문 ID로 멱등하다. @throws TicketInputError 소문자 UUID가 아님
   */
  async blockIssue(input: BlockTicketIssuanceInput): Promise<BlockTicketIssuanceResult> {
    const n = normalizeBlockIssueInput({ ...input, nowMs: input.nowMs ?? this.deps.clock.now() });
    return this.deps.store.blockIssue(n);
  }

  /**
   * FLAGGED 취소 무효(IR-30). 입장 기록이 없으면 아무것도 바꾸지 않고, 있으면 그 세대의 티켓을 VOIDED로 바꾼다.
   * @throws TicketInputError orderId가 소문자 UUID가 아님, 세대가 0 이상 정수가 아님
   */
  async voidOrderTickets(input: VoidOrderTicketsInput): Promise<BlockTicketIssuanceResult> {
    if (!this.deps.store.voidAfterEntry) throw new TicketInputError('취소 무효를 지원하지 않는 저장소입니다');
    const n = normalizeVoidOrderTicketsInput({ ...input, nowMs: input.nowMs ?? this.deps.clock.now() });
    return this.deps.store.voidAfterEntry(n);
  }

  /** 입장 전 무효(매표소 취소·다시 뽑기, ADR-0648). 그 세대에 입장 기록이 있으면 아무것도 바꾸지 않는다. @throws TicketInputError */
  async voidBeforeEntry(input: VoidOrderTicketsInput): Promise<BlockTicketIssuanceResult> {
    return this.deps.store.voidBeforeEntry(normalizeVoidOrderTicketsInput({ ...input, nowMs: input.nowMs ?? this.deps.clock.now() }));
  }

  /** 부정 예매 운영자 취소(BAT-415 몫 F): 입력 검사 뒤 저장소가 행 잠금 안에서 표마다 가른다. @throws TicketInputError */
  async operatorCancel(input: OperatorCancelInput): Promise<readonly OperatorCancelOutcome[]> {
    return this.deps.store.operatorCancel(normalizeOperatorCancelInput(input));
  }

  /**
   * 회차 취소 표 끝내기(BAT-420 GAT-110 E, R-T24). 결제자·보유자·양도·입장·공연 시작은 보지 않고, 환급·무효인 표는 그대로 둔다.
   * (cancellation_id, ticket_id)로 멱등하다. 없는 표·다른 회차 표가 하나라도 있으면 아무것도 바꾸지 않는다. @throws TicketInputError
   */
  async eventCancel(input: EventCancelInput): Promise<readonly EventCancelOutcome[]> {
    return this.deps.store.eventCancel(normalizeEventCancelInput(input));
  }

  /** 입장 기록 대조(BAT-420 GAT-090 A, P-T19). 들어감·통과 스캔만 입장이고 읽기만 한다. 요청 차례. @throws TicketInputError */
  async entryRecords(ticketIds: readonly string[]): Promise<readonly EntryRecord[]> {
    return this.deps.store.entryRecords(normalizeEntryRecordsInput(ticketIds));
  }

  /**
   * 부정 예매 조사에 쓰는 표 목록(ops-svc만). 회차와 결제자 묶음(또는 좌석 이름)으로 찾고, 표마다 지금 보유자·상태·입장 기록 유무를 준다.
   * 회차 ID는 UUID, 결제자는 1~100명이나 좌석 이름 1~20개 가운데 하나여야 하며 아니면 TicketInputError다.
   */
  async listFraudTickets(input: { eventId: string; payerAccountIds: readonly string[]; seatLabels?: readonly string[] }): Promise<readonly FraudTicketView[]> {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const seatKeys = (input.seatLabels ?? []).map(seatKeyOf);
    if (seatKeys.length > 0) {
      if (!uuid.test(input.eventId) || input.payerAccountIds.length > 0 || seatKeys.length > MAX_FRAUD_SEAT_LABELS || seatKeys.some((k) => k === '' || k.length > 64)) {
        throw new TicketInputError('ListFraudTickets 입력이 틀렸다');
      }
      return this.deps.store.listFraudTickets({ eventId: input.eventId, seatKeys });
    }
    if (!uuid.test(input.eventId) || input.payerAccountIds.length === 0 || input.payerAccountIds.length > 100 || input.payerAccountIds.some((a) => !uuid.test(a))) {
      throw new TicketInputError('ListFraudTickets 입력이 틀렸다');
    }
    return this.deps.store.listFraudTickets({ eventId: input.eventId, payerAccountIds: input.payerAccountIds });
  }

  async list(input: ListTicketsInput): Promise<ListTicketsResult> {
    return this.deps.store.list(normalizeListInput(input));
  }

  /** 후기 작성 자격(FR-016, BAT-585). 종료 시각·결제자·유효 티켓을 ticket 데이터로 본다. */
  async reviewEligibility(input: ReviewEligibilityInput): Promise<ReviewEligibilityResult> {
    const n = normalizeReviewEligibilityInput(input);
    const tickets = await this.deps.store.listReviewEligibility(n.eventId);
    return reviewEligibilityOf(tickets, n);
  }

  /** 보유 티켓 확인(ListHeldTickets, ADR-0301 결정 1): 그 계정이 지금 가진 그 회차의 ISSUED·ACTIVE 티켓. 읽기만. @throws TicketInputError 소문자 UUID가 아님 */
  async heldTickets(input: ListHeldTicketsInput): Promise<readonly HeldTicket[]> {
    const n = normalizeListHeldTicketsInput(input);
    return this.deps.store.listHeld(n.accountId, n.eventId, HELD_TICKET_STATUSES);
  }
}
