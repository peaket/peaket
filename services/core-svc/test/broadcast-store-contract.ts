// 대량 발송 저장소(BroadcastStore) 계약 시험 몸통(notify §4.2·§5.6·§6, ADR-0557).
// 같은 몸통을 메모리(단위 notify-broadcast.test.ts)와 PostgreSQL(통합 notify-broadcast.int.test.ts)에 돌려 두 저장소의 규칙이 같은지 본다.
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import type { FanNotifyStore, NotificationSubscription } from '../src/modules/notify/index.js';
import type { BroadcastPhase } from '../src/modules/notify/domain/broadcast.js';
import type { BroadcastStore, ChunkLease, ChunkProgress } from '../src/modules/notify/domain/broadcast-ports.js';

export const T0 = new Date('2026-12-01T03:00:00.000Z');
const MIN = 60_000;
const at = (ms: number): Date => new Date(T0.getTime() + ms);
const LEASE = 2 * MIN;

export interface StorePair {
  store: BroadcastStore;
  /** 신청을 넣고 읽는 원장 */
  fan: Pick<FanNotifyStore, 'insertSubscription' | 'findSubscriptionById' | 'enqueue' | 'deleteSubscriptionById'>;
}

async function subscribe(fan: StorePair['fan'], eventId: string, o: Partial<NotificationSubscription> = {}): Promise<NotificationSubscription> {
  const s: NotificationSubscription = { id: randomUUID(), accountId: randomUUID(), eventId, kind: 'CANCELLATION', nightPush: false, channels: ['WEB_PUSH', 'INBOX'], sentCount: 0, status: 'ACTIVE', endReason: null, createdAt: at(-MIN), updatedAt: at(-MIN), ...o };
  await fan.insertSubscription(s);
  return s;
}

const planOf = (eventId: string, phase: BroadcastPhase, o: { version?: string; until?: Date } = {}) => ({
  id: randomUUID(),
  eventId,
  phase,
  version: o.version ?? '1',
  start: T0,
  end: at(MIN),
  expiresAt: at(30 * MIN),
  subscribedUntil: o.until ?? T0,
  chunkSize: 2,
  slotAt: (no: number) => at(no * 1_000),
});
const progress = (ids: readonly string[], o: Partial<ChunkProgress> = {}): ChunkProgress => ({ sentUpto: ids.at(-1)!, sent: ids.length, skipped: 0, failed: 0, gone: 0, countSends: [], goneSubscriptions: [], ...o });
const round = (eventId: string, saleVersion: number, now: Date) => ({ ids: { push: randomUUID(), email: randomUUID() }, eventId, saleVersion, now, gapMs: 10 * MIN, usefulMs: 30 * MIN });

/** 저장소에 다른 시험의 조각이 남지 않게 그 발송의 조각만 끝까지 집는다 */
async function leaseAll(store: BroadcastStore, now: Date): Promise<ChunkLease[]> {
  const out: ChunkLease[] = [];
  for (let l = await store.leaseChunk(now, LEASE); l; l = await store.leaseChunk(now, LEASE)) out.push(l);
  return out;
}

export function broadcastStoreContract(name: string, make: () => StorePair): void {
  test(`N-T2 ${name}: 같은 판을 동시에 여러 번 계획해도 발송은 하나이고 조각이 신청을 빠짐없이 한 번씩 덮는다`, async () => {
    const { store, fan } = make();
    const eventId = randomUUID();
    const subs = [];
    for (let i = 0; i < 5; i += 1) subs.push(await subscribe(fan, eventId));
    await subscribe(fan, eventId, { kind: 'OPEN' });
    await subscribe(fan, eventId, { status: 'ENDED', endReason: 'BOOKED' });
    await subscribe(fan, eventId, { createdAt: at(1) });

    expect(await store.countTargets(eventId, 'CANCELLATION', T0)).toBe(5);
    const made = await Promise.all([1, 2, 3].map(() => store.plan(planOf(eventId, 'CANCEL_EMAIL'))));
    expect(made.filter(Boolean)).toHaveLength(1);
    // 첫 조각의 시각 전에는 아무것도 집히지 않는다
    expect(await store.leaseChunk(at(-1), LEASE)).toBeUndefined();
    const leases = await leaseAll(store, at(5_000));
    expect(leases.map((l) => l.chunkNo)).toEqual([0, 1, 2]);
    const seen = (await Promise.all(leases.map((l) => store.readTargets(l, { limit: 10 })))).flat().map((s) => s.id);
    expect(seen).toEqual(subs.map((s) => s.id).sort());

    for (const l of leases) await store.finishChunk(l, 'DONE', at(6_000));
    expect((await store.find({ eventId, phase: 'CANCEL_EMAIL', version: '1' }))!.status).toBe('DONE');
    // 받을 사람이 없는 발송은 바로 끝난다
    expect(await store.plan(planOf(randomUUID(), 'CANCEL_EMAIL'))).toBe(true);
    expect(await store.leaseChunk(at(MIN), LEASE)).toBeUndefined();
  });

  test(`N-T7 ${name}: 죽은 워커의 조각은 임대가 끝난 뒤 체크포인트 다음부터 잇고, 임대를 잃은 워커는 아무것도 쓰지 못한다`, async () => {
    const { store, fan } = make();
    const eventId = randomUUID();
    for (let i = 0; i < 2; i += 1) await subscribe(fan, eventId);
    await store.plan(planOf(eventId, 'CANCEL_EMAIL'));
    const dead = (await store.leaseChunk(T0, LEASE))!;
    const [first, second] = await store.readTargets(dead, { limit: 10 });
    expect(await store.checkpoint(dead, progress([first!.id], { countSends: [first!.id] }), T0, LEASE)).toBe(true);
    expect(await store.leaseChunk(at(LEASE - 1), LEASE)).toBeUndefined();

    const next = (await store.leaseChunk(at(LEASE), LEASE))!;
    expect(next.sentUpto).toBe(first!.id);
    expect((await store.readTargets(next, { limit: 10 })).map((s) => s.id)).toEqual([second!.id]);
    // 되살아난 옛 워커
    expect(await store.checkpoint(dead, progress([second!.id], { countSends: [second!.id] }), at(LEASE), LEASE)).toBe(false);
    expect(await store.finishChunk(dead, 'EXPIRED', at(LEASE))).toBe(0);
    expect((await fan.findSubscriptionById(first!.id))!.sentCount).toBe(1);
    expect((await fan.findSubscriptionById(second!.id))!.sentCount).toBe(0);

    // 미룬 조각은 그 시각에 다시 집힌다. 기한이 지나면 남은 사람 수를 센다
    await store.deferChunk(next, at(LEASE + 10_000));
    expect(await store.leaseChunk(at(LEASE + 9_999), LEASE)).toBeUndefined();
    const last = (await store.leaseChunk(at(LEASE + 10_000), LEASE))!;
    expect(await store.finishChunk(last, 'EXPIRED', at(LEASE + 10_000))).toBe(1);
  });

  test(`N-T10 ${name}: 다섯 번째 발송은 신청을 끝내고, 같은 차례의 웹 푸시는 그 사람에게도 간다. 끈 신청은 빠진다`, async () => {
    const { store, fan } = make();
    const eventId = randomUUID();
    const fifth = await subscribe(fan, eventId, { sentCount: 4 });
    const off = await subscribe(fan, eventId);
    await store.plan(planOf(eventId, 'CANCEL_EMAIL'));
    await store.plan(planOf(eventId, 'CANCEL_PUSH'));
    const [a, b] = await leaseAll(store, at(1_000));
    const email = a!.broadcast.phase === 'CANCEL_EMAIL' ? a! : b!;
    const push = email === a ? b! : a!;
    const ids = (await store.readTargets(email, { limit: 10 })).map((s) => s.id);
    expect(ids).toEqual([fifth.id, off.id].sort());
    await store.checkpoint(email, progress(ids, { countSends: [fifth.id] }), at(1_000), LEASE);
    expect(await fan.findSubscriptionById(fifth.id)).toMatchObject({ sentCount: 5, status: 'ENDED', endReason: 'SENT_MAX' });
    await fan.deleteSubscriptionById(off.id);
    expect((await store.readTargets(push, { limit: 10, ids })).map((s) => s.id)).toEqual([fifth.id]);

    // 취소한 발송의 조각은 다시 집히지 않고, 보내던 워커는 체크포인트에서 멈춘다
    await store.cancel([push.broadcast.id], at(2_000));
    expect(await store.checkpoint(push, progress([fifth.id]), at(2_000), LEASE)).toBe(false);
    expect(await store.leaseChunk(at(10 * MIN), LEASE)).toMatchObject({ broadcast: { id: email.broadcast.id } });
    expect((await store.find(push.broadcast))!.status).toBe('CANCELLED');
    await store.cancel([email.broadcast.id], at(10 * MIN));
  });

  test(`N-T10 ${name}: 10분 안에 여러 번 풀리면 다음 차례는 하나이고, 다시 받은 사건은 차례를 만들지 않는다`, async () => {
    const { store, fan } = make();
    const eventId = randomUUID();
    await subscribe(fan, eventId);
    const first = await Promise.all([store.scheduleCancelRound(round(eventId, 5, T0)), store.scheduleCancelRound(round(eventId, 5, T0))]);
    expect(first.sort()).toEqual(['duplicate', 'scheduled']);
    const mine = async (now: Date) => (await store.listUnplanned(now)).filter((b) => b.eventId === eventId);
    expect((await mine(T0)).map((b) => [b.phase, b.version]).sort()).toEqual([['CANCEL_EMAIL', '1'], ['CANCEL_PUSH', '1']]);
    for (const phase of ['CANCEL_PUSH', 'CANCEL_EMAIL'] as const) expect(await store.plan(planOf(eventId, phase))).toBe(true);
    expect(await mine(T0)).toEqual([]);

    expect(await store.scheduleCancelRound(round(eventId, 7, at(3 * MIN)))).toBe('scheduled');
    expect(await store.scheduleCancelRound(round(eventId, 9, at(4 * MIN)))).toBe('merged');
    expect(await store.scheduleCancelRound(round(eventId, 7, at(5 * MIN)))).toBe('duplicate');
    expect(await mine(at(10 * MIN - 1))).toEqual([]);
    const second = await mine(at(10 * MIN));
    expect(second.map((b) => b.version)).toEqual(['2', '2']);
    await store.cancel((await leaseAll(store, at(MIN))).map((l) => l.broadcast.id), at(MIN));
  });

  test(`N-T9 ${name}: 계획 뒤 신청한 사람만 늦은 신청으로 주고, 옛 판의 이메일을 받은 계정을 가려낸다`, async () => {
    const { store, fan } = make();
    const eventId = randomUUID();
    const early = await subscribe(fan, eventId, { kind: 'OPEN' });
    const late = await subscribe(fan, eventId, { kind: 'OPEN', createdAt: at(MIN) });
    await store.plan(planOf(eventId, 'OPEN_EMAIL', { version: 'v1' }));
    const live = async () => (await store.listLiveOpen(at(MIN))).find((b) => b.eventId === eventId);
    expect((await store.listLateSubscriptions((await live())!, at(2 * MIN), 10)).map((s) => s.id)).toEqual([late.id]);
    await store.saveLateUntil((await live())!.id, at(2 * MIN));
    expect(await store.listLateSubscriptions((await live())!, at(3 * MIN), 10)).toEqual([]);

    const dedupKey = `OPEN_EMAIL:${eventId}:v1:${early.accountId}:EMAIL`;
    await fan.enqueue({ dedupKey, kind: 'OPEN_LOBBY', targetId: eventId, accountId: early.accountId, channel: 'EMAIL', vars: {}, status: 'PENDING', attempts: 0, nextAttemptAt: T0, leaseUntil: null, expiresAt: at(MIN), createdAt: T0 }, T0);
    const accounts = [early.accountId, late.accountId];
    expect([...(await store.accountsEmailedBefore(eventId, 'v2', accounts))]).toEqual([early.accountId]);
    expect((await store.accountsEmailedBefore(eventId, 'v1', accounts)).size).toBe(0);

    // 밀린 시간은 집히지 않은 가장 오래된 조각의 나이다
    const stat = (await store.stats(at(90_000))).find((s) => s.eventId === eventId);
    expect(stat).toEqual({ phase: 'OPEN_EMAIL', eventId, behindSeconds: 90, progress: 0 });
    await store.cancel([(await live())!.id], at(MIN));
    expect(await live()).toBeUndefined();
  });
}
