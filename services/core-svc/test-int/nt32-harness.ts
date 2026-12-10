// F-06-9-load N-T32 부하 무대(L1 흐름 정합 test-int/notify-nt32-flow.int.test.ts와 L2 실측 test-sim/nt32-load.sim.test.ts가 함께 쓴다).
// 정본: docs/features/notify.md §4.1('부하를 받는 워커 바퀴')·§4.4(SES 운영 쿼터 초당 56통 [추정])·§4.10.4('부하 시험'·'부하 시험 무대')·§10·§11·§12·§14 N-T32,
//       docs/review/plans/F-06-9-load.md §2·§3.
// 무대(계획 §3):
// - 바깥은 실제 PostgreSQL 18 하나와 흉내 둘뿐이다. SES는 AWS SDK 클라이언트 자리(SesClientLike)에 끼우는 흉내(아래 SesSim),
//   Solapi는 tools/local/e2e/solapi-sim.mjs HTTP 흉내(같은 파일을 kind 무대도 쓴다)와 그 결과 보고(SINGLE-REPORT)다.
// - 운영 클래스 그대로: NotificationIntake(예매 확정 입구)·FanNotificationWorker·DrizzleFanNotifyStore·DrizzleNotificationIntakeWriter·
//   SesMailTransport·SolapiSmsTransport(토큰 버킷 포함)·ProviderEvents(서명 검증 포함)·NotifyBudgetGuard·DrizzleNotifyUsageLedger·PromNotifySignals.
//   조립은 src/main.ts·notify.module.ts와 같다(예산 가드를 PromNotifySignals의 budgetExhausted·onSend에 잇는다).
// - 경계 대역만 둔다: purchase notice-view(BookingNoticeReader), catalog(NoticeCatalogView), identity 받는 사람(src MemoryRecipientDirectory),
//   ops CS 건 sink(NotifyCsCaseSink). 모두 포트를 구현한다(타입 짝).
// - 파드 둘을 흉내 낸다: 파드마다 DB 연결(core_notify 로그인)·전송기(자기 토큰 버킷)·지표 레지스트리·예산 가드가 따로다. 입구(Kafka 소비자 자리)는 하나다.
// 시계: L1은 가짜 시계(시계 고정)이고 바퀴를 시험이 운영 간격(NOTIFY_ROUND_INTERVAL_MS)마다 부른다. L2는 실제 시계이고 워커 start()가 돈다.
// 개인정보: 받는 주소·번호는 실행마다 만든 시험 값(@load.example.test, 010 번호)이고 비밀 값(Solapi 키·웹훅 키)은 실행 중에 만든다.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDatabase, ensureMonthlyPartitions, fakeClock, PlatformMetrics, type Clock, type Database, type FakeClock } from '@peaket/platform';
import { migrateCore } from '../scripts/migrate.mjs';
import * as notifyApi from '../src/modules/notify/index.js';
import {
  DrizzleFanNotifyStore,
  DrizzleNotificationIntakeWriter,
  DrizzleNotifyUsageLedger,
  FakePushTransport,
  FanNotificationWorker,
  MemoryRecipientDirectory,
  NOTIFY_BUDGET_REFRESH_MS,
  NotificationIntake,
  NotifyBudgetGuard,
  NotifyCsCaseUnavailable,
  notifyCostKrwOfCounts,
  notifyUsageWindow,
  PromNotifySignals,
  ProviderEvents,
  ProviderEventsMetrics,
  ProviderWebhookError,
  SesMailTransport,
  SolapiSmsTransport,
  type BookingNoticeCatalog,
  type BookingNoticeReader,
  type BookingNoticeView,
  type MailMessage,
  type MailSendResult,
  type MailTransport,
  type NoticeCatalogView,
  type SmsMessage,
  type SmsSendResult,
  type SmsTransport,
  type NotifyCsCaseInput,
  type NotifyCsCaseSink,
  type WorkerResult,
} from '../src/modules/notify/index.js';
import type { SesClientLike, SesSendInput } from '../src/modules/notify/adapters/ses-mail-transport.js';
import type { SolapiResult } from '../src/modules/notify/adapters/solapi-sms-transport.js';
import { startSolapiSim } from '../../../tools/local/e2e/solapi-sim.mjs';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** 정본 §4.10.4·§11: 예매 확정 알림은 확정 사건을 받은 뒤 5분 [가정] 안에 보낸 비율 99% [가정] */
export const NT32_LATENCY_TARGET_S = 300;
/** 정본 §4.10.4: 초당 약 28건(2.5만 건 ÷ 15분) */
export const NT32_ARRIVALS_PER_SEC = 28;
/** 정본 §4.4: SES 운영 쿼터 초당 56통 [추정] */
export const NT32_SES_RATE_PER_SEC = 56;
/** 정본 §4.10.4 단가(2026-11-26 공개): SES 1,000통당 0.16달러, 알림톡 13원, SMS 18원, LMS 45원. 시험은 이 값으로 따로 센다(코드 단가를 가져오지 않는다) */
export const NT32_UNIT_KRW = (krwPerUsd: number) => ({ EMAIL: (0.16 / 1_000) * krwPerUsd, ALIMTALK: 13, SMS: 18, LMS: 45 }) as const;

/** 계획 §4의 새 공개 메서드. 기준 트리에는 없어서 부르면 TypeError다 */
export type RoundWorker = FanNotificationWorker & { processRound(now: Date): Promise<WorkerResult> };

/** 공개 면의 바퀴 간격(계획 §4 이름 NOTIFY_ROUND_INTERVAL_MS). 시험이 바퀴 값을 따로 박지 않고 운영 상수를 읽는다 */
export function roundIntervalMs(): number {
  const v: unknown = Reflect.get(notifyApi, 'NOTIFY_ROUND_INTERVAL_MS');
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new Error('NOTIFY_ROUND_INTERVAL_MS가 notify 공개 면에 없다(계획 F-06-9-load §4, 기준 트리)');
  return v;
}

export interface TimeWindow {
  fromMs: number;
  untilMs: number;
}

/**
 * SES v2 SendEmail 흉내(SesClientLike, 계획 §3). 계정 송신 속도 토큰 버킷을 넘거나 막힘 창 안이면 AWS SDK 모양의 429(TooManyRequestsException,
 * $metadata.httpStatusCode)를 던지고, 영구 거절 주소는 400(MessageRejected)을 던진다. 받은 것마다 MessageId를 만들어 세어 원장과 대조한다.
 * 오류 모양은 SesMailTransport 분류기가 읽는 모양($metadata.httpStatusCode·name)과 같다(notify §4.4 'F-06-6 동결 로컬 구현': 400 PERMANENT, 429 RETRYABLE).
 */
export class SesSim implements SesClientLike {
  /** MessageId → 받는 주소 */
  readonly accepted = new Map<string, string>();
  readonly throttled: { at: number; to: string; reason: 'rate' | 'window' }[] = [];
  readonly rejected: { at: number; to: string }[] = [];
  #tokens: number;
  #last: number;
  #seq = 0;

  constructor(
    private readonly o: {
      now: () => number;
      /** 계정 송신 속도(초당) */
      ratePerSec: number;
      /** 버킷 용량(통). 실제 시계면 1초 몫(= ratePerSec), 바퀴 안에서 시계가 멈춘 가상 시계면 바퀴 간격 몫을 준다 */
      burst: number;
      rejectAddress: (to: string) => boolean;
      throttleWindows: readonly TimeWindow[];
    },
  ) {
    this.#tokens = o.burst;
    this.#last = o.now();
  }

  async send(input: SesSendInput): Promise<{ MessageId?: string }> {
    const at = this.o.now();
    const to = input.Destination.ToAddresses[0] ?? '';
    if (this.o.throttleWindows.some((w) => w.fromMs <= at && at < w.untilMs)) {
      this.throttled.push({ at, to, reason: 'window' });
      throw sesError('TooManyRequestsException', 429, 'Maximum sending rate exceeded.');
    }
    this.#tokens = Math.min(this.o.burst, this.#tokens + (Math.max(0, at - this.#last) * this.o.ratePerSec) / SECOND);
    this.#last = Math.max(this.#last, at);
    if (this.#tokens < 1) {
      this.throttled.push({ at, to, reason: 'rate' });
      throw sesError('TooManyRequestsException', 429, 'Maximum sending rate exceeded.');
    }
    this.#tokens -= 1;
    if (this.o.rejectAddress(to)) {
      this.rejected.push({ at, to });
      throw sesError('MessageRejected', 400, 'Message rejected.');
    }
    this.#seq += 1;
    const id = `0100${at.toString(16)}-${this.#seq.toString(16).padStart(6, '0')}-${randomBytes(4).toString('hex')}-000000`;
    this.accepted.set(id, to);
    return { MessageId: id };
  }
}

const sesError = (name: string, status: number, message: string): Error => Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });

/** 예매 확정 사건 하나와 그 사람의 시험 값 */
export interface Nt32Booking {
  index: number;
  /** 계획된 도착 시각(ms) */
  at: number;
  orderId: string;
  eventId: string;
  accountId: string;
  eventKey: string;
  email: string;
  phoneE164: string;
  bookingNo: string;
  /** Kafka 재전달처럼 같은 사건을 한 번 더 넣는다 */
  redeliver: boolean;
}

/** 도착률이 같은 열린 도착(i번째 = start + i/rate초). 받는 번호 끝자리는 i의 끝자리라 0·1·2가 30%다 */
export function nt32Bookings(o: { startMs: number; perSec: number; seconds: number; redeliverEvery: number; runId: string }): Nt32Booking[] {
  const n = Math.round(o.perSec * o.seconds);
  const eventId = randomUUID();
  return Array.from({ length: n }, (_, i) => ({
    index: i,
    at: o.startMs + Math.floor((i * SECOND) / o.perSec),
    orderId: randomUUID(),
    eventId,
    accountId: randomUUID(),
    eventKey: `nt32-${o.runId}-${i}`,
    email: `fan${i}.${o.runId}@load.example.test`,
    phoneE164: `+8210${String(10_000_000 + (i % 90_000_000)).slice(-8)}`,
    bookingNo: `20261210${String(i + 1).padStart(5, '0')}`,
    redeliver: o.redeliverEvery > 0 && i % o.redeliverEvery === o.redeliverEvery - 1,
  }));
}

/** purchase notice-view 대역(BookingNoticeReader 포트). 응답 모양은 정본 §4.9.1의 내부 응답 칸이다 */
class NoticeViews implements BookingNoticeReader {
  readonly views = new Map<string, BookingNoticeView>();
  async get(orderId: string): Promise<BookingNoticeView | undefined> {
    return this.views.get(orderId);
  }
}

/** catalog 대역(NoticeCatalogView 포트). 공연명·장소·회차·등급 이름·판매자 7항목(§4.9.2) */
class CatalogView implements NoticeCatalogView {
  readonly catalog: BookingNoticeCatalog = {
    productionName: '겨울 콘서트',
    venueName: '피켓홀',
    eventStartsAt: '2026-12-24T19:30:00+09:00',
    tierNames: { R: 'R석' },
    seller: {
      legalName: '(주)겨울공연',
      representative: '김대표',
      address: '서울특별시 중구 세종대로 1',
      phone: '02-1234-5678',
      email: 'seller@example.test',
      businessRegNo: '123-45-67890',
      mailOrderReportNo: '2026-서울중구-0001',
    },
  };
  async getBookingNotice(): Promise<BookingNoticeCatalog | undefined> {
    return this.catalog;
  }
}

/** ops CS 건 sink 대역(NotifyCsCaseSink 포트). 연 건을 모은다 */
export class CsCaseSinkDouble implements NotifyCsCaseSink {
  readonly opened: NotifyCsCaseInput[] = [];
  open(input: NotifyCsCaseInput): void {
    this.opened.push(input);
  }
}

/** 전송기 오류를 갈래(채널·kind·상태·문구 앞부분)별로 센다. 실제 전송기를 그대로 부르는 통과 감시다(L2 기록의 '재시도·한도 거절 따로') */
export class TransportErrorTally {
  readonly counts = new Map<string, number>();
  note(channel: string, e: unknown): void {
    const o = e !== null && typeof e === 'object' ? (e as { kind?: unknown; status?: unknown; message?: unknown }) : {};
    const key = `${channel}:${String(o.kind ?? 'unknown')}:${String(o.status ?? '-')}:${String(o.message ?? '').slice(0, 40)}`;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }
}

class TalliedMail implements MailTransport {
  constructor(
    private readonly inner: MailTransport,
    private readonly tally: TransportErrorTally,
  ) {}
  async send(input: MailMessage): Promise<MailSendResult> {
    try {
      return await this.inner.send(input);
    } catch (e) {
      this.tally.note('EMAIL', e);
      throw e;
    }
  }
}

class TalliedSms implements SmsTransport {
  constructor(
    private readonly inner: SmsTransport,
    private readonly tally: TransportErrorTally,
  ) {}
  async send(input: SmsMessage): Promise<SmsSendResult> {
    try {
      return await this.inner.send(input);
    } catch (e) {
      this.tally.note(input.kind ? 'ALIMTALK' : 'SMS', e);
      throw e;
    }
  }
}

export interface Nt32Pod {
  name: string;
  db: Database;
  worker: RoundWorker;
  signals: PromNotifySignals;
  registry: PlatformMetrics['registry'];
  guard: NotifyBudgetGuard;
  /** 예산 가드가 성공한 원장 읽기로 낸 비율(시각, 값) */
  ratios: { at: number; ratio: number | undefined }[];
}

export interface Nt32Config {
  /** virtual: 가짜 시계, 바퀴를 시험이 부른다. real: 실제 시계, 워커·예산 가드 start() */
  clockMode: 'virtual' | 'real';
  startMs: number;
  seconds: number;
  pods: number;
  /** 파드마다의 우리 쪽 초당 한도(PEAKET_NOTIFY_MAIL_RATE_PER_SEC·PEAKET_NOTIFY_SMS_RATE_PER_SEC) */
  mailRatePerSec: number;
  smsRatePerSec: number;
  sesBurst: number;
  /** i % 이 값 == 0인 주소는 SES가 영구 거절한다(0.2% = 500) */
  sesRejectEvery: number;
  sesThrottleWindows: readonly TimeWindow[];
  solapiFaults: readonly { kind: 'ip-denied' | 'daily-limit'; fromMs: number; untilMs: number }[];
  monthlyBudgetKrw: number;
  krwPerUsd: number;
  redeliverEvery: number;
  /** real 모드의 Solapi 결과 보고 지연(ms). virtual은 바퀴 뒤에 시험이 보낸다 */
  reportDelayMs?: number;
}

export interface Nt32Stage {
  cfg: Nt32Config;
  clock: Clock;
  fake: FakeClock | undefined;
  runId: string;
  bookings: Nt32Booking[];
  pods: Nt32Pod[];
  intake: NotificationIntake;
  ses: SesSim;
  solapi: Awaited<ReturnType<typeof startSolapiSim>>;
  sink: CsCaseSinkDouble;
  providerMetrics: ProviderEventsMetrics;
  transportErrors: TransportErrorTally;
  logs: string[];
  admin: Database;
  ingest(b: Nt32Booking): Promise<{ created: number; duplicate: number }>;
  close(): Promise<void>;
}

/** 무대를 세운다. PostgreSQL 컨테이너는 부르는 쪽이 띄운다(L1은 beforeAll, L2는 측정 시험) */
export async function createNt32Stage(pg: PostgresContainer, cfg: Nt32Config): Promise<Nt32Stage> {
  const runId = randomBytes(4).toString('hex');
  const fake = cfg.clockMode === 'virtual' ? fakeClock({ now: cfg.startMs }) : undefined;
  const clock: Clock = fake ?? { now: () => Date.now(), monotonicMs: () => performance.now() };
  const now = () => clock.now();
  const logs: string[] = [];
  const log = (line: Record<string, unknown>) => {
    logs.push(JSON.stringify(line));
  };

  await migrateCore(pg.url);
  const admin = createDatabase({ url: pg.url, applicationName: 'nt32-admin', max: 3 });
  // notification_delivery는 sent_at 월 파티션이다. 무대 시계의 달로 만든다(F-06-3-s1b 날짜 폭탄 교훈)
  await ensureMonthlyPartitions(admin, fakeClock({ now: cfg.startMs }), { table: 'notification_delivery', key: 'timestamptz' });
  const app = await loginFor(admin, pg, `nt32_app_${runId}`, 'core_app', 4);
  const intakeDb = await loginFor(admin, pg, `nt32_intake_${runId}`, 'core_notify', 4);

  const bookings = nt32Bookings({ startMs: cfg.startMs, perSec: NT32_ARRIVALS_PER_SEC, seconds: cfg.seconds, redeliverEvery: cfg.redeliverEvery, runId });
  const notices = new NoticeViews();
  const recipients = new MemoryRecipientDirectory();
  const rejectSet = new Set(bookings.filter((b) => b.index % cfg.sesRejectEvery === 0).map((b) => b.email));
  for (const b of bookings) {
    notices.views.set(b.orderId, { bookingNo: b.bookingNo, status: 'CONFIRMED', noticeAllowed: true, phoneE164: b.phoneE164, eventId: b.eventId, tierIds: ['R'], amount: 110_000, items: [{ tierId: 'R', count: 1 }] });
    recipients.rows.set(b.accountId, { accountId: b.accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: b.email, phone: b.phoneE164 });
  }
  const catalog = new CatalogView();
  const sink = new CsCaseSinkDouble();

  const ses = new SesSim({ now, ratePerSec: NT32_SES_RATE_PER_SEC, burst: cfg.sesBurst, rejectAddress: (to) => rejectSet.has(to), throttleWindows: cfg.sesThrottleWindows });

  // Solapi 키·웹훅 키는 실행마다 만든다(비밀 꼴 값을 글자로 두지 않는다). 웹훅 키는 SHA1(원래 비밀)의 소문자 hex(notify §4.9.3)
  const apiKey = `NCS${randomBytes(6).toString('hex').toUpperCase()}`;
  const apiSecret = randomBytes(24).toString('hex');
  const webhookKeyHex = createHash('sha1').update(randomBytes(32)).digest('hex');
  const optOutKey = randomBytes(32).toString('base64url');

  const providerMetrics = new ProviderEventsMetrics();
  // 결과 보고 받개(core 웹훅 자리). 운영 ProviderEvents.sms로 서명 검증·원장 반영을 한다
  let providerEvents: ProviderEvents | undefined;
  const receiver: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const answer = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (!providerEvents) return answer(503, { error: 'not-ready' });
      providerEvents.sms(Buffer.concat(chunks), req.headers).then(
        (r) => answer(200, r),
        (e: unknown) => answer(e instanceof ProviderWebhookError ? 400 : e instanceof NotifyCsCaseUnavailable ? 503 : 500, { error: e instanceof Error ? e.name : 'unknown' }),
      );
    });
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  const reportUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/v1/notify-webhooks/solapi`;

  const solapi = await startSolapiSim({
    apiKey,
    apiSecret,
    webhookKeyHex,
    reportUrl,
    mode: 'by-last-digit',
    faults: cfg.solapiFaults,
    manualReports: cfg.clockMode === 'virtual',
    reportDelayMs: cfg.reportDelayMs ?? 3_000,
    now,
    port: 0,
    host: '127.0.0.1',
  });
  const solapiFetch = async (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }): Promise<SolapiResult> => {
    const res = await fetch(url, init);
    const text = await res.text();
    return { status: res.status, headers: Object.fromEntries(res.headers.entries()), text: async () => text };
  };

  const transportErrors = new TransportErrorTally();
  const pods: Nt32Pod[] = [];
  for (let i = 0; i < cfg.pods; i += 1) {
    const db = await loginFor(admin, pg, `nt32_pod${i}_${runId}`, 'core_notify', 6);
    const registry = new PlatformMetrics('core-svc').registry;
    // src/main.ts와 같은 조립: 워커는 PromNotifySignals.budgetExhausted()로 판단하고, 발송 성공이 가드 갱신을 앞당긴다
    const holder: { guard?: NotifyBudgetGuard } = {};
    const signals = new PromNotifySignals({ krwPerUsd: cfg.krwPerUsd, budget: { budgetExhausted: () => holder.guard?.budgetExhausted() ?? false }, onSend: () => holder.guard?.noteSend() });
    signals.register(registry);
    providerMetrics.register(registry);
    const ratios: Nt32Pod['ratios'] = [];
    const guard = new NotifyBudgetGuard({
      ledger: new DrizzleNotifyUsageLedger(db),
      monthlyBudgetKrw: cfg.monthlyBudgetKrw,
      krwPerUsd: cfg.krwPerUsd,
      clock: now,
      signals: {
        budgetRatio: (ratio: number | undefined) => {
          ratios.push({ at: now(), ratio });
          signals.budgetRatio(ratio);
        },
      },
      log,
    });
    holder.guard = guard;
    const mail = new SesMailTransport({
      client: ses,
      region: 'ap-northeast-2',
      snsTopicArn: 'arn:aws:sns:ap-northeast-2:123456789012:peaket-notify-events',
      from: 'no-reply@notify.peaket.example',
      fromDomain: 'notify.peaket.example',
      configurationSet: 'peaket-notify',
      ratePerSec: cfg.mailRatePerSec,
      clock: now,
      log,
    });
    const sms = new SolapiSmsTransport({
      apiKey,
      apiSecret,
      senderNumber: '0215440000',
      ratePerSec: cfg.smsRatePerSec,
      clock: now,
      fetch: solapiFetch,
      endpoint: `${solapi.url}/messages/v4/send-many/detail`,
      alimtalk: { pfId: 'KA01PFNT32', templates: { BOOKING_CONFIRMED: 'KA01TPNT32BOOKING' } },
      log,
    });
    const worker = new FanNotificationWorker({
      store: new DrizzleFanNotifyStore(db),
      mail: new TalliedMail(mail, transportErrors),
      push: new FakePushTransport(),
      sms: new TalliedSms(sms, transportErrors),
      recipients,
      clock,
      optOutKey,
      noticeReader: notices,
      catalog,
      signals,
      csCases: sink,
      publicOrigin: 'https://peaket.example',
      log,
    }) as RoundWorker;
    pods.push({ name: `pod${i}`, db, worker, signals, registry, guard, ratios });
  }
  // 웹훅은 어느 파드에나 닿는다. 첫 파드의 저장소·지표로 받는다
  providerEvents = new ProviderEvents({
    wiring: { sms: { secret: webhookKeyHex, now } },
    store: new DrizzleFanNotifyStore(pods[0]!.db),
    csCases: sink,
    signals: providerMetrics,
    notifySignals: pods[0]!.signals,
    clock: now,
    log,
  });

  // 입구(Kafka trade.orders 소비자 자리): 팬 경로(core_app) 저장소 + 발송기 역할(core_notify) 쓰기(notify.module.ts와 같다)
  const intake = new NotificationIntake({
    store: new DrizzleFanNotifyStore(app),
    jobWriter: new DrizzleNotificationIntakeWriter(intakeDb),
    clock,
    optOutKey,
    noticeReader: notices,
    catalog,
    signals: pods[0]!.signals,
  });
  const ingest = async (b: Nt32Booking) =>
    intake.bookingConfirmed({ type: 'CONFIRMED', eventKey: b.eventKey, orderId: b.orderId, eventId: b.eventId, accountId: b.accountId, occurredAtMs: b.at, amount: 110_000, items: [{ tierId: 'R' }] });

  const close = async () => {
    for (const p of pods) {
      p.worker.stop();
      p.guard.stop();
    }
    await solapi.sim.settled().catch(() => undefined);
    await solapi.close();
    await new Promise<void>((r) => receiver.close(() => r()));
    await Promise.allSettled([...pods.map((p) => p.db.close()), app.close(), intakeDb.close(), admin.close()]);
  };

  return { cfg, clock, fake, runId, bookings, pods, intake, ses, solapi, sink, providerMetrics, transportErrors, logs, admin, ingest, close };
}

/** 한 바퀴 뒤 기록: 그때 남은 예매 확정 작업과 보낼 때가 된 작업 */
export interface Nt32RoundRecord {
  at: number;
  jobsLeft: number;
  dueLeft: number;
  csOpen: number;
}

async function roundRecord(stage: Nt32Stage, at: number): Promise<Nt32RoundRecord> {
  const r = await stage.admin.pool.query(
    `select
       (select count(*)::int from notification_job where kind = 'BOOKING_CONFIRMED') as jobs_left,
       (select count(*)::int from notification_job where kind = 'BOOKING_CONFIRMED' and next_attempt_at <= $1) as due_left,
       (select count(*)::int from notification_cs_case_job where status in ('PENDING', 'RETRYING')) as cs_open`,
    [new Date(at)],
  );
  const row = r.rows[0] as { jobs_left: number; due_left: number; cs_open: number };
  return { at, jobsLeft: row.jobs_left, dueLeft: row.due_left, csOpen: row.cs_open };
}

export interface Nt32Run {
  rounds: Nt32RoundRecord[];
  ingested: { created: number; duplicate: number };
  lastArrivalAt: number;
  /** 마지막 도착 뒤 처음으로 예매 확정 작업이 하나도 없는 바퀴 시각 */
  drainedAt: number | undefined;
  /** 실제 시계 모드: 예정보다 늦게 넣은 수와 가장 늦은 값(ms) */
  generatorLate?: { late: number; maxLateMs: number; lateLimitMs: number };
}

/**
 * L1 가상 시계 흐름: 도착마다 시계를 그 시각으로 옮겨 입구를 부르고, 운영 바퀴 간격마다 모든 파드의 processRound를 함께 부른다.
 * 바퀴 안에서는 시계가 멈춘다(시계 고정). 바퀴 뒤에 Solapi 결과 보고를 보낸다(원장을 쓴 뒤 보고가 온다). 예산 가드는 운영처럼
 * 시작 때 한 번 읽고 NOTIFY_BUDGET_REFRESH_MS마다 다시 읽는다(발송 성공의 앞당김은 PromNotifySignals.onSend가 그대로 한다).
 * 마지막 도착 뒤 작업·열린 CS 건이 없어지면 빈 바퀴를 한 번 더 돌리고 멈추고, 그래도 남으면 마지막 도착 + maxDrainMs에서 멈춘다.
 */
export async function runVirtual(stage: Nt32Stage, o: { maxDrainMs: number }): Promise<Nt32Run> {
  const fake = stage.fake;
  if (!fake) throw new Error('runVirtual은 가짜 시계 무대에서만 쓴다');
  const interval = roundIntervalMs();
  const moveTo = (t: number) => {
    if (t > fake.now()) fake.advance(t - fake.now());
  };
  const ingested = { created: 0, duplicate: 0 };
  const rounds: Nt32RoundRecord[] = [];
  const lastArrivalAt = stage.bookings.at(-1)!.at;
  let next = 0;
  let lastRefresh = Number.NEGATIVE_INFINITY;
  let drainedAt: number | undefined;
  let idleRoundDone = false;
  for (const p of stage.pods) await p.guard.refresh();
  lastRefresh = fake.now();
  for (let roundAt = stage.cfg.startMs + interval; ; roundAt += interval) {
    while (next < stage.bookings.length && stage.bookings[next]!.at <= roundAt) {
      const b = stage.bookings[next]!;
      moveTo(b.at);
      const r = await stage.ingest(b);
      ingested.created += r.created;
      ingested.duplicate += r.duplicate;
      if (b.redeliver) {
        const again = await stage.ingest(b);
        ingested.created += again.created;
        ingested.duplicate += again.duplicate;
      }
      next += 1;
    }
    moveTo(roundAt);
    if (roundAt - lastRefresh >= NOTIFY_BUDGET_REFRESH_MS) {
      for (const p of stage.pods) await p.guard.refresh();
      lastRefresh = roundAt;
    }
    await Promise.all(stage.pods.map((p) => p.worker.processRound(new Date(roundAt))));
    await stage.solapi.sim.flushReports();
    const rec = await roundRecord(stage, roundAt);
    rounds.push(rec);
    if (next >= stage.bookings.length && rec.jobsLeft === 0) {
      drainedAt ??= roundAt;
      // 다 비운 뒤 빈 바퀴를 한 번 더 돌리고 멈춘다(백로그 게이지를 언제 매기든 '비면 0'을 볼 수 있게, 시험 리뷰 RV-02)
      if (rec.csOpen === 0) {
        if (idleRoundDone) break;
        idleRoundDone = true;
      }
    }
    if (roundAt > lastArrivalAt + o.maxDrainMs) break;
  }
  return { rounds, ingested, lastArrivalAt, drainedAt };
}

/**
 * L2 실제 시계 흐름: 워커·예산 가드를 운영처럼 start()하고, 열린 도착으로 예정 시각마다 입구를 부른다(앞 호출을 기다리지 않는다).
 * 예정보다 lateLimitMs 넘게 늦게 넣은 도착을 센다(1%를 넘으면 그 실행은 무효, notify §4.10.4). 끝나면 작업이 비기를 조건으로 기다린다.
 */
export async function runReal(stage: Nt32Stage, o: { maxDrainMs: number; lateLimitMs: number; pollMs: number }): Promise<Nt32Run> {
  if (stage.fake) throw new Error('runReal은 실제 시계 무대에서만 쓴다');
  for (const p of stage.pods) {
    await p.guard.refresh();
    p.guard.start();
    p.worker.start();
  }
  const ingested = { created: 0, duplicate: 0 };
  const inflight = new Set<Promise<void>>();
  let late = 0;
  let maxLateMs = 0;
  const fire = (b: Nt32Booking) => {
    const lateMs = Date.now() - b.at;
    if (lateMs > o.lateLimitMs) late += 1;
    maxLateMs = Math.max(maxLateMs, lateMs);
    const p = (async () => {
      const r = await stage.ingest(b);
      ingested.created += r.created;
      ingested.duplicate += r.duplicate;
      if (b.redeliver) {
        const again = await stage.ingest(b);
        ingested.created += again.created;
        ingested.duplicate += again.duplicate;
      }
    })().finally(() => inflight.delete(p));
    inflight.add(p);
  };
  for (const b of stage.bookings) {
    const wait = b.at - Date.now();
    if (wait > 0) await new Promise<void>((r) => setTimeout(r, wait));
    fire(b);
  }
  await Promise.all([...inflight]);
  const lastArrivalAt = stage.bookings.at(-1)!.at;
  const rounds: Nt32RoundRecord[] = [];
  let drainedAt: number | undefined;
  while (Date.now() <= lastArrivalAt + o.maxDrainMs) {
    const rec = await roundRecord(stage, Date.now());
    rounds.push(rec);
    if (rec.jobsLeft === 0) {
      drainedAt ??= rec.at;
      if (rec.csOpen === 0) {
        // 비운 뒤 운영 바퀴가 한 번 더 돌 때까지 둔다(L1과 같이 빈 바퀴의 게이지를 남긴다, RV-02)
        await new Promise<void>((r) => setTimeout(r, roundIntervalMs() + o.pollMs));
        break;
      }
    }
    await new Promise<void>((r) => setTimeout(r, o.pollMs));
  }
  for (const p of stage.pods) {
    p.worker.stop();
    p.guard.stop();
  }
  await stage.solapi.sim.settled();
  return { rounds, ingested, lastArrivalAt, drainedAt, generatorLate: { late, maxLateMs, lateLimitMs: o.lateLimitMs } };
}

/** 원장 한 행(예매 확정) */
export interface Nt32Delivery {
  dedup_key: string;
  delivery_id: string;
  account_id: string;
  target_id: string;
  channel: string;
  requested_channel: string;
  status: string;
  provider_message_id: string | null;
  provider_status: string | null;
  sent_at: Date;
  dedup_created_at: Date;
}

export interface Nt32Result {
  deliveries: Nt32Delivery[];
  dedupRows: number;
  duplicateDeliveryKeys: number;
  jobsLeft: number;
  csCases: { delivery_id: string; status: string; reason: string }[];
  ledgerCostKrw: number;
  /** 파드 레지스트리를 모두 더한 지표 값(이름 → 라벨 문자열 → 값) */
  metrics: (name: string) => { labels: Record<string, string | number>; value: number }[];
  metricsText: string;
  latencySeconds: number[];
}

/** 끝난 뒤 원장·지표를 모은다 */
export async function collectNt32(stage: Nt32Stage): Promise<Nt32Result> {
  const q = async <T>(text: string, values: unknown[] = []): Promise<T[]> => (await stage.admin.pool.query(text, values)).rows as T[];
  const one = async (text: string): Promise<number> => (await q<{ n: number }>(text))[0]!.n;
  const deliveries = await q<Nt32Delivery>(
    `select d.dedup_key, d.delivery_id::text, d.account_id::text, d.target_id, d.channel, coalesce(d.requested_channel, d.channel) as requested_channel,
            d.status, d.provider_message_id, d.provider_status, d.sent_at, dd.created_at as dedup_created_at
       from notification_delivery d join notification_dedup dd on dd.dedup_key = d.dedup_key
      where d.kind = 'BOOKING_CONFIRMED'`,
  );
  const dedupRows = await one(`select count(*)::int as n from notification_dedup where dedup_key like 'BOOKING_CONFIRMED:%'`);
  const duplicateDeliveryKeys = await one(`select count(*)::int as n from (select dedup_key from notification_delivery group by dedup_key having count(*) > 1) x`);
  const jobsLeft = await one(`select count(*)::int as n from notification_job`);
  const csCases = await q<{ delivery_id: string; status: string; reason: string }>(`select delivery_id::text, status, reason from notification_cs_case_job`);
  const snapshot = await new DrizzleNotifyUsageLedger(stage.pods[0]!.db).read(notifyUsageWindow(stage.clock.now()));
  const ledgerCostKrw = notifyCostKrwOfCounts(snapshot.monthByChannel, stage.cfg.krwPerUsd);
  const json = (await Promise.all(stage.pods.map((p) => p.registry.getMetricsAsJSON()))).flat();
  const metrics = (name: string) => json.filter((m) => m.name === name).flatMap((m) => m.values.map((v) => ({ labels: { ...v.labels } as Record<string, string | number>, value: Number(v.value) })));
  const metricsText = (await Promise.all(stage.pods.map((p) => p.registry.metrics()))).join('\n');
  const latencySeconds = deliveries.filter((d) => d.status === 'SENT').map((d) => (d.sent_at.getTime() - d.dedup_created_at.getTime()) / SECOND);
  return { deliveries, dedupRows, duplicateDeliveryKeys, jobsLeft, csCases, ledgerCostKrw, metrics, metricsText, latencySeconds };
}

/** 가까운 순위 백분위(p는 0~1) */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) throw new Error('표본이 없다');
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]!;
}

/** 원장 SENT 행의 채널별 수 × 정본 단가(§4.10.4). 반올림하지 않는다 */
export function canonCostKrw(deliveries: readonly Nt32Delivery[], krwPerUsd: number): number {
  const unit = NT32_UNIT_KRW(krwPerUsd);
  let total = 0;
  for (const d of deliveries) {
    if (d.status !== 'SENT') continue;
    const price = (unit as Record<string, number>)[d.channel];
    if (price === undefined) throw new Error(`단가를 모르는 채널: ${d.channel}`);
    total += price;
  }
  return total;
}

/** 글 안에서 이메일·전화번호 꼴과 UUID를 뽑는다(라벨·로그 개인정보 확인용) */
export function piiTokens(text: string): { emails: Set<string>; phones: Set<string>; uuids: Set<string> } {
  return {
    emails: new Set(text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []),
    phones: new Set(text.match(/(?:\+8210|010)\d{8}/g) ?? []),
    uuids: new Set((text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? []).map((u) => u.toLowerCase())),
  };
}

export const NT32_MINUTE = MINUTE;
