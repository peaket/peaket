// notify 모듈 조립. 웹훅 관리·발송기와 BAT-455 팬 알림(신청·푸시 구독·원장·워커)을 싣는다.
// 주기 실행은 main의 WebhookWorker·FanNotificationWorker가 맡는다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, type Database, CLOCK, IdempotencyStore, INTERNAL_TOKEN, createExternalHttpClient, isProductionLikeEnv, systemClock } from '@peaket/platform';
import { AlimtalkTemplates } from './application/alimtalk-templates.js';
import { templateLedgerFromEnv } from './adapters/http-template-ledger.js';
import { dnsLookup } from './adapters/dns-lookup.js';
import { localWebhookReceiverFromEnv } from './adapters/local-webhook-receiver.js';
import { Webhooks } from './application/webhooks.js';
import { WebhookDispatcher } from './application/dispatcher.js';
import { WEBHOOK_STORE, WEBHOOK_TRANSPORT, type WebhookStore, type WebhookTransport } from './domain/ports.js';
import { DrizzleWebhookStore } from './adapters/db/drizzle-webhook-store.js';
import { MemoryWebhookStore } from './adapters/memory-webhook-store.js';
import { PartnerWebhookController } from './inbound/partner-webhook.controller.js';
import { InternalWebhookEventController } from './inbound/internal-webhook-event.controller.js';
import { HttpsWebhookTransport } from './adapters/https-transport.js';
import { FakeNotificationTransport, NotificationSender, type NotificationTransport } from './application/notification-sender.js';
import { InternalNotifyController } from './inbound/internal-notify.controller.js';
import { type SecurityLog, FanSubscriptions, PushSubscriptions, SubscriptionOptOuts, unavailableAdConsents } from './application/fan-notify.js';
import { FraudAppealNotices } from './application/fraud-appeal-notices.js';
import { AppealNotices } from './application/appeal-notices.js';
import type { FraudNoticeStore } from './domain/fraud-notice-ports.js';
import { DrizzleFraudNoticeStore } from './adapters/db/drizzle-fraud-notice-store.js';
import { MemoryFraudNoticeStore } from './adapters/memory-fraud-notice-store.js';
import { NotificationIntake } from './application/notification-intake.js';
import { FanNotificationWorker } from './application/fan-notification-worker.js';
import { FanNotifyController } from './inbound/fan-notify.controller.js';
import { FanNotificationInboxController } from './inbound/fan-notification-inbox.controller.js';
import { InternalNotifyIdentityController } from './inbound/internal-notify-identity.controller.js';
import { InternalNotifyTicketController } from './inbound/internal-notify-ticket.controller.js';
import { InternalNotifyVerificationAppealController } from './inbound/internal-notify-verification-appeal.controller.js';
import { InternalNotifyTransferController } from './inbound/internal-notify-transfer.controller.js';
import { MemoryFanNotifyStore } from './adapters/memory-fan-notify-store.js';
import { DrizzleFanNotifyStore } from './adapters/db/drizzle-fan-notify-store.js';
import { MemoryNotificationInboxStore } from './adapters/memory-notification-inbox-store.js';
import { DrizzleNotificationInboxStore } from './adapters/db/drizzle-notification-inbox-store.js';
import { MemoryNotificationIntakeWriter } from './adapters/memory-notification-intake-writer.js';
import { DrizzleNotificationIntakeWriter } from './adapters/db/drizzle-notification-intake-writer.js';
import { NotificationInbox } from './application/notification-inbox.js';
import { MemoryNotificationEventDirectory } from './adapters/memory-event-directory.js';
import { DrizzleNotificationEventDirectory } from './adapters/db/drizzle-event-directory.js';
import { FakeMailTransport, FakePushTransport, FakeSmsTransport, unavailableMail, unavailablePush, unavailableSms } from './adapters/fake-transports.js';
import { pushTransportFromEnv } from './adapters/file-push-transport.js';
import { DrizzleDirectAddresses } from './adapters/db/drizzle-direct-addresses.js';
import { GrpcOrderTransfers } from './adapters/grpc-order-transfers.js';
import { MemoryDirectAddresses } from './adapters/memory-direct-addresses.js';
import { HttpsPushTransport } from './adapters/https-push-transport.js';
import { GrpcAdConsentDirectory, GrpcRecipientDirectory, unavailableRecipients } from './adapters/grpc-recipient-directory.js';
import { assertTestAllowlistForRealProviders, fraudSmsFromEnv, mailProviderConfigFromEnv, mailTransportFromEnv, optOutKeyFromEnv, publicApiOriginFromEnv, publicOriginFromEnv, smsProviderConfigFromEnv, smsTransportFromEnv, subscriptionSmsFromEnv, solapiTemplateRejectCodesFromEnv, solapiTemplateTransportFromEnv, topicKeyFromEnv, vapidFromEnv } from './adapters/config.js';
import { NotifyWorkerMetrics, ProviderEvents, ProviderEventsMetrics, type ProviderEventsWiring } from './application/provider-events.js';
import { ProviderEventsController } from './inbound/provider-events.controller.js';
import { NotifyWebhookController } from './inbound/notify-webhook.controller.js';
import { InternalNotifyResendController } from './inbound/internal-notify-resend.controller.js';
import { InternalNotifyDeliveriesController } from './inbound/internal-notify-deliveries.controller.js';
import { NotificationResends } from './application/notification-resends.js';
import { NotificationDeliveries } from './application/notification-deliveries.js';
import { NotificationTemplateSubmissions } from './application/template-submissions.js';
import { WalletOpenReminderProducer } from './application/wallet-open-reminder.js';
import { BroadcastPlanner } from './application/broadcast-planner.js';
import { BroadcastJobGuard, BroadcastLoop, BroadcastSender } from './application/broadcast-sender.js';
import { DrizzleBroadcastEvents, DrizzleBroadcastStore } from './adapters/db/drizzle-broadcast-store.js';
import { MemoryBroadcastEvents, MemoryBroadcastStore } from './adapters/memory-broadcast-store.js';
import type { BroadcastEvents, BroadcastStore } from './domain/broadcast-ports.js';
import { WalletReminderGuard } from './application/wallet-reminder-guard.js';
import { PartnerNotices } from './application/partner-notices.js';
import { PartnerNotificationWorker } from './application/partner-notification-worker.js';
import { MemoryPartnerNoticeStore } from './adapters/memory-partner-notice-store.js';
import { DrizzlePartnerNoticeStore } from './adapters/db/drizzle-partner-notice-store.js';
import { InternalNotifyPartnerController } from './inbound/internal-notify-partner.controller.js';
import type { PartnerNoticeStore } from './domain/partner-notice.js';
import { PartnerUrgentNotices } from './application/partner-urgent-notices.js';
import { MemoryPartnerUrgentNoticeStore } from './adapters/memory-partner-urgent-notice-store.js';
import { DrizzlePartnerUrgentNoticeStore } from './adapters/db/drizzle-partner-urgent-notice-store.js';
import { InternalNotifyUrgentNoticeController } from './inbound/internal-notify-urgent-notice.controller.js';
import { PartnerInbox } from './application/partner-inbox.js';
import { MemoryPartnerInboxStore } from './adapters/memory-partner-inbox-store.js';
import { DrizzlePartnerInboxStore } from './adapters/db/drizzle-partner-inbox-store.js';
import { PartnerInboxSources } from './application/partner-inbox-sources.js';
import { WebhookSources } from './application/webhook-sources.js';
import { MemoryPartnerInboxSubjects } from './adapters/memory-partner-inbox-subjects.js';
import { DrizzlePartnerInboxSubjects, DrizzlePartnerInboxWriter } from './adapters/db/drizzle-partner-inbox-sources.js';
import { SettlementNoticeHandler } from './inbound/settlement-notice.handler.js';
import { InternalNotifyEventCancellationController } from './inbound/internal-notify-event-cancellation.controller.js';
import { PartnerNotificationController } from './inbound/partner-notification.controller.js';
import type { PartnerInboxSignals, PartnerInboxStore, PartnerInboxSubjects } from './domain/partner-inbox.js';
import { GrpcWalletReminderSource, emptyWalletReminderSource } from './adapters/grpc-wallet-reminder-source.js';
import type { SolapiTemplateTransport } from './domain/template-submission.js';
import type { BookingNoticeReader, DirectAddresses, FanNotifyStore, MailTransport, NoticeCatalogView, NotifyCsCaseSink, NotificationEventDirectory, NotifyHeldEvents, NotifySignals, OrderTransferReader, PushLookup, PushTransport, AdConsentDirectory, RecipientDirectory, SmsTransport, VapidConfig } from './domain/fan-notify-ports.js';
import type { WalletReminderSource } from './domain/wallet-reminder.js';
import type { NotificationInboxReader, NotificationInboxStore, NotificationInboxWriter, NotificationIntakeWriter } from './domain/notification-inbox-ports.js';
import { MemoryCatalogRepository } from '../catalog/index.js';

export const NOTIFY_PARTNER_DATABASE = Symbol.for('peaket.notify.partner-database');
export const NOTIFY_APP_STORE = Symbol.for('peaket.notify.app-store');
export const FAN_NOTIFY_STORE = Symbol.for('peaket.notify.fan-store');
export const FAN_NOTIFY_SENDER_STORE = Symbol.for('peaket.notify.fan-sender-store');
export const FAN_NOTIFY_EVENTS = Symbol.for('peaket.notify.fan-events');
export const FAN_NOTIFY_MAIL = Symbol.for('peaket.notify.mail');
export const FAN_NOTIFY_SMS = Symbol.for('peaket.notify.sms');
export const FAN_NOTIFY_PUSH = Symbol.for('peaket.notify.push');
export const FAN_NOTIFY_RECIPIENTS = Symbol.for('peaket.notify.recipients');
export const FAN_NOTIFY_OPTOUT_KEY = Symbol.for('peaket.notify.optout-key');
export const FAN_NOTIFY_VAPID = Symbol.for('peaket.notify.vapid');
export const FAN_NOTIFY_LOOKUP = Symbol.for('peaket.notify.lookup');
export const NOTIFICATION_INBOX_STORE = Symbol.for('peaket.notify.inbox-store');
export const NOTIFICATION_INTAKE_WRITER = Symbol.for('peaket.notify.intake-writer');
export const WALLET_REMINDER_SOURCE = Symbol.for('peaket.notify.wallet-reminder-source');
export const BROADCAST_STORE = Symbol.for('peaket.notify.broadcast-store');
export const BROADCAST_EVENTS = Symbol.for('peaket.notify.broadcast-events');
export const PARTNER_NOTICE_STORE = Symbol.for('peaket.notify.partner-notice-store');
export const PARTNER_INBOX_STORE = Symbol.for('peaket.notify.partner-inbox-store');
const PARTNER_INBOX_SUBJECTS = Symbol.for('peaket.notify.partner-inbox-subjects');

/** 보안 사건은 다른 알림 줄과 같이 표준 출력의 JSON 한 줄이다 */
const securityLog: SecurityLog = (line) => console.log(JSON.stringify({ level: 'warn', ...line }));

export interface FanNotifyWiring {
  store?: FanNotifyStore;
  events?: NotificationEventDirectory;
  mail?: MailTransport;
  push?: PushTransport;
  sms?: SmsTransport;
  recipients?: RecipientDirectory;
  directAddresses?: DirectAddresses;
  /** 회차 취소·연기를 양도받은 사람에게도 알리려고 읽는 ticket-svc 조회 */
  orderTransfers?: OrderTransferReader;
  lookup?: PushLookup;
  optOutKey?: string;
  vapid?: VapidConfig;
  publicOrigin?: string;
  publicApiOrigin?: string;
  /** 광고 수신 거부를 identity 동의에 반영하는 길 */
  adConsents?: AdConsentDirectory;
  topicKey?: string;
  providerEvents?: ProviderEventsWiring;
  /** F-06-8 purchase-svc notice-view */
  bookingNotice?: BookingNoticeReader;
  /** F-06-8 catalog 판매자·등급 이름 */
  bookingCatalog?: NoticeCatalogView;
  /** F-06-8 반복 실패 보류 표 */
  heldEvents?: NotifyHeldEvents;
  /** F-06-8 지표 5종과 워커 억제 사유 */
  notifySignals?: NotifySignals;
  /** F-06-10 알림함 저장소(메모리 시험·local). 운영은 core_app 연결로 읽기·읽음 저장소를 만든다 */
  inboxStore?: NotificationInboxStore;
  /** F-06-9 반송·스팸 신고의 CS 건. 없으면 로그만 남긴다(ops-svc 연결은 후속) */
  csCases?: NotifyCsCaseSink;
  /** F-06-9 다시 보내기 감사 로그. 없으면 표준 로그로 남긴다 */
  resendAudit?: (line: Record<string, unknown>) => void;
  /** cs_lead 한 명의 분당 다시 보내기 한도 [가정] */
  resendRatePerMinute?: number;
  /** F-06-11 알림 템플릿 제공자(시험·local). 없으면 PEAKET_SOLAPI_* 설정으로 만든다 */
  templateTransport?: SolapiTemplateTransport;
  /** F-06-1-wallet ticket-svc 후보 원천(시험 대역). 없으면 설정·저장 방식으로 만든다 */
  walletReminderSource?: WalletReminderSource;
  /** F-06-3-notice 파트너 알림 원장(시험 대역). 없으면 storage에 맞는 구현을 만든다 */
  partnerNotices?: PartnerNoticeStore;
}

type NotifyEnv = Record<string, string | undefined>;

const logLine = (line: Record<string, unknown>): void => console.log(JSON.stringify(line));

interface FanNotifyOptions {
  storage: 'memory' | 'database';
  wiring?: FanNotifyWiring;
  env: NotifyEnv;
  appDatabase?: Database;
  senderDatabase?: Database;
  catalog?: MemoryCatalogRepository;
  partnerInboxSignals?: PartnerInboxSignals;
}

/** 팬 알림이 쓰는 저장소 묶음. 역할별 연결은 databaseFanStores가 정한다 */
interface FanNotifyStores {
  store: FanNotifyStore;
  senderStore: FanNotifyStore;
  partnerStore: PartnerNoticeStore;
  inboxStore: NotificationInboxStore;
  inboxWriter: NotificationInboxWriter;
  intakeWriter: NotificationIntakeWriter;
  events: NotificationEventDirectory;
  broadcasts: BroadcastStore;
  broadcastEvents: BroadcastEvents;
  fraudNoticeStore: FraudNoticeStore;
}

/** 시험·개발 조립. 저장소 하나를 팬 경로와 발송기가 함께 쓴다 */
function memoryFanStores(o: Pick<FanNotifyOptions, 'wiring' | 'catalog'>): FanNotifyStores {
  const store = o.wiring?.store ?? new MemoryFanNotifyStore();
  if (!(store instanceof MemoryFanNotifyStore)) throw new Error('메모리 알림함 쓰기는 MemoryFanNotifyStore와 함께 조립해야 합니다');
  const inboxStore = o.wiring?.inboxStore ?? new MemoryNotificationInboxStore();
  const intakeWriter = new MemoryNotificationIntakeWriter(store, inboxStore);
  const catalog = o.catalog ?? new MemoryCatalogRepository();
  const events = o.wiring?.events ?? new MemoryNotificationEventDirectory(catalog);
  return {
    store,
    senderStore: store,
    partnerStore: o.wiring?.partnerNotices ?? new MemoryPartnerNoticeStore(),
    inboxStore,
    inboxWriter: inboxStore,
    intakeWriter,
    events,
    broadcasts: new MemoryBroadcastStore(store),
    broadcastEvents: new MemoryBroadcastEvents(catalog, events, store),
    fraudNoticeStore: new MemoryFraudNoticeStore(intakeWriter, store),
  };
}

/** 운영 조립. 팬 경로는 앱 역할(core_app), 발송은 발송기 역할(core_notify) 연결이다 */
function databaseFanStores(o: Pick<FanNotifyOptions, 'appDatabase' | 'senderDatabase' | 'partnerInboxSignals'>): FanNotifyStores {
  // F-06-1-D4 예약 안내의 알림함 행은 워커가 첫 발송 시도에 쓴다. 그 쓰기는 발송기(core_notify) 연결이어야 한다.
  // core_app은 알림함 INSERT 권한이 없으므로 읽기용 inboxStore를 워커에 넘기지 않는다(정본 docs/data.md §2 ⑥).
  const inboxWriter = new DrizzleNotificationInboxStore(o.senderDatabase!);
  return {
    store: new DrizzleFanNotifyStore(o.appDatabase!),
    senderStore: new DrizzleFanNotifyStore(o.senderDatabase!),
    partnerStore: new DrizzlePartnerNoticeStore(o.senderDatabase!, o.partnerInboxSignals),
    // 알림함 읽기·읽음은 팬 경로(core_app)다. 알림함 쓰기는 발송기(core_notify)가 중복 키·작업과 같은 트랜잭션에 한다.
    // 그래서 intake에는 appDatabase가 아니라 senderDatabase로 만든 writer를 넣는다(정본 docs/data.md §2 ⑥, ADR-0390).
    inboxStore: new DrizzleNotificationInboxStore(o.appDatabase!),
    inboxWriter,
    intakeWriter: new DrizzleNotificationIntakeWriter(o.senderDatabase!),
    events: new DrizzleNotificationEventDirectory(o.appDatabase!),
    // 대량 발송(ADR-0557): 발송·조각은 발송기 역할(core_notify), 회차 읽기는 앱 역할(core_app) 연결이다
    broadcasts: new DrizzleBroadcastStore(o.senderDatabase!),
    broadcastEvents: new DrizzleBroadcastEvents(o.appDatabase!),
    fraudNoticeStore: new DrizzleFraudNoticeStore(o.senderDatabase!),
  };
}

const internalGrpcAuth = (env: NotifyEnv): { internalToken?: string } => (env.PEAKET_INTERNAL_GRPC_TOKEN ? { internalToken: env.PEAKET_INTERNAL_GRPC_TOKEN } : {});

/** 다른 서비스에서 읽고 반영하는 길: 월렛 안내 후보(ticket), 수신자와 광고 동의(identity) */
function fanNotifyPeers(o: Pick<FanNotifyOptions, 'storage' | 'wiring' | 'env'>): { walletReminderSource: WalletReminderSource; orderTransfers: OrderTransferReader | undefined; recipients: RecipientDirectory; adConsents: AdConsentDirectory } {
  const { env } = o;
  const auth = internalGrpcAuth(env);
  return {
    // 월렛 안내 후보 원천(ADR-0438 결정 8). memory·시험은 빈 원천, database는 ticket gRPC 주소가 있을 때만 잇는다(없으면 빈 원천, 시작은 막지 않는다)
    walletReminderSource:
      o.wiring?.walletReminderSource ??
      (o.storage === 'database' && env.PEAKET_TICKET_GRPC_URL ? new GrpcWalletReminderSource(env.PEAKET_TICKET_GRPC_URL, 'service', auth) : emptyWalletReminderSource),
    // 회차 취소·연기의 양도 상황(ADR-0680). 주소가 없으면 결제자에게만 알린다
    orderTransfers: o.wiring?.orderTransfers ?? (o.storage === 'database' && env.PEAKET_TICKET_GRPC_URL ? new GrpcOrderTransfers(env.PEAKET_TICKET_GRPC_URL, 'service', auth) : undefined),
    recipients: o.wiring?.recipients ?? (env.PEAKET_IDENTITY_GRPC_URL ? new GrpcRecipientDirectory(env.PEAKET_IDENTITY_GRPC_URL, 'service', auth) : unavailableRecipients),
    // 광고 수신 거부는 identity의 동의를 지운다(AdConsentService). 주소가 없으면 거부를 처리했다고 답하지 않는다(notify §7.4)
    adConsents: o.wiring?.adConsents ?? (env.PEAKET_IDENTITY_GRPC_URL ? new GrpcAdConsentDirectory(env.PEAKET_IDENTITY_GRPC_URL, 'service', auth) : unavailableAdConsents),
  };
}

/** 문자·알림톡 전송기. 알림톡 템플릿은 관제 장부(ops-svc)에서 고르고, 읽을 설정이 없으면 서버 설정의 번호만 쓴다(ADR-0394) */
function smsFromEnv({ env, wiring }: Pick<FanNotifyOptions, 'wiring' | 'env'>): SmsTransport | null {
  const config = smsProviderConfigFromEnv(env);
  if (config.kind !== 'solapi' || !config.alimtalk) return smsTransportFromEnv(env);
  const ledger = templateLedgerFromEnv(env);
  if (!ledger) {
    logLine({ level: 'warn', kind: 'notify-template-ledger-wiring', msg: 'PEAKET_OPS_HTTP_URL·PEAKET_INTERNAL_TOKEN이 없어 관제에서 사용 중으로 바꾼 알림톡 템플릿을 읽지 않고 서버 설정의 번호만 쓴다' });
    return smsTransportFromEnv(env);
  }
  const templateChooser = new AlimtalkTemplates({
    ledger,
    defaults: config.alimtalk.templates,
    clock: systemClock,
    log: logLine,
    ...(wiring?.notifySignals ? { signals: wiring.notifySignals } : {}),
  });
  return smsTransportFromEnv(env, { templateChooser });
}

/** 메일·푸시·문자 전송기. 설정이 없으면 메모리 조립은 가짜를 쓴다 */
function fanNotifyTransports(o: Pick<FanNotifyOptions, 'storage' | 'wiring' | 'env'>): { mail: MailTransport; push: PushTransport; sms: SmsTransport } {
  const isMemory = o.storage === 'memory';
  return {
    mail: o.wiring?.mail ?? mailTransportFromEnv(o.env) ?? (isMemory ? new FakeMailTransport() : unavailableMail),
    push: o.wiring?.push ?? pushTransportFromEnv(o.env) ?? (isMemory ? new FakePushTransport() : new HttpsPushTransport()),
    sms: o.wiring?.sms ?? smsFromEnv(o) ?? (isMemory ? new FakeSmsTransport() : unavailableSms),
  };
}

export function fanNotifyProviders(o: FanNotifyOptions): { providers: Provider[]; store: FanNotifyStore; partnerStore: PartnerNoticeStore } {
  const env = o.env;
  // 운영은 provider·SES·Solapi·VAPID 필수 값이 없으면 여기서 던져 listen() 전에 멈춘다
  if (isProductionLikeEnv(env)) {
    mailProviderConfigFromEnv(env);
    smsProviderConfigFromEnv(env);
    vapidFromEnv(env);
  }
  // 실운영 밖 실제 제공자는 허용 목록이 채널을 덮어야 한다. 전송기를 주입해도(wiring.mail·sms) 건너뛰지 않는다(ADR-0420 결정 1)
  assertTestAllowlistForRealProviders(env);
  const { store, senderStore, partnerStore, inboxStore, inboxWriter, intakeWriter, events, broadcasts, broadcastEvents, fraudNoticeStore } =
    o.storage === 'memory' ? memoryFanStores(o) : databaseFanStores(o);
  const broadcastSignals = o.wiring?.notifySignals ? { signals: o.wiring.notifySignals } : {};
  const { mail, push, sms } = fanNotifyTransports(o);
  const { walletReminderSource, orderTransfers, recipients, adConsents } = fanNotifyPeers(o);
  const optOutKey = o.wiring?.optOutKey ?? optOutKeyFromEnv(env);
  const directAddresses = o.wiring?.directAddresses ?? (o.storage === 'memory' ? new MemoryDirectAddresses() : new DrizzleDirectAddresses(o.senderDatabase!, optOutKey));
  const vapid = o.wiring?.vapid ?? vapidFromEnv(env);
  const lookup = o.wiring?.lookup ?? dnsLookup;
  const providerEventsMetrics = new ProviderEventsMetrics();
  const workerMetrics = new NotifyWorkerMetrics();
  const providerEvents = new ProviderEvents({
    wiring: o.wiring?.providerEvents ?? providerEventsWiringFromEnv(env),
    store: senderStore,
    subscriptions: store,
    ...(o.wiring?.csCases ? { csCases: o.wiring.csCases } : {}),
    signals: providerEventsMetrics,
    // 결과 보고로 확정된 알림톡 → 문자 대체도 워커와 같은 notify_sms_fallback_total에 센다(F-06-9 N-T29 ⑥)
    ...(o.wiring?.notifySignals ? { notifySignals: o.wiring.notifySignals } : {}),
    clock: () => Date.now(),
    log: logLine,
  });
  // F-06-11 알림 템플릿 제공자 제출·상태 확인(ADR-0391 결정 5). 설정이 없으면 local·ci·demo는 가짜, 그 밖은 503이다
  const templateTransport = o.wiring?.templateTransport ?? solapiTemplateTransportFromEnv(env);
  const providers: Provider[] = [
    { provide: FAN_NOTIFY_STORE, useValue: store },
    { provide: FAN_NOTIFY_SENDER_STORE, useValue: senderStore },
    { provide: PARTNER_NOTICE_STORE, useValue: partnerStore },
    {
      provide: PartnerNotices,
      useFactory: (s: PartnerNoticeStore, c: Clock, subjects: PartnerInboxSubjects) => new PartnerNotices(s, c, subjects),
      inject: [PARTNER_NOTICE_STORE, CLOCK, PARTNER_INBOX_SUBJECTS],
    },
    {
      provide: PartnerNotificationWorker,
      useFactory: (s: PartnerNoticeStore, m: MailTransport, c: Clock) =>
        new PartnerNotificationWorker({ store: s, mail: m, clock: c, log: logLine }),
      inject: [PARTNER_NOTICE_STORE, FAN_NOTIFY_MAIL, CLOCK],
    },
    { provide: NOTIFICATION_INBOX_STORE, useValue: inboxStore },
    { provide: NOTIFICATION_INTAKE_WRITER, useValue: intakeWriter },
    {
      provide: NotificationTemplateSubmissions,
      useFactory: (c: Clock) => new NotificationTemplateSubmissions({ transport: templateTransport, clock: c, log: logLine }),
      inject: [CLOCK],
    },
    {
      provide: NotificationInbox,
      useFactory: (s: NotificationInboxReader, c: Clock) => new NotificationInbox({ store: s, clock: c }),
      inject: [NOTIFICATION_INBOX_STORE, CLOCK],
    },
    { provide: FAN_NOTIFY_EVENTS, useValue: events },
    { provide: WALLET_REMINDER_SOURCE, useValue: walletReminderSource },
    { provide: FAN_NOTIFY_MAIL, useValue: mail },
    { provide: FAN_NOTIFY_SMS, useValue: sms },
    { provide: FAN_NOTIFY_PUSH, useValue: push },
    { provide: FAN_NOTIFY_RECIPIENTS, useValue: recipients },
    { provide: FAN_NOTIFY_OPTOUT_KEY, useValue: optOutKey },
    { provide: FAN_NOTIFY_LOOKUP, useValue: lookup },
    { provide: FAN_NOTIFY_VAPID, useValue: vapid },
    { provide: ProviderEvents, useValue: providerEvents },
    { provide: ProviderEventsMetrics, useValue: providerEventsMetrics },
    { provide: NotifyWorkerMetrics, useValue: workerMetrics },
    {
      provide: FanSubscriptions,
      useFactory: (s: FanNotifyStore, e: NotificationEventDirectory, c: Clock, r: RecipientDirectory) => new FanSubscriptions({ store: s, events: e, clock: c, recipients: r }),
      inject: [FAN_NOTIFY_STORE, FAN_NOTIFY_EVENTS, CLOCK, FAN_NOTIFY_RECIPIENTS],
    },
    {
      provide: PushSubscriptions,
      useFactory: (s: FanNotifyStore, c: Clock, l: PushLookup) => new PushSubscriptions({ store: s, clock: c, lookup: l, securityLog }),
      inject: [FAN_NOTIFY_STORE, CLOCK, FAN_NOTIFY_LOOKUP],
    },
    { provide: SubscriptionOptOuts, useFactory: (s: FanNotifyStore, k: string) => new SubscriptionOptOuts({ store: s, optOutKey: k, adConsents, securityLog }), inject: [FAN_NOTIFY_STORE, FAN_NOTIFY_OPTOUT_KEY] },
    {
      provide: NotificationIntake,
      useFactory: (s: FanNotifyStore, w: NotificationIntakeWriter, c: Clock, k: string) =>
        new NotificationIntake({
          store: s,
          jobWriter: w,
          clock: c,
          optOutKey: k,
          directAddresses,
          ...(orderTransfers ? { orderTransfers } : {}),
          ...(o.wiring?.bookingNotice ? { noticeReader: o.wiring.bookingNotice } : {}),
          ...(o.wiring?.bookingCatalog ? { catalog: o.wiring.bookingCatalog } : {}),
          ...(o.wiring?.heldEvents ? { heldEvents: o.wiring.heldEvents } : {}),
          ...(o.wiring?.notifySignals ? { signals: o.wiring.notifySignals } : {}),
        }),
      inject: [FAN_NOTIFY_STORE, NOTIFICATION_INTAKE_WRITER, CLOCK, FAN_NOTIFY_OPTOUT_KEY],
    },
    {
      provide: FraudAppealNotices,
      useFactory: (c: Clock) => new FraudAppealNotices({ store: fraudNoticeStore, deliveries: senderStore, events, ...(o.wiring?.bookingCatalog ? { catalog: o.wiring.bookingCatalog } : {}), clock: c, sms: fraudSmsFromEnv(env) }),
      inject: [CLOCK],
    },
    {
      provide: AppealNotices,
      useFactory: (w: NotificationIntakeWriter, c: Clock) => new AppealNotices({ writer: w, clock: c, ...(o.wiring?.bookingCatalog ? { catalog: o.wiring.bookingCatalog } : {}) }),
      inject: [NOTIFICATION_INTAKE_WRITER, CLOCK],
    },
    {
      provide: NotificationResends,
      useFactory: (s: FanNotifyStore, inbox: NotificationInboxStore, c: Clock) =>
        new NotificationResends({
          store: s,
          ...(o.wiring?.bookingNotice ? { noticeReader: o.wiring.bookingNotice } : {}),
          ...(o.wiring?.bookingCatalog ? { catalog: o.wiring.bookingCatalog } : {}),
          inbox,
          clock: c,
          ...(o.wiring?.notifySignals ? { signals: o.wiring.notifySignals } : {}),
          ...(o.wiring?.resendRatePerMinute !== undefined ? { ratePerMinute: o.wiring.resendRatePerMinute } : {}),
          log: o.wiring?.resendAudit ?? logLine,
        }),
      inject: [FAN_NOTIFY_SENDER_STORE, NOTIFICATION_INBOX_STORE, CLOCK],
    },
    {
      provide: NotificationDeliveries,
      useFactory: (s: FanNotifyStore, r: RecipientDirectory, c: Clock) => new NotificationDeliveries({ store: s, recipients: r, clock: c, log: logLine }),
      inject: [FAN_NOTIFY_SENDER_STORE, FAN_NOTIFY_RECIPIENTS, CLOCK],
    },
    {
      provide: WalletReminderGuard,
      useFactory: (s: WalletReminderSource, e: NotificationEventDirectory, c: Clock) => new WalletReminderGuard({ source: s, events: e, clock: c }),
      inject: [WALLET_REMINDER_SOURCE, FAN_NOTIFY_EVENTS, CLOCK],
    },
    {
      provide: WalletOpenReminderProducer,
      useFactory: (e: NotificationEventDirectory, s: WalletReminderSource, i: NotificationIntake, c: Clock) =>
        new WalletOpenReminderProducer({ events: e, source: s, intake: i, clock: c, log: logLine }),
      inject: [FAN_NOTIFY_EVENTS, WALLET_REMINDER_SOURCE, NotificationIntake, CLOCK],
    },
    { provide: BROADCAST_STORE, useValue: broadcasts },
    { provide: BROADCAST_EVENTS, useValue: broadcastEvents },
    {
      provide: BroadcastPlanner,
      useFactory: (s: FanNotifyStore, r: RecipientDirectory, c: Clock, k: string) =>
        new BroadcastPlanner({ store: broadcasts, events: broadcastEvents, ledger: s, recipients: r, clock: c, slotKey: k, sms: subscriptionSmsFromEnv(env), ...broadcastSignals, log: logLine }),
      inject: [FAN_NOTIFY_SENDER_STORE, FAN_NOTIFY_RECIPIENTS, CLOCK, FAN_NOTIFY_OPTOUT_KEY],
    },
    {
      provide: BroadcastLoop,
      useFactory: (planner: BroadcastPlanner, s: FanNotifyStore, p: PushTransport, r: RecipientDirectory, c: Clock, k: string, v?: VapidConfig) => {
        const topicKey = o.wiring?.topicKey ?? topicKeyFromEnv(env, k);
        const sender = new BroadcastSender({ store: broadcasts, events: broadcastEvents, ledger: s, recipients: r, push: p, ...(v ? { vapid: v } : {}), topicKey, clock: c, sms: subscriptionSmsFromEnv(env), ...broadcastSignals, log: logLine });
        return new BroadcastLoop({ planner, sender, clock: c, log: logLine });
      },
      inject: [BroadcastPlanner, FAN_NOTIFY_SENDER_STORE, FAN_NOTIFY_PUSH, FAN_NOTIFY_RECIPIENTS, CLOCK, FAN_NOTIFY_OPTOUT_KEY, { token: FAN_NOTIFY_VAPID, optional: true }],
    },
    {
      provide: FanNotificationWorker,
      useFactory: (s: FanNotifyStore, m: MailTransport, p: PushTransport, r: RecipientDirectory, c: Clock, k: string, intake: NotificationIntake, v?: VapidConfig, guard?: WalletReminderGuard) =>
        new FanNotificationWorker({
          // 발송 워커는 발송기 역할(core_notify)로 원장·작업·CS 대기열을 쓴다(notification_cs_case_job은 core_app 권한이 없다)
          store: s,
          mail: m,
          push: p,
          sms,
          recipients: r,
          clock: c,
          optOutKey: k,
          directAddresses,
          // 웹 푸시 주 채널 알림의 문자 대체를 같은 입구가 만든다(notify §8, F-06-1 계획 §12.5)
          smsFallback: intake,
          // F-06-1-D4 예약 안내의 알림함 행을 첫 발송 시도에 만든다(core_notify 연결)
          inbox: inboxWriter,
          broadcastGuard: new BroadcastJobGuard({ store: broadcasts, events: broadcastEvents }),
          ...(v ? { vapid: v } : {}),
          ...(guard ? { walletReminderGuard: guard } : {}),
          ...(o.wiring?.bookingNotice ? { noticeReader: o.wiring.bookingNotice } : {}),
          ...(o.wiring?.bookingCatalog ? { catalog: o.wiring.bookingCatalog } : {}),
          ...(o.wiring?.notifySignals ? { signals: o.wiring.notifySignals } : {}),
          ...(o.wiring?.csCases ? { csCases: o.wiring.csCases } : {}),
          publicOrigin: o.wiring?.publicOrigin ?? publicOriginFromEnv(env),
          publicApiOrigin: o.wiring?.publicApiOrigin ?? publicApiOriginFromEnv(env),
          topicKey: o.wiring?.topicKey ?? topicKeyFromEnv(env, k),
          log: logLine,
        }),
      inject: [FAN_NOTIFY_SENDER_STORE, FAN_NOTIFY_MAIL, FAN_NOTIFY_PUSH, FAN_NOTIFY_RECIPIENTS, CLOCK, FAN_NOTIFY_OPTOUT_KEY, NotificationIntake, { token: FAN_NOTIFY_VAPID, optional: true }, { token: WalletReminderGuard, optional: true }],
    },
  ];
  return { providers, store, partnerStore };
}

/** 설정이 있으면 대행사 웹훅 수신기를 조립한다. 없으면 두 경로 모두 403이다 */
function providerEventsWiringFromEnv(env: Record<string, string | undefined>): ProviderEventsWiring {
  const mail = mailProviderConfigFromEnv(env);
  const sms = smsProviderConfigFromEnv(env);
  const ses = mail.kind === 'ses'
    ? {
        allowedTopicArn: mail.snsTopicArn,
        certHost: `sns.${mail.region}.amazonaws.com`,
        certResolver: async (url: string) => {
          const cert = new URL(url);
          const client = createExternalHttpClient({ provider: 'sns-cert', baseUrl: cert.origin, timeoutCapMs: 5_000 });
          const res = await client.request({ method: 'GET', path: cert.pathname });
          if (!res.ok) throw new Error(`SNS 인증서 응답 ${res.status}`);
          const body = await res.text();
          if (body.length > 64 * 1024) throw new Error('SNS 인증서가 너무 큽니다');
          return body;
        },
      }
    : undefined;
  const smsCfg = sms.kind === 'solapi' ? { secret: sms.webhookSecret, templateRejectCodes: solapiTemplateRejectCodesFromEnv(env) } : undefined;
  return { ...(ses ? { ses } : {}), ...(smsCfg ? { sms: smsCfg } : {}) };
}

interface NotifyModuleOptions {
  transport?: WebhookTransport;
  notificationTransport?: NotificationTransport;
  env?: NotifyEnv;
  fanNotify?: FanNotifyWiring;
}

interface MemoryNotifyOptions extends NotifyModuleOptions {
  storage: 'memory';
  store?: WebhookStore;
  catalog?: MemoryCatalogRepository;
  partnerInbox?: MemoryPartnerInboxStore;
}

interface DatabaseNotifyOptions extends NotifyModuleOptions {
  storage: 'database';
  /** 웹훅 발송기 전용 core_notify 연결(ADR-0351). 팬 경로 DATABASE 풀과 섞지 않는다 */
  notifyDatabase: Database;
  /** 팬 경로 core_app 연결(신청·구독·원장 적기) */
  database: Database;
  partnerDatabase: Database;
  /** 파트너 알림함에 새로 생긴 알림을 세는 곳. 없으면 세지 않는다 */
  partnerInboxSignals?: PartnerInboxSignals;
}

/** 웹훅·파트너 알림함의 운영 저장소 */
function databaseStorageProviders(o: DatabaseNotifyOptions): Provider[] {
  return [
    { provide: NOTIFY_PARTNER_DATABASE, useValue: o.partnerDatabase },
    // 발송기(내부 입구·주기 작업)는 core_notify 역할의 연결로만 두 표를 쓴다(ADR-0351 결정 2). 팬 경로 DATABASE를 주입하지 않는다
    { provide: NOTIFY_APP_STORE, useFactory: () => new DrizzleWebhookStore(o.notifyDatabase, o.partnerInboxSignals) },
    // 알림함 읽기·읽음은 파트너 역할(core_partner)의 행 보안을 거친다
    { provide: PARTNER_INBOX_STORE, useFactory: (db: Database) => new DrizzlePartnerInboxStore(db), inject: [NOTIFY_PARTNER_DATABASE] },
    { provide: PARTNER_INBOX_SUBJECTS, useValue: new DrizzlePartnerInboxSubjects(o.database) },
    {
      provide: PartnerInboxSources,
      useFactory: (clock: Clock) => new PartnerInboxSources({ subjects: new DrizzlePartnerInboxSubjects(o.database), writer: new DrizzlePartnerInboxWriter(o.notifyDatabase, o.partnerInboxSignals), mails: new DrizzlePartnerNoticeStore(o.notifyDatabase, o.partnerInboxSignals), clock }),
      inject: [CLOCK],
    },
    {
      provide: PartnerUrgentNotices,
      useFactory: (clock: Clock) => new PartnerUrgentNotices({ subjects: new DrizzlePartnerInboxSubjects(o.database), store: new DrizzlePartnerUrgentNoticeStore(o.notifyDatabase, o.partnerInboxSignals), clock }),
      inject: [CLOCK],
    },
    {
      provide: WebhookSources,
      useFactory: (dispatcher: WebhookDispatcher, clock: Clock) => new WebhookSources({ dispatcher, owners: new DrizzlePartnerInboxSubjects(o.database), clock }),
      inject: [WebhookDispatcher, CLOCK],
    },
    { provide: WEBHOOK_STORE, useFactory: (db: Database, clock: Clock) => new DrizzleWebhookStore(db, undefined, new IdempotencyStore({ clock })), inject: [NOTIFY_PARTNER_DATABASE, CLOCK] },
    { provide: WEBHOOK_TRANSPORT, useValue: o.transport ?? new HttpsWebhookTransport() },
  ];
}

/** 웹훅·파트너 알림함의 메모리 저장소(시험·개발) */
function memoryStorageProviders(o: MemoryNotifyOptions, partnerStore: PartnerNoticeStore): Provider[] {
  const store = o.store ?? new MemoryWebhookStore();
  const partnerInbox = o.partnerInbox ?? new MemoryPartnerInboxStore();
  // 메모리 원천(웹훅·지급 연기)이 알림함 하나에 모이게 한다. 판매 승인·판매자 정보는 catalog 조립이 같은 것을 받는다
  for (const source of [store, partnerStore]) {
    if (source instanceof MemoryWebhookStore || source instanceof MemoryPartnerNoticeStore) source.inbox = partnerInbox;
  }
  const subjects = new MemoryPartnerInboxSubjects(o.catalog ?? new MemoryCatalogRepository());
  const urgentStore = new MemoryPartnerUrgentNoticeStore(partnerStore instanceof MemoryPartnerNoticeStore ? partnerStore : new MemoryPartnerNoticeStore());
  return [
    { provide: WEBHOOK_STORE, useValue: store },
    { provide: NOTIFY_APP_STORE, useValue: store },
    { provide: PARTNER_INBOX_STORE, useValue: partnerInbox },
    { provide: PARTNER_INBOX_SUBJECTS, useValue: subjects },
    {
      provide: PartnerInboxSources,
      useFactory: (clock: Clock) => new PartnerInboxSources({ subjects, writer: { insert: async (entry) => partnerInbox.insert(entry) }, mails: partnerStore, clock }),
      inject: [CLOCK],
    },
    { provide: WebhookSources, useFactory: (dispatcher: WebhookDispatcher, clock: Clock) => new WebhookSources({ dispatcher, owners: subjects, clock }), inject: [WebhookDispatcher, CLOCK] },
    { provide: PartnerUrgentNotices, useFactory: (clock: Clock) => new PartnerUrgentNotices({ subjects, store: urgentStore, clock }), inject: [CLOCK] },
    {
      provide: WEBHOOK_TRANSPORT,
      useValue:
        o.transport ??
        ({
          send: async () => {
            throw new Error('웹훅 발송기가 조립되지 않았습니다');
          },
        } satisfies WebhookTransport),
    },
  ];
}

@Module({})
export class NotifyModule {
  static register(o: MemoryNotifyOptions | DatabaseNotifyOptions): DynamicModule {
    const env = o.env ?? process.env;
    const fan = fanNotifyProviders({
      storage: o.storage,
      ...(o.fanNotify ? { wiring: o.fanNotify } : {}),
      env,
      ...(o.storage === 'database' ? { appDatabase: o.database, senderDatabase: o.notifyDatabase, ...(o.partnerInboxSignals ? { partnerInboxSignals: o.partnerInboxSignals } : {}) } : {}),
      ...(o.storage === 'memory' && o.catalog ? { catalog: o.catalog } : {}),
    });
    // 메모리 조립(시험·개발)은 이름을 실제로 풀지 않는다. 발송기도 조립되지 않아 바깥으로 나가지 않는다
    const webhookLookup = o.fanNotify?.lookup ?? (o.storage === 'database' ? (localWebhookReceiverFromEnv(env)?.lookup ?? dnsLookup) : undefined);
    const providers: Provider[] = [
      {
        provide: Webhooks,
        useFactory: (store: WebhookStore, clock: Clock) => new Webhooks({ store, clock, securityLog, ...(webhookLookup ? { lookup: webhookLookup } : {}) }),
        inject: [WEBHOOK_STORE, CLOCK],
      },
      { provide: INTERNAL_TOKEN, useValue: env.PEAKET_INTERNAL_TOKEN },
      {
        provide: NotificationSender,
        useFactory: (intake: NotificationIntake, worker: FanNotificationWorker, clock: Clock) =>
          new NotificationSender(o.notificationTransport ?? new FakeNotificationTransport(), env, () => clock.now(), { intake, worker, clock }),
        inject: [NotificationIntake, FanNotificationWorker, CLOCK],
      },
      {
        provide: WebhookDispatcher,
        useFactory: (store: WebhookStore, transport: WebhookTransport, clock: Clock) => new WebhookDispatcher({ store, transport, clock }),
        inject: [NOTIFY_APP_STORE, WEBHOOK_TRANSPORT, CLOCK],
      },
      {
        provide: PartnerInbox,
        useFactory: (store: PartnerInboxStore, clock: Clock) => new PartnerInbox(store, clock),
        inject: [PARTNER_INBOX_STORE, CLOCK],
      },
      { provide: SettlementNoticeHandler, useFactory: (sources: PartnerInboxSources, webhooks: WebhookSources) => new SettlementNoticeHandler(sources, webhooks), inject: [PartnerInboxSources, WebhookSources] },
      ...fan.providers,
    ];
    const controllers = [PartnerWebhookController, PartnerNotificationController, InternalWebhookEventController, InternalNotifyController, FanNotifyController, FanNotificationInboxController, InternalNotifyIdentityController, InternalNotifyTicketController, InternalNotifyTransferController, InternalNotifyVerificationAppealController, InternalNotifyPartnerController, InternalNotifyEventCancellationController, InternalNotifyUrgentNoticeController, ProviderEventsController, NotifyWebhookController, InternalNotifyResendController, InternalNotifyDeliveriesController];
    const storageProviders = o.storage === 'database' ? databaseStorageProviders(o) : memoryStorageProviders(o, fan.partnerStore);
    return { module: NotifyModule, controllers, providers: [...providers, ...storageProviders] };
  }
}
