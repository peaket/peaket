// 대량 발송의 저장소와 회차 읽기 포트(notify §4.2, docs/data.md notification_broadcast·notification_broadcast_chunk).
import type { BroadcastEvent, BroadcastPhase, BroadcastWindow } from './broadcast.js';
import type { NotificationSubscription, PushSubscriptionRecord } from './fan-notify-records.js';
import type { SubscriptionKind } from './fan-notify.js';

export type BroadcastStatus = 'SCHEDULED' | 'RUNNING' | 'DONE' | 'CANCELLED';

export interface Broadcast extends BroadcastWindow {
  id: string;
  eventId: string;
  phase: BroadcastPhase;
  version: string;
  status: BroadcastStatus;
  /** 이 시각까지 만든 신청을 조각에 넣었다. 조각을 아직 만들지 않았으면 null */
  subscribedUntil: Date | null;
  /** 그 뒤 신청을 낱건으로 보낸 곳까지의 시각 */
  lateUntil: Date | null;
}

export interface ChunkLease {
  broadcast: Broadcast;
  chunkNo: number;
  /** 신청 ID 범위 [idFrom, idTo). 마지막 조각은 idTo가 null */
  idFrom: string;
  idTo: string | null;
  sentUpto: string | null;
  /** 임대마다 오른다. 임대를 잃은 워커의 쓰기를 막는 울타리다 */
  attempt: number;
}

export interface ChunkProgress {
  sentUpto: string;
  sent: number;
  skipped: number;
  failed: number;
  gone: number;
  /** 취소표 보낸 횟수를 올릴 신청(이메일 단계만) */
  countSends: readonly string[];
  /** 404·410·403으로 끝난 웹 푸시 구독 */
  goneSubscriptions: readonly string[];
}

export interface PlanInput extends BroadcastWindow {
  id: string;
  eventId: string;
  phase: BroadcastPhase;
  version: string;
  subscribedUntil: Date;
  chunkSize: number;
  slotAt(chunkNo: number): Date;
}

export interface BroadcastStat {
  phase: BroadcastPhase;
  eventId: string;
  /** 보낼 때가 지났는데 아무도 맡지 않은 가장 오래된 조각(또는 계획하지 못한 차례)의 나이. 없으면 0 */
  behindSeconds: number;
  /** 끝난 조각의 비율 */
  progress: number;
}

export interface BroadcastStore {
  countTargets(eventId: string, kind: SubscriptionKind, subscribedUntil: Date): Promise<number>;
  /**
   * 발송 행과 조각을 한 트랜잭션에 만든다. 같은 (회차, 단계, 판)이 이미 계획됐으면 false다.
   * 취소표 차례처럼 행이 먼저 있으면 그 행의 창을 고치고 조각만 만든다
   */
  plan(p: PlanInput): Promise<boolean>;
  /**
   * 취소표 차례를 잡는다. 앞 차례 시작에서 gapMs 안이면 그 뒤로 미뤄 하나만 둔다(merged).
   * 이미 본 판매 상태 판이면 duplicate다(Kafka가 같은 사건을 다시 줄 수 있다)
   */
  scheduleCancelRound(o: { ids: { push: string; email: string }; eventId: string; saleVersion: number; now: Date; gapMs: number; usefulMs: number }): Promise<'scheduled' | 'merged' | 'duplicate'>;
  /** 시작할 때가 됐는데 조각이 없는 취소표 차례 */
  listUnplanned(now: Date): Promise<Broadcast[]>;
  /** 취소되지 않았고 쓸모 기한이 남은 오픈 알림 발송(끝난 것도 늦은 신청 때문에 준다) */
  listLiveOpen(now: Date): Promise<Broadcast[]>;
  find(b: { eventId: string; phase: BroadcastPhase; version: string }): Promise<Broadcast | undefined>;
  /** 끝나지 않은 발송과 조각을 CANCELLED로 한다. 보내던 조각은 다음 체크포인트에서 멈춘다 */
  cancel(ids: readonly string[], now: Date): Promise<void>;

  leaseChunk(now: Date, leaseMs: number): Promise<ChunkLease | undefined>;
  /** 임대를 풀고 그 시각에 다시 집히게 한다 */
  deferChunk(lease: ChunkLease, until: Date): Promise<void>;
  /** 조각의 남은 신청(신청 ID 순). ids를 주면 그 가운데 지금도 살아 있는 것만 */
  readTargets(lease: ChunkLease, o: { limit: number; ids?: readonly string[] }): Promise<NotificationSubscription[]>;
  /** 진행을 적고 임대를 늘린다. 임대를 잃었거나 취소됐으면 아무것도 쓰지 않고 false다 */
  checkpoint(lease: ChunkLease, p: ChunkProgress, now: Date, leaseMs: number): Promise<boolean>;
  /** 조각을 끝낸다. EXPIRED면 보내지 않은 신청 수를 만료로 센다. 그 수를 돌려준다 */
  finishChunk(lease: ChunkLease, status: 'DONE' | 'EXPIRED', now: Date): Promise<number>;

  listLateSubscriptions(b: Broadcast, until: Date, limit: number): Promise<NotificationSubscription[]>;
  saveLateUntil(id: string, at: Date): Promise<void>;
  /** 이 회차의 다른 판 ① 이메일을 이미 받은 계정 */
  accountsEmailedBefore(eventId: string, version: string, accountIds: readonly string[]): Promise<ReadonlySet<string>>;
  listPushSubscriptionsOf(accountIds: readonly string[]): Promise<PushSubscriptionRecord[]>;
  stats(now: Date): Promise<BroadcastStat[]>;
}

export interface BroadcastEvents {
  find(eventId: string): Promise<BroadcastEvent | undefined>;
  /** `(from, until]` 안에 여는, 판매 승인이 살아 있고 취소되지 않은 회차 */
  listOpening(from: Date, until: Date): Promise<BroadcastEvent[]>;
  /** 아직 열지 않았는데 취소된 회차 가운데 오픈 알림 신청이 남은 것 */
  listCancelledBeforeOpen(now: Date): Promise<BroadcastEvent[]>;
  /** since 뒤에 관제가 지금의 오픈 시각으로 미룬, 아직 오픈 전인 회차(ADR-0706) */
  listDelayed(since: Date, now: Date): Promise<BroadcastEvent[]>;
  /** `(from, until]`에 추가 오픈이 예정된, 판매 승인이 살아 있고 취소되지 않은 회차(ADR-0707) */
  listExtraOpening(from: Date, until: Date): Promise<BroadcastEvent[]>;
  /** 판매가 끝난 회차의 취소표 신청을 끝낸다(SALE_ENDED). 끝낸 수를 돌려준다 */
  endPastSale(now: Date): Promise<number>;
  /** 그 회차를 예매한 사람의 취소표 신청을 끝낸다(BOOKED). 예매 뒤에 만든 신청은 그대로 둔다 */
  endOnBooking(accountId: string, eventId: string, bookedAt: Date): Promise<void>;
}

export interface BroadcastSignals {
  broadcastStats(stats: readonly BroadcastStat[]): void;
  broadcastExpired(phase: BroadcastPhase, count: number): void;
}
