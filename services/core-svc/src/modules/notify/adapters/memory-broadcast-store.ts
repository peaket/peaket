// 대량 발송의 메모리 저장소(단위 시험·local). DrizzleBroadcastStore와 같은 규칙이며 같은 계약 시험(test/broadcast-store-contract.ts)을 지난다.
import { CANCEL_MAX_SENDS, isCancelPhase, subscriptionKindOfPhase, type BroadcastEvent } from '../domain/broadcast.js';
import type { Broadcast, BroadcastEvents, BroadcastStat, BroadcastStore, ChunkLease, ChunkProgress, PlanInput } from '../domain/broadcast-ports.js';
import type { NotificationSubscription } from '../domain/fan-notify-records.js';
import type { NotificationEventDirectory } from '../domain/fan-notify-ports.js';
import type { SubscriptionKind } from '../domain/fan-notify.js';
import type { MemoryFanNotifyStore } from './memory-fan-notify-store.js';
import type { MemoryCatalogRepository } from '../../catalog/index.js';

interface ChunkRow {
  no: number;
  idFrom: string;
  idTo: string | null;
  slotAt: Date;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'EXPIRED' | 'CANCELLED';
  leaseUntil: Date | null;
  attempt: number;
  sentUpto: string | null;
  sent: number;
  skipped: number;
  failed: number;
  gone: number;
}
interface Row extends Broadcast {
  saleVersion: number | null;
  chunks: ChunkRow[];
  expired: number;
}
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const open = (s: string) => s === 'PENDING' || s === 'RUNNING';

export class MemoryBroadcastStore implements BroadcastStore {
  readonly rows: Row[] = [];

  constructor(private readonly fan: MemoryFanNotifyStore) {}

  #subs(eventId: string, kind: SubscriptionKind): NotificationSubscription[] {
    return [...this.fan.subscriptions.values()].filter((s) => s.eventId === eventId && s.kind === kind).sort(byId);
  }
  #view(r: Row): Broadcast {
    const { chunks: _chunks, saleVersion: _sale, expired: _expired, ...b } = r;
    return { ...b };
  }

  async countTargets(eventId: string, kind: SubscriptionKind, subscribedUntil: Date) {
    return this.#subs(eventId, kind).filter((s) => s.status === 'ACTIVE' && s.createdAt <= subscribedUntil).length;
  }

  async plan(p: PlanInput) {
    let row = this.rows.find((r) => r.eventId === p.eventId && r.phase === p.phase && r.version === p.version);
    if (row && (row.subscribedUntil !== null || row.status !== 'SCHEDULED')) return false;
    if (!row) {
      row = { id: p.id, eventId: p.eventId, phase: p.phase, version: p.version, start: p.start, end: p.end, expiresAt: p.expiresAt, status: 'SCHEDULED', subscribedUntil: null, lateUntil: null, saleVersion: null, chunks: [], expired: 0 };
      this.rows.push(row);
    }
    const ids = this.#subs(p.eventId, subscriptionKindOfPhase(p.phase)).filter((s) => s.status === 'ACTIVE' && s.createdAt <= p.subscribedUntil).map((s) => s.id);
    const starts = ids.filter((_, i) => i % p.chunkSize === 0);
    Object.assign(row, { start: p.start, end: p.end, expiresAt: p.expiresAt, subscribedUntil: p.subscribedUntil, lateUntil: p.subscribedUntil, status: starts.length === 0 ? 'DONE' : 'RUNNING' });
    row.chunks = starts.map((idFrom, i) => ({ no: i, idFrom, idTo: starts[i + 1] ?? null, slotAt: p.slotAt(i), status: 'PENDING', leaseUntil: null, attempt: 0, sentUpto: null, sent: 0, skipped: 0, failed: 0, gone: 0 }));
    return true;
  }

  async scheduleCancelRound(o: Parameters<BroadcastStore['scheduleCancelRound']>[0]) {
    const mine = this.rows.filter((r) => r.eventId === o.eventId && isCancelPhase(r.phase));
    if (mine.some((r) => (r.saleVersion ?? 0) >= o.saleVersion)) return 'duplicate' as const;
    const latest = mine.reduce((max, r) => Math.max(max, Number(r.version)), 0);
    const last = mine.filter((r) => Number(r.version) === latest);
    if (last.some((r) => r.status === 'SCHEDULED' && r.subscribedUntil === null)) {
      for (const r of last) r.saleVersion = o.saleVersion;
      return 'merged' as const;
    }
    const start = new Date(Math.max(o.now.getTime(), ...last.map((r) => r.start.getTime() + o.gapMs)));
    for (const [phase, id] of [['CANCEL_PUSH', o.ids.push], ['CANCEL_EMAIL', o.ids.email]] as const) {
      this.rows.push({ id, eventId: o.eventId, phase, version: String(latest + 1), start, end: start, expiresAt: new Date(start.getTime() + o.usefulMs), status: 'SCHEDULED', subscribedUntil: null, lateUntil: null, saleVersion: o.saleVersion, chunks: [], expired: 0 });
    }
    return 'scheduled' as const;
  }

  async listUnplanned(now: Date) {
    return this.rows.filter((r) => r.status === 'SCHEDULED' && r.subscribedUntil === null && r.start <= now).map((r) => this.#view(r));
  }
  async listLiveOpen(now: Date) {
    return this.rows.filter((r) => !isCancelPhase(r.phase) && r.status !== 'CANCELLED' && r.expiresAt > now).map((r) => this.#view(r));
  }
  async find(b: { eventId: string; phase: Broadcast['phase']; version: string }) {
    const r = this.rows.find((x) => x.eventId === b.eventId && x.phase === b.phase && x.version === b.version);
    return r && this.#view(r);
  }
  async cancel(ids: readonly string[], _now: Date) {
    for (const r of this.rows) {
      if (!ids.includes(r.id)) continue;
      r.status = 'CANCELLED';
      for (const c of r.chunks) if (open(c.status)) c.status = 'CANCELLED';
    }
  }

  async leaseChunk(now: Date, leaseMs: number): Promise<ChunkLease | undefined> {
    const due = this.rows
      .flatMap((r) => r.chunks.map((c) => ({ r, c })))
      .filter(({ c }) => open(c.status) && c.slotAt <= now && (!c.leaseUntil || c.leaseUntil <= now))
      .sort((a, b) => a.c.slotAt.getTime() - b.c.slotAt.getTime())[0];
    if (!due) return undefined;
    const { r, c } = due;
    Object.assign(c, { status: 'RUNNING', leaseUntil: new Date(now.getTime() + leaseMs), attempt: c.attempt + 1 });
    return { broadcast: this.#view(r), chunkNo: c.no, idFrom: c.idFrom, idTo: c.idTo, sentUpto: c.sentUpto, attempt: c.attempt };
  }
  #held(lease: ChunkLease): { row: Row; chunk: ChunkRow } | undefined {
    const row = this.rows.find((r) => r.id === lease.broadcast.id);
    const chunk = row?.chunks.find((c) => c.no === lease.chunkNo && c.attempt === lease.attempt && c.status === 'RUNNING');
    return row && chunk ? { row, chunk } : undefined;
  }
  async deferChunk(lease: ChunkLease, until: Date) {
    const held = this.#held(lease);
    if (held) Object.assign(held.chunk, { leaseUntil: null, slotAt: until });
  }
  async readTargets(lease: ChunkLease, o: { limit: number; ids?: readonly string[] }) {
    const b = lease.broadcast;
    return this.#subs(b.eventId, subscriptionKindOfPhase(b.phase))
      .filter((s) => s.id >= lease.idFrom && (lease.idTo === null || s.id < lease.idTo) && (lease.sentUpto === null || s.id > lease.sentUpto))
      .filter((s) => s.createdAt <= b.subscribedUntil! && (s.status === 'ACTIVE' || (b.phase === 'CANCEL_PUSH' && s.endReason === 'SENT_MAX' && s.updatedAt >= b.start)))
      .filter((s) => !o.ids || o.ids.includes(s.id))
      .slice(0, o.limit)
      .map((s) => ({ ...s }));
  }
  async checkpoint(lease: ChunkLease, p: ChunkProgress, now: Date, leaseMs: number) {
    const held = this.#held(lease);
    if (!held) return false;
    const c = held.chunk;
    Object.assign(c, { sentUpto: p.sentUpto, sent: c.sent + p.sent, skipped: c.skipped + p.skipped, failed: c.failed + p.failed, gone: c.gone + p.gone, leaseUntil: new Date(now.getTime() + leaseMs) });
    for (const [key, s] of this.fan.subscriptions) {
      if (!p.countSends.includes(s.id) || s.status !== 'ACTIVE') continue;
      const sentCount = s.sentCount + 1;
      this.fan.subscriptions.set(key, { ...s, sentCount, updatedAt: now, ...(sentCount >= CANCEL_MAX_SENDS ? { status: 'ENDED' as const, endReason: 'SENT_MAX' as const } : {}) });
    }
    for (const id of p.goneSubscriptions) await this.fan.deletePushSubscriptionById(id);
    return true;
  }
  async finishChunk(lease: ChunkLease, status: 'DONE' | 'EXPIRED', _now: Date) {
    const held = this.#held(lease);
    if (!held) return 0;
    const left = status === 'EXPIRED' ? (await this.readTargets({ ...lease, sentUpto: held.chunk.sentUpto }, { limit: Number.MAX_SAFE_INTEGER })).length : 0;
    Object.assign(held.chunk, { status, leaseUntil: null });
    held.row.expired += left;
    if (!held.row.chunks.some((c) => open(c.status))) held.row.status = 'DONE';
    return left;
  }

  async listLateSubscriptions(b: Broadcast, until: Date, limit: number) {
    return this.#subs(b.eventId, subscriptionKindOfPhase(b.phase))
      .filter((s) => s.status === 'ACTIVE' && s.createdAt > b.lateUntil! && s.createdAt <= until)
      .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime() || byId(x, y))
      .slice(0, limit)
      .map((s) => ({ ...s }));
  }
  async saveLateUntil(id: string, at: Date) {
    const r = this.rows.find((x) => x.id === id);
    if (r?.lateUntil && r.lateUntil < at) r.lateUntil = at;
  }
  async accountsEmailedBefore(eventId: string, version: string, accountIds: readonly string[]) {
    const others = this.rows.filter((r) => r.eventId === eventId && r.phase === 'OPEN_EMAIL' && r.version !== version);
    return new Set(accountIds.filter((a) => others.some((r) => this.fan.dedup.has(`OPEN_EMAIL:${eventId}:${r.version}:${a}:EMAIL`))));
  }
  async listPushSubscriptionsOf(accountIds: readonly string[]) {
    return [...this.fan.push.values()].filter((p) => accountIds.includes(p.accountId));
  }
  async stats(now: Date): Promise<BroadcastStat[]> {
    return this.rows
      .filter((r) => (r.status === 'SCHEDULED' || r.status === 'RUNNING') && r.start <= now)
      .map((r) => {
        const waiting = r.subscribedUntil === null ? [r.start] : r.chunks.filter((c) => open(c.status) && c.slotAt <= now && (!c.leaseUntil || c.leaseUntil <= now)).map((c) => c.slotAt);
        const oldest = Math.min(now.getTime(), ...waiting.map((d) => d.getTime()));
        return { phase: r.phase, eventId: r.eventId, behindSeconds: (now.getTime() - oldest) / 1_000, progress: r.chunks.length === 0 ? 0 : r.chunks.filter((c) => !open(c.status)).length / r.chunks.length };
      });
  }
}

/** 메모리 조립의 회차 읽기. 로비 설정과 판매 상태는 카탈로그 대역에 없을 수 있어 시험이 facts로 덮는다 */
export class MemoryBroadcastEvents implements BroadcastEvents {
  readonly facts = new Map<string, Partial<BroadcastEvent>>();

  constructor(
    private readonly repo: MemoryCatalogRepository,
    private readonly directory: NotificationEventDirectory,
    private readonly fan: MemoryFanNotifyStore,
  ) {}

  async find(eventId: string): Promise<BroadcastEvent | undefined> {
    const e = await this.directory.find(eventId);
    if (!e) return undefined;
    return {
      eventId,
      title: this.repo.productions.get(e.productionId)?.title ?? '공연',
      openAt: e.openAt,
      startsAt: e.startsAt,
      lobbyShuffle: true,
      lobbyMinutes: 10,
      status: e.status,
      onSale: e.saleApprovedAt !== null && e.saleReview !== 'DRAFT' && e.saleReview !== 'SUSPENDED',
      saleState: null,
      extraOpenAt: this.repo.latestExtraOpen(eventId),
      ...this.facts.get(eventId),
    };
  }
  async #all(): Promise<BroadcastEvent[]> {
    const all = await Promise.all([...this.repo.events.keys()].map((id) => this.find(id)));
    return all.filter((e) => e !== undefined);
  }
  async listOpening(from: Date, until: Date) {
    return (await this.#all()).filter((e) => e.onSale && e.status !== 'CANCELLED' && e.openAt > from && e.openAt <= until);
  }
  async listCancelledBeforeOpen(now: Date) {
    const waiting = new Set([...this.fan.subscriptions.values()].filter((s) => s.kind === 'OPEN').map((s) => s.eventId));
    return (await this.#all()).filter((e) => e.status === 'CANCELLED' && e.openAt > now && waiting.has(e.eventId));
  }
  async listDelayed(since: Date, now: Date) {
    const all = await this.#all();
    return all.filter((e) => e.onSale && e.status !== 'CANCELLED' && e.openAt > now && this.repo.openDelays.some((d) => d.eventId === e.eventId && d.toOpenAt.getTime() === e.openAt.getTime() && d.changedAt > since));
  }
  async listExtraOpening(from: Date, until: Date) {
    return (await this.#all()).filter((e) => e.onSale && e.status !== 'CANCELLED' && e.extraOpenAt !== null && e.extraOpenAt > from && e.extraOpenAt <= until);
  }
  async endPastSale(now: Date) {
    let n = 0;
    for (const [key, s] of this.fan.subscriptions) {
      if (s.kind !== 'CANCELLATION' || s.status !== 'ACTIVE') continue;
      const e = await this.find(s.eventId);
      if (!e || e.startsAt.getTime() - 86_400_000 > now.getTime()) continue;
      this.fan.subscriptions.set(key, { ...s, status: 'ENDED', endReason: 'SALE_ENDED', updatedAt: now });
      n += 1;
    }
    return n;
  }
  async endOnBooking(accountId: string, eventId: string, bookedAt: Date) {
    for (const [key, s] of this.fan.subscriptions) {
      if (s.accountId !== accountId || s.eventId !== eventId || s.kind !== 'CANCELLATION' || s.status !== 'ACTIVE' || s.createdAt > bookedAt) continue;
      this.fan.subscriptions.set(key, { ...s, status: 'ENDED', endReason: 'BOOKED', updatedAt: bookedAt });
    }
  }
}
