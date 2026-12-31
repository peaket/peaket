// 대량 발송 계획(notify §5.6·§6, ADR-0557). 30초마다 돌며 때가 된 단계를 계획하고, 일정이 바뀌거나 취소·중지된 발송을 거둔다.
// 여러 파드가 함께 돌아도 같은 (회차, 단계, 판)은 한 번만 계획된다(저장소의 유일 제약). 파드가 죽으면 다음 바퀴나 다른 파드가 이어 한다.
import { type Clock, uuidv7 } from '@peaket/platform';
import {
  broadcastDedupKey,
  broadcastVars,
  broadcastVerdict,
  CANCEL_ROUND_GAP_MS,
  CANCEL_USEFUL_MS,
  CHUNK_SIZE,
  DELAYED_NEWS_MS,
  DELAYED_PHASES,
  EXTRA_OPEN_LOOKAHEAD_MS,
  EXTRA_OPEN_PHASES,
  extraOpenLateUntil,
  extraOpenVersionOf,
  chunkSlotAt,
  isPushPhase,
  lateUntil,
  noticeKindOfPhase,
  OPEN_LOOKAHEAD_MS,
  OPEN_PHASES,
  openVersionOf,
  planCancelWindow,
  planExtraOpenWindow,
  planOpenCancelledWindow,
  planOpenDelayedWindow,
  planOpenWindow,
  SETTLE_MS,
  subscriptionKindOfPhase,
  type BroadcastEvent,
  type BroadcastPhase,
  type BroadcastWindow,
  type ExtraOpenPhase,
  type OpenPhase,
} from '../domain/broadcast.js';
import type { Broadcast, BroadcastEvents, BroadcastSignals, BroadcastStore } from '../domain/broadcast-ports.js';
import type { FanNotifyStore, RecipientDirectory } from '../domain/fan-notify-ports.js';
import type { NotificationSubscription } from '../domain/fan-notify-records.js';
import { subscriptionChannelsOf } from '../domain/fan-notify.js';

/** 늦은 신청을 한 번에 읽는 수. identity 묶음 조회 상한과 같다 */
const LATE_BATCH = 500;

export interface BroadcastPlannerDeps {
  readonly store: BroadcastStore;
  readonly events: BroadcastEvents;
  /** 낱건 작업을 넣는 발송 원장 */
  readonly ledger: Pick<FanNotifyStore, 'enqueue'>;
  readonly recipients: RecipientDirectory;
  readonly clock: Clock;
  /** 조각 시각을 흩는 비밀 키(base64url) */
  readonly slotKey: string;
  /** 휴대폰 채널을 고른 사람에게 문자도 보낼지. 쓰지 않기로 정해 꺼 둔다(PEAKET_NOTIFY_SUBSCRIPTION_SMS, ADR-0557 결정 8) */
  readonly sms?: boolean;
  readonly signals?: Partial<BroadcastSignals>;
  readonly log?: (line: Record<string, unknown>) => void;
}

export class BroadcastPlanner {
  constructor(private readonly d: BroadcastPlannerDeps) {}

  /** 매진이 풀렸다는 사건(trade.seats EventSaleChanged SOLD_OUT → ON_SALE)에서 부른다 */
  async saleReopened(o: { eventId: string; saleVersion: number }): Promise<'scheduled' | 'merged' | 'duplicate'> {
    const result = await this.d.store.scheduleCancelRound({
      ids: { push: uuidv7(this.d.clock), email: uuidv7(this.d.clock) },
      eventId: o.eventId,
      saleVersion: o.saleVersion,
      now: new Date(this.d.clock.now()),
      gapMs: CANCEL_ROUND_GAP_MS,
      usefulMs: CANCEL_USEFUL_MS,
    });
    this.d.log?.({ kind: 'notify-cancel-round', eventId: o.eventId, saleVersion: o.saleVersion, result });
    return result;
  }

  /** 한 바퀴. 회차 하나의 실패가 다른 회차를 막지 않는다 */
  async runOnce(now: Date): Promise<void> {
    await this.#each(await this.d.store.listLiveOpen(now), (b) => this.#reviewOpen(b, now));
    await this.#each(await this.d.events.listOpening(now, new Date(now.getTime() + OPEN_LOOKAHEAD_MS)), async (e) => {
      for (const phase of OPEN_PHASES) await this.#planOpen(phase, e, now);
    });
    await this.#each(await this.d.events.listCancelledBeforeOpen(now), (e) => this.#plan('OPEN_CANCELLED_EMAIL', 'cancelled', e.eventId, now, (n) => planOpenCancelledWindow(now, n)));
    await this.#each(await this.d.events.listDelayed(new Date(now.getTime() - DELAYED_NEWS_MS), now), async (e) => {
      for (const phase of DELAYED_PHASES) await this.#plan(phase, openVersionOf(e), e.eventId, now, (n) => planOpenDelayedWindow(phase, e, now, n));
    });
    await this.#each(await this.d.events.listExtraOpening(now, new Date(now.getTime() + EXTRA_OPEN_LOOKAHEAD_MS)), async (e) => {
      for (const phase of EXTRA_OPEN_PHASES) await this.#planExtraOpen(phase, e, now);
    });
    await this.#each(await this.d.store.listUnplanned(now), (b) => this.#planRound(b, now));
    await this.d.events.endPastSale(now);
    this.d.signals?.broadcastStats?.(await this.d.store.stats(now));
  }

  /** 살아 있는 오픈 알림 발송: 일정이 바뀌었거나 취소·중지면 거두고, 아니면 계획 뒤 신청한 사람을 챙긴다 */
  async #reviewOpen(b: Broadcast, now: Date): Promise<void> {
    const e = await this.d.events.find(b.eventId);
    if (broadcastVerdict(b, e, now) !== 'send') {
      await this.d.store.cancel([b.id], now);
      this.d.log?.({ kind: 'notify-broadcast-cancelled', broadcastId: b.id, phase: b.phase, eventId: b.eventId });
      return;
    }
    // 취소와 미루기 소식은 뒤늦게 신청한 사람에게 보내지 않는다
    const until = lateUntilOf(b.phase, e!);
    if (until) await this.#late(b, until, e!, now);
  }

  async #planExtraOpen(phase: ExtraOpenPhase, e: BroadcastEvent, now: Date): Promise<void> {
    const opensAt = e.extraOpenAt;
    if (!opensAt || !planExtraOpenWindow(phase, opensAt, now, 0)) return;
    await this.#plan(phase, extraOpenVersionOf(opensAt), e.eventId, now, (n) => planExtraOpenWindow(phase, opensAt, now, n));
  }

  async #planOpen(phase: OpenPhase, e: BroadcastEvent, now: Date): Promise<void> {
    if (!planOpenWindow(phase, e, now, 0)) return;
    await this.#plan(phase, openVersionOf(e), e.eventId, now, (n) => planOpenWindow(phase, e, now, n));
  }

  async #planRound(b: Broadcast, now: Date): Promise<void> {
    const verdict = broadcastVerdict(b, await this.d.events.find(b.eventId), now);
    if (verdict === 'cancel') return this.d.store.cancel([b.id], now);
    // 남은 좌석이 모두 홀드 중이면 다음 바퀴에 다시 본다
    if (verdict === 'send') await this.#plan(b.phase, b.version, b.eventId, now, (n) => planCancelWindow(now, n), true);
  }

  async #plan(phase: BroadcastPhase, version: string, eventId: string, now: Date, windowOf: (targets: number) => BroadcastWindow | null, scheduled = false): Promise<void> {
    if (!scheduled && (await this.d.store.find({ eventId, phase, version }))) return;
    const subscribedUntil = new Date(now.getTime() - SETTLE_MS);
    const targets = await this.d.store.countTargets(eventId, subscriptionKindOfPhase(phase), subscribedUntil);
    const window = windowOf(targets);
    if (!window) return;
    const id = uuidv7(this.d.clock);
    // 조각 시각은 (회차, 단계, 판)으로 흩는다. 행이 먼저 있는 취소표 차례도 같은 값을 쓴다
    const seed = `${eventId}:${phase}:${version}`;
    const created = await this.d.store.plan({ id, eventId, phase, version, ...window, subscribedUntil, chunkSize: CHUNK_SIZE, slotAt: (no) => chunkSlotAt(this.d.slotKey, seed, no, window) });
    if (created) this.d.log?.({ kind: 'notify-broadcast-planned', phase, eventId, version, targets, start: window.start.toISOString(), end: window.end.toISOString() });
  }

  /** 계획 뒤에 신청한 사람은 낱건으로 받는다(notify §5.6 '늦은 신청'). 중복 키가 있어 다시 돌아도 한 번이다 */
  async #late(b: Broadcast, lastAt: Date, e: BroadcastEvent, now: Date): Promise<void> {
    if (!b.lateUntil || now >= lastAt) return;
    const until = new Date(now.getTime() - SETTLE_MS);
    const rows = await this.d.store.listLateSubscriptions(b, until, LATE_BATCH);
    if (rows.length > 0) {
      const people = new Map((await this.d.recipients.getMany(rows.map((r) => r.accountId), false)).map((r) => [r.accountId, r]));
      const at = now > b.start ? now : b.start;
      for (const s of rows) {
        const r = people.get(s.accountId);
        if (!r || r.status !== 'ACTIVE' || (b.phase === 'OPEN_VERIFY_PUSH' && r.verified)) continue;
        await enqueueOne(this.d.ledger, b, s, broadcastVars(b.phase, e, { verified: r.verified }), at, now, this.d.sms);
      }
    }
    // 다 읽지 못했으면 마지막 줄의 시각에서 다시 읽는다(같은 시각의 줄은 중복 키가 거른다)
    const next = rows.length < LATE_BATCH ? until : new Date(rows.at(-1)!.createdAt.getTime() - 1);
    if (next > b.lateUntil) await this.d.store.saveLateUntil(b.id, next);
  }

  async #each<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
    for (const item of items) {
      try {
        await run(item);
      } catch (e) {
        this.d.log?.({ level: 'error', kind: 'notify-broadcast-plan-error', error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
}

/** 뒤늦게 신청한 사람에게도 보내는 단계면 그 마지막 시각. 취소·미루기 소식과 취소표는 아니다 */
function lateUntilOf(phase: BroadcastPhase, e: BroadcastEvent): Date | undefined {
  const open = OPEN_PHASES.find((p) => p === phase);
  if (open) return lateUntil(open, e);
  const extra = EXTRA_OPEN_PHASES.find((p) => p === phase);
  return extra && e.extraOpenAt ? extraOpenLateUntil(extra, e.extraOpenAt) : undefined;
}

/** 신청 하나의 낱건 작업. 웹 푸시 단계는 웹 푸시 하나, 이메일 단계는 이메일과(sms를 켰고 휴대폰을 골랐으면) 문자다. 작업을 만들었거나 이미 있으면 true */
export async function enqueueOne(ledger: Pick<FanNotifyStore, 'enqueue'>, b: Broadcast, s: NotificationSubscription, vars: ReturnType<typeof broadcastVars>, at: Date, now: Date, sms = false): Promise<boolean> {
  const channels = subscriptionChannelsOf(s);
  const wanted = isPushPhase(b.phase) ? (channels.includes('WEB_PUSH') ? (['WEB_PUSH'] as const) : []) : sms && channels.includes('PHONE') ? (['EMAIL', 'SMS'] as const) : (['EMAIL'] as const);
  for (const channel of wanted) {
    await ledger.enqueue(
      { dedupKey: broadcastDedupKey(b, s.accountId, channel), kind: noticeKindOfPhase(b.phase), targetId: b.eventId, accountId: s.accountId, channel, vars, status: 'PENDING', attempts: 0, nextAttemptAt: at, leaseUntil: null, expiresAt: b.expiresAt, createdAt: now },
      now,
    );
  }
  return wanted.length > 0;
}
