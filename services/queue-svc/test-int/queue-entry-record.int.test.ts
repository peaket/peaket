// OPS-190 사람별 대기 원장 실제 Valkey 통합 시험(ADR-0398). 진입 Lua가 entryidx·entrymeta를 쓰고, 청구(claim)·만료 후보·차례 시각·검증 상태를 본다.
import { createHotRedis, type HotRedis, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RedisQueueEntryLedger } from '../src/modules/entry-record/adapters/redis-queue-entry-ledger.js';
import { parseQueueEntryMeta, queueEntryIdOf } from '../src/modules/entry-record/domain/queue-entry-record.js';
import { RedisEntryStore, keys } from '../src/modules/entry/adapters/redis-entry-store.js';
import { newEvent } from '../test/support.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer;
let redis: HotRedis;
let store: RedisEntryStore;
let ledger: RedisQueueEntryLedger;

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  store = new RedisEntryStore(redis);
  ledger = new RedisQueueEntryLedger(redis, 'pod-a');
});

afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const expireAtMs = Date.now() + 3_600_000;

describe('OPS-190 Redis 원장 [Valkey]', () => {
  test('OPS-190 ① 진입 record가 entrymeta·entryidx를 쓰고, claimOne이 한 번만 집어 간다', async () => {
    const e = newEvent();
    const pid = 'pid-190-1';
    const requestId = 'request-190-1';
    expect(await store.record({ pid, eventId: e, requestId, seq: 7, gen: 1, jny: '0190f3a1-7c2e-7a00-8000-000000000701', expireAtMs, ticketHash: 'f'.repeat(64), enteredAtMs: 1_000 })).toEqual({ kind: 'RECORDED' });

    const id = queueEntryIdOf({ eventId: e, pid, requestId });
    const raw = await redis.command(['HGET', keys.entryMeta(e), id], { key: keys.entryMeta(e) });
    expect(parseQueueEntryMeta(e, id, String(raw))).toMatchObject({ pid, number: 7, entryMode: 'AFTER_OPEN', enteredAtMs: 1_000, verificationRequired: false });
    expect(Number(await redis.command(['ZSCORE', keys.entryIdx(e), id], { key: keys.entryIdx(e) }))).toBe(7);
    expect(await ledger.pastServing({ eventId: e, serving: 7, limit: 10 })).toEqual([expect.objectContaining({ queueEntryId: id, number: 7 })]);

    expect(await ledger.claimOne(e, id)).toMatchObject({ queueEntryId: id, number: 7 });
    expect(await ledger.claimOne(e, id)).toBeNull();
    expect(await ledger.size(e)).toBe(0);
  });

  test('OPS-190 ② 로비→묶음→번호로 바뀌어도 queueEntryId가 같고, 번호 칸만 오른다', async () => {
    const e = newEvent();
    const pid = 'pid-190-2';
    const requestId = 'request-190-2';
    const tokenHash = 'e'.repeat(64);
    const jny = '0190f3a1-7c2e-7a00-8000-000000000702';
    expect(await store.recordLobby({ pid, eventId: e, requestId, tokenHash, jny, expireAtMs, enteredAtMs: 2_000 })).toBe('RECORDED');
    const id = queueEntryIdOf({ eventId: e, pid, requestId });
    expect(parseQueueEntryMeta(e, id, String(await redis.command(['HGET', keys.entryMeta(e), id], { key: keys.entryMeta(e) })))).toMatchObject({ number: null, entryMode: 'LOBBY' });

    // 로비 기록을 지우고 같은 요청 ID로 묶음 기록부터 다시 만든다. queueEntryId는 그대로다
    await redis.command(['DEL', keys.dup(pid, e)], { key: keys.dup(pid, e) });
    await redis.command(['HDEL', keys.entryMeta(e), id], { key: keys.entryMeta(e) });
    await redis.command(['ZREM', keys.entryIdx(e), id], { key: keys.entryIdx(e) });
    expect(await store.batchRecord({ pid, eventId: e, requestId, tokenHash, jny, expireAtMs, enteredAtMs: 2_000 })).toEqual({ kind: 'BATCHED', tokenHash });
    expect(await store.convertBatch({ pid, eventId: e, requestId, tokenHash, seq: 11, gen: 1, expireAtMs, ticketHash: 'd'.repeat(64) })).toMatchObject({ kind: 'RECORDED', seq: 11 });
    const meta = parseQueueEntryMeta(e, id, String(await redis.command(['HGET', keys.entryMeta(e), id], { key: keys.entryMeta(e) })));
    expect(meta).toMatchObject({ queueEntryId: id, number: 11, entryMode: 'LOBBY', enteredAtMs: 2_000 });
    expect(Number(await redis.command(['ZSCORE', keys.entryIdx(e), id], { key: keys.entryIdx(e) }))).toBe(11);
  });

  test('OPS-190 ④ 원장 키가 잘못된 모양이어도 진입 기록은 성공한다(원장 쓰기는 pcall로 삼킨다)', async () => {
    const e = newEvent();
    await redis.command(['SET', keys.entryMeta(e), 'wrong-type'], { key: keys.entryMeta(e) });
    await expect(store.record({ pid: 'pid-190-bad', eventId: e, requestId: 'request-190-bad', seq: 1, gen: 1, jny: '0190f3a1-7c2e-7a00-8000-000000000705', expireAtMs, ticketHash: '', enteredAtMs: 5_000 })).resolves.toEqual({ kind: 'RECORDED' });
    await redis.command(['DEL', keys.entryMeta(e)], { key: keys.entryMeta(e) });
  });

  test('OPS-190 ③ 만료 후보·스위퍼 잠금·차례 시각·검증 상태', async () => {
    const e = newEvent();
    const pid = 'pid-190-3';
    const requestId = 'request-190-3';
    const tokenHash = 'c'.repeat(64);
    await store.record({ pid, eventId: e, requestId, seq: 3, gen: 1, jny: '0190f3a1-7c2e-7a00-8000-000000000703', expireAtMs, ticketHash: tokenHash, enteredAtMs: 3_000 });
    const id = queueEntryIdOf({ eventId: e, pid, requestId });
    await ledger.markDue({ eventId: e, queueEntryId: id, dueAtMs: 5_000, expireAtMs });
    expect(await ledger.claimDue({ eventId: e, nowMs: 4_999, limit: 10 })).toEqual([]);
    expect(await ledger.claimDue({ eventId: e, nowMs: 5_000, limit: 10 })).toEqual([expect.objectContaining({ queueEntryId: id })]);

    await store.record({ pid: 'pid-190-4', eventId: e, requestId: 'request-190-4', seq: 4, gen: 1, jny: '0190f3a1-7c2e-7a00-8000-000000000704', expireAtMs, ticketHash: 'b'.repeat(64), enteredAtMs: 4_000 });
    await redis.command(['ZADD', keys.servingLog(e), '9', '1700000000'], { key: keys.servingLog(e) });
    await redis.command(['HSET', keys.verify(e), 'b'.repeat(64), 'PASSED:1700000000000'], { key: keys.verify(e) });
    expect(await ledger.turnAt(e, 9)).toBe(1_700_000_000_000);
    expect(await ledger.verifyState(e, 'b'.repeat(64))).toBe('PASSED');
    expect(await ledger.lock(e, 55_000)).toBe(true);
    expect(await ledger.lock(e, 55_000)).toBe(false);
  });
});
