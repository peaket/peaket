// 주문·결제·취소·환급·배상, 종이 표로 바꾸기, 회차 취소·연기 알림의 규칙: 어떤 사건이 어떤 알림이 되고 무엇을 싣는가(ADR-0680, notify §4.19·§4.20).
// 문안의 정본은 docs/design/d5 §9.1(짧은 알림)과 §9.3(회차 취소·연기 이메일)이다. 계좌번호·좌석 번호·결제 수단은 싣지 않는다.
import { kstText, type NoticeMessage, type TextVar, type Vars, withLink, wonText } from './notice-text.js';
import type { NotificationChannel } from './fan-notify.js';
import type { OrderTransfers } from './fan-notify-ports.js';

/** 사건 하나로 생기는 알림 종류 */
export const ORDER_NOTICE_KINDS = [
  'EVENT_CANCELLATION_CONFIRMED',
  'EVENT_POSTPONED',
  'EVENT_CANCELLED_HOLDER',
  'EVENT_POSTPONED_HOLDER',
  'DEPOSIT_REQUESTED',
  'DEPOSIT_DUE_SOON',
  'DEPOSIT_EXPIRED',
  'DEPOSIT_REVERSED',
  'PAYMENT_FAILED',
  'ISSUE_DELAYED',
  'ORDER_COMPENSATED',
  'CANCELLATION_REQUESTED',
  'CANCELLATION_VOIDED',
  'REFUNDED',
  'REFUND_FAILED',
  'REFUND_ACCOUNT_REQUESTED',
  'COMPENSATION_ACCOUNT_REQUESTED',
  'COMPENSATION_PAID',
  'COMPENSATION_FAILED',
  // 현장에서 모바일 표를 종이로 바꿨다(ADR-0722). 이것만 trade.tickets에서 온다
  'TICKET_EXCHANGED_TO_PAPER',
] as const;
export type OrderNoticeKind = (typeof ORDER_NOTICE_KINDS)[number];

const EVENT_CHANGE_VARS = ['fanNoticeReason', 'productionName', 'eventStartsAt', 'eventId'] as const;
const PAYER_CHANGE_VARS = [...EVENT_CHANGE_VARS, 'orderId', 'ticketCount', 'refundAccountRequired', 'transferred', 'withdrawnOffers'] as const;

/** 문안 변수 허용 목록(notify §12) */
export const ORDER_NOTICE_VARS: Record<OrderNoticeKind, readonly string[]> = {
  EVENT_CANCELLATION_CONFIRMED: [...PAYER_CHANGE_VARS, 'refundAmount', 'refundDueAt', 'compensationAmount'],
  EVENT_POSTPONED: [...PAYER_CHANGE_VARS, 'postponedTo', 'refundWindowClosesAt'],
  EVENT_CANCELLED_HOLDER: EVENT_CHANGE_VARS,
  EVENT_POSTPONED_HOLDER: [...EVENT_CHANGE_VARS, 'postponedTo'],
  DEPOSIT_REQUESTED: ['orderId', 'amount', 'dueAt'],
  DEPOSIT_DUE_SOON: ['orderId', 'amount', 'dueAt'],
  DEPOSIT_EXPIRED: ['orderId'],
  DEPOSIT_REVERSED: ['orderId', 'amount', 'dueAt'],
  PAYMENT_FAILED: ['orderId'],
  ISSUE_DELAYED: ['orderId'],
  ORDER_COMPENSATED: ['orderId', 'amount'],
  CANCELLATION_REQUESTED: ['orderId'],
  CANCELLATION_VOIDED: ['orderId'],
  REFUNDED: ['orderId', 'refundAmount'],
  REFUND_FAILED: ['orderId', 'fanNoticeReason'],
  REFUND_ACCOUNT_REQUESTED: ['refundAmount', 'url'],
  COMPENSATION_ACCOUNT_REQUESTED: ['refundAmount', 'url'],
  COMPENSATION_PAID: ['orderId', 'compensationAmount'],
  COMPENSATION_FAILED: ['orderId', 'compensationAmount'],
  TICKET_EXCHANGED_TO_PAPER: ['orderId', 'productionName', 'eventStartsAt', 'exchangedAt'],
};

/** 알림이 되는 사건 종류. REFUNDED는 표 한 장의 환급이 끝난 것이다(trade.orders REFUND_COMPLETED) */
export type TradeNoticeType = Exclude<OrderNoticeKind, 'EVENT_CANCELLED_HOLDER' | 'EVENT_POSTPONED_HOLDER' | 'DEPOSIT_DUE_SOON'>;
export const TRADE_NOTICE_TYPES: readonly TradeNoticeType[] = ORDER_NOTICE_KINDS.filter((k): k is TradeNoticeType => k !== 'EVENT_CANCELLED_HOLDER' && k !== 'EVENT_POSTPONED_HOLDER' && k !== 'DEPOSIT_DUE_SOON');

export interface TradeNoticeEvent {
  type: TradeNoticeType;
  orderId: string;
  eventId: string;
  accountId: string;
  /** 같은 주문에 여러 번 생기는 일(표마다의 환급, 다시 보낸 계좌 요청)을 가르는 사건 키 */
  eventKey?: string;
  occurredAtMs?: number;
  /** 주문 금액 */
  amount?: number;
  /** 회차 취소·연기에 걸린 좌석과 그 표의 결제 금액 */
  tickets?: readonly { readonly seatId: string; readonly price: number }[];
  fanNoticeReason?: string;
  refundAmount?: number;
  compensationAmount?: number;
  depositDueAt?: string;
  cancellationId?: string;
  compensationId?: string;
  postponedTo?: string;
  originalStartsAt?: string;
  refundWindowClosesAt?: string;
  refundDueAt?: string;
  refundAccountRequired?: boolean;
}

/** 회차 취소·연기와 종이 교환 알림을 만들 때 다른 곳에서 읽어 오는 값 */
export interface EventChangeFacts {
  /** 공연 이름과 시작 시각. 회차가 없으면 없다 */
  readonly show?: { readonly productionName: string; readonly eventStartsAt: string };
  readonly transfers?: OrderTransfers;
}

export interface PlannedNotice {
  readonly kind: OrderNoticeKind;
  readonly accountId: string;
  readonly channels: readonly NotificationChannel[];
  readonly vars: Vars;
  /** 같은 주문·계정에 여러 번 생기는 알림을 가르는 값 */
  readonly discriminator?: string;
  readonly sendAt?: Date;
  readonly expiresAt?: Date;
}

/** 입금 기한이 이만큼 남았을 때 한 번 더 알린다 [가정] */
export const DEPOSIT_REMIND_BEFORE_MS = 6 * 3_600_000;
/** 처음 안내한 뒤 이만큼은 지나야 다시 알린다 [가정] */
const DEPOSIT_REMIND_GAP_MS = 3_600_000;
/** 판정자가 쓴 사유의 길이(d5 §9.3) */
const REASON_MAX = 200;

const REACH = ['EMAIL', 'WEB_PUSH'] as const;

export const isEventChange = (type: TradeNoticeType): type is 'EVENT_CANCELLATION_CONFIRMED' | 'EVENT_POSTPONED' => type === 'EVENT_CANCELLATION_CONFIRMED' || type === 'EVENT_POSTPONED';

/** 사건 하나로 보낼 알림들 */
export function planOrderNotices(e: TradeNoticeEvent, facts: EventChangeFacts, nowMs: number): readonly PlannedNotice[] {
  if (isEventChange(e.type)) return eventChangeNotices(e, facts);
  if (e.type === 'TICKET_EXCHANGED_TO_PAPER') return [paperExchangeNotice(e, facts)];
  const notice: PlannedNotice = { kind: e.type, accountId: e.accountId, channels: REACH, vars: varsOf(e), ...(e.eventKey !== undefined ? { discriminator: e.eventKey } : {}) };
  const reminder = e.type === 'DEPOSIT_REQUESTED' || e.type === 'DEPOSIT_REVERSED' ? depositReminder(e, notice, nowMs) : undefined;
  return reminder ? [notice, reminder] : [notice];
}

/** 예매 확정처럼 받는다(알림톡은 tradeEvent가 더한다). 사건 키는 바꾼 시각이라, 한 번에 바꾼 표 여러 장이 한 통이 된다 */
const paperExchangeNotice = (e: TradeNoticeEvent, { show }: EventChangeFacts): PlannedNotice => ({
  kind: 'TICKET_EXCHANGED_TO_PAPER',
  accountId: e.accountId,
  channels: REACH,
  vars: { orderId: e.orderId, ...present({ productionName: show?.productionName, eventStartsAt: show?.eventStartsAt, exchangedAt: e.occurredAtMs === undefined ? undefined : new Date(e.occurredAtMs).toISOString() }) },
  ...(e.eventKey !== undefined ? { discriminator: e.eventKey } : {}),
});

function varsOf(e: TradeNoticeEvent): Vars {
  const order = { orderId: e.orderId };
  switch (e.type) {
    case 'DEPOSIT_REQUESTED':
    case 'DEPOSIT_REVERSED':
      return { ...order, ...present({ amount: e.amount, dueAt: e.depositDueAt }) };
    case 'ORDER_COMPENSATED':
      return { ...order, ...present({ amount: e.amount }) };
    case 'REFUNDED':
      return { ...order, ...present({ refundAmount: e.refundAmount }) };
    case 'REFUND_FAILED':
      return { ...order, ...present({ fanNoticeReason: e.fanNoticeReason }) };
    case 'REFUND_ACCOUNT_REQUESTED':
      return { url: e.cancellationId ? `/my/refunds/${e.cancellationId}/account` : orderUrl(e.orderId), ...present({ refundAmount: e.refundAmount }) };
    case 'COMPENSATION_ACCOUNT_REQUESTED':
      return { url: e.compensationId ? `/my/compensations/${e.compensationId}` : orderUrl(e.orderId), ...present({ refundAmount: e.refundAmount }) };
    case 'COMPENSATION_PAID':
    case 'COMPENSATION_FAILED':
      return { ...order, ...present({ compensationAmount: e.compensationAmount }) };
    default:
      return order;
  }
}

/** 기한이 가까워지면 한 번 더 알린다. 보내기 바로 앞에 아직 입금을 기다리는 주문인지 다시 본다(발송 워커) */
function depositReminder(e: TradeNoticeEvent, first: PlannedNotice, nowMs: number): PlannedNotice | undefined {
  const dueMs = Date.parse(e.depositDueAt ?? '');
  const sendMs = dueMs - DEPOSIT_REMIND_BEFORE_MS;
  if (!(sendMs >= nowMs + DEPOSIT_REMIND_GAP_MS)) return undefined;
  return { ...first, kind: 'DEPOSIT_DUE_SOON', sendAt: new Date(sendMs), expiresAt: new Date(dueMs) };
}

function eventChangeNotices(e: TradeNoticeEvent, { show, transfers }: EventChangeFacts): readonly PlannedNotice[] {
  const cancelled = e.type === 'EVENT_CANCELLATION_CONFIRMED';
  const startsAt = e.originalStartsAt ?? show?.eventStartsAt;
  const common: Vars = {
    eventId: e.eventId,
    ...present({
      fanNoticeReason: e.fanNoticeReason === undefined ? undefined : [...e.fanNoticeReason].slice(0, REASON_MAX).join(''),
      productionName: show?.productionName,
      // 연기한 회차를 이미 새 일정으로 읽었으면 원래 일정을 알 수 없다
      eventStartsAt: startsAt === e.postponedTo ? undefined : startsAt,
    }),
  };
  const tickets = e.tickets ?? [];
  const holders = transfers?.holderAccountIds ?? [];
  const payer: PlannedNotice = {
    kind: cancelled ? 'EVENT_CANCELLATION_CONFIRMED' : 'EVENT_POSTPONED',
    accountId: e.accountId,
    channels: ['EMAIL'],
    // 회차 취소는 한 번뿐이지만 연기는 여러 번 할 수 있다
    ...(cancelled || e.eventKey === undefined ? {} : { discriminator: e.eventKey }),
    vars: {
      ...common,
      orderId: e.orderId,
      ticketCount: tickets.length,
      refundAccountRequired: e.refundAccountRequired === true,
      transferred: holders.length > 0,
      withdrawnOffers: transfers?.withdrawnOffers ?? 0,
      ...(cancelled
        ? present({ refundAmount: tickets.length > 0 ? tickets.reduce((sum, t) => sum + t.price, 0) : undefined, refundDueAt: e.refundDueAt, compensationAmount: e.compensationAmount })
        : present({ postponedTo: e.postponedTo, refundWindowClosesAt: e.refundWindowClosesAt })),
    },
  };
  const toHolder = (accountId: string): PlannedNotice => ({
    kind: cancelled ? 'EVENT_CANCELLED_HOLDER' : 'EVENT_POSTPONED_HOLDER',
    accountId,
    channels: ['EMAIL'],
    ...(e.eventKey === undefined ? {} : { discriminator: e.eventKey }),
    vars: cancelled ? common : { ...common, ...present({ postponedTo: e.postponedTo }) },
  });
  return [payer, ...holders.map(toHolder)];
}

/** 값이 있는 칸만 남긴다 */
function present(v: Record<string, string | number | undefined>): Vars {
  return Object.fromEntries(Object.entries(v).filter((entry): entry is [string, string | number] => entry[1] !== undefined));
}

const orderUrl = (orderId: string | undefined): string => (orderId ? `/my/orders/${orderId}` : '/my/orders');

/** 알림함·웹 푸시·짧은 이메일의 문안. 회차 취소·연기의 이메일 전문은 templates/event-change가 만든다 */
export function orderNoticeMessageOf(kind: OrderNoticeKind, text: TextVar, vars: Vars): NoticeMessage {
  const won = (key: string): string | undefined => (typeof vars[key] === 'number' ? wonText(vars[key]) : undefined);
  const amountText = (label: string, key: string): string => (won(key) ? `${label} ${won(key)}` : label);
  const order = orderUrl(text('orderId'));
  switch (kind) {
    case 'EVENT_CANCELLATION_CONFIRMED':
      return withLink('공연이 취소되었습니다', `${showText(text)}${reasonText(text) || '회차가 취소되어 환급을 진행합니다.'}`, text('orderId') ? order : undefined);
    case 'EVENT_POSTPONED':
      return withLink('공연 일정이 바뀌었습니다', `${showText(text)}${newScheduleText(text)}${reasonText(text) || '새 일정과 환급 신청 기간을 확인해 주세요.'}`, text('orderId') ? order : undefined);
    case 'EVENT_CANCELLED_HOLDER':
      return withLink('받으신 티켓의 공연이 취소되었습니다', `${showText(text)}환급은 결제하신 분께 갑니다. ${reasonText(text)}`.trim(), '/my/tickets');
    case 'EVENT_POSTPONED_HOLDER':
      return withLink('받으신 티켓의 공연 일정이 바뀌었습니다', `${showText(text)}${newScheduleText(text)}티켓은 바뀐 일정에 그대로 쓸 수 있습니다. ${reasonText(text)}`.trim(), '/my/tickets');
    case 'DEPOSIT_REQUESTED':
      return withLink('입금을 기다리고 있습니다', `${dueText(text)}${won('amount') ?? '결제 금액'}을 입금하시면 예매가 확정됩니다. 기한이 지나면 예매가 취소됩니다. 입금하실 계좌는 예매 내역에서 확인해 주세요.`, order);
    case 'DEPOSIT_DUE_SOON':
      return withLink('입금 기한이 곧 끝납니다', `${dueText(text)}${won('amount') ?? '결제 금액'}을 입금하지 않으면 예매가 취소되고 좌석이 풀립니다. 입금하실 계좌는 예매 내역에서 확인해 주세요.`, order);
    case 'DEPOSIT_EXPIRED':
      return withLink('입금이 확인되지 않아 예매가 취소되었습니다', '좌석은 다시 판매합니다. 이미 입금하셨다면 고객센터로 알려 주세요.', order);
    case 'DEPOSIT_REVERSED':
      return withLink('입금이 취소되어 티켓을 쓸 수 없습니다', `은행에서 입금이 취소되어 발급한 티켓을 무효로 했습니다. ${dueText(text)}${won('amount') ?? '결제 금액'}을 다시 입금하시면 티켓을 새로 발급합니다.`, order);
    case 'PAYMENT_FAILED':
      return withLink('결제가 되지 않았습니다', '확인하고 있던 결제가 승인되지 않은 것으로 끝났습니다. 예매도 되지 않았습니다. 예매하시려면 처음부터 다시 해 주세요.', order);
    case 'ISSUE_DELAYED':
      return withLink('결제가 끝났고 티켓을 발급하고 있습니다', '티켓 발급이 늦어지고 있습니다. 다시 결제하지 마세요. 발급이 끝나면 알려 드립니다.', order);
    case 'ORDER_COMPENSATED':
      return withLink('티켓을 발급하지 못해 결제를 취소했습니다', `결제하신 ${won('amount') ?? '금액'}은 결제하신 수단으로 모두 돌려드립니다. 카드사나 은행에 따라 며칠 뒤에 보일 수 있습니다.`, order);
    case 'CANCELLATION_REQUESTED':
      return withLink('취소를 접수했습니다', '입장이 시작된 뒤의 취소라 입장 기록을 확인한 다음 환급합니다. 환급이 끝나면 알려 드립니다.', order);
    case 'CANCELLATION_VOIDED':
      return withLink('취소가 무효로 처리되었습니다', '입장하신 기록이 확인되어 환급하지 않습니다. 사실과 다르면 고객센터로 알려 주세요.', order);
    case 'REFUNDED':
      if (vars.refundAmount === 0) return withLink('취소가 끝났습니다', '돌려드릴 금액은 없습니다.', order);
      return withLink('환급이 완료되었습니다', `티켓 한 장의 ${amountText('환급 금액', 'refundAmount')}이 결제하신 수단으로 돌아갑니다. 카드사나 은행에 따라 며칠 뒤에 보일 수 있습니다.`, order);
    case 'REFUND_FAILED':
      return withLink('환급이 늦어지고 있습니다', refundFailureText(text('fanNoticeReason')), order);
    case 'REFUND_ACCOUNT_REQUESTED':
      return withLink('환급받을 계좌를 알려 주세요', `가상계좌로 결제하신 예매의 ${won('refundAmount') ?? '금액'}을 돌려드리려면 받으실 계좌가 필요합니다. 계좌번호는 저장하지 않고 이번 환급에만 씁니다.`, text('url'));
    case 'COMPENSATION_ACCOUNT_REQUESTED':
      return withLink('배상금을 받을 계좌를 알려 주세요', `공연 취소에 따른 ${amountText('배상금', 'refundAmount')}을 보내 드리려면 받으실 계좌가 필요합니다. 계좌번호는 저장하지 않고 이번 송금에만 씁니다.`, text('url'));
    case 'COMPENSATION_PAID':
      return withLink('배상금을 보냈습니다', `${won('compensationAmount') ?? '배상금'}을 입력하신 계좌로 보냈습니다. 은행에 따라 조금 뒤에 보일 수 있습니다.`, order);
    case 'COMPENSATION_FAILED':
      return withLink('배상금을 보내지 못했습니다', `입력하신 계좌로 ${won('compensationAmount') ?? '배상금'}을 보내지 못했습니다. 고객센터가 확인하고 연락드립니다.`, order);
    case 'TICKET_EXCHANGED_TO_PAPER': {
      const at = kstText(text('exchangedAt'));
      return withLink('예매하신 표를 종이 표로 바꿨습니다', `${showText(text)}${at ? `${at}에 ` : ''}공연장에서 이 예매의 표를 종이 표로 바꿨습니다. 바꾼 표의 휴대폰 QR은 더 쓸 수 없습니다. 본인이 아니면 바로 현장 직원에게 알려 주세요.`, order);
    }
  }
}

/** 결제사와 시스템의 실패 코드는 팬에게 보이지 않는다. 팬이 할 일이 있는 코드만 따로 말한다 */
function refundFailureText(code: string | undefined): string {
  if (code === 'REFUND_ACCOUNT_REQUIRED') return '환급받을 계좌를 확인하지 못했습니다. 고객센터가 계좌를 여쭤보려고 연락드립니다. 다시 취소하지 않으셔도 됩니다.';
  return '환급을 바로 마치지 못해 고객센터가 확인하고 있습니다. 다시 취소하지 않으셔도 됩니다. 끝나면 알려 드립니다.';
}

/** 공연 이름과 일시. 회차를 읽지 못한 알림에는 비어 있다 */
function showText(text: TextVar): string {
  const name = text('productionName');
  const at = kstText(text('eventStartsAt'));
  return name ? `${name}${at ? `(${at})` : ''}. ` : '';
}

const newScheduleText = (text: TextVar): string => (kstText(text('postponedTo')) ? `바뀐 일정은 ${kstText(text('postponedTo'))}입니다. ` : '');
const reasonText = (text: TextVar): string => (text('fanNoticeReason') ? `사유: ${text('fanNoticeReason')}` : '');
const dueText = (text: TextVar): string => (kstText(text('dueAt')) ? `${kstText(text('dueAt'))}까지 ` : '');
