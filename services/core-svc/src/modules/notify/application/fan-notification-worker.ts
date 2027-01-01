// BAT-455 GAT-250 발송 워커: 임대한 낱건을 이메일·웹 푸시로 보내고 결과를 원장에 남긴다.
// F-06-9-load: 운영 바퀴 processRound(50개씩 이어 집기·동시 보내기·바퀴 시간)와 우리 쪽 한도 거절 미루기(notify §4.1 '부하를 받는 워커 바퀴').
// 실패는 이 작업·기록 표만 바꾼다(예매·결제·발권을 되돌리지 않는다, notify §10).
import { type Clock, uuidv7 } from '@peaket/platform';
import {
  alimtalkSmsFallbackDedupKey,
  bookingSmsBodyOf,
  cancellationSmsBodyOf,
  paperExchangeSmsBodyOf,
  ORDER_ALIMTALK_KINDS,
  orderTemplateVariables,
  subscriptionChannelsOf,
  domesticPhoneOf,
  FanNotifyProblem,
  isAdSendAllowed,
  isAlimtalkSmsFallbackJob,
  isNightKst,
  isSmsFallbackJob,
  fraudSmsBodyOf,
  isFraudSmsJob,
  isSmsJobAllowed,
  isSubscriptionNotice,
  TICKET_KEY_NOTICE_KINDS,
  adMessageOf,
  adOptOutTokenFor,
  adPushAllowed,
  messageOf,
  needsDubiousRetry,
  smsBodyOf,
  smsFallbackDedupKey,
  subscriptionKindOf,
  SMS_MAX_CHARS,
  WEB_PUSH_PRIMARY_KINDS,
  webPushTargetOf,
  CS_CASE_MAX_ATTEMPTS,
  csCaseRetryDelayMs,
  NOTIFY_LEASE_BATCH,
  NOTIFY_LEASE_MS,
  NOTIFY_LOCAL_LIMIT_DEFER_MS,
  NOTIFY_MAX_ATTEMPTS,
  NOTIFY_ROUND_BUDGET_MS,
  NOTIFY_ROUND_INTERVAL_MS,
  NOTIFY_SEND_CONCURRENCY,
  PUSH_MAX_ATTEMPTS,
  pushRetryDelayMs,
  notificationRetryDelayMs,
  notifyCsCaseEventKey,
  optOutTokenFor,
  type FanNoticeKind,
  type NotificationDeliveryChannel,
  type NoticeMessage,
} from '../domain/fan-notify.js';
import {
  isLocalRateLimited,
  MailTransportError,
  NotifyCsCaseUnavailable,
  SmsTransportError,
  type DirectAddresses,
  type BookingNoticeReader,
  type BookingNoticeView,
  type FanNotifyStore,
  type MailTransport,
  type NoticeCatalogView,
  type NotifyCsCaseSink,
  type NotifySignals,
  type TextSkipReason,
  type PushTransport,
  type Recipient,
  type RecipientDirectory,
  type SmsFailureKind,
  type SmsTransport,
  type VapidConfig,
} from '../domain/fan-notify-ports.js';
import { fraudEmailBodyOf } from '../domain/fraud-notices.js';
import type { NotificationDeliveryRecord, NotificationJob, NotificationSubscription, NotifyCsCaseJob, PushSubscriptionRecord } from '../domain/fan-notify-records.js';
import { notificationInboxRecordForJob } from '../domain/notification-inbox.js';
import type { NotificationInboxWriter } from '../domain/notification-inbox-ports.js';
import type { WalletReminderGuard } from '../domain/wallet-reminder.js';
import { encryptWebPush, pushTopic, pushTtlUrgency, vapidAuthorization } from '../domain/push-crypto.js';
import { ORDER_NOTICE_KINDS } from '../domain/order-notices.js';
import { merchOrderDisclosures, RESULT_NOTICE_KINDS } from '../domain/result-notices.js';
import { renderBookingConfirmed, resolveBookingLocale } from '../templates/booking-confirmed/index.js';
import { EVENT_CHANGE_KINDS, type EventChangeKind, renderEventChange } from '../templates/event-change/index.js';
import type { BroadcastJobGuard } from './broadcast-sender.js';
import type { NotificationIntake } from './notification-intake.js';

export interface FanNotificationWorkerDeps {
  readonly store: FanNotifyStore;
  readonly mail: MailTransport;
  readonly push: PushTransport;
  readonly sms?: SmsTransport;
  readonly recipients: RecipientDirectory;
  readonly clock: Clock;
  readonly optOutKey: string;
  /** 병합으로 사라졌거나 탈퇴한 계정에 한 번 보낼 주소(ADR-0681) */
  readonly directAddresses?: DirectAddresses;
  readonly vapid?: VapidConfig;
  /** 화면 링크의 공개 출처. 운영은 PEAKET_PUBLIC_ORIGIN */
  readonly publicOrigin?: string;
  /** 수신 거부 주소의 팬 API 출처. 운영은 PEAKET_PUBLIC_API_ORIGIN */
  readonly publicApiOrigin?: string;
  readonly topicKey?: string;
  /** F-06-8 보내기 전 noticeAllowed 재확인 */
  readonly noticeReader?: BookingNoticeReader;
  /** F-06-8 이메일의 판매자·등급 이름(보낼 때 읽는다) */
  readonly catalog?: NoticeCatalogView;
  /** F-06-8 발송 지표와 F-06-6 억제 사유(notify_suppressed_total)를 함께 받는다. 억제 사유만 필수다 */
  readonly signals?: NotificationWorkerSignals;
  /** F-06-9 T2: 예매 확정 이메일이 DEAD·EXPIRED로 끝나면 CS 건(NOTIFICATION_UNDELIVERED)을 연다 */
  readonly csCases?: NotifyCsCaseSink;
  /**
   * F-06-1 웹 푸시 주 채널 알림의 문자 대체(notify §8). 웹 푸시를 쓸 수 없거나(보내는 순간 살아 있는 구독 없음) 실패로 끝나면
   * (FAILED·DEAD·EXPIRED) 결과를 기록하기 전에 부른다. notify.module이 NotificationIntake를 넘긴다. 없으면 대체하지 않는다
   */
  readonly smsFallback?: Pick<NotificationIntake, 'smsFallback'>;
  /** F-06-1-wallet 발송 직전 재확인(ADR-0438 결정 7). `WALLET_OPEN_REMINDER`에만 부른다 */
  readonly walletReminderGuard?: WalletReminderGuard;
  /**
   * F-06-1-D4 알림함 쓰기(notify §4.11·§4.15). 시각을 미리 잡은 안내는 적재할 때 행을 만들지 않고,
   * 이 워커가 사전 검사를 통과한 첫 발송 시도에 한 행을 만든다. 운영은 core_notify 연결이어야 한다.
   */
  readonly inbox?: NotificationInboxWriter;
  /** 대량 발송이 만든 낱건을 보내기 직전에 회차를 다시 본다(ADR-0557). 없으면 보지 않는다 */
  readonly broadcastGuard?: Pick<BroadcastJobGuard, 'allows'>;
  readonly log?: (line: Record<string, unknown>) => void;
}

export type NotificationWorkerSignals = Pick<NotifySignals, 'suppressed'> & Partial<NotifySignals>;

export interface WorkerResult {
  attempted: number;
  sent: number;
  retrying: number;
  dead: number;
  expired: number;
  failed: number;
  suppressed: number;
}

const emptyResult = (): WorkerResult => ({ attempted: 0, sent: 0, retrying: 0, dead: 0, expired: 0, failed: 0, suppressed: 0 });

/** 한 작업의 결과 가운데 바퀴가 알아야 하는 것: 우리 쪽 초당 한도에 막혀 대행사를 부르지 않고 미뤘다 */
type JobOutcome = 'local-limited' | undefined;

/** 같은 초당 한도(토큰 버킷)를 쓰는 전송기. 알림톡과 문자는 같은 문자 대행 전송기·한도다 */
type LimitedTransport = 'mail' | 'sms';
const limitedTransportOf = (channel: string): LimitedTransport | undefined => {
  if (channel === 'EMAIL') return 'mail';
  if (channel === 'SMS' || channel === 'ALIMTALK') return 'sms';
  return undefined;
};

/** 시도를 끝내는 상태 → 바퀴 결과에서 세는 칸 */
const RESULT_COUNTER = { DEAD: 'dead', FAILED: 'failed', EXPIRED: 'expired' } as const;

/** 구독 알림을 보내지 않는 까닭(notify_suppressed_total의 사유 값) */
type SubscriptionBlock = 'unsubscribed' | 'event-changed' | 'channel' | 'night';

interface EmailContent {
  readonly subject: string;
  readonly body: string;
  readonly html?: string;
  readonly contentType: string;
  readonly templateVersion: string | undefined;
}

/** 한 작업을 여러 구독에 보낸 결과. 하나라도 닿았으면 delivered다 */
interface PushTally {
  delivered: boolean;
  /** 다시 보내도 같은 거절(400·413·3xx)이 있었다 */
  rejected: boolean;
  /** 429를 준 구독이 있으면 그 가운데 가장 긴 Retry-After(ms). 머리가 없으면 0 */
  throttledMs: number | undefined;
  /** 5xx·전송 오류로 다시 보낼 까닭(마지막 것) */
  retryable: string | null;
}

/** 받는 사람 조회 대신 넘겨받은 주소로 보내는 종류 */
const DIRECT_ADDRESS_KINDS: ReadonlySet<string> = new Set<FanNoticeKind>(['ACCOUNT_MERGED_ABSORBED', 'ACCOUNT_WITHDRAWN']);
/** 이메일에도 화면 주소를 싣는 종류 */
const LINKED_KINDS: ReadonlySet<FanNoticeKind> = new Set<FanNoticeKind>([...ORDER_NOTICE_KINDS, ...RESULT_NOTICE_KINDS]);
const isEventChangeKind = (kind: string): kind is EventChangeKind => (EVENT_CHANGE_KINDS as readonly string[]).includes(kind);

const withoutTrailingSlash = (origin: string): string => origin.replace(/\/+$/, '');

/** 받는 사람이 아직 있는 계정인가. 합쳐졌거나 지워졌거나 없는 계정에는 보내지 않는다 */
const isReachable = (r: Recipient | undefined): r is Recipient => r !== undefined && r.status !== 'MERGED' && r.status !== 'DELETED' && r.status !== 'NOT_FOUND';

const textMessageOf = (job: NotificationJob): string => {
  if (job.kind === 'BOOKING_CONFIRMED') return bookingSmsBodyOf(job.vars);
  if (job.kind === 'EVENT_CANCELLATION_CONFIRMED') return cancellationSmsBodyOf(job.vars);
  if (job.kind === 'TICKET_EXCHANGED_TO_PAPER') return paperExchangeSmsBodyOf(job.vars);
  return smsBodyOf(messageOf(job.kind as FanNoticeKind, job.vars));
};

const errorMessageOf = (e: unknown): string => (e instanceof Error ? e.message : 'transport-error');
const mailErrorOf = (e: unknown): MailTransportError => (e instanceof MailTransportError ? e : new MailTransportError('RETRYABLE', errorMessageOf(e)));
const smsErrorOf = (e: unknown): SmsTransportError => (e instanceof SmsTransportError ? e : new SmsTransportError(smsFailureKind(e), errorMessageOf(e)));

/** 알림톡 보내기 실패의 응답 지표 값. 받았는지 모르는 실패는 한 번 더 보내는 종류만 retry다 */
const alimtalkFailureResponseOf = (failure: SmsFailureKind, kind: FanNoticeKind): 'retry' | 'rejected' => {
  if (failure === 'PERMANENT') return 'rejected';
  if (failure === 'UNKNOWN') return needsDubiousRetry(kind) ? 'retry' : 'rejected';
  return 'retry';
};

export class FanNotificationWorker {
  #timer: NodeJS.Timeout | undefined;
  /** 우리 쪽 초당 한도에 막혀 끝난 바퀴를 이어 도는 타이머(notify §4.1, ADR-0540) */
  #followUp: NodeJS.Timeout | undefined;
  #running = false;
  /** 바로 앞 processRound가 우리 쪽 초당 한도에 막힌 일을 남기고 끝났다 */
  #locallyLimited = false;
  /** CS 건 sink가 실패한 뒤 다음 시도 시각. ops 장애가 발송 작업을 붙잡지 않게 30초 쉰다(행은 RETRYING으로 남는다) */
  #csCaseUnavailableUntilMs = 0;

  constructor(private readonly d: FanNotificationWorkerDeps) {}

  /**
   * 운영 경로(src/main.ts). 바퀴 간격마다 processRound를 부른다. 앞 바퀴가 아직 돌면 그 틱은 건너뛴다.
   * 우리 쪽 초당 한도에 막힌 일을 남기고 끝난 바퀴는 다음 틱을 기다리지 않고, 미룬 일을 다시 집을 수 있는 1초 뒤에 이어 돈다.
   * 한도 통은 1초 몫만 담으므로 5초를 쉬면 한도의 5분의 1 남짓만 쓴다(ADR-0540, N-T32 ㉑ 2026-12-24 측정)
   */
  start(intervalMs = NOTIFY_ROUND_INTERVAL_MS): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.#tick(), intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    this.#clearFollowUp();
  }

  #tick(): void {
    if (this.#running) return;
    this.#clearFollowUp();
    this.#running = true;
    this.#locallyLimited = false;
    void this.processRound(new Date(this.d.clock.now()))
      .catch((e) => this.d.log?.({ kind: 'notify-worker', error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        this.#running = false;
        // 도는 사이 stop()이 불렸으면 이어 돌지 않는다
        if (!this.#locallyLimited || !this.#timer) return;
        this.#followUp = setTimeout(() => this.#tick(), NOTIFY_LOCAL_LIMIT_DEFER_MS);
        this.#followUp.unref?.();
      });
  }

  #clearFollowUp(): void {
    if (this.#followUp) clearTimeout(this.#followUp);
    this.#followUp = undefined;
  }

  /** 내부 입구가 한 번 처리한 결과를 확인할 때 쓴다(운영 대행이 없는 fake 모드 시험) */
  async deliveryOf(dedupKey: string): Promise<NotificationDeliveryRecord | undefined> {
    return this.d.store.findDelivery(dedupKey);
  }

  /** 한 번만 집어 차례로 보낸다(내부 입구의 fake 모드와 시험). 운영 바퀴는 processRound다 */
  async processDue(now: Date, limit = NOTIFY_LEASE_BATCH): Promise<WorkerResult> {
    // 지난 바퀴에 ops-svc가 503이라 미룬 CS 건을 먼저 다시 보낸다(같은 사건 키라 ops는 중복을 만들지 않는다)
    if (now.getTime() >= this.#csCaseUnavailableUntilMs) await this.#flushCsCases(now.getTime());
    const due = await this.d.store.leaseDueJobs(now, limit, NOTIFY_LEASE_MS);
    const out: WorkerResult = { ...emptyResult(), attempted: due.length };
    this.d.signals?.dueBacklog?.('BOOKING_CONFIRMED', bookingCountOf(due));
    for (const job of due) await this.#run(job, now, out);
    return out;
  }

  /**
   * 운영 바퀴(notify §4.1 '부하를 받는 워커 바퀴'). 보낼 때가 된 행을 NOTIFY_LEASE_BATCH개씩 이어 집고, 한 묶음은
   * NOTIFY_SEND_CONCURRENCY개까지 함께 보낸다. 집은 행이 한 묶음보다 적거나, 바퀴 시간(NOTIFY_ROUND_BUDGET_MS, 주입한 시계로 잰다)을
   * 다 썼거나, 한 묶음을 통째로 막힌 전송기 몫이라 미뤘으면 멈춘다. 우리 쪽 초당 한도에 막힌 전송기는 그 바퀴에서 더 부르지 않는다.
   * 같은 작업을 두 번 집지 않는 것은 임대가 막고, 결과 쓰기는 작업마다 따로 짧은 트랜잭션이다.
   */
  async processRound(now: Date): Promise<WorkerResult> {
    if (now.getTime() >= this.#csCaseUnavailableUntilMs) await this.#flushCsCases(now.getTime());
    const startedMs = this.d.clock.now();
    const overBudget = () => this.d.clock.now() - startedMs >= NOTIFY_ROUND_BUDGET_MS;
    const out = emptyResult();
    const limited = new Set<LimitedTransport>();
    let bookingDue = 0;
    for (;;) {
      const due = await this.d.store.leaseDueJobs(now, NOTIFY_LEASE_BATCH, NOTIFY_LEASE_MS);
      bookingDue += bookingCountOf(due);
      const tried = await this.#sendBatch(due, now, out, limited, overBudget);
      if (due.length < NOTIFY_LEASE_BATCH || tried === 0 || overBudget()) break;
    }
    // 이 바퀴에 집은 예매 확정 행 수. 보낼 것이 없으면 0을 낸다(비었을 때 지난 값이 남지 않게, notify §11)
    this.d.signals?.dueBacklog?.('BOOKING_CONFIRMED', bookingDue);
    this.#locallyLimited = limited.size > 0;
    return out;
  }

  /** 한 묶음을 NOTIFY_SEND_CONCURRENCY개 줄로 나눠 보낸다. 우리 쪽 한도에 막힌 전송기 몫을 빼고 실제로 보내 본 작업 수를 돌려준다 */
  async #sendBatch(due: readonly NotificationJob[], now: Date, out: WorkerResult, limited: Set<LimitedTransport>, overBudget: () => boolean): Promise<number> {
    let next = 0;
    let tried = 0;
    const lane = async (): Promise<void> => {
      while (next < due.length && !overBudget()) {
        const job = due[next++]!;
        const transport = limitedTransportOf(job.channel);
        if (transport && limited.has(transport)) {
          await this.#putBack(job, new Date(now.getTime() + NOTIFY_LOCAL_LIMIT_DEFER_MS));
          continue;
        }
        tried += 1;
        out.attempted += 1;
        if ((await this.#run(job, now, out)) === 'local-limited' && transport) limited.add(transport);
      }
    };
    await Promise.all(Array.from({ length: Math.min(NOTIFY_SEND_CONCURRENCY, due.length) }, lane));
    // 바퀴 시간을 다 써 손대지 않은 행은 임대만 푼다(시도 수·다음 시각 그대로). 다음 바퀴가 바로 집는다
    for (const job of due.slice(next)) await this.#putBack(job, job.nextAttemptAt);
    return tried;
  }

  /** 작업 하나를 보낸다. 오류가 나도 같은 바퀴의 다른 작업은 그대로 돈다 */
  async #run(job: NotificationJob, now: Date, out: WorkerResult): Promise<JobOutcome> {
    try {
      return await this.#one(job, now, out);
    } catch (e) {
      // 저장소·조립 오류는 다음 바퀴에 다시 집는다(임대가 끝난 뒤)
      this.d.log?.({ kind: 'notify-worker', error: e instanceof Error ? e.message : String(e), dedupKey: job.dedupKey });
      try {
        await this.#retry(job, now, out, `internal:${e instanceof Error ? e.name : 'unknown'}`);
      } catch (again) {
        // 다시 시도를 적는 것도 실패하면(저장소 장애, 마지막 시도의 문자 대체 넣기 실패) 아무것도 지우지 않는다.
        // 작업은 임대가 끝난 뒤 다음 바퀴에 다시 집히고, 같은 바퀴의 다른 작업은 그대로 돈다
        this.d.log?.({ kind: 'notify-worker', error: again instanceof Error ? again.message : String(again), dedupKey: job.dedupKey });
      }
      return undefined;
    }
  }

  /**
   * 우리 쪽 초당 한도 거절(notify §4.1). 대행사를 부르지 않았으므로 시도 수·상태를 그대로 두고 1초 [가정] 뒤로 미룬다.
   * 대행사가 실제로 준 429·5xx는 여기로 오지 않는다(§10대로 #retry가 시도를 센다)
   */
  async #deferLocal(job: NotificationJob, now: Date): Promise<JobOutcome> {
    await this.#putBack(job, new Date(now.getTime() + NOTIFY_LOCAL_LIMIT_DEFER_MS));
    return 'local-limited';
  }

  /** 시도로 세지 않고 임대만 풀어 nextAttemptAt에 다시 집히게 한다. 쓰기가 실패하면 임대가 끝난 뒤(120초) 다음 바퀴가 다시 집는다 */
  async #putBack(job: NotificationJob, nextAttemptAt: Date): Promise<void> {
    try {
      await this.d.store.saveJob({ ...job, nextAttemptAt, leaseUntil: null });
    } catch (e) {
      this.d.log?.({ kind: 'notify-worker', error: e instanceof Error ? e.message : String(e), dedupKey: job.dedupKey });
    }
  }

  /** 밤 판정에 쓰는 '보내는 그 순간'(notify §7.3). 바퀴는 4초까지 돌아, 20:59:59에 시작한 바퀴의 시각으로 보면 21:00을 넘긴 발송이 낮으로 보인다 */
  #sendingAtMs(roundStartedAt: Date): number {
    return Math.max(roundStartedAt.getTime(), this.d.clock.now());
  }

  async #one(job: NotificationJob, now: Date, out: WorkerResult): Promise<JobOutcome> {
    if (now.getTime() >= job.expiresAt.getTime()) {
      await this.#terminate(job, now, 'EXPIRED', out);
      return;
    }
    if (job.kind === 'WALLET_OPEN_REMINDER' && !(await this.#passesWalletRecheck(job, now, out))) return;
    if (job.kind === 'AD' && !(await this.#passesAdRules(job, now, out))) return;

    if (job.kind === 'DEPOSIT_DUE_SOON' && (await this.#noticeOf(job))?.status !== 'AWAITING_DEPOSIT') {
      // 그사이 입금했거나 취소된 주문이다
      await this.#suppress(job, out, 'deposit_settled');
      return;
    }

    let notice: BookingNoticeView | undefined;
    if (job.kind === 'BOOKING_CONFIRMED') {
      notice = await this.#noticeOf(job);
      if (!notice || !notice.noticeAllowed) {
        await this.#suppress(job, out, 'not_allowed');
        return;
      }
    }

    let subscription: NotificationSubscription | undefined;
    const subKind = subscriptionKindOf(job.kind);
    if (subKind) {
      subscription = await this.d.store.findSubscription(job.accountId, job.targetId, subKind);
      const blocked = await this.#subscriptionBlockOf(job, subscription, now);
      if (blocked) {
        await this.#suppress(job, out, blocked);
        return;
      }
    }
    // 첫 발송 시도: 여기까지 온 알림만 알림함 행을 만든다(가드·억제 거절은 위에서 끝나 행이 남지 않는다).
    // 즉시 알림은 인테이크가 같은 트랜잭션에 이미 넣었고, 같은 논리 키라 이 호출은 아무것도 하지 않는다.
    // 구독 알림은 알림함을 고른 신청에만 만든다
    if (!subscription || subscriptionChannelsOf(subscription).includes('INBOX')) await this.#ensureInbox(job, now);

    if (job.channel === 'EMAIL') return this.#email(job, now, subscription, out, notice);
    if (job.channel === 'WEB_PUSH') {
      await this.#webPush(job, now, out);
      return;
    }
    if (job.channel === 'SMS') return this.#sms(job, now, out, notice, subscription);
    if (job.channel === 'ALIMTALK') return this.#alimtalk(job, now, out, notice);
    await this.#terminate(job, now, 'DEAD', out);
    return undefined;
  }

  /** 월렛 안내는 보내기 직전에 회차·보유자·티켓 상태·키를 다시 본다. 깨졌으면 보내지 않고 EXPIRED로 끝낸다(ADR-0438 결정 7) */
  async #passesWalletRecheck(job: NotificationJob, now: Date, out: WorkerResult): Promise<boolean> {
    if (!this.d.walletReminderGuard) return true;
    const check = await this.d.walletReminderGuard.recheck(job, now);
    if (check.allowed) return true;
    await this.#terminate(job, now, 'EXPIRED', out);
    this.d.signals?.suppressed(`wallet-${check.reason}`);
    return false;
  }

  /** 광고의 밤 시간·수신 동의 검사. 보낼 수 없으면 작업을 지우고 false다 */
  async #passesAdRules(job: NotificationJob, now: Date, out: WorkerResult): Promise<boolean> {
    // 광고는 보내는 순간이 21:00~08:00 KST면 어느 채널로도 보내지 않는다. 다음 낮으로 미루지 않는다(notify §7.3)
    if (!isAdSendAllowed(job.kind, this.#sendingAtMs(now))) {
      await this.#suppress(job, out, 'quiet_ad');
      this.d.log?.({ kind: 'notify-suppressed', reason: 'quiet_ad', dedupKey: job.dedupKey });
      return false;
    }
    // 광고는 보내기 직전에 수신 동의가 살아 있는지 다시 본다(정보통신망법 §50①·②). 조회가 실패하면 던져서 보내지 않고 다음 시도로 미룬다
    const [who] = await this.d.recipients.getMany([job.accountId], false);
    if (who && who.status === 'ACTIVE' && who.adConsent === true) return true;
    await this.#suppress(job, out, 'no_ad_consent');
    return false;
  }

  /** 구독 알림을 지금 보내지 않는 까닭. 보내도 되면 undefined */
  async #subscriptionBlockOf(job: NotificationJob, subscription: NotificationSubscription | undefined, now: Date): Promise<SubscriptionBlock | undefined> {
    // 다섯 번째 취소표 알림은 신청을 끝내면서 보내는 마지막 알림이라 끝난 신청에도 간다
    if (!subscription || (subscription.status !== 'ACTIVE' && subscription.endReason !== 'SENT_MAX')) return 'unsubscribed';
    if (this.d.broadcastGuard && !(await this.d.broadcastGuard.allows(job.dedupKey, now))) return 'event-changed';
    const channels = subscriptionChannelsOf(subscription);
    if (job.channel === 'WEB_PUSH' && !channels.includes('WEB_PUSH')) return 'channel';
    if ((job.channel === 'SMS' || job.channel === 'ALIMTALK') && !channels.includes('PHONE')) return 'channel';
    if ((job.channel === 'WEB_PUSH' || job.channel === 'SMS') && isNightKst(this.#sendingAtMs(now)) && !subscription.nightPush) return 'night';
    return undefined;
  }

  /** 보내지 않기로 한 작업을 결과 원장 없이 지우고 까닭을 센다 */
  async #suppress(job: NotificationJob, out: WorkerResult, reason: Parameters<NotifySignals['suppressed']>[0]): Promise<void> {
    await this.d.store.deleteJob(job.dedupKey);
    out.suppressed += 1;
    this.d.signals?.suppressed(reason);
  }

  /**
   * F-06-1-D4: 예약 안내의 알림함 행을 첫 발송 시도 시각으로 만든다. 재시도에서도 부른다.
   * 이미 행이 있으면 (account_id, logical_key) 유일 제약과 onConflictDoNothing이 중복을 막는다.
   * 실패하면 던져 #run의 catch가 이 시도를 실패로 세고 작업은 다음 바퀴에 다시 집힌다.
   */
  async #ensureInbox(job: NotificationJob, now: Date): Promise<void> {
    if (!this.d.inbox) return;
    const record = notificationInboxRecordForJob(job, uuidv7(this.d.clock), now);
    if (record) await this.d.inbox.insert(record);
  }

  async #email(job: NotificationJob, now: Date, subscription: NotificationSubscription | undefined, out: WorkerResult, notice?: BookingNoticeView): Promise<JobOutcome> {
    if (DIRECT_ADDRESS_KINDS.has(job.kind)) return this.#directAddressEmail(job, now, out);

    const [r] = await this.d.recipients.getMany([job.accountId], true);
    if (!isReachable(r)) {
      await this.#terminate(job, now, 'FAILED', out);
      return;
    }
    if (!r.email) {
      await this.#retry(job, now, out, 'no-email');
      return;
    }

    const content = await this.#emailContentOf(job, r, notice);
    if ('missing' in content) {
      await this.#retry(job, now, out, content.missing);
      return;
    }
    const headers: Record<string, string> = { 'content-type': content.contentType };
    let body = content.body;
    if (isSubscriptionNotice(job.kind as FanNoticeKind) && subscription) {
      Object.assign(headers, this.#optOutHeaders(optOutTokenFor(subscription.id, this.d.optOutKey)));
      // 머리를 읽지 않는 메일 프로그램에서도 끌 수 있게 본문에 알림 신청 관리(SCR-054) 주소를 보인다(notify §7.4)
      body = `${body}\n\n알림을 그만 받으려면 알림 신청 관리에서 지워 주세요.\n${withoutTrailingSlash(this.#publicOrigin())}/my/likes`;
    }
    // 동의 확인 메일에서도 로그인 없이 바로 거부할 수 있게 한다(ADR-0621)
    if (job.kind === 'AD' || job.kind === 'AD_CONSENT_RECONFIRM') Object.assign(headers, this.#optOutHeaders(adOptOutTokenFor(job.accountId, this.d.optOutKey)));

    try {
      const sent = await this.d.mail.send({ to: r.email, subject: content.subject, body, ...(content.html !== undefined ? { html: content.html } : {}), headers, messageKey: job.dedupKey });
      await this.#finish(job, now, 'SENT', sent.providerMessageId ?? null, job.attempts + 1, content.templateVersion);
      this.#observe(job, now);
      out.sent += 1;
      this.d.signals?.cost?.('ses', 'EMAIL');
      if (job.kind === 'BOOKING_CONFIRMED') this.d.signals?.emailSent?.();
    } catch (e) {
      // 우리 쪽 한도 거절은 보내기 실패가 아니다(대행사를 부르지 않았다). 실패 지표·시도 수를 쓰지 않는다
      if (isLocalRateLimited(e)) return this.#deferLocal(job, now);
      this.d.signals?.emailFailed?.();
      await this.#settleSendFailure(job, now, out, mailErrorOf(e));
    }
  }

  /** 병합·탈퇴로 사라진 계정은 identity가 주소를 주지 않는다. 그 일을 할 때 넘겨받아 둔 주소로만 보낸다 */
  async #directAddressEmail(job: NotificationJob, now: Date, out: WorkerResult): Promise<JobOutcome> {
    const email = await this.d.directAddresses?.get(job.dedupKey, now);
    if (!email) {
      await this.#terminate(job, now, 'FAILED', out);
      this.d.log?.({ kind: 'notify-direct-address-missing', dedupKey: job.dedupKey });
      return;
    }
    const msg = messageOf(job.kind as FanNoticeKind, job.vars);
    const headers: Record<string, string> = { 'content-type': 'text/plain; charset=utf-8' };
    try {
      const sent = await this.d.mail.send({ to: email, subject: msg.title, body: msg.body, headers, messageKey: job.dedupKey });
      await this.#finish(job, now, 'SENT', sent.providerMessageId ?? null);
      out.sent += 1;
    } catch (e) {
      if (isLocalRateLimited(e)) return this.#deferLocal(job, now);
      await this.#settleSendFailure(job, now, out, mailErrorOf(e));
    }
  }

  #emailContentOf(job: NotificationJob, r: Recipient, notice: BookingNoticeView | undefined): EmailContent | Promise<EmailContent | { missing: string }> {
    if (job.kind === 'BOOKING_CONFIRMED') return this.#bookingEmailOf(job, r, notice);
    if (isEventChangeKind(job.kind)) return this.#eventChangeEmailOf(job, job.kind);
    return this.#noticeEmailOf(job);
  }

  /** 회차 취소·연기 메일. 장소와 판매자 상호는 보낼 때 읽는다. 회차가 없으면 그 둘 없이 보낸다 */
  async #eventChangeEmailOf(job: NotificationJob, kind: EventChangeKind): Promise<EmailContent> {
    const { eventId } = job.vars;
    const show = typeof eventId === 'string' ? await this.d.catalog?.getBookingNotice(eventId, []) : undefined;
    const rendered = renderEventChange(kind, { vars: job.vars, venueName: show?.venueName ?? '', sellerName: show?.sellerName ?? '', publicOrigin: this.#publicOrigin() });
    return { subject: rendered.subject, body: rendered.text, html: rendered.html, contentType: 'multipart/alternative; charset=utf-8', templateVersion: rendered.version };
  }

  /** 예매 확정 메일의 제목·본문. 예매나 판매자 정보를 읽지 못했으면 다시 시도할 까닭을 돌려준다 */
  async #bookingEmailOf(job: NotificationJob, r: Recipient, notice: BookingNoticeView | undefined): Promise<EmailContent | { missing: string }> {
    if (!notice) return { missing: 'notice-missing' };
    const catalog = await this.d.catalog?.getBookingNotice(notice.eventId, notice.tierIds);
    if (!catalog || !catalog.seller) {
      this.d.signals?.emailFailed?.();
      return { missing: 'seller-missing' };
    }
    const resolved = resolveBookingLocale(r.locale);
    if (resolved.missing) this.d.signals?.templateMissing?.(r.locale);
    const publicOrigin = this.#publicOrigin();
    const rendered = renderBookingConfirmed(resolved.locale, {
      vars: job.vars as Record<string, string | number>,
      seller: catalog.seller,
      customerCenterUrl: `${withoutTrailingSlash(publicOrigin)}/help`,
      publicOrigin,
      refundFees: notice.refundFees ?? [],
    });
    return { subject: rendered.subject, body: rendered.text, html: rendered.html, contentType: 'multipart/alternative; charset=utf-8', templateVersion: rendered.version };
  }

  #noticeEmailOf(job: NotificationJob): EmailContent {
    const kind = job.kind as FanNoticeKind;
    const msg = job.kind === 'AD' ? adMessageOf('EMAIL', job.vars) : messageOf(kind, job.vars);
    // 입장 키 메일은 계정 보안 통지라 링크 대신 확인할 곳을 글로 적고 끝낸다(notify §4.7 '문안'). 푸시는 여는 주소가 따로 있다
    const body = (TICKET_KEY_NOTICE_KINDS as readonly string[]).includes(job.kind)
      ? `${msg.body}.\n\n피켓 앱이나 누리집의 내 티켓에서 확인하세요`
      : (fraudEmailBodyOf(kind, job.vars, this.#publicOrigin()) ?? this.#bodyWithLink(kind, job.vars, msg));
    return { subject: msg.title, body, contentType: 'text/plain; charset=utf-8', templateVersion: job.templateVersion };
  }

  /** 확인하거나 입력할 화면이 있는 주문·결과 알림은 그 주소를 본문 끝에 보인다 */
  #bodyWithLink(kind: FanNoticeKind, vars: NotificationJob['vars'], msg: NoticeMessage): string {
    if (!LINKED_KINDS.has(kind) || !msg.url) return msg.body;
    return [msg.body, `자세히 보기: ${withoutTrailingSlash(this.#publicOrigin())}${msg.url}`, ...(kind === 'MERCH_ORDER_UPDATED' ? merchOrderDisclosures(vars) : [])].join('\n\n');
  }

  #publicOrigin(): string {
    return this.d.publicOrigin ?? 'https://peaket.example';
  }

  /** 메일 프로그램의 '수신 거부' 단추가 로그인 없이 부르는 주소 */
  #optOutHeaders(token: string): Record<string, string> {
    const base = withoutTrailingSlash(this.d.publicApiOrigin ?? 'https://api.peaket.example');
    return { 'list-unsubscribe': `<${base}/v1/subscription-opt-outs/${token}>`, 'list-unsubscribe-post': 'List-Unsubscribe=One-Click' };
  }

  /** 확정 사건을 받은 뒤 보낸 지연을 잰다(5분 [가정] 목표, 99% 경보의 원천) */
  #observe(job: NotificationJob, now: Date): void {
    if (job.kind !== 'BOOKING_CONFIRMED') return;
    const seconds = (now.getTime() - job.createdAt.getTime()) / 1000;
    this.d.signals?.deliveryLatency?.(job.kind, job.channel, seconds);
    if (seconds > 300) this.d.signals?.latencyOverTarget?.(job.kind, job.channel, seconds);
  }

  async #webPush(job: NotificationJob, now: Date, out: WorkerResult): Promise<void> {
    if (!this.d.vapid) {
      await this.#terminate(job, now, 'FAILED', out);
      return;
    }
    // 입장 키 알림은 구독마다 작업 하나다(notify §4.7). 그 작업은 자기 구독에만 보낸다. 나머지 종류는 그 계정의 모든 구독에 보낸다
    const target = webPushTargetOf(job.kind, job.dedupKey);
    const all = await this.d.store.listPushSubscriptions(job.accountId);
    const reachable = job.kind === 'AD' ? all.filter((s) => adPushAllowed(s.service)) : all;
    const subs = target ? reachable.filter((s) => s.endpointHash === target) : reachable;
    if (subs.length === 0) {
      // 그 계정에 웹 푸시 구독이 없으면 보낼 곳이 없다(이메일 몫은 따로 간다). 실패로 세지 않는다.
      // 웹 푸시가 주 채널인 알림은 '웹 푸시를 쓸 수 없음'이라 문자 대체를 먼저 만든다(notify §8). 넣기가 실패하면 작업을 지우지 않고 다음 바퀴에 다시 본다
      await this.#webPushSmsFallback(job);
      await this.d.store.deleteJob(job.dedupKey);
      out.suppressed += 1;
      return;
    }
    const tally = await this.#pushToAll(job, now, subs, this.d.vapid);
    if (tally.delivered) {
      await this.#finish(job, now, 'SENT', null);
      out.sent += 1;
    } else if (tally.throttledMs !== undefined) {
      await this.#retry(job, now, out, 'http-429', tally.throttledMs);
    } else if (tally.retryable) {
      await this.#retryPush(job, now, out, tally.retryable);
    } else {
      await this.#terminate(job, now, tally.rejected ? 'DEAD' : 'FAILED', out);
    }
  }

  /** 구독마다 차례로 보낸다. 끝난 구독(404·410·403)은 지우고, 한 구독의 실패가 다른 구독을 막지 않는다 */
  async #pushToAll(job: NotificationJob, now: Date, subs: readonly PushSubscriptionRecord[], vapid: VapidConfig): Promise<PushTally> {
    const topic = pushTopic(this.d.topicKey ?? this.d.optOutKey, job.kind, job.targetId);
    const plaintext = this.#pushPayloadOf(job, topic);
    const { ttl, urgency } = pushTtlUrgency(job.kind, typeof job.vars.validUntilMs === 'number' ? { validForMs: job.vars.validUntilMs - now.getTime() } : {});
    const tally: PushTally = { delivered: false, rejected: false, throttledMs: undefined, retryable: null };
    for (const sub of subs) {
      const authorization = vapidAuthorization(vapid, new URL(sub.endpoint).origin, now.getTime());
      try {
        const r = await this.d.push.send({
          endpoint: sub.endpoint,
          headers: { ttl, urgency, topic, authorization, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream' },
          body: encryptWebPush(plaintext, sub.p256dh, sub.auth),
          subscriptionKey: sub.endpointHash,
          service: sub.service,
        });
        if (r.status >= 200 && r.status < 300) tally.delivered = true;
        else if (r.status === 404 || r.status === 410 || r.status === 403) await this.d.store.deletePushSubscriptionById(sub.id);
        else if (r.status === 429) tally.throttledMs = Math.max(tally.throttledMs ?? 0, r.retryAfterMs ?? 0);
        else if (r.status >= 500) tally.retryable = `http-${r.status}`;
        else {
          // 400·413과 따라가지 않는 3xx는 다시 보내도 같다. 우리 머리·본문이 틀린 결함이라 로그로 드러낸다(notify §10)
          tally.rejected = true;
          this.d.log?.({ level: 'error', kind: 'notify-push-rejected', service: sub.service, status: r.status, noticeKind: job.kind });
        }
      } catch (e) {
        tally.retryable = errorMessageOf(e);
      }
    }
    return tally;
  }

  #pushPayloadOf(job: NotificationJob, topic: string): string {
    const msg = job.kind === 'AD' ? adMessageOf('WEB_PUSH', job.vars) : messageOf(job.kind as FanNoticeKind, job.vars);
    return JSON.stringify({
      v: 1,
      kind: job.kind,
      title: msg.title,
      body: msg.body,
      ...(msg.url ? { url: msg.url } : {}),
      tag: topic,
      ...(job.kind === 'AD' ? { optOut: `/v1/subscription-opt-outs/${adOptOutTokenFor(job.accountId, this.d.optOutKey)}` } : {}),
    });
  }

  async #sms(job: NotificationJob, now: Date, out: WorkerResult, notice?: BookingNoticeView, subscription?: NotificationSubscription): Promise<JobOutcome> {
    const subscriptionPhone = subscription !== undefined && isSubscriptionNotice(job.kind as FanNoticeKind) && subscriptionChannelsOf(subscription).includes('PHONE');
    if (!(isSmsJobAllowed(job.kind, job.dedupKey) || subscriptionPhone) || !this.d.sms) {
      await this.#terminate(job, now, 'FAILED', out);
      return;
    }
    // 예산이 바닥나면 SMS 대체만 멈춘다. 이메일·웹 푸시는 그대로 간다(notify §4.10.4)
    const stopsOnBudget = subscriptionPhone || isAlimtalkSmsFallbackJob(job.dedupKey);
    if (stopsOnBudget && this.d.signals?.budgetExhausted?.()) {
      await this.#skipText(job, out, 'budget');
      return;
    }
    const phone = await this.#phoneOrEnd(job, now, out, notice);
    if (phone === undefined) return;
    const body = isFraudSmsJob(job.kind, job.dedupKey) ? fraudSmsBodyOf(job.kind as FanNoticeKind, job.vars) : textMessageOf(job);
    if (body.length > SMS_MAX_CHARS) {
      await this.#terminate(job, now, 'FAILED', out);
      this.d.log?.({ kind: 'notify-sms-too-long', dedupKey: job.dedupKey, length: body.length });
      return;
    }
    try {
      const sent = await this.d.sms.send({ to: phone, body, messageKey: job.dedupKey });
      const actual = sent.channel ?? 'SMS';
      // 웹 푸시 대체 문자(N-T19)의 기존 원장·API 계약은 SMS다. 예매 확정·알림톡 대체는 실제 LMS를 그대로 적어 예산을 45원으로 센다
      const ledgerChannel = actual === 'LMS' && isSmsFallbackJob(job.dedupKey) ? 'SMS' : actual;
      await this.#finish(job, now, 'SENT', sent.providerMessageId ?? null, job.attempts + 1, job.templateVersion, ledgerChannel);
      this.#observe(job, now);
      out.sent += 1;
      this.d.signals?.cost?.('solapi', actual);
    } catch (e) {
      if (isLocalRateLimited(e)) return this.#deferLocal(job, now);
      const err = smsErrorOf(e);
      if (err.providerReject) this.d.signals?.solapiReject?.(err.providerReject);
      await this.#settleSendFailure(job, now, out, err);
    }
  }

  /**
   * 알림톡(notify §4.8·§4.10.2·§4.19). 같은 요청에서 `disableSms=false`로 문자 대체를 맡긴다.
   * 대행사가 한 요청에서 대체하지 못하는 영구 실패면 같은 주문에 문자 작업 하나를 더 만든다(둘 다 보내지 않는다).
   */
  async #alimtalk(job: NotificationJob, now: Date, out: WorkerResult, notice?: BookingNoticeView): Promise<JobOutcome> {
    if (!this.d.sms) {
      await this.#terminate(job, now, 'FAILED', out);
      return;
    }
    if (this.d.sms.unavailable) {
      await this.#skipText(job, out, 'no_provider');
      return;
    }
    const orderNotice = ORDER_ALIMTALK_KINDS.has(job.kind);
    const phone = await this.#phoneOrEnd(job, now, out, notice);
    if (phone === undefined) return;
    const body = textMessageOf(job);
    const allowSmsFallback = !this.d.signals?.budgetExhausted?.();
    try {
      const sent = await this.d.sms.send({
        to: phone,
        body,
        messageKey: job.dedupKey,
        kind: job.kind,
        ...(orderNotice
          ? { templateVariables: orderTemplateVariables(job.vars), locale: 'ko' as const }
          : {}),
        ...(job.templateVersion ? { templateVersion: job.templateVersion } : {}),
        queuedAtMs: job.createdAt.getTime(),
        allowSmsFallback,
      });
      const actual = sent.channel ?? 'ALIMTALK';
      await this.#finish(job, now, 'SENT', sent.providerMessageId ?? null, job.attempts + 1, sent.templateVersion ?? job.templateVersion, actual);
      this.#observe(job, now);
      out.sent += 1;
      this.d.signals?.cost?.('solapi', actual);
      if (actual === 'ALIMTALK') {
        this.d.signals?.alimtalkResponse?.('accepted');
      } else {
        this.d.signals?.alimtalkResponse?.('fallback');
        this.d.signals?.smsFallback?.();
      }
    } catch (e) {
      // 우리 쪽 한도 거절은 대행사 응답이 아니다. 알림톡 응답 지표·시도 수를 쓰지 않는다
      if (isLocalRateLimited(e)) return this.#deferLocal(job, now);
      const err = smsErrorOf(e);
      if (err.reason === 'template-missing') this.d.signals?.templateFallback?.('no_active');
      if (err.providerReject) this.d.signals?.solapiReject?.(err.providerReject);
      this.d.signals?.alimtalkResponse?.(alimtalkFailureResponseOf(err.kind, job.kind as FanNoticeKind));
      // 대행사가 같은 요청에서 대체하지 못한 경우에만 같은 주문의 문자 작업을 하나 더 만든다(둘 다 보내지 않는다)
      if (err.kind === 'PERMANENT' && orderNotice && allowSmsFallback) await this.#enqueueAlimtalkSmsFallback(job, now);
      await this.#settleSendFailure(job, now, out, err);
    }
  }

  /** 문자·알림톡을 받을 번호. 보낼 번호가 없으면 여기서 작업을 끝내고 undefined다(주문 알림은 건너뜀, 그 밖은 FAILED) */
  async #phoneOrEnd(job: NotificationJob, now: Date, out: WorkerResult, notice: BookingNoticeView | undefined): Promise<string | undefined> {
    if (ORDER_ALIMTALK_KINDS.has(job.kind)) {
      const buyer = await this.#buyerPhone(job, notice);
      if ('phone' in buyer) return buyer.phone;
      await this.#skipText(job, out, buyer.skip);
      return undefined;
    }
    const phone = await this.#identityPhone(job);
    if (phone) return phone;
    await this.#terminate(job, now, 'FAILED', out);
    return undefined;
  }

  /** 메일·문자·알림톡 보내기 실패를 갈래대로 끝내거나 다시 잡는다(notify §10) */
  async #settleSendFailure(job: NotificationJob, now: Date, out: WorkerResult, err: MailTransportError | SmsTransportError): Promise<void> {
    if (err.kind === 'PERMANENT') await this.#terminate(job, now, 'DEAD', out);
    else if (err.kind === 'UNKNOWN') await this.#retryUnknown(job, now, out, err.message);
    else await this.#retry(job, now, out, err.message, err.retryAfterMs);
  }

  /** 주문의 알림 내용. 읽는 길이 없는 것은 설정 오류라, 보내지 않아도 되는 주문으로 보지 않고 던져서 다음 바퀴에 다시 한다 */
  async #noticeOf(job: NotificationJob): Promise<BookingNoticeView | undefined> {
    if (!this.d.noticeReader) throw new Error('booking-notice-reader-missing');
    return this.d.noticeReader.get(job.targetId);
  }

  /** 주문의 예매자 번호(notify §4.8·§4.19). 이 조회가 실패하면 그 작업만 다음 바퀴에 다시 집는다 */
  async #buyerPhone(job: NotificationJob, notice?: BookingNoticeView): Promise<{ phone: string } | { skip: 'no_phone' | 'foreign' }> {
    const reader = this.d.noticeReader;
    const raw = reader?.getPhone ? await reader.getPhone(job.targetId) : (notice ?? (await reader?.get(job.targetId)))?.phoneE164;
    if (!raw) return { skip: 'no_phone' };
    if (!domesticPhoneOf(raw)) return { skip: 'foreign' };
    return { phone: raw };
  }

  async #identityPhone(job: NotificationJob): Promise<string | null> {
    const [r] = await this.d.recipients.getMany([job.accountId], false, true);
    if (!isReachable(r) || !r.phone) return null;
    return r.phone;
  }

  async #skipText(job: NotificationJob, out: WorkerResult, reason: TextSkipReason): Promise<void> {
    await this.d.store.deleteJob(job.dedupKey);
    out.suppressed += 1;
    this.d.signals?.textSkipped?.(reason);
    this.d.log?.({ kind: 'notify-text-skipped', reason, dedupKey: job.dedupKey });
  }

  async #enqueueAlimtalkSmsFallback(job: NotificationJob, now: Date): Promise<void> {
    const dedupKey = alimtalkSmsFallbackDedupKey(job.dedupKey);
    const fallback: NotificationJob = {
      ...job,
      dedupKey,
      channel: 'SMS',
      requestedChannel: 'SMS',
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: now,
      leaseUntil: null,
      createdAt: now,
    };
    const r = await this.d.store.enqueue(fallback, now);
    if (r.created) this.d.log?.({ kind: 'notify-alimtalk-sms-fallback-job', dedupKey, from: job.dedupKey });
  }

  /**
   * 웹 푸시가 주 채널인 거래·안전 알림(WEB_PUSH_PRIMARY_KINDS)의 문자 대체 작업(notify §8, 계획 F-06-1 §12.5).
   * 원래 웹 푸시 작업의 vars를 그대로 넘긴다. 문자 작업은 kind 없이 전송기에 넘겨 문자(SMS·LMS)로 나간다(#sms).
   * 다른 채널·다른 종류·조립이 없으면 아무것도 하지 않는다. 넣기 실패는 던진다(부르는 쪽이 결과를 남기지 않게)
   */
  async #webPushSmsFallback(job: NotificationJob): Promise<void> {
    if (job.channel !== 'WEB_PUSH' || !this.d.smsFallback || !WEB_PUSH_PRIMARY_KINDS.has(job.kind as FanNoticeKind)) return;
    const r = await this.d.smsFallback.smsFallback({ kind: job.kind, targetId: job.targetId, accountId: job.accountId, vars: job.vars });
    if (r === 'created') this.d.log?.({ kind: 'notify-web-push-sms-fallback-job', dedupKey: smsFallbackDedupKey(job), from: job.dedupKey });
  }

  async #retry(job: NotificationJob, now: Date, out: WorkerResult, reason: string, retryAfterMs?: number): Promise<void> {
    const attempt = job.attempts + 1;
    if (attempt >= NOTIFY_MAX_ATTEMPTS) {
      await this.#terminate(job, now, 'DEAD', out);
      return;
    }
    await this.#reschedule(job, now, out, attempt, Math.max(notificationRetryDelayMs(attempt), retryAfterMs ?? 0), reason);
  }

  /** 웹 푸시 5xx·시간 초과: 1초·4초·15초 뒤 세 번까지(notify §10) */
  async #retryPush(job: NotificationJob, now: Date, out: WorkerResult, reason: string): Promise<void> {
    // 차례 임박은 한 번만 시도한다. 늦게 닿은 '곧 차례'는 없느니만 못하다(notify §4.18, N-T39 ②)
    if (job.kind === 'QUEUE_TURN_SOON') {
      await this.#terminate(job, now, 'EXPIRED', out);
      return;
    }
    const attempt = job.attempts + 1;
    if (attempt >= PUSH_MAX_ATTEMPTS) {
      await this.#terminate(job, now, 'DEAD', out);
      return;
    }
    await this.#reschedule(job, now, out, attempt, pushRetryDelayMs(attempt), reason);
  }

  /**
   * 대행사가 받았는지 모르는 이메일·문자. 돈·보안·법정 통지만 한 번 더 보내고 나머지는 FAILED로 끝낸다(notify §10, d5 §9.1.1).
   * 두 번째부터는 같은 통지가 여러 통 갈 수 있으므로 남은 시도를 한 번으로 줄여 적는다. 그 시도도 실패하면 DEAD라 사람이 본다
   */
  async #retryUnknown(job: NotificationJob, now: Date, out: WorkerResult, reason: string): Promise<void> {
    if (!needsDubiousRetry(job.kind as FanNoticeKind)) {
      await this.#terminate(job, now, 'FAILED', out);
      return;
    }
    if (job.attempts + 1 >= NOTIFY_MAX_ATTEMPTS) {
      await this.#terminate(job, now, 'DEAD', out);
      return;
    }
    await this.#reschedule(job, now, out, NOTIFY_MAX_ATTEMPTS - 1, notificationRetryDelayMs(job.attempts + 1), `unknown:${reason}`);
  }

  async #reschedule(job: NotificationJob, now: Date, out: WorkerResult, attempt: number, delay: number, reason: string): Promise<void> {
    const next = new Date(now.getTime() + delay);
    if (next.getTime() >= job.expiresAt.getTime()) {
      await this.#terminate(job, now, 'EXPIRED', out);
      return;
    }
    await this.d.store.saveJob({ ...job, status: 'RETRYING', attempts: attempt, nextAttemptAt: next, leaseUntil: null });
    out.retrying += 1;
    this.d.log?.({ kind: 'notify-retry', dedupKey: job.dedupKey, attempt, reason });
  }

  /** 더 보내지 않고 끝낸다. 원장에 적은 뒤에 센다 */
  async #terminate(job: NotificationJob, now: Date, status: keyof typeof RESULT_COUNTER, out: WorkerResult): Promise<void> {
    await this.#finish(job, now, status, null);
    out[RESULT_COUNTER[status]] += 1;
    if (status === 'DEAD') this.d.signals?.dead?.(job.kind);
  }

  async #finish(
    job: NotificationJob,
    now: Date,
    status: 'SENT' | 'FAILED' | 'DEAD' | 'EXPIRED',
    providerMessageId: string | null,
    attempts = job.attempts + 1,
    templateVersion?: string,
    actualChannel?: NotificationDeliveryChannel,
  ): Promise<void> {
    // 웹 푸시가 실패로 끝나면(FAILED·DEAD·EXPIRED) 결과를 적기 전에 문자 대체를 만든다. 넣기가 실패하면 여기서 던져 결과를 남기지 않으므로
    // 작업이 남아 다음 바퀴에 다시 집히고, 결과 기록이 실패해 같은 작업이 다시 돌아도 중복 키가 둘째 대체를 막는다
    if (status !== 'SENT') await this.#webPushSmsFallback(job);
    // 위 밤 검사가 뚫린 광고를 세는 안전망이다. 1건이라도 있으면 법 위반이다(notify §11, 정보통신망법 §50③)
    if (status === 'SENT' && !isAdSendAllowed(job.kind, this.#sendingAtMs(now))) this.d.signals?.adSentQuietHours?.();
    const deliveryId = uuidv7(this.d.clock);
    const delivery: NotificationDeliveryRecord = {
      dedupKey: job.dedupKey,
      deliveryId,
      sentAt: now,
      kind: job.kind,
      targetId: job.targetId,
      accountId: job.accountId,
      channel: actualChannel ?? job.channel,
      requestedChannel: job.requestedChannel ?? job.channel,
      ...(job.resendOf ? { resendOf: job.resendOf } : {}),
      resendNo: job.resendNo ?? 0,
      status,
      providerMessageId,
      ...(templateVersion !== undefined ? { templateVersion } : {}),
      createdAt: job.createdAt,
    };
    // 예매 확정 이메일이 끝내 닿지 않았을 때만 CS 건을 연다(notify §4.10.1, §4.12.8). 알림톡만 DEAD면 이메일은 그대로 갔으므로 열지 않는다.
    // 다시 보내기 배송이면 원래 배송 ID로 모아 같은 건에 쌓는다(ADR-0389). 원장·작업 삭제·대기열 행은 한 트랜잭션으로 쓴다.
    // CS 건은 다음 바퀴에 연다(ops가 느려도 발송 작업을 붙잡지 않는다).
    const caseDeliveryId = job.resendOf ?? deliveryId;
    const csCase: NotifyCsCaseJob | undefined =
      (status === 'DEAD' || status === 'EXPIRED') && job.kind === 'BOOKING_CONFIRMED' && delivery.channel === 'EMAIL' && this.d.csCases
        ? {
            eventKey: notifyCsCaseEventKey(caseDeliveryId),
            deliveryId: caseDeliveryId,
            reason: status,
            provider: null,
            resultCode: null,
            occurredAt: now,
            status: 'PENDING',
            attempts: 0,
            nextAttemptAt: now,
            leaseUntil: null,
            lastError: null,
            createdAt: now,
            updatedAt: now,
            completedAt: null,
          }
        : undefined;
    await this.d.store.finishJob({ job, delivery, ...(csCase ? { csCase } : {}) });
    if (DIRECT_ADDRESS_KINDS.has(job.kind)) await this.d.directAddresses?.delete(job.dedupKey);
    if (status === 'DEAD') this.d.log?.({ kind: 'notify-dead', dedupKey: job.dedupKey, channel: job.channel, attempts });
  }

  /**
   * 대기열에서 due 행 하나를 120초 임대로 집어 연다. 한 바퀴에 하나만 보내 발송 작업을 오래 붙잡지 않는다.
   * 성공은 DONE, 503·시간 초과는 RETRYING(30초→1분→5분→30분→2시간→6시간→12시간), 8번째 실패와 4xx·accepted:false는 DEAD다.
   * 표·로그에는 배송 ID·까닭·오류 분류이고 주소·전화번호·본문·주문 ID는 없다.
   */
  async #flushCsCases(nowMs: number): Promise<void> {
    if (!this.d.csCases) return;
    const now = new Date(nowMs);
    const [job] = await this.d.store.leaseDueCsCases(now, 1, NOTIFY_LEASE_MS);
    if (!job) return;
    const attempt = job.attempts + 1;
    try {
      await this.d.csCases.open({ deliveryId: job.deliveryId, reason: job.reason, provider: job.provider, resultCode: job.resultCode, occurredAt: job.occurredAt });
      await this.d.store.saveCsCase({ ...job, status: 'DONE', attempts: attempt, leaseUntil: null, lastError: null, updatedAt: now, completedAt: now });
      this.#csCaseUnavailableUntilMs = 0;
    } catch (e) {
      // 4xx·accepted:false는 다시 보내도 같다(NotifyCsCaseUnavailable.retryable=false). 8번째 실패도 DEAD로 끝낸다
      const retryable = !(e instanceof NotifyCsCaseUnavailable) || e.retryable;
      const error = csCaseErrorClassOf(e);
      if (!retryable || attempt >= CS_CASE_MAX_ATTEMPTS) {
        await this.d.store.saveCsCase({ ...job, status: 'DEAD', attempts: attempt, leaseUntil: null, lastError: error, updatedAt: now, completedAt: now });
        this.#csCaseUnavailableUntilMs = 0;
        // DEAD 1건이면 SEV3(notify §11 'CS 건 열기가 밀리지 않는다'). 다시 보내도 같은 거절이면 rejected, 8번째 실패면 max_attempts
        this.d.signals?.csCaseDead?.(retryable ? 'max_attempts' : 'rejected');
        this.d.log?.({ level: 'error', kind: 'notify-cs-case-dead', deliveryId: job.deliveryId, reason: job.reason, attempts: attempt, error });
        return;
      }
      const next = new Date(nowMs + csCaseRetryDelayMs(attempt));
      await this.d.store.saveCsCase({ ...job, status: 'RETRYING', attempts: attempt, nextAttemptAt: next, leaseUntil: null, lastError: error, updatedAt: now });
      this.#csCaseUnavailableUntilMs = nowMs + 30_000;
      this.d.log?.({ kind: 'notify-cs-case-retry', deliveryId: job.deliveryId, reason: job.reason, attempt, nextAt: next.toISOString(), error });
    }
  }
}

/** CS 건 열기 오류를 표·로그에 남길 분류로 줄인다. 메시지·응답 본문·주소·전화번호는 쓰지 않는다 */
function csCaseErrorClassOf(e: unknown): string {
  if (e instanceof NotifyCsCaseUnavailable) return e.status === undefined ? 'unavailable' : `http-${e.status}`;
  const raw = e instanceof Error ? e.name : 'unknown';
  return /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(raw) ? raw : 'unknown';
}

const bookingCountOf = (jobs: readonly NotificationJob[]): number => jobs.filter((j) => j.kind === 'BOOKING_CONFIRMED').length;

/** 문자 대행 오류의 `kind`를 읽는다. `kind`가 없는 오류는 다시 보낼 수 있는 실패로 본다 */
function smsFailureKind(e: unknown): SmsFailureKind {
  const kind = e !== null && typeof e === 'object' && 'kind' in e ? (e as { kind?: unknown }).kind : undefined;
  return kind === 'RETRYABLE' || kind === 'PERMANENT' || kind === 'UNKNOWN' ? kind : 'RETRYABLE';
}

/** 워커 조립이 빠졌을 때의 한국어 오류(시작 확인) */
export const missingWorkerDeps = (): never => {
  throw new FanNotifyProblem('INVALID', '알림 발송 워커가 조립되지 않았습니다');
};
