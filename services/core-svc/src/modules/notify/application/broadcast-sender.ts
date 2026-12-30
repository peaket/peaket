// 대량 발송 조각을 보낸다(notify §4.2 '조각 처리', ADR-0557). 조각을 임대해 신청 100명씩 보내고 체크포인트를 적는다.
// 워커가 죽으면 임대가 끝난 뒤 다른 워커가 체크포인트 다음부터 잇는다. 이메일은 중복 키가 있는 낱건 작업으로 넘기므로 두 번 가지 않고,
// 웹 푸시는 마지막 체크포인트 뒤 100명까지 한 번 더 갈 수 있으나 Topic·tag가 같아 화면에는 하나로 보인다.
import type { Clock } from '@peaket/platform';
import {
  broadcastOfDedupKey,
  broadcastVars,
  broadcastVerdict,
  CHECKPOINT_SIZE,
  CHUNK_LEASE_MS,
  CHUNK_SIZE,
  isCancelPhase,
  isPushPhase,
  MIN_REMAINING_MS,
  noticeKindOfPhase,
  CANCEL_MAX_SENDS,
  type BroadcastEvent,
} from '../domain/broadcast.js';
import type { BroadcastEvents, BroadcastSignals, BroadcastStore, ChunkLease, ChunkProgress } from '../domain/broadcast-ports.js';
import type { FanNotifyStore, PushTransport, Recipient, RecipientDirectory, VapidConfig } from '../domain/fan-notify-ports.js';
import type { NotificationSubscription, PushSubscriptionRecord } from '../domain/fan-notify-records.js';
import { DEFAULT_SUBSCRIPTION_CHANNELS, isNightKst, messageOf, type Vars } from '../domain/fan-notify.js';
import { encryptWebPush, pushTopic, pushTtlUrgency, vapidAuthorization } from '../domain/push-crypto.js';
import { enqueueOne, type BroadcastPlanner } from './broadcast-planner.js';

/** 계획 바퀴 간격 [가정] */
const PLAN_INTERVAL_MS = 30_000;
/** 보낼 조각을 찾는 간격 [가정] */
const SEND_INTERVAL_MS = 1_000;
/** 파드 하나가 함께 보내는 조각 수 [가정] */
const CHUNK_LANES = 2;
/** 조각 하나에서 웹 푸시를 함께 보내는 신청 수 [가정] */
const PUSH_CONCURRENCY = 32;
/** 조각 하나에서 낱건 작업을 함께 넣는 수 [가정]. 발송기 DB 풀을 다 쓰지 않게 작게 둔다 */
const ENQUEUE_CONCURRENCY = 2;
/** 좌석이 모두 홀드 중이거나 의존 서비스가 답하지 않을 때 그 조각을 미루는 시간 [가정] */
const DEFER_MS = 10_000;

export interface BroadcastSenderDeps {
  readonly store: BroadcastStore;
  readonly events: BroadcastEvents;
  readonly ledger: Pick<FanNotifyStore, 'enqueue'>;
  readonly recipients: RecipientDirectory;
  readonly push: PushTransport;
  readonly vapid?: VapidConfig;
  /** BroadcastPlannerDeps.sms와 같은 값 */
  readonly sms?: boolean;
  readonly topicKey: string;
  readonly clock: Clock;
  readonly signals?: Partial<BroadcastSignals> & { suppressed(reason: 'night' | 'channel'): void };
  readonly log?: (line: Record<string, unknown>) => void;
}

type Outcome = 'sent' | 'skipped' | 'failed';
/** 기기 하나에 보낸 결과. gone은 구독이 끝난 기기다 */
type DeviceResult = 'delivered' | 'gone' | 'retryable' | 'rejected';

function deviceResultOf(status: number): DeviceResult {
  if (status >= 200 && status < 300) return 'delivered';
  if (status === 404 || status === 410 || status === 403) return 'gone';
  if (status === 429 || status >= 500) return 'retryable';
  return 'rejected';
}

/** 한 신청의 기기들에 똑같이 보내는 알림 */
interface PushNotice {
  readonly kind: ReturnType<typeof noticeKindOfPhase>;
  readonly topic: string;
  readonly plaintext: string;
  readonly urgency: ReturnType<typeof pushTtlUrgency>['urgency'];
  readonly ttl: string;
}

export class BroadcastSender {
  constructor(private readonly d: BroadcastSenderDeps) {}

  /** 보낼 때가 된 조각 하나를 처리한다. 맡을 조각이 없으면 false */
  async runChunk(): Promise<boolean> {
    const lease = await this.d.store.leaseChunk(this.#now(), CHUNK_LEASE_MS);
    if (!lease) return false;
    try {
      await this.#send(lease);
    } catch (e) {
      // 적은 체크포인트까지는 끝난 일이다. 임대를 풀어 잠시 뒤 그 다음부터 잇는다
      this.d.log?.({ level: 'error', kind: 'notify-broadcast-chunk-error', broadcastId: lease.broadcast.id, chunkNo: lease.chunkNo, error: e instanceof Error ? e.message : String(e) });
      await this.d.store.deferChunk(lease, new Date(this.d.clock.now() + DEFER_MS));
    }
    return true;
  }

  async #send(lease: ChunkLease): Promise<void> {
    const b = lease.broadcast;
    const targets = await this.d.store.readTargets(lease, { limit: CHUNK_SIZE });
    let people: Map<string, Recipient> | undefined;
    let emailedBefore: ReadonlySet<string> = new Set();
    for (let i = 0; i < targets.length; i += CHECKPOINT_SIZE) {
      const now = this.#now();
      if (b.expiresAt.getTime() - now.getTime() < MIN_REMAINING_MS) return this.#expire(lease);
      // 보내는 동안 다시 매진되거나 일정이 바뀔 수 있어 묶음마다 다시 본다
      const event = await this.d.events.find(b.eventId);
      const verdict = broadcastVerdict(b, event, now);
      if (verdict === 'cancel') return this.d.store.cancel([b.id], now);
      if (verdict === 'wait') return this.d.store.deferChunk(lease, new Date(now.getTime() + DEFER_MS));
      if (!people) {
        const accounts = targets.map((s) => s.accountId);
        people = new Map((await this.d.recipients.getMany(accounts, false)).map((r) => [r.accountId, r]));
        if (b.phase === 'OPEN_EMAIL') emailedBefore = await this.d.store.accountsEmailedBefore(b.eventId, b.version, accounts);
      }
      const page = targets.slice(i, i + CHECKPOINT_SIZE);
      // 그 사이 끈 신청에는 보내지 않는다
      const live = new Map((await this.d.store.readTargets(lease, { limit: CHECKPOINT_SIZE, ids: page.map((s) => s.id) })).map((s) => [s.id, s]));
      const progress = await this.#page(lease, event!, page, live, people, emailedBefore);
      if (!(await this.d.store.checkpoint(lease, progress, this.#now(), CHUNK_LEASE_MS))) return;
      lease.sentUpto = progress.sentUpto;
    }
    await this.d.store.finishChunk(lease, 'DONE', this.#now());
  }

  async #page(lease: ChunkLease, event: BroadcastEvent, page: readonly NotificationSubscription[], live: ReadonlyMap<string, NotificationSubscription>, people: ReadonlyMap<string, Recipient>, emailedBefore: ReadonlySet<string>): Promise<ChunkProgress> {
    const b = lease.broadcast;
    const push = isPushPhase(b.phase);
    const devices = new Map<string, PushSubscriptionRecord[]>();
    if (push) for (const p of await this.d.store.listPushSubscriptionsOf([...live.values()].map((s) => s.accountId))) devices.set(p.accountId, [...(devices.get(p.accountId) ?? []), p]);
    const gone: string[] = [];
    const counted: string[] = [];
    const tally: Record<Outcome, number> = { sent: 0, skipped: 0, failed: 0 };
    const one = async (id: string): Promise<Outcome> => {
      const s = live.get(id);
      const person = s && people.get(s.accountId);
      if (!s || !person || person.status !== 'ACTIVE') return 'skipped';
      if (b.phase === 'OPEN_VERIFY_PUSH' && person.verified) return 'skipped';
      const last = isCancelPhase(b.phase) && (push ? s.endReason === 'SENT_MAX' : s.sentCount + 1 >= CANCEL_MAX_SENDS);
      const vars = broadcastVars(b.phase, event, { verified: person.verified, rescheduled: emailedBefore.has(s.accountId), last });
      if (push) return this.#push(lease, s, devices.get(s.accountId) ?? [], vars, gone);
      const at = this.#now();
      await enqueueOne(this.d.ledger, b, s, vars, at, at, this.d.sms);
      if (b.phase === 'CANCEL_EMAIL') counted.push(s.id);
      return 'sent';
    };
    let next = 0;
    const lane = async (): Promise<void> => {
      while (next < page.length) tally[await one(page[next++]!.id)] += 1;
    };
    await Promise.all(Array.from({ length: Math.min(push ? PUSH_CONCURRENCY : ENQUEUE_CONCURRENCY, page.length) }, lane));
    return { sentUpto: page.at(-1)!.id, ...tally, gone: gone.length, countSends: counted, goneSubscriptions: gone };
  }

  async #push(lease: ChunkLease, s: NotificationSubscription, devices: readonly PushSubscriptionRecord[], vars: Vars, gone: string[]): Promise<Outcome> {
    const b = lease.broadcast;
    if (!(s.channels && s.channels.length > 0 ? s.channels : DEFAULT_SUBSCRIPTION_CHANNELS).includes('WEB_PUSH')) {
      this.d.signals?.suppressed('channel');
      return 'skipped';
    }
    // 밤 판정은 보내는 그 순간의 시각으로 한다(notify §7.3)
    const now = this.#now();
    if (isNightKst(now.getTime()) && !s.nightPush) {
      this.d.signals?.suppressed('night');
      return 'skipped';
    }
    if (devices.length === 0 || !this.d.vapid) return 'skipped';
    const notice = this.#pushNotice(b, vars, now);
    const seen = new Set<DeviceResult>();
    for (const device of devices) {
      const result = await this.#pushToDevice(this.d.vapid, notice, device, now);
      seen.add(result);
      if (result === 'gone') gone.push(device.id);
    }
    if (seen.has('delivered')) return 'sent';
    if (seen.has('retryable')) {
      // 한 기기에도 닿지 못하면 낱건으로 넘긴다. Retry-After와 다시 보내기는 발송 워커가 쓸모 기한 안에서 맡는다(notify §10)
      await enqueueOne(this.d.ledger, b, s, vars, now, now);
      return 'sent';
    }
    return seen.has('rejected') ? 'failed' : 'skipped';
  }

  #pushNotice(b: ChunkLease['broadcast'], vars: Vars, now: Date): PushNotice {
    const kind = noticeKindOfPhase(b.phase);
    const msg = messageOf(kind, vars);
    const topic = pushTopic(this.d.topicKey, kind, b.eventId);
    const plaintext = JSON.stringify({ v: 1, kind, title: msg.title, body: msg.body, ...(msg.url ? { url: msg.url } : {}), tag: topic });
    const { urgency } = pushTtlUrgency(kind);
    const ttl = String(Math.max(0, Math.floor((b.expiresAt.getTime() - now.getTime()) / 1_000)));
    return { kind, topic, plaintext, urgency, ttl };
  }

  async #pushToDevice(vapid: VapidConfig, { kind, topic, plaintext, urgency, ttl }: PushNotice, device: PushSubscriptionRecord, now: Date): Promise<DeviceResult> {
    try {
      const r = await this.d.push.send({
        endpoint: device.endpoint,
        headers: { ttl, urgency, topic, authorization: vapidAuthorization(vapid, new URL(device.endpoint).origin, now.getTime()), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream' },
        body: encryptWebPush(plaintext, device.p256dh, device.auth),
        subscriptionKey: device.endpointHash,
        service: device.service,
      });
      const result = deviceResultOf(r.status);
      if (result === 'rejected') this.d.log?.({ level: 'error', kind: 'notify-push-rejected', service: device.service, status: r.status, noticeKind: kind });
      return result;
    } catch {
      return 'retryable';
    }
  }

  async #expire(lease: ChunkLease): Promise<void> {
    const left = await this.d.store.finishChunk(lease, 'EXPIRED', this.#now());
    if (left > 0) this.d.signals?.broadcastExpired?.(lease.broadcast.phase, left);
    this.d.log?.({ level: 'error', kind: 'notify-broadcast-expired', broadcastId: lease.broadcast.id, phase: lease.broadcast.phase, eventId: lease.broadcast.eventId, chunkNo: lease.chunkNo, unsent: left });
  }

  #now(): Date {
    return new Date(this.d.clock.now());
  }
}

/** 계획과 보내기를 주기로 돌린다. 조각 임대가 파드 사이의 겹침을 막으므로 모든 파드가 켠다 */
export class BroadcastLoop {
  #timer: NodeJS.Timeout | undefined;
  #running = false;
  #stopped = false;
  #nextPlanMs = 0;
  #isPaused: () => boolean = () => false;

  constructor(private readonly d: { planner: BroadcastPlanner; sender: BroadcastSender; clock: Clock; log?: (line: Record<string, unknown>) => void }) {}

  /** 관제가 멈춘 동안 새 묶음을 맡지 않는다(명령 9). 보낼 수 있는 시간이 지난 묶음은 다시 켠 뒤에도 보내지 않는다 */
  pauseWhile(isPaused: () => boolean): void {
    this.#isPaused = isPaused;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), SEND_INTERVAL_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async tick(): Promise<void> {
    if (this.#running || this.#isPaused()) return;
    this.#running = true;
    try {
      const now = this.d.clock.now();
      if (now >= this.#nextPlanMs) {
        this.#nextPlanMs = now + PLAN_INTERVAL_MS;
        await this.d.planner.runOnce(new Date(now)).catch((e) => this.#error('plan', e));
      }
      const lane = async (): Promise<void> => {
        // 멈추면 새 조각을 맡지 않는다. 긴 발송 중에도 계획 바퀴를 거르지 않게 간격마다 돌아 나온다
        while (!this.#stopped && !this.#isPaused() && this.d.clock.now() < this.#nextPlanMs && (await this.d.sender.runChunk()));
      };
      await Promise.all(Array.from({ length: CHUNK_LANES }, lane)).catch((e) => this.#error('send', e));
    } finally {
      this.#running = false;
    }
  }

  #error(stage: string, e: unknown): void {
    this.d.log?.({ level: 'error', kind: 'notify-broadcast-loop-error', stage, error: e instanceof Error ? e.message : String(e) });
  }
}

/** 같은 발송의 판정을 다시 읽지 않는 시간 [가정] */
const GUARD_CACHE_MS = 5_000;

/** 대량 발송이 만든 낱건 작업을 보내기 직전에 다시 본다. 그 사이 매진·취소·일정 변경이면 보내지 않는다 */
export class BroadcastJobGuard {
  readonly #seen = new Map<string, { at: number; allowed: boolean }>();

  constructor(private readonly d: { store: Pick<BroadcastStore, 'find'>; events: Pick<BroadcastEvents, 'find'> }) {}

  async allows(dedupKey: string, now: Date): Promise<boolean> {
    const b = broadcastOfDedupKey(dedupKey);
    if (!b) return true;
    const key = `${b.phase}:${b.eventId}:${b.version}`;
    const seen = this.#seen.get(key);
    if (seen && now.getTime() - seen.at < GUARD_CACHE_MS) return seen.allowed;
    const [broadcast, event] = await Promise.all([this.d.store.find(b), this.d.events.find(b.eventId)]);
    // 잠깐 모두 홀드 중인 것은 매진이 아니라 보낸다
    const allowed = broadcast !== undefined && broadcast.status !== 'CANCELLED' && broadcastVerdict(b, event, now) !== 'cancel';
    if (this.#seen.size > 1_000) this.#seen.clear();
    this.#seen.set(key, { at: now.getTime(), allowed });
    return allowed;
  }
}
