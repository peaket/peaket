// BAT-455 GAT-250 원장 입구: 무역 사건·로그인 수단 변경(I-T34)·계정 병합(POL-034)·직접 낱건.
// 사건을 받은 트랜잭션에서 중복 키를 먼저 넣고, 들어갔을 때만 작업을 적는다(ADR-0109).
import { type Clock, uuidv7 } from '@peaket/platform';
import {
  ALIMTALK_ALLOWED_KINDS,
  assertVars,
  bookingAlimtalkDedupKey,
  FAN_NOTICE_KINDS,
  FanNotifyProblem,
  isSubscriptionNotice,
  newId,
  smsFallbackDedupKey,
  SMS_ALLOWED_KINDS,
  TICKET_KEY_NOTICE_KINDS,
  ORDER_ALIMTALK_KINDS,
  ticketKeyNoticeDedupKey,
  TURN_ALERT_BATCH_MAX,
  TURN_ALERT_SEND_WITHIN_MS,
  daytimeKst,
  WEB_PUSH_PRIMARY_KINDS,
  type FanNoticeKind,
  type NotificationChannel,
  type TicketKeyNoticeKind,
  type Vars,
} from '../domain/fan-notify.js';
import { type EventChangeFacts, isEventChange, planOrderNotices, type PlannedNotice, TRADE_NOTICE_TYPES, type TradeNoticeEvent } from '../domain/order-notices.js';
import type { BookingNoticeReader, BookingNoticeView, DirectAddresses, FanNotifyStore, NoticeCatalogView, NotifyHeldEvents, NotifySignals, OrderTransferReader } from '../domain/fan-notify-ports.js';
import type { MerchOrderNews, ReportDecision, VerificationAppealResult } from '../domain/result-notices.js';
import type { NotificationJob } from '../domain/fan-notify-records.js';
import { notificationInboxRecordForJob } from '../domain/notification-inbox.js';
import type { NotificationIntakeWriter } from '../domain/notification-inbox-ports.js';
import { BOOKING_CONFIRMED_TEMPLATE_VERSION } from '../templates/booking-confirmed/index.js';

export type { TradeNoticeEvent } from '../domain/order-notices.js';

const DAY = 24 * 60 * 60 * 1000;

export interface NotificationIntakeDeps {
  readonly store: FanNotifyStore;
  /** 대표 작업·알림함을 같은 트랜잭션에 쓰는 포트(core_notify 또는 메모리). 없으면 옛 경로로 작업만 쓴다 */
  readonly jobWriter?: NotificationIntakeWriter;
  readonly clock: Clock;
  /** 수신 거부 토큰 키. 워커와 같은 값을 쓴다 */
  readonly optOutKey: string;
  /** F-06-8 예매 확정 알림의 purchase-svc notice-view */
  readonly noticeReader?: BookingNoticeReader;
  /** F-06-8 예매 확정 알림의 catalog(공연명·장소·시각·등급 이름) */
  readonly catalog?: NoticeCatalogView;
  /** 회차 취소·연기를 양도받은 사람에게도 알리려고 읽는 양도 상황(ADR-0680). 없으면 결제자에게만 알린다 */
  readonly orderTransfers?: OrderTransferReader;
  /** F-06-8 반복 실패 사건 보류 표 */
  readonly heldEvents?: NotifyHeldEvents;
  readonly signals?: NotifySignals;
  /** 병합으로 사라졌거나 탈퇴한 계정에 한 번 보낼 주소(ADR-0681). 없으면 그 알림을 받지 않는다 */
  readonly directAddresses?: DirectAddresses;
}

export interface NewDeviceLoginInput {
  eventKey: string;
  accountId: string;
  deviceLabel?: string | undefined;
  /** ISO 8601 */
  occurredAt: string;
}
export interface AdConsentChangedInput {
  eventKey: string;
  accountId: string;
  change: 'GRANTED' | 'WITHDRAWN' | 'RECONFIRM_DUE';
  /** ISO 8601. RECONFIRM_DUE일 때 확인할 동의를 받은 시각 */
  agreedAt?: string | undefined;
  /** ISO 8601. 그 의사를 밝힌 시각 */
  occurredAt: string;
}
export interface VerificationExpiringInput {
  eventKey: string;
  accountId: string;
  /** ISO 8601. 본인확인의 유효기간이 끝나는 시각 */
  expiresAt: string;
  /** ISO 8601 */
  occurredAt: string;
}
export interface LoginMethodChangedInput {
  eventKey: string;
  accountId: string;
  change: 'LINKED' | 'UNLINKED';
  provider: string;
  occurredAtMs?: number;
}

export interface AccountMergedInput {
  eventKey: string;
  primaryAccountId: string;
  mergedAccountId: string;
  occurredAtMs?: number;
}

/** ticket-svc device_key_notice 보내기 반복이 보내는 입장 키 알림 사건(docs/features/notify.md §4.7, ADR-0363 결정 4) */
export interface TicketKeyNoticeEvent {
  noticeId: string;
  type: TicketKeyNoticeKind;
  accountId: string;
  ticketId: string;
  registeredAtMs: number;
}

/** F-05-11 양도 알림(docs/features/notify.md §4.13). party가 당사자별 문안을 고른다 */
export type TransferNoticeType = 'TRANSFER_OFFERED' | 'TRANSFER_ACCEPTED' | 'TRANSFER_REJECTED' | 'TRANSFER_WITHDRAWN' | 'TRANSFER_EXPIRED' | 'TICKET_RETURNED' | 'TRANSFER_WEAK_REAUTH';
export type TransferNoticeParty = 'SENDER' | 'RECIPIENT' | 'PAYER' | 'RETURNER';

export interface TransferNoticeEvent {
  noticeId: string;
  type: TransferNoticeType;
  party: TransferNoticeParty;
  offerId: string;
  ticketId: string;
  eventId: string;
  accountId: string;
  occurredAtMs: number;
  reason?: 'SENDER' | 'EVENT_CANCELLED' | 'EVENT_POSTPONED' | 'OTHER';
}

/** support 답변·진행 경과 알림(notify §4.14). 같은 request_id를 다시 받아도 작업은 하나다 */
export interface InquiryReplyNoticeEvent {
  inquiryId: string;
  accountId: string;
  /** 접수 번호 Q-YYMM-NNNN */
  number: string;
  replyKind: 'ANSWER' | 'PROGRESS';
  requestId: string;
}

export interface NoticeInput {
  kind: FanNoticeKind;
  targetId: string;
  accountId: string;
  channel: NotificationChannel;
  vars?: Vars;
  /** 시각을 잡는 안내의 첫 시도 시각(notify §4.1). 없으면 지금이다 */
  nextAttemptAt?: Date;
  expiresAt?: Date;
  /** 같은 알림의 일정이 바뀌어 새 작업이 필요할 때만 붙이는 꼬리표(연기된 월렛 안내). 숫자만 받는다 */
  dedupSuffix?: string;
}

/** F-06-8 `trade.orders` CONFIRMED 사건. type이 CONFIRMED가 아니면 intake가 먼저 억제한다 */
export interface BookingConfirmedEvent {
  type: string;
  eventKey: string;
  orderId: string;
  eventId: string;
  accountId: string;
  occurredAtMs: number;
  amount: number;
  items: readonly { tierId: string; seatLabel?: string }[];
  /** held_event에 남길 Kafka 위치(없으면 0·0) */
  partition?: number;
  kafkaOffset?: number;
}

export interface BookingIntakeResult {
  created: number;
  duplicate: number;
  suppressed?: 'not_confirmed' | 'not_allowed';
  held?: boolean;
}

const BOOKING_NOTICE_READ_ATTEMPTS = 3;
const BOOKING_NO = /^[0-9]{8}(?!00000)[0-9]{5}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

export class NotificationIntake {
  readonly #held = new Set<string>();

  constructor(private readonly d: NotificationIntakeDeps) {}

  /**
   * F-06-8 예매 확정 알림(notify §4.8·§4.9). CONFIRMED만 소비하고, noticeAllowed=false면 작업을 만들지 않는다.
   * vars는 일곱 키뿐이고 phoneE164·판매자·이름·전화번호·좌석 번호·예매번호 전체를 넣지 않는다.
   */
  async bookingConfirmed(e: BookingConfirmedEvent): Promise<BookingIntakeResult> {
    if (e.type !== 'CONFIRMED') {
      this.d.signals?.suppressed('not_confirmed');
      return { created: 0, duplicate: 0, suppressed: 'not_confirmed' };
    }
    if (!isUuid(e.orderId) || !isUuid(e.eventId) || !isUuid(e.accountId) || !e.eventKey) throw new FanNotifyProblem('INVALID', '예매 확정 사건 모양이 올바르지 않습니다');
    if (await this.#isHeld(e.eventKey)) return { created: 0, duplicate: 0, held: true };

    const notice = await this.#readNotice(e);
    if (notice === 'HELD') return { created: 0, duplicate: 0, held: true };
    if (!notice || !notice.noticeAllowed) {
      this.d.signals?.suppressed('not_allowed');
      return { created: 0, duplicate: 0, suppressed: 'not_allowed' };
    }
    if (!notice.bookingNo || !BOOKING_NO.test(notice.bookingNo)) {
      this.d.signals?.bookingNoInvalid();
      return { created: 0, duplicate: 0 };
    }

    const tierIds = [...new Set(e.items.map((i) => i.tierId))].sort();
    const catalog = await this.#readCatalog(e, tierIds);
    if (catalog === 'HELD') return { created: 0, duplicate: 0, held: true };

    const counts = new Map<string, number>();
    for (const item of e.items) counts.set(item.tierId, (counts.get(item.tierId) ?? 0) + 1);
    const names = tierIds.map((id) => catalog.tierNames[id]);
    let seatSummary: string;
    if (names.every((n) => typeof n === 'string' && n.length > 0)) {
      seatSummary = tierIds.map((id) => `${catalog.tierNames[id]!} ${counts.get(id) ?? 0}매`).join(', ');
    } else {
      seatSummary = `좌석 ${e.items.length}매`;
      this.d.signals?.tierNameMissing();
    }
    const vars = assertVars('BOOKING_CONFIRMED', {
      productionName: catalog.productionName,
      eventStartsAt: catalog.eventStartsAt,
      venueName: catalog.venueName,
      seatSummary,
      amount: e.amount,
      bookingNoLast4: notice.bookingNo.slice(-4),
      orderId: e.orderId,
    });

    const out: BookingIntakeResult = { created: 0, duplicate: 0 };
    const base = {
      kind: 'BOOKING_CONFIRMED' as const,
      targetId: e.orderId,
      accountId: e.accountId,
      vars,
      templateVersion: BOOKING_CONFIRMED_TEMPLATE_VERSION,
      expiresAt: new Date(e.occurredAtMs + DAY_MS),
    };
    // 이메일·알림톡·구독별 웹 푸시 작업은 한 사건의 묶음이다(IR068-16). 한 트랜잭션에 적어 중간 실패 때 일부만 남지 않게 한다.
    const pushSubs = await this.d.store.listPushSubscriptions(e.accountId);
    const results = await this.enqueueMany([
      { ...base, channel: 'EMAIL', dedupKey: `BOOKING_CONFIRMED:${e.orderId}:CONFIRMED:${e.accountId}:EMAIL` },
      // 알림톡 하나(문자 대체). 템플릿 심사·계정 전에는 worker가 FAILED/DEAD로 남기고 문자 대체도 하지 않는다(§4.8)
      { ...base, channel: 'ALIMTALK', dedupKey: bookingAlimtalkDedupKey({ orderId: e.orderId, accountId: e.accountId }) },
      ...pushSubs.map((sub) => ({
        ...base,
        channel: 'WEB_PUSH' as const,
        dedupKey: `BOOKING_CONFIRMED:${e.orderId}:CONFIRMED:${e.accountId}:WEB_PUSH:${sub.endpointHash}`,
      })),
    ]);
    for (const r of results) out[r] += 1;
    return out;
  }

  /**
   * 주문·결제·환급·배상, 회차 취소·연기, 종이로 바꾸기 알림(notify §4.19·§4.20·§4.22). 회차 취소·연기와 종이로 바꾸기는 공연 이름을 읽어 싣고,
   * 읽지 못하면 던진다(사건을 다시 받으면 처음부터 다시 적는다. 같은 알림은 중복 키가 하나로 만든다)
   */
  async tradeEvent(e: TradeNoticeEvent): Promise<'created' | 'duplicate'> {
    if (!isUuid(e.orderId) || !isUuid(e.eventId) || !isUuid(e.accountId)) throw new FanNotifyProblem('INVALID', 'ID 모양이 올바르지 않습니다');
    if (!TRADE_NOTICE_TYPES.includes(e.type)) throw new FanNotifyProblem('INVALID', '알 수 없는 알림 종류입니다');
    const facts = isEventChange(e.type) || e.type === 'TICKET_EXCHANGED_TO_PAPER' ? await this.#eventChangeFacts(e) : {};
    const planned = planOrderNotices(e, facts, this.d.clock.now());
    const requests: EnqueueRequest[] = [];
    for (const notice of planned) requests.push(...(await this.#requestsOf(e.orderId, notice)));
    if (ORDER_ALIMTALK_KINDS.has(e.type) && facts.show) requests.push(orderAlimtalk(e, facts.show));
    const [first] = await this.enqueueMany(requests);
    return first ?? 'duplicate';
  }

  async #eventChangeFacts(e: TradeNoticeEvent): Promise<EventChangeFacts> {
    const change = e.type === 'EVENT_POSTPONED' ? 'POSTPONED' : 'CANCELLED';
    const seatIds = (e.tickets ?? []).map((t) => t.seatId);
    const [show, transfers] = await Promise.all([
      this.d.catalog?.getBookingNotice(e.eventId, []),
      seatIds.length > 0 ? this.d.orderTransfers?.read({ orderId: e.orderId, seatIds, change }) : undefined,
    ]);
    return { ...(show ? { show } : {}), ...(transfers ? { transfers } : {}) };
  }

  /** 알림 하나를 채널마다 작업 하나로. 웹 푸시는 받을 브라우저가 있을 때만 적는다 */
  async #requestsOf(orderId: string, n: PlannedNotice): Promise<EnqueueRequest[]> {
    const pushable = n.channels.includes('WEB_PUSH') && (await this.d.store.listPushSubscriptions(n.accountId)).length > 0;
    return n.channels
      .filter((channel) => channel !== 'WEB_PUSH' || pushable)
      .map((channel) => ({
        kind: n.kind,
        targetId: orderId,
        accountId: n.accountId,
        channel,
        vars: n.vars,
        dedupKey: [n.kind, orderId, ...(n.discriminator ? [n.discriminator] : []), n.accountId, channel].join(':'),
        ...(n.sendAt ? { nextAttemptAt: n.sendAt } : {}),
        ...(n.expiresAt ? { expiresAt: n.expiresAt } : {}),
      }));
  }

  async loginMethodChanged(i: LoginMethodChangedInput): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(i.accountId) || !i.eventKey || !['LINKED', 'UNLINKED'].includes(i.change)) throw new FanNotifyProblem('INVALID', '로그인 수단 사건 모양이 올바르지 않습니다');
    const kind: FanNoticeKind = i.change === 'LINKED' ? 'LOGIN_METHOD_LINKED' : 'LOGIN_METHOD_UNLINKED';
    const vars = assertVars(kind, { provider: i.provider });
    const out = { created: 0, duplicate: 0 };
    for (const channel of ['EMAIL', 'WEB_PUSH'] as const) {
      const r = await this.enqueue({ kind, targetId: i.eventKey, accountId: i.accountId, channel, vars, dedupKey: `${kind}:${i.eventKey}:${i.accountId}:${channel}` });
      out[r] += 1;
    }
    return out;
  }

  /** 새 기기 로그인(POL-019, d5 §9.1 '새 기기 로그인' 이메일·웹 푸시). 거래·안전 알림이라 끌 수 없다 */
  async newDeviceLogin(i: NewDeviceLoginInput): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(i.accountId) || !i.eventKey) throw new FanNotifyProblem('INVALID', '새 기기 로그인 사건 모양이 올바르지 않습니다');
    const kind = 'NEW_DEVICE_LOGIN';
    const vars = assertVars(kind, { loggedInAt: i.occurredAt, ...(i.deviceLabel ? { deviceLabel: i.deviceLabel } : {}) });
    const out = { created: 0, duplicate: 0 };
    for (const channel of ['EMAIL', 'WEB_PUSH'] as const) {
      const r = await this.enqueue({ kind, targetId: i.eventKey, accountId: i.accountId, channel, vars, dedupKey: `${kind}:${i.eventKey}:${i.accountId}:${channel}` });
      out[r] += 1;
    }
    return out;
  }

  /**
   * 광고성 정보 수신 동의·철회의 처리 결과(정보통신망법 §50⑦, ADR-0618)와 2년마다 하는 동의 확인(§50⑧, ADR-0621).
   * 법정 통지라 광고 동의와 상관없이 보내고 끌 수 없다. 처리 결과는 밤에도 바로, 확인은 낮에 보낸다
   */
  async adConsentChanged(i: AdConsentChangedInput): Promise<{ created: number; duplicate: number }> {
    const due = i.change === 'RECONFIRM_DUE';
    const at = due ? i.agreedAt : i.occurredAt;
    if (!isUuid(i.accountId) || !i.eventKey || !['GRANTED', 'WITHDRAWN', 'RECONFIRM_DUE'].includes(i.change) || at === undefined || !Number.isFinite(Date.parse(at))) {
      throw new FanNotifyProblem('INVALID', '광고 수신 동의 사건 모양이 올바르지 않습니다');
    }
    const kind = due ? 'AD_CONSENT_RECONFIRM' : 'AD_CONSENT_RESULT';
    const vars = assertVars(kind, due ? { agreedAt: at } : { change: i.change, decidedAt: at });
    const now = this.d.clock.now();
    const nextAttemptAt = new Date(due ? daytimeKst(now) : now);
    // 하루 넘게 발송이 막혀도 버리지 않는다. 처리 결과의 법정 기한이 14일이다
    const expiresAt = new Date(now + 14 * DAY);
    const out = { created: 0, duplicate: 0 };
    for (const channel of ['EMAIL', 'WEB_PUSH'] as const) {
      const r = await this.enqueue({ kind, targetId: i.eventKey, accountId: i.accountId, channel, vars, nextAttemptAt, expiresAt, dedupKey: `${kind}:${i.eventKey}:${i.accountId}:${channel}` });
      out[r] += 1;
    }
    return out;
  }

  /** 휴대폰 본인확인의 유효기간 안내(ADR-0631). 번호가 남에게 갔을 수 있어 문자로는 보내지 않는다. 밤이면 아침에 보낸다 */
  async verificationExpiring(i: VerificationExpiringInput): Promise<{ created: number; duplicate: number }> {
    const endsAt = Date.parse(i.expiresAt);
    if (!isUuid(i.accountId) || !i.eventKey || !Number.isFinite(endsAt)) throw new FanNotifyProblem('INVALID', '본인확인 유효기간 사건 모양이 올바르지 않습니다');
    const kind = 'IDENTITY_VERIFICATION_EXPIRING';
    const sendAt = daytimeKst(this.d.clock.now());
    // 문안은 보내는 때를 기준으로 고른다(밤에 미루는 사이 유효기간이 끝날 수 있다)
    const vars = assertVars(kind, { verificationExpiresAt: i.expiresAt, state: endsAt <= sendAt ? 'EXPIRED' : 'SOON' });
    const out = { created: 0, duplicate: 0 };
    for (const channel of ['EMAIL', 'WEB_PUSH'] as const) {
      const r = await this.enqueue({ kind, targetId: i.eventKey, accountId: i.accountId, channel, vars, nextAttemptAt: new Date(sendAt), expiresAt: new Date(sendAt + 7 * DAY), dedupKey: `${kind}:${i.eventKey}:${i.accountId}:${channel}` });
      out[r] += 1;
    }
    return out;
  }

  async accountMerged(i: AccountMergedInput): Promise<{ created: number; duplicate: number; subscriptionsMoved: number; pushMoved: number }> {
    if (!isUuid(i.primaryAccountId) || !isUuid(i.mergedAccountId) || i.primaryAccountId === i.mergedAccountId) throw new FanNotifyProblem('INVALID', '병합 사건 모양이 올바르지 않습니다');
    const now = new Date(this.d.clock.now());
    const sub = await this.d.store.mergeSubscriptions(i.primaryAccountId, i.mergedAccountId, now);
    const push = await this.d.store.mergePushSubscriptions(i.primaryAccountId, i.mergedAccountId, now);
    await this.d.store.mergeInbox(i.primaryAccountId, i.mergedAccountId);
    const out = { created: 0, duplicate: 0, subscriptionsMoved: sub.moved + sub.deduped, pushMoved: push.moved + push.deduped };
    for (const channel of ['EMAIL', 'WEB_PUSH'] as const) {
      const r = await this.enqueue({ kind: 'ACCOUNT_MERGED', targetId: i.eventKey, accountId: i.primaryAccountId, channel, vars: {}, dedupKey: `ACCOUNT_MERGED:${i.eventKey}:${i.primaryAccountId}:${channel}` });
      out[r] += 1;
    }
    return out;
  }

  /** POL-034 병합으로 사라진 계정의 완료 통지. 그 계정은 이미 MERGED라 주소를 identity에서 다시 읽을 수 없어 identity가 넘겨준다 */
  async accountMergedAbsorbed(i: { mergeId: string; absorbedAccountId: string; absorbedEmail: string }): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(i.mergeId)) throw new FanNotifyProblem('INVALID', '병합 흡수 계정 통지 모양이 올바르지 않습니다');
    return this.#toDirectAddress('ACCOUNT_MERGED_ABSORBED', i.mergeId, i.absorbedAccountId, i.absorbedEmail);
  }

  /** 탈퇴 완료 통지(docs/planning/03 §1.5 ⑧, ADR-0681). 탈퇴한 계정에는 주소가 남지 않아 identity가 지우기 전에 넘겨준다 */
  async accountWithdrawn(i: { accountId: string; email: string }): Promise<{ created: number; duplicate: number }> {
    return this.#toDirectAddress('ACCOUNT_WITHDRAWN', i.accountId, i.accountId, i.email);
  }

  /** 넘겨받은 주소로 이메일 하나를 보낸다. 작업보다 주소를 먼저 적어, 작업이 있는데 주소가 없는 틈을 만들지 않는다 */
  async #toDirectAddress(kind: 'ACCOUNT_MERGED_ABSORBED' | 'ACCOUNT_WITHDRAWN', targetId: string, accountId: string, email: string): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(accountId)) throw new FanNotifyProblem('INVALID', '계정 ID 모양이 올바르지 않습니다');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new FanNotifyProblem('INVALID', '이메일 모양이 올바르지 않습니다');
    const dedupKey = `${kind}:${targetId}:${accountId}:EMAIL`;
    const expiresAt = new Date(this.d.clock.now() + DAY);
    // 이미 보낸 알림이면 주소를 다시 남기지 않는다
    if (await this.d.store.findDelivery(dedupKey)) return { created: 0, duplicate: 1 };
    await this.d.directAddresses?.put(dedupKey, email, expiresAt);
    const r = await this.enqueue({ kind, targetId, accountId, channel: 'EMAIL', vars: {}, dedupKey, expiresAt });
    return { created: r === 'created' ? 1 : 0, duplicate: r === 'duplicate' ? 1 : 0 };
  }

  /** 다른 사람이 로그인 정보를 다시 써서 세션을 끊었다(d5 §9.1 '보안 로그아웃'). 세션 하나에 한 번이다 */
  async securitySignedOut(i: { accountId: string; sessionId: string; occurredAt: string }): Promise<void> {
    if (!isUuid(i.accountId) || !isUuid(i.sessionId)) throw new FanNotifyProblem('INVALID', '세션 종료 사건 모양이 올바르지 않습니다');
    await this.notices({ kind: 'SECURITY_SIGNED_OUT', targetId: i.sessionId, accountId: i.accountId, vars: { occurredAt: i.occurredAt } });
  }

  /** 추가 확인 이의의 재검토 결과(d5 §9.1 '추가 검증 재검토 결과'). 이의 하나에 한 번이다 */
  async verificationAppealDecided(i: { appealId: string; accountId: string; eventId: string; result: VerificationAppealResult }): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(i.appealId) || !isUuid(i.accountId) || !isUuid(i.eventId)) throw new FanNotifyProblem('INVALID', '재검토 결과 알림의 ID 모양이 올바르지 않습니다');
    return this.notices({ kind: 'VERIFICATION_APPEAL_DECIDED', targetId: i.appealId, accountId: i.accountId, vars: { result: i.result, url: `/queue/${i.eventId}` } });
  }

  /** 후기 신고와 권리 침해 삭제 요청의 처리 결과(POL-044, 정보통신망법 §44의2②). 앱 알림을 고른 신청인에게는 이메일을 보내지 않는다 */
  async reviewReportDecided(i: { reportId: string; reporterAccountId: string; outcome: ReportDecision; decidedAtMs: number; rightsHolder: boolean; notifyChannel?: 'APP' | 'EMAIL' }): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(i.reportId) || !isUuid(i.reporterAccountId)) throw new FanNotifyProblem('INVALID', '신고 결과 알림의 ID 모양이 올바르지 않습니다');
    return this.notices({
      kind: 'REVIEW_REPORT_DECIDED',
      targetId: i.reportId,
      accountId: i.reporterAccountId,
      vars: { outcome: i.outcome, rightsHolder: i.rightsHolder, ...(i.rightsHolder ? { url: '/help/inquiries/new' } : {}) },
      // 같은 신고라도 가렸다가 되돌리면 결과가 바뀐다
      discriminator: `${i.outcome}-${i.decidedAtMs}`,
      channels: i.notifyChannel === 'APP' ? ['WEB_PUSH'] : ['EMAIL', 'WEB_PUSH'],
    });
  }

  /** 굿즈 주문 소식. 같은 주문의 같은 소식(발송은 송장마다, 취소는 환급마다)은 한 번이다 */
  async merchOrderUpdated(i: { orderId: string; accountId: string; result: MerchOrderNews; refundId?: string; reason?: string; amount?: number; dueAt?: string; trackingNo?: string; sellerName?: string }): Promise<void> {
    const { orderId, accountId, result, refundId, ...facts } = i;
    await this.notices({ kind: 'MERCH_ORDER_UPDATED', targetId: orderId, accountId, discriminator: [result, i.trackingNo ?? refundId ?? ''].filter(Boolean).join('-'), vars: { result, url: `/my/orders/${orderId}`, ...facts } });
  }

  /** 같은 소식을 채널마다 한 번씩 적는다. 알림함에는 첫 작업이 한 줄로 남는다 */
  async notices(i: { kind: FanNoticeKind; targetId: string; accountId: string; vars: Vars; discriminator?: string; channels?: readonly NotificationChannel[] }): Promise<{ created: number; duplicate: number }> {
    const { discriminator, channels = ['EMAIL', 'WEB_PUSH'], ...notice } = i;
    const key = [i.kind, i.targetId, ...(discriminator ? [discriminator] : []), i.accountId].join(':');
    const results = await this.enqueueMany(channels.map((channel) => ({ ...notice, channel, dedupKey: `${key}:${channel}` })));
    const created = results.filter((r) => r === 'created').length;
    return { created, duplicate: results.length - created };
  }

  /**
   * 웹 푸시를 쓸 수 없거나 실패로 끝난 거래·안전 알림의 문자 대체 작업(notify §8, d5 §9.1). 워커가 웹 푸시 결과를 기록하기 전에 부른다.
   * 같은 사건의 중복 키에 채널만 다른 새 작업이고(`{kind}:{targetId}:{accountId}:SMS:fallback`), 원래 웹 푸시 작업의 vars를 그대로 싣는다
   * (문자 본문이 같은 사건의 메일·푸시와 같은 문안이 되게). 신청 알림·광고·이메일 주 채널 알림에는 만들지 않는다
   */
  async smsFallback(i: { kind: string; targetId: string; accountId: string; vars?: Vars }): Promise<'created' | 'duplicate' | 'not-applicable'> {
    if (!WEB_PUSH_PRIMARY_KINDS.has(i.kind as FanNoticeKind)) return 'not-applicable';
    if (!isUuid(i.accountId) || !i.targetId) throw new FanNotifyProblem('INVALID', '문자 대체 알림 대상이 올바르지 않습니다');
    const r = await this.enqueue({
      kind: i.kind as FanNoticeKind,
      targetId: i.targetId,
      accountId: i.accountId,
      channel: 'SMS',
      vars: i.vars ?? {},
      dedupKey: smsFallbackDedupKey({ kind: i.kind, targetId: i.targetId, accountId: i.accountId }),
    });
    return r === 'created' ? 'created' : 'duplicate';
  }

  /**
   * 입장 키 알림(notify §4.7): 이메일 하나와 그 계정의 살아 있는 웹 푸시 구독마다 하나. 중복 키에 noticeId가 들어가 같은 사건이 다시 와도 작업은 하나다.
   * 변수는 type·registeredAt·ticketId 셋이고 공개키·keyId·이메일 주소는 싣지 않는다. 밤에도 보낸다(거래·안전 알림, §7.2)
   */
  async ticketKeyNotice(e: TicketKeyNoticeEvent): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(e.noticeId) || !isUuid(e.accountId) || !isUuid(e.ticketId)) throw new FanNotifyProblem('INVALID', 'ID 모양이 올바르지 않습니다');
    if (!TICKET_KEY_NOTICE_KINDS.includes(e.type)) throw new FanNotifyProblem('INVALID', '알 수 없는 입장 키 알림 종류입니다');
    if (!Number.isSafeInteger(e.registeredAtMs) || e.registeredAtMs < 0) throw new FanNotifyProblem('INVALID', '등록 시각이 올바르지 않습니다');
    const vars = assertVars(e.type, { type: e.type, registeredAt: new Date(e.registeredAtMs).toISOString(), ticketId: e.ticketId });
    const out = { created: 0, duplicate: 0 };
    const key = { type: e.type, ticketId: e.ticketId, noticeId: e.noticeId, accountId: e.accountId };
    const email = await this.enqueue({ kind: e.type, targetId: e.ticketId, accountId: e.accountId, channel: 'EMAIL', vars, dedupKey: ticketKeyNoticeDedupKey({ ...key, channel: 'EMAIL' }) });
    out[email] += 1;
    for (const sub of await this.d.store.listPushSubscriptions(e.accountId)) {
      const r = await this.enqueue({
        kind: e.type,
        targetId: e.ticketId,
        accountId: e.accountId,
        channel: 'WEB_PUSH',
        vars,
        dedupKey: ticketKeyNoticeDedupKey({ ...key, channel: 'WEB_PUSH', subscriptionKey: sub.endpointHash }),
      });
      out[r] += 1;
    }
    return out;
  }

  /**
   * 양도 알림(notify §4.13): 이메일 하나와 그 계정의 살아 있는 웹 푸시 구독마다 하나. 중복 키에 type·offerId·accountId가 들어
   * 같은 사건이 다시 와도 작업은 하나다. 받는 사람에게 결제 금액·연락처·사유 범주를 싣지 않는다
   */
  async transferEvent(e: TransferNoticeEvent): Promise<{ created: number; duplicate: number }> {
    const partyOf: Record<TransferNoticeType, readonly TransferNoticeParty[]> = {
      TRANSFER_OFFERED: ['SENDER', 'RECIPIENT'],
      TRANSFER_ACCEPTED: ['SENDER', 'RECIPIENT'],
      TRANSFER_REJECTED: ['SENDER', 'RECIPIENT'],
      TRANSFER_WITHDRAWN: ['SENDER', 'RECIPIENT'],
      TRANSFER_EXPIRED: ['SENDER', 'RECIPIENT'],
      TICKET_RETURNED: ['PAYER', 'RETURNER'],
      TRANSFER_WEAK_REAUTH: ['SENDER'],
    };
    if (!isUuid(e.noticeId) || !isUuid(e.offerId) || !isUuid(e.ticketId) || !isUuid(e.eventId) || !isUuid(e.accountId)) throw new FanNotifyProblem('INVALID', 'ID 모양이 올바르지 않습니다');
    if (!(e.type in partyOf)) throw new FanNotifyProblem('INVALID', '알 수 없는 양도 알림 종류입니다');
    if (!partyOf[e.type].includes(e.party)) throw new FanNotifyProblem('INVALID', '그 종류에 맞지 않는 당사자입니다');
    const reasons = ['SENDER', 'EVENT_CANCELLED', 'EVENT_POSTPONED', 'OTHER'] as const;
    if (e.reason !== undefined && (e.type !== 'TRANSFER_WITHDRAWN' || !reasons.includes(e.reason))) throw new FanNotifyProblem('INVALID', '철회 사유가 올바르지 않습니다');
    if (!Number.isSafeInteger(e.occurredAtMs) || e.occurredAtMs < 0) throw new FanNotifyProblem('INVALID', '사건 시각이 올바르지 않습니다');
    const reason = e.type === 'TRANSFER_WITHDRAWN' ? (e.reason ?? 'SENDER') : undefined;
    const url = e.type === 'TRANSFER_OFFERED' ? `/my/transfers/${e.offerId}` : '/my/tickets';
    const vars = assertVars(e.type, {
      type: e.type,
      party: e.party,
      offerId: e.offerId,
      ticketId: e.ticketId,
      url,
      ...(reason === undefined ? {} : { reason }),
    });
    const out = { created: 0, duplicate: 0 };
    const email = await this.enqueue({
      kind: e.type,
      targetId: e.offerId,
      accountId: e.accountId,
      channel: 'EMAIL',
      vars,
      dedupKey: `${e.type}:${e.offerId}:${e.accountId}:EMAIL`,
    });
    out[email] += 1;
    // 웹 푸시는 계정 단위 작업 하나가 그 계정의 살아 있는 구독마다 나간다(notify §4.13, §4.3)
    const push = await this.enqueue({
      kind: e.type,
      targetId: e.offerId,
      accountId: e.accountId,
      channel: 'WEB_PUSH',
      vars,
      dedupKey: `${e.type}:${e.offerId}:${e.accountId}:WEB_PUSH`,
    });
    out[push] += 1;
    return out;
  }

  /**
   * 고객 문의 답변·진행 경과 알림(notify §4.14, docs/features/README.md '고객 문의').
   * 이메일 하나와 웹 푸시 작업 하나를 만들고, 알림함에는 문의·답변 하나당 한 줄이 남는다.
   * 문의 제목·본문 원문·계정 표시는 싣지 않고 접수 번호와 문의 상세 링크만 싣는다.
   */
  async inquiryReplied(e: InquiryReplyNoticeEvent): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(e.inquiryId) || !isUuid(e.accountId)) throw new FanNotifyProblem('INVALID', '문의 알림 ID 모양이 올바르지 않습니다');
    if (!/^Q-\d{4}-\d{4}$/.test(e.number)) throw new FanNotifyProblem('INVALID', '문의 접수 번호 모양이 올바르지 않습니다');
    if (e.replyKind !== 'ANSWER' && e.replyKind !== 'PROGRESS') throw new FanNotifyProblem('INVALID', '알 수 없는 문의 답변 종류입니다');
    if (typeof e.requestId !== 'string' || e.requestId === '' || e.requestId.length > 200) throw new FanNotifyProblem('INVALID', '문의 답변 요청 ID가 올바르지 않습니다');
    const vars = assertVars('INQUIRY_REPLIED', { replyKind: e.replyKind, number: e.number, url: `/help/inquiries/${e.inquiryId}` });
    const out = { created: 0, duplicate: 0 };
    for (const channel of ['EMAIL', 'WEB_PUSH'] as const) {
      const r = await this.enqueue({
        kind: 'INQUIRY_REPLIED',
        targetId: e.inquiryId,
        accountId: e.accountId,
        channel,
        vars,
        dedupKey: `INQUIRY_REPLIED:${e.inquiryId}:${e.requestId}:${e.accountId}:${channel}`,
      });
      out[r] += 1;
    }
    return out;
  }

  /** 후기 조치 알림(POL-044 ④, ADR-0548): 글쓴이에게 가렸거나 다시 보인다는 사실과 이의 내는 곳만 알린다. 본문·신고자·통보 기관은 싣지 않는다 */
  async reviewModerated(e: { reviewId: string; accountId: string; action: 'HIDDEN' | 'RESTORED'; requestId: string }): Promise<{ created: number; duplicate: number }> {
    if (!isUuid(e.reviewId) || !isUuid(e.accountId)) throw new FanNotifyProblem('INVALID', '후기 조치 알림 ID 모양이 올바르지 않습니다');
    const vars = assertVars('REVIEW_MODERATED', { action: e.action, url: '/help/inquiries/new' });
    const out = { created: 0, duplicate: 0 };
    for (const channel of ['EMAIL', 'WEB_PUSH'] as const) {
      const r = await this.enqueue({ kind: 'REVIEW_MODERATED', targetId: e.reviewId, accountId: e.accountId, channel, vars, dedupKey: `REVIEW_MODERATED:${e.reviewId}:${e.action}:${e.requestId}:${channel}` });
      out[r] += 1;
    }
    return out;
  }

  /**
   * 차례 임박 웹 푸시(ADR-0533, notify §4.18). queue-svc가 임박한 사람만 묶어 넘긴다. 대기 참여 하나에 작업 하나이고(중복 키),
   * 구독이 없으면 워커가 조용히 지운다(문자·이메일로 대체하지 않는다). 쓸모 있는 끝이 지난 항목은 적지 않는다
   */
  async turnAlerts(i: { eventId: string; alerts: readonly { accountId: string; queueEntryId: string; validUntilMs: number }[] }): Promise<{ created: number; duplicate: number; expired: number }> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(i.eventId) || i.alerts.length > TURN_ALERT_BATCH_MAX) throw new FanNotifyProblem('INVALID', '차례 임박 알림 요청 모양이 올바르지 않습니다');
    if (!i.alerts.every((a) => isUuid(a.accountId) && isUuid(a.queueEntryId) && Number.isSafeInteger(a.validUntilMs))) throw new FanNotifyProblem('INVALID', '차례 임박 알림 대상이 올바르지 않습니다');
    const now = this.d.clock.now();
    const live = i.alerts.filter((a) => a.validUntilMs > now);
    const results = await this.enqueueMany(
      live.map((a) => ({
        kind: 'QUEUE_TURN_SOON' as const,
        targetId: a.queueEntryId,
        accountId: a.accountId,
        channel: 'WEB_PUSH' as const,
        vars: { url: `/queue/${i.eventId}`, validUntilMs: a.validUntilMs },
        dedupKey: `QUEUE_TURN_SOON:${a.queueEntryId}:${a.accountId}:WEB_PUSH`,
        expiresAt: new Date(Math.min(a.validUntilMs, now + TURN_ALERT_SEND_WITHIN_MS)),
      })),
    );
    const created = results.filter((r) => r === 'created').length;
    return { created, duplicate: results.length - created, expired: i.alerts.length - live.length };
  }

  async notice(i: NoticeInput): Promise<'created' | 'duplicate'> {
    if (!FAN_NOTICE_KINDS.includes(i.kind)) throw new FanNotifyProblem('INVALID', '알 수 없는 알림 종류입니다');
    if (!isUuid(i.accountId) || !i.targetId) throw new FanNotifyProblem('INVALID', '알림 대상이 올바르지 않습니다');
    if (!['EMAIL', 'WEB_PUSH', 'ALIMTALK', 'SMS'].includes(i.channel)) throw new FanNotifyProblem('INVALID', '알 수 없는 채널입니다');
    // 문자는 d5 §9.1의 월렛·키 미등록과 웹 푸시 실패 대체뿐이다. 나머지는 '문자'가 들어간 오류로 거절한다
    if (i.channel === 'SMS' && !SMS_ALLOWED_KINDS.has(i.kind)) throw new FanNotifyProblem('INVALID', `문자(SMS)로 보낼 수 없는 알림 종류입니다: ${i.kind}`);
    // 알림톡은 d5 §9.1의 거래·안전·월렛 안내뿐이다. 광고는 알림톡으로 만들지 않는다(템플릿 심사 전 worker 연결도 미실행)
    if (i.channel === 'ALIMTALK' && !ALIMTALK_ALLOWED_KINDS.has(i.kind)) throw new FanNotifyProblem('INVALID', `알림톡으로 보낼 수 없는 알림 종류입니다: ${i.kind}`);
    // 일정이 바뀐 같은 안내를 새 작업으로 만들 때만 쓰는 꼬리표다. 콜론이 들어가 키 모양을 바꾸지 않게 숫자만 받는다
    if (i.dedupSuffix !== undefined && !/^\d+$/.test(i.dedupSuffix)) throw new FanNotifyProblem('INVALID', '중복 키 꼬리표는 숫자여야 합니다');
    return this.enqueue({
      kind: i.kind,
      targetId: i.targetId,
      accountId: i.accountId,
      channel: i.channel,
      vars: i.vars ?? {},
      dedupKey: `${i.kind}:${i.targetId}:${i.accountId}:${i.channel}${i.dedupSuffix === undefined ? '' : `:${i.dedupSuffix}`}`,
      ...(i.nextAttemptAt ? { nextAttemptAt: i.nextAttemptAt } : {}),
      ...(i.expiresAt ? { expiresAt: i.expiresAt } : {}),
    });
  }

  async #isHeld(eventKey: string): Promise<boolean> {
    if (this.#held.has(eventKey)) return true;
    const found = this.d.heldEvents?.find ? await this.d.heldEvents.find(eventKey).catch(() => false) : false;
    if (found) this.#held.add(eventKey);
    return found === true;
  }

  async #readNotice(e: BookingConfirmedEvent): Promise<BookingNoticeView | 'HELD' | undefined> {
    if (!this.d.noticeReader) {
      // 조립이 빠진 것을 '알림 불허'로 숨기지 않는다. 재시도·보류로 남겨 오프셋을 커밋하지 않는다.
      await this.#hold(e);
      return 'HELD';
    }
    for (let i = 1; i <= BOOKING_NOTICE_READ_ATTEMPTS; i += 1) {
      try {
        return await this.d.noticeReader.get(e.orderId);
      } catch {
        if (i === BOOKING_NOTICE_READ_ATTEMPTS) {
          await this.#hold(e);
          return 'HELD';
        }
      }
    }
    return undefined;
  }

  async #readCatalog(e: BookingConfirmedEvent, tierIds: readonly string[]): Promise<NonNullable<Awaited<ReturnType<NoticeCatalogView['getBookingNotice']>>> | 'HELD'> {
    for (let i = 1; this.d.catalog && i <= BOOKING_NOTICE_READ_ATTEMPTS; i += 1) {
      try {
        const catalog = await this.d.catalog.getBookingNotice(e.eventId, tierIds);
        // 정본 §4.9.1: 공연명·장소·회차 시각을 읽지 못하면 작업을 만들지 않고 재시도한다.
        if (catalog?.productionName && catalog.venueName && catalog.eventStartsAt) return catalog;
      } catch {
        // 다음 차례에 다시 읽는다
      }
    }
    // 보류 쓰기는 읽기의 try 밖에서 한 번만 한다(쓰기 실패가 읽기 실패로 잡혀 두 번 적히지 않게)
    await this.#hold(e);
    return 'HELD';
  }

  async #hold(e: BookingConfirmedEvent): Promise<void> {
    this.#held.add(e.eventKey);
    await this.d.heldEvents?.hold(
      {
        eventKey: e.eventKey,
        kind: 'BOOKING_CONFIRMED',
        payload: { eventKey: e.eventKey, orderId: e.orderId },
        attempts: BOOKING_NOTICE_READ_ATTEMPTS,
        ...(e.partition !== undefined ? { partition: e.partition } : {}),
        ...(e.kafkaOffset !== undefined ? { kafkaOffset: e.kafkaOffset } : {}),
      },
      new Date(this.d.clock.now()),
    );
  }

  private async enqueue(o: EnqueueRequest): Promise<'created' | 'duplicate'> {
    const now = new Date(this.d.clock.now());
    const job = this.#jobOf(o, now);
    const writer = this.d.jobWriter;
    const inbox = writer && job.nextAttemptAt.getTime() <= now.getTime() ? notificationInboxRecordForJob(job, uuidv7(this.d.clock)) : null;
    const r = writer && inbox ? await writer.enqueueWithInbox(job, inbox, now) : await this.d.store.enqueue(job, now);
    return r.created ? 'created' : 'duplicate';
  }

  private async enqueueMany(requests: readonly EnqueueRequest[]): Promise<('created' | 'duplicate')[]> {
    const now = new Date(this.d.clock.now());
    const writer = this.d.jobWriter;
    const prepared = requests.map((o) => {
      const job = this.#jobOf(o, now);
      const inbox = writer && job.nextAttemptAt.getTime() <= now.getTime() ? notificationInboxRecordForJob(job, uuidv7(this.d.clock)) : null;
      return { job, inbox };
    });
    if (writer && prepared.length > 0 && prepared.every((x) => x.inbox !== null)) {
      const results = await writer.enqueueManyWithInbox(
        prepared.map((x) => ({ job: x.job, inbox: x.inbox! })),
        now,
      );
      return results.map((r) => (r.created ? 'created' : 'duplicate'));
    }
    const out: ('created' | 'duplicate')[] = [];
    for (const x of prepared) {
      const r = writer && x.inbox ? await writer.enqueueWithInbox(x.job, x.inbox, now) : await this.d.store.enqueue(x.job, now);
      out.push(r.created ? 'created' : 'duplicate');
    }
    return out;
  }

  #jobOf(o: EnqueueRequest, now: Date): NotificationJob {
    const vars = assertVars(o.kind, o.vars);
    const job: NotificationJob = {
      dedupKey: o.dedupKey,
      kind: o.kind,
      targetId: o.targetId,
      accountId: o.accountId,
      channel: o.channel,
      vars,
      ...(o.templateVersion !== undefined ? { templateVersion: o.templateVersion } : {}),
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: o.nextAttemptAt ?? now,
      leaseUntil: null,
      expiresAt: o.expiresAt ?? new Date(now.getTime() + DAY),
      createdAt: now,
    };
    if (isSubscriptionNotice(o.kind) && o.channel === 'EMAIL' && !vars.body && !vars.title) {
      // 신청 알림 문안은 부르는 쪽이 정한다. 비어 있으면 조용히 보내지 않는다
      throw new FanNotifyProblem('INVALID', '신청 알림에는 문안이 필요합니다');
    }
    return job;
  }
}

interface EnqueueRequest {
  kind: FanNoticeKind;
  targetId: string;
  accountId: string;
  channel: NotificationChannel;
  vars: Vars;
  dedupKey: string;
  nextAttemptAt?: Date;
  expiresAt?: Date;
  templateVersion?: string;
}

/** 회차 취소 확정과 종이로 바꾸기의 알림톡(notify §4.19·§4.22). 예매자 번호로 보내고 공연 이름과 일시만 싣는다. 취소는 주문에 한 번뿐이라 사건 키를 붙이지 않는다 */
const orderAlimtalk = (e: TradeNoticeEvent, show: { productionName: string; eventStartsAt: string }): EnqueueRequest => ({
  kind: e.type,
  targetId: e.orderId,
  accountId: e.accountId,
  channel: 'ALIMTALK',
  vars: { productionName: show.productionName, eventStartsAt: show.eventStartsAt },
  dedupKey: [e.type, e.orderId, ...(e.type === 'TICKET_EXCHANGED_TO_PAPER' && e.eventKey !== undefined ? [e.eventKey] : []), e.accountId, 'ALIMTALK'].join(':'),
});

/** 웹 푸시만 쓰는 새 ID. 시험이 값 모양을 본다 */
export const newJobId = newId;
