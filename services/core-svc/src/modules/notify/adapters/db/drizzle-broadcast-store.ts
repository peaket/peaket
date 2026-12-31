// 대량 발송의 PostgreSQL 저장소(notification_broadcast·notification_broadcast_chunk, 0097). 발송기 역할(core_notify) 연결로 쓴다.
// 여러 파드가 함께 돌아도 유일 제약(회차·단계·판)이 계획을, SKIP LOCKED 임대와 attempt_count 울타리가 조각을 한 번만 하게 한다.
import { sql, type SQL } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';
import { CANCEL_MAX_SENDS, subscriptionKindOfPhase, type BroadcastEvent, type BroadcastPhase } from '../../domain/broadcast.js';
import type { Broadcast, BroadcastEvents, BroadcastStat, BroadcastStatus, BroadcastStore, ChunkLease, ChunkProgress, PlanInput } from '../../domain/broadcast-ports.js';
import type { NotificationSubscription, PushSubscriptionRecord } from '../../domain/fan-notify-records.js';
import type { SubscriptionChannel, SubscriptionEndReason, SubscriptionKind, SubscriptionStatus } from '../../domain/fan-notify.js';

type Time = Date | string;
const date = (v: Time): Date => new Date(v);
const dateOrNull = (v: Time | null): Date | null => (v === null ? null : new Date(v));
const uuids = (ids: readonly string[]): SQL => sql`(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;

type BroadcastRow = {
  id: string;
  event_id: string;
  phase: BroadcastPhase;
  version: string;
  window_start: Time;
  window_end: Time;
  expires_at: Time;
  status: BroadcastStatus;
  subscribed_until: Time | null;
  late_until: Time | null;
};
const broadcastOf = (r: BroadcastRow): Broadcast => ({
  id: r.id,
  eventId: r.event_id,
  phase: r.phase,
  version: r.version,
  start: date(r.window_start),
  end: date(r.window_end),
  expiresAt: date(r.expires_at),
  status: r.status,
  subscribedUntil: dateOrNull(r.subscribed_until),
  lateUntil: dateOrNull(r.late_until),
});

type SubscriptionRow = {
  id: string;
  account_id: string;
  event_id: string;
  kind: SubscriptionKind;
  night_push: boolean;
  channels: SubscriptionChannel[];
  sent_count: number;
  status: SubscriptionStatus;
  end_reason: SubscriptionEndReason | null;
  created_at: Time;
  updated_at: Time;
};
const subscriptionOf = (r: SubscriptionRow): NotificationSubscription => ({
  id: r.id,
  accountId: r.account_id,
  eventId: r.event_id,
  kind: r.kind,
  nightPush: r.night_push,
  channels: r.channels,
  sentCount: r.sent_count,
  status: r.status,
  endReason: r.end_reason,
  createdAt: date(r.created_at),
  updatedAt: date(r.updated_at),
});

const OPEN_STATUS = sql`('PENDING', 'RUNNING')`;

export class DrizzleBroadcastStore implements BroadcastStore {
  constructor(private readonly db: Database) {}

  async #rows<T>(q: SQL, tx?: DbTransaction): Promise<T[]> {
    return (await (tx ?? this.db.db).execute(q)).rows as T[];
  }

  async countTargets(eventId: string, kind: SubscriptionKind, subscribedUntil: Date) {
    const [r] = await this.#rows<{ n: string }>(sql`
      select count(*) as n from notification_subscription
      where event_id = ${eventId} and kind = ${kind} and status = 'ACTIVE' and created_at <= ${subscribedUntil}`);
    return Number(r!.n);
  }

  async plan(p: PlanInput) {
    return this.db.db.transaction(async (tx) => {
      // 같은 판을 다른 파드가 넣는 중이면 그 트랜잭션이 끝날 때까지 기다렸다가 아무것도 넣지 않는다
      const [inserted] = await this.#rows<{ id: string }>(
        sql`insert into notification_broadcast (id, event_id, phase, version, window_start, window_end, expires_at, status, subscribed_until, late_until, created_at)
          values (${p.id}, ${p.eventId}, ${p.phase}, ${p.version}, ${p.start}, ${p.end}, ${p.expiresAt}, 'RUNNING', ${p.subscribedUntil}, ${p.subscribedUntil}, now())
          on conflict (event_id, phase, version) do nothing returning id`,
        tx,
      );
      const [claimed] = inserted
        ? [inserted]
        : await this.#rows<{ id: string }>(
            sql`update notification_broadcast
              set window_start = ${p.start}, window_end = ${p.end}, expires_at = ${p.expiresAt}, status = 'RUNNING', subscribed_until = ${p.subscribedUntil}, late_until = ${p.subscribedUntil}
              where event_id = ${p.eventId} and phase = ${p.phase} and version = ${p.version} and status = 'SCHEDULED' and subscribed_until is null returning id`,
            tx,
          );
      if (!claimed) return false;
      const starts = await this.#rows<{ id: string; total: string }>(
        sql`select id, total from (
            select id, row_number() over (order by id) as rn, count(*) over () as total from notification_subscription
            where event_id = ${p.eventId} and kind = ${subscriptionKindOfPhase(p.phase)} and status = 'ACTIVE' and created_at <= ${p.subscribedUntil}
          ) t where (rn - 1) % ${p.chunkSize}::int = 0 order by id`,
        tx,
      );
      if (starts.length === 0) {
        await tx.execute(sql`update notification_broadcast set status = 'DONE', finished_at = now() where id = ${claimed.id}`);
        return true;
      }
      const chunks = starts.map((s, no) => ({ no, id_from: s.id, id_to: starts[no + 1]?.id ?? null, slot_at: p.slotAt(no).toISOString() }));
      await tx.execute(sql`
        insert into notification_broadcast_chunk (broadcast_id, chunk_no, id_from, id_to, slot_at)
        select ${claimed.id}::uuid, c.no, c.id_from, c.id_to, c.slot_at
        from jsonb_to_recordset(${JSON.stringify(chunks)}::jsonb) as c(no int, id_from uuid, id_to uuid, slot_at timestamptz)`);
      await tx.execute(sql`update notification_broadcast set target_count = ${Number(starts[0]!.total)} where id = ${claimed.id}`);
      return true;
    });
  }

  async scheduleCancelRound(o: Parameters<BroadcastStore['scheduleCancelRound']>[0]) {
    return this.db.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`notify-cancel-round:${o.eventId}`}, 0))`);
      const [last] = await this.#rows<{ round: number; seen: number; start: Time; waiting: boolean }>(
        sql`select version::int as round, max(sale_version) over () as seen, window_start as start, status = 'SCHEDULED' and subscribed_until is null as waiting
          from notification_broadcast where event_id = ${o.eventId} and phase in ('CANCEL_PUSH', 'CANCEL_EMAIL')
          order by version::int desc, (status = 'SCHEDULED' and subscribed_until is null) desc, window_start desc limit 1`,
        tx,
      );
      if (last && last.seen >= o.saleVersion) return 'duplicate' as const;
      if (last?.waiting) {
        await tx.execute(sql`update notification_broadcast set sale_version = ${o.saleVersion} where event_id = ${o.eventId} and phase in ('CANCEL_PUSH', 'CANCEL_EMAIL') and version = ${String(last.round)}`);
        return 'merged' as const;
      }
      const start = new Date(last ? Math.max(o.now.getTime(), date(last.start).getTime() + o.gapMs) : o.now.getTime());
      const expiresAt = new Date(start.getTime() + o.usefulMs);
      const version = String((last?.round ?? 0) + 1);
      await tx.execute(sql`
        insert into notification_broadcast (id, event_id, phase, version, window_start, window_end, expires_at, status, sale_version, created_at) values
          (${o.ids.push}, ${o.eventId}, 'CANCEL_PUSH', ${version}, ${start}, ${start}, ${expiresAt}, 'SCHEDULED', ${o.saleVersion}, ${o.now}),
          (${o.ids.email}, ${o.eventId}, 'CANCEL_EMAIL', ${version}, ${start}, ${start}, ${expiresAt}, 'SCHEDULED', ${o.saleVersion}, ${o.now})`);
      return 'scheduled' as const;
    });
  }

  async listUnplanned(now: Date) {
    const rows = await this.#rows<BroadcastRow>(sql`
      select * from notification_broadcast where status = 'SCHEDULED' and subscribed_until is null and window_start <= ${now} order by window_start limit 200`);
    return rows.map(broadcastOf);
  }

  async listLiveOpen(now: Date) {
    const rows = await this.#rows<BroadcastRow>(sql`
      select * from notification_broadcast where expires_at > ${now} and status <> 'CANCELLED' and phase not in ('CANCEL_PUSH', 'CANCEL_EMAIL') order by expires_at`);
    return rows.map(broadcastOf);
  }

  async find(b: { eventId: string; phase: BroadcastPhase; version: string }) {
    const [r] = await this.#rows<BroadcastRow>(sql`select * from notification_broadcast where event_id = ${b.eventId} and phase = ${b.phase} and version = ${b.version}`);
    return r && broadcastOf(r);
  }

  async cancel(ids: readonly string[], now: Date) {
    if (ids.length === 0) return;
    await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`update notification_broadcast set status = 'CANCELLED', finished_at = ${now} where id in ${uuids(ids)} and status <> 'CANCELLED'`);
      await tx.execute(sql`update notification_broadcast_chunk set status = 'CANCELLED', lease_until = null where broadcast_id in ${uuids(ids)} and status in ${OPEN_STATUS}`);
    });
  }

  async leaseChunk(now: Date, leaseMs: number): Promise<ChunkLease | undefined> {
    const [r] = await this.#rows<BroadcastRow & { chunk_no: number; id_from: string; id_to: string | null; sent_upto: string | null; attempt_count: number }>(sql`
      with due as (
        select broadcast_id, chunk_no from notification_broadcast_chunk
        where status in ${OPEN_STATUS} and slot_at <= ${now} and (lease_until is null or lease_until <= ${now})
        order by slot_at limit 1 for update skip locked
      ), leased as (
        update notification_broadcast_chunk c
        set status = 'RUNNING', lease_until = ${new Date(now.getTime() + leaseMs)}, attempt_count = c.attempt_count + 1
        from due where c.broadcast_id = due.broadcast_id and c.chunk_no = due.chunk_no
        returning c.broadcast_id, c.chunk_no, c.id_from, c.id_to, c.sent_upto, c.attempt_count
      )
      select b.*, l.chunk_no, l.id_from, l.id_to, l.sent_upto, l.attempt_count from leased l join notification_broadcast b on b.id = l.broadcast_id`);
    return r && { broadcast: broadcastOf(r), chunkNo: r.chunk_no, idFrom: r.id_from, idTo: r.id_to, sentUpto: r.sent_upto, attempt: r.attempt_count };
  }

  /** 지금도 이 워커가 잡고 있는 조각 */
  #held(lease: ChunkLease): SQL {
    return sql`broadcast_id = ${lease.broadcast.id} and chunk_no = ${lease.chunkNo} and attempt_count = ${lease.attempt} and status = 'RUNNING'`;
  }

  async deferChunk(lease: ChunkLease, until: Date) {
    await this.db.db.execute(sql`update notification_broadcast_chunk set lease_until = null, slot_at = ${until} where ${this.#held(lease)}`);
  }

  /** 조각에 남은 신청. 취소표 웹 푸시는 같은 차례의 이메일이 다섯 번째라 막 끝난 신청에도 간다 */
  #targets(lease: ChunkLease, sentUpto: string | null): SQL {
    const b = lease.broadcast;
    const alive = b.phase === 'CANCEL_PUSH' ? sql`(status = 'ACTIVE' or (end_reason = 'SENT_MAX' and updated_at >= ${b.start}))` : sql`status = 'ACTIVE'`;
    return sql`from notification_subscription
      where event_id = ${b.eventId} and kind = ${subscriptionKindOfPhase(b.phase)} and ${alive} and created_at <= ${b.subscribedUntil}
        and id >= ${lease.idFrom} ${lease.idTo ? sql`and id < ${lease.idTo}` : sql``} ${sentUpto ? sql`and id > ${sentUpto}` : sql``}`;
  }

  async readTargets(lease: ChunkLease, o: { limit: number; ids?: readonly string[] }) {
    const rows = await this.#rows<SubscriptionRow>(sql`select * ${this.#targets(lease, lease.sentUpto)} ${o.ids ? sql`and id in ${uuids(o.ids)}` : sql``} order by id limit ${o.limit}`);
    return rows.map(subscriptionOf);
  }

  async checkpoint(lease: ChunkLease, p: ChunkProgress, now: Date, leaseMs: number) {
    return this.db.db.transaction(async (tx) => {
      const held = await this.#rows(
        sql`update notification_broadcast_chunk
          set sent_upto = ${p.sentUpto}, sent_count = sent_count + ${p.sent}, skipped_count = skipped_count + ${p.skipped}, failed_count = failed_count + ${p.failed},
            gone_count = gone_count + ${p.gone}, lease_until = ${new Date(now.getTime() + leaseMs)}
          where ${this.#held(lease)} returning chunk_no`,
        tx,
      );
      if (held.length === 0) return false;
      if (p.countSends.length > 0) {
        await tx.execute(sql`
          update notification_subscription
          set sent_count = sent_count + 1, updated_at = ${now},
            status = case when sent_count + 1 >= ${CANCEL_MAX_SENDS} then 'ENDED' else status end,
            end_reason = case when sent_count + 1 >= ${CANCEL_MAX_SENDS} then 'SENT_MAX' else end_reason end
          where id in ${uuids(p.countSends)} and status = 'ACTIVE'`);
      }
      if (p.goneSubscriptions.length > 0) await tx.execute(sql`delete from push_subscription where id in ${uuids(p.goneSubscriptions)}`);
      return true;
    });
  }

  async finishChunk(lease: ChunkLease, status: 'DONE' | 'EXPIRED', now: Date) {
    const id = lease.broadcast.id;
    return this.db.db.transaction(async (tx) => {
      // 마지막 두 조각이 함께 끝나도 하나는 반드시 '모두 끝남'을 보게 발송 행부터 잠근다
      await tx.execute(sql`select id from notification_broadcast where id = ${id} for update`);
      const [held] = await this.#rows<{ sent_upto: string | null }>(sql`update notification_broadcast_chunk set status = ${status}, lease_until = null where ${this.#held(lease)} returning sent_upto`, tx);
      if (!held) return 0;
      let left = 0;
      if (status === 'EXPIRED') {
        const [r] = await this.#rows<{ n: string }>(sql`select count(*) as n ${this.#targets(lease, held.sent_upto)}`, tx);
        left = Number(r!.n);
        await tx.execute(sql`update notification_broadcast set expired_count = expired_count + ${left} where id = ${id}`);
      }
      await tx.execute(sql`
        update notification_broadcast b set status = 'DONE', finished_at = ${now}, sent_count = t.sent, skipped_count = t.skipped, failed_count = t.failed
        from (select sum(sent_count) as sent, sum(skipped_count) as skipped, sum(failed_count) as failed, bool_or(status in ${OPEN_STATUS}) as open
              from notification_broadcast_chunk where broadcast_id = ${id}) t
        where b.id = ${id} and not t.open and b.status <> 'CANCELLED'`);
      return left;
    });
  }

  async listLateSubscriptions(b: Broadcast, until: Date, limit: number) {
    const rows = await this.#rows<SubscriptionRow>(sql`
      select * from notification_subscription
      where event_id = ${b.eventId} and kind = ${subscriptionKindOfPhase(b.phase)} and status = 'ACTIVE' and created_at > ${b.lateUntil} and created_at <= ${until}
      order by created_at, id limit ${limit}`);
    return rows.map(subscriptionOf);
  }

  async saveLateUntil(id: string, at: Date) {
    await this.db.db.execute(sql`update notification_broadcast set late_until = ${at} where id = ${id} and late_until < ${at}`);
  }

  async accountsEmailedBefore(eventId: string, version: string, accountIds: readonly string[]) {
    if (accountIds.length === 0) return new Set<string>();
    const rows = await this.#rows<{ account_id: string }>(sql`
      select a.id::text as account_id from (select id from ${uuids(accountIds)} as t(id)) a
      where exists (
        select 1 from notification_broadcast b join notification_dedup d on d.dedup_key = 'OPEN_EMAIL:' || b.event_id || ':' || b.version || ':' || a.id || ':EMAIL'
        where b.event_id = ${eventId} and b.phase = 'OPEN_EMAIL' and b.version <> ${version})`);
    return new Set(rows.map((r) => r.account_id));
  }

  async listPushSubscriptionsOf(accountIds: readonly string[]): Promise<PushSubscriptionRecord[]> {
    if (accountIds.length === 0) return [];
    const rows = await this.#rows<{ id: string; account_id: string; endpoint: string; endpoint_hash: string; service: PushSubscriptionRecord['service']; p256dh: string; auth: string; expires_at: Time | null; bound_at: Time; created_at: Time }>(
      sql`select * from push_subscription where account_id in ${uuids(accountIds)}`,
    );
    return rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      endpoint: r.endpoint,
      endpointHash: r.endpoint_hash,
      service: r.service,
      p256dh: r.p256dh,
      auth: r.auth,
      expiresAt: dateOrNull(r.expires_at),
      boundAt: date(r.bound_at),
      createdAt: date(r.created_at),
    }));
  }

  async stats(now: Date): Promise<BroadcastStat[]> {
    const rows = await this.#rows<{ phase: BroadcastPhase; event_id: string; behind: string | null; progress: string | null }>(sql`
      select b.phase, b.event_id,
        extract(epoch from ${now}::timestamptz - case when b.subscribed_until is null then b.window_start
          else min(c.slot_at) filter (where c.status in ${OPEN_STATUS} and c.slot_at <= ${now} and (c.lease_until is null or c.lease_until <= ${now})) end) as behind,
        (count(c.chunk_no) filter (where c.status not in ${OPEN_STATUS}))::float / nullif(count(c.chunk_no), 0) as progress
      from notification_broadcast b left join notification_broadcast_chunk c on c.broadcast_id = b.id
      where b.status in ('SCHEDULED', 'RUNNING') and b.window_start <= ${now} group by b.id`);
    return rows.map((r) => ({ phase: r.phase, eventId: r.event_id, behindSeconds: Math.max(0, Number(r.behind ?? 0)), progress: Number(r.progress ?? 0) }));
  }
}

type EventRow = {
  id: string;
  title: string;
  open_at: Time;
  starts_at: Time;
  lobby_shuffle: boolean;
  lobby_minutes: number;
  status: BroadcastEvent['status'];
  on_sale: boolean;
  sale_state: BroadcastEvent['saleState'];
  extra_open_at: Time | null;
};
const eventOf = (r: EventRow): BroadcastEvent => ({
  eventId: r.id,
  title: r.title,
  openAt: date(r.open_at),
  startsAt: date(r.starts_at),
  lobbyShuffle: r.lobby_shuffle,
  lobbyMinutes: r.lobby_minutes,
  status: r.status,
  onSale: r.on_sale,
  saleState: r.sale_state,
  extraOpenAt: dateOrNull(r.extra_open_at),
});
// 신청을 받는 조건과 같다(FanSubscriptions.create)
const ON_SALE = sql`(p.sale_approved_at is not null and p.sale_review not in ('DRAFT', 'SUSPENDED'))`;
const EVENTS = sql`
  select e.id, p.title, e.open_at, e.starts_at, e.lobby_shuffle, e.lobby_minutes, e.status, ${ON_SALE} as on_sale, s.status as sale_state,
    (select max(x.opens_at) from event_extra_open x where x.event_id = e.id and x.status = 'SCHEDULED') as extra_open_at
  from event e join production p on p.id = e.production_id left join event_sale_state s on s.event_id = e.id`;

/** 회차 읽기와 때가 지난 신청 끝내기. 앱 역할(core_app) 연결로 쓴다(발송기 역할은 catalog 표를 읽지 못한다) */
export class DrizzleBroadcastEvents implements BroadcastEvents {
  constructor(private readonly db: Database) {}

  async #list(where: SQL): Promise<BroadcastEvent[]> {
    return ((await this.db.db.execute(sql`${EVENTS} where ${where}`)).rows as EventRow[]).map(eventOf);
  }

  async find(eventId: string) {
    return (await this.#list(sql`e.id = ${eventId}`))[0];
  }

  listOpening(from: Date, until: Date) {
    return this.#list(sql`e.open_at > ${from} and e.open_at <= ${until} and e.status <> 'CANCELLED' and ${ON_SALE} order by e.open_at, e.id`);
  }

  listCancelledBeforeOpen(now: Date) {
    return this.#list(sql`e.open_at > ${now} and e.status = 'CANCELLED' and exists (select 1 from notification_subscription ns where ns.event_id = e.id and ns.kind = 'OPEN')`);
  }

  /** since 뒤에 지금의 오픈 시각으로 미룬 회차(event_open_delay, 0185) */
  listDelayed(since: Date, now: Date) {
    return this.#list(sql`e.open_at > ${now} and e.status <> 'CANCELLED' and ${ON_SALE} and exists (select 1 from event_open_delay d where d.event_id = e.id and d.to_open_at = e.open_at and d.changed_at > ${since})`);
  }

  listExtraOpening(from: Date, until: Date) {
    return this.#list(sql`e.status <> 'CANCELLED' and ${ON_SALE} and exists (select 1 from event_extra_open x where x.event_id = e.id and x.status = 'SCHEDULED' and x.opens_at > ${from} and x.opens_at <= ${until})`);
  }

  async endPastSale(now: Date) {
    const r = await this.db.db.execute(sql`
      update notification_subscription ns set status = 'ENDED', end_reason = 'SALE_ENDED', updated_at = ${now}
      from event e where e.id = ns.event_id and ns.kind = 'CANCELLATION' and ns.status = 'ACTIVE'
        and e.starts_at <= ${new Date(now.getTime() + 86_400_000)} and e.ends_at > ${new Date(now.getTime() - 86_400_000)}`);
    return r.rowCount ?? 0;
  }

  async endOnBooking(accountId: string, eventId: string, bookedAt: Date) {
    await this.db.db.execute(sql`
      update notification_subscription set status = 'ENDED', end_reason = 'BOOKED', updated_at = now()
      where account_id = ${accountId} and event_id = ${eventId} and kind = 'CANCELLATION' and status = 'ACTIVE' and created_at <= ${bookedAt}`);
  }
}
