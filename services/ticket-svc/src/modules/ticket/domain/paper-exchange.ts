// 온라인에서 산 표를 매표소에서 종이 표로 바꾸는 규칙(ADR-0708, docs/features/box-office.md §7.4).
// 표는 그대로 두고 '지금 유효한 종이'만 정한다. 종이를 새로 뽑을 때마다 발권 시각이 뒤로 가고, 스캐너는 그보다 앞선 종이를 받지 않는다.
import { type AccountTicketRecord, EVENT_CANCEL_ENDED_STATUSES, isAccountTicket, type PaperTicketRecord, TicketInputError, type TicketRecord } from './ticket.js';

export const PAPER_REISSUE_REASONS = ['LOST', 'DAMAGED', 'PRINT_FAILED'] as const;
export type PaperReissueReason = (typeof PAPER_REISSUE_REASONS)[number];

/** 한 주문에서 한 번에 바꾸는 표의 상한. 1인 한도보다 넉넉하다 */
const MAX_EXCHANGE_TICKETS = 20;

export type PaperExchangeState =
  /** 바꿀 수 있다 */
  | 'READY'
  /** 바꿨고 아직 인쇄를 확인하지 않았다 */
  | 'PRINTING'
  /** 바꾸고 인쇄까지 끝났다 */
  | 'ON_PAPER'
  | 'ENTERED'
  | 'TRANSFER_PENDING'
  /** 다른 사람에게 넘어간 표 */
  | 'TRANSFERRED'
  /** 취소·환불·무효로 끝난 표 */
  | 'ENDED';

export interface ExchangeableTicket {
  readonly ticketId: string;
  readonly seatId: string;
  readonly seatLabel: string;
  readonly gateZone: string;
  readonly state: PaperExchangeState;
}

/** 바꾼 사람과 기기. 기록에 남긴다 */
export interface PaperExchangeActor {
  readonly staffAccountId: string;
  readonly deviceId: string;
}

export interface PaperExchangeRequest {
  readonly orderId: string;
  readonly eventId: string;
  readonly ticketIds: readonly string[];
  readonly actor: PaperExchangeActor;
  /** 있으면 이미 뽑은 종이를 무효로 하고 다시 뽑는다 */
  readonly reissueReason?: PaperReissueReason;
  readonly nowMs: number;
}

export type PaperExchangeOutcome =
  | { readonly kind: 'EXCHANGED'; readonly tickets: readonly AccountTicketRecord[] }
  /** 하나라도 바꿀 수 없어 아무것도 바꾸지 않았다 */
  | { readonly kind: 'BLOCKED'; readonly tickets: readonly ExchangeableTicket[] };

export interface PaperExchangeStore {
  /** 주문의 표와 입장 여부. 매표소에서 판 종이 표는 주지 않는다 */
  exchangeable(q: { readonly orderId: string; readonly eventId: string }): Promise<readonly ExchangeableTicket[]>;
  /**
   * 한 트랜잭션에서 표를 잠그고 다시 본 뒤, 휴대폰 키를 폐기하고 종이의 발권 시각을 적고 스캐너와 기록에 남긴다.
   * 처음 바꾼 표는 예매자에게 알리도록 사건을 낸다(ADR-0722). 인쇄를 확인하기 전에 되풀이하면 아무것도 바꾸지 않고 같은 종이를 준다. @throws TicketInputError 그 주문의 표가 아님
   */
  exchange(q: PaperExchangeRequest): Promise<PaperExchangeOutcome>;
  /** 인쇄를 확인한 표의 수. 이미 확인했거나 종이로 바꾸지 않은 표는 세지 않는다 */
  confirmPrint(q: { readonly eventId: string; readonly ticketIds: readonly string[]; readonly actor: PaperExchangeActor; readonly nowMs: number }): Promise<number>;
}

/** 표 한 장을 지금 종이로 바꿀 수 있는가. 입장한 표는 종이로 바꾼 뒤에도 '입장함'이다 */
export function paperExchangeStateOf(t: AccountTicketRecord, entered: boolean): PaperExchangeState {
  if (EVENT_CANCEL_ENDED_STATUSES.has(t.status) || t.status === 'CANCEL_REQUESTED') return 'ENDED';
  if (t.accountId !== t.payerAccountId) return 'TRANSFERRED';
  if (entered) return 'ENTERED';
  if (t.transferPending || t.status === 'TRANSFER_PENDING') return 'TRANSFER_PENDING';
  if (t.paperIssuedAtMs === undefined) return 'READY';
  return t.paperPrintedAtMs === undefined ? 'PRINTING' : 'ON_PAPER';
}

export type PaperExchangeStep =
  /** 새 종이를 낸다 */
  | 'ISSUE'
  /** 앞서 낸 종이를 그대로 다시 준다 */
  | 'REPEAT'
  | 'BLOCKED';

/** 답을 잃고 다시 보낸 요청이 종이를 두 번 내지 않게, 인쇄를 확인하기 전에는 같은 종이를 준다 */
export function paperExchangeStepOf(state: PaperExchangeState, isReissue: boolean): PaperExchangeStep {
  if (state === 'PRINTING') return 'REPEAT';
  if (state === 'READY') return isReissue ? 'BLOCKED' : 'ISSUE';
  if (state === 'ON_PAPER') return isReissue ? 'ISSUE' : 'BLOCKED';
  return 'BLOCKED';
}

/** 이번에 처음 종이가 된 표. 되풀이한 요청과 다시 뽑기는 뺀다: 예매자에게는 바꾼 때 한 번만 알린다 */
export const firstExchanged = (steps: readonly { readonly ticket: AccountTicketRecord; readonly step: PaperExchangeStep }[], q: Pick<PaperExchangeRequest, 'reissueReason'>): AccountTicketRecord[] =>
  q.reissueReason === undefined ? steps.filter((x) => x.step === 'ISSUE').map((x) => x.ticket) : [];

/** QR은 발권 시각을 초로 싣는다. 앞 종이보다 적어도 1초 뒤여야 스캐너가 둘을 가른다 */
export function nextPaperIssuedAtMs(previousMs: number | undefined, nowMs: number): number {
  const nowSec = Math.floor(nowMs / 1_000) * 1_000;
  return previousMs === undefined ? nowSec : Math.max(nowSec, previousMs + 1_000);
}

export const exchangeableTicketOf = (t: AccountTicketRecord, entered: boolean): ExchangeableTicket => ({
  ticketId: t.ticketId,
  seatId: t.seatId,
  seatLabel: t.seatLabel ?? t.seatId,
  gateZone: t.gateZone,
  state: paperExchangeStateOf(t, entered),
});

/** 다시 발권한 주문에서는 좌석마다 마지막 세대의 표만 본다. 계정이 없는 표는 뺀다 */
export function latestAccountTickets(tickets: readonly TicketRecord[]): AccountTicketRecord[] {
  const latest = new Map<string, AccountTicketRecord>();
  for (const t of tickets) {
    if (!isAccountTicket(t)) continue;
    const known = latest.get(t.seatId);
    if (!known || t.issueGeneration > known.issueGeneration) latest.set(t.seatId, t);
  }
  return [...latest.values()].sort((a, b) => (a.seatLabel ?? a.seatId).localeCompare(b.seatLabel ?? b.seatId, 'ko', { numeric: true }));
}

/** 종이의 QR에 서명할 모양. 발권 시각 자리에 이 종이를 뽑은 시각을 싣는다 */
export function exchangedPaperOf(t: AccountTicketRecord): PaperTicketRecord {
  if (t.paperIssuedAtMs === undefined) throw new Error('종이로 바꾸지 않은 표다(코드 오류)');
  const { accountId: _holder, payerAccountId: _payer, paperIssuedAtMs, paperPrintedAtMs: _printed, ...facts } = t;
  return { ...facts, paper: true, accountId: null, payerAccountId: null, issuedAtMs: paperIssuedAtMs };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** @throws TicketInputError 소문자 UUID가 아니거나, 표가 없거나 너무 많거나 겹치거나, 모르는 까닭 */
export function assertPaperExchangeIds(ids: Readonly<Record<string, string>>, ticketIds: readonly string[]): void {
  for (const [name, id] of Object.entries(ids)) if (!UUID.test(id)) throw new TicketInputError(`${name}은 소문자 UUID여야 한다`);
  if (ticketIds.length === 0 || ticketIds.length > MAX_EXCHANGE_TICKETS) throw new TicketInputError(`표는 1~${MAX_EXCHANGE_TICKETS}장이어야 한다`);
  if (ticketIds.some((id) => !UUID.test(id)) || new Set(ticketIds).size !== ticketIds.length) throw new TicketInputError('표 ID가 틀렸거나 겹친다');
}

export function paperReissueReasonOf(raw: string): PaperReissueReason | undefined {
  if (raw === '') return undefined;
  const reason = PAPER_REISSUE_REASONS.find((r) => r === raw);
  if (!reason) throw new TicketInputError('다시 뽑는 까닭이 정해진 값이 아니다');
  return reason;
}
