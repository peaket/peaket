// OPS-190 Redis 사람별 대기 원장(ADR-0398, docs/data.md §3 q:{event:E}:entryidx·entrymeta·entrydue).
// 모든 키는 회차 해시 태그 {event:E}를 써 클러스터에서 한 슬롯에 둔다. 종료는 집어 간 쪽만 사건을 내도록 Lua 하나로 지운다.
import { redisScript, type HotRedis } from '@peaket/platform';
import { guard } from '../../entry/index.js';
import { parseQueueEntryMeta, type QueueEntryMeta } from '../domain/queue-entry-record.js';
import type { QueueEntryLedger } from '../domain/ports.js';

const key = {
  idx: (e: string) => `q:{event:${e}}:entryidx`,
  meta: (e: string) => `q:{event:${e}}:entrymeta`,
  due: (e: string) => `q:{event:${e}}:entrydue`,
  lock: (e: string) => `q:{event:${e}}:entrysweep`,
  serving: (e: string) => `q:{event:${e}}:serving`,
  servingLog: (e: string) => `q:{event:${e}}:serving_log`,
  verify: (e: string) => `q:{event:${e}}:verify`,
};

const str = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));

// KEYS: 1 idx, 2 meta, 3 due. ARGV: 1 queueEntryId
const CLAIM_ONE_LUA = `
local m = redis.call('HGET', KEYS[2], ARGV[1])
if not m then return nil end
redis.call('HDEL', KEYS[2], ARGV[1])
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[3], ARGV[1])
return m
`;

// KEYS: 1 idx, 2 meta, 3 due. ARGV: 1 최대 번호('+inf'면 전부), 2 limit
const CLAIM_MANY_LUA = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
local out = {}
for _, id in ipairs(ids) do
  local m = redis.call('HGET', KEYS[2], id)
  if m then
    redis.call('HDEL', KEYS[2], id)
    redis.call('ZREM', KEYS[1], id)
    redis.call('ZREM', KEYS[3], id)
    out[#out + 1] = id
    out[#out + 1] = m
  else
    redis.call('ZREM', KEYS[1], id)
  end
end
return out
`;

// KEYS: 1 due, 2 idx, 3 meta. ARGV: 1 지금(ms), 2 limit
const CLAIM_DUE_LUA = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
local out = {}
for _, id in ipairs(ids) do
  local m = redis.call('HGET', KEYS[3], id)
  if m then
    redis.call('HDEL', KEYS[3], id)
    redis.call('ZREM', KEYS[1], id)
    redis.call('ZREM', KEYS[2], id)
    out[#out + 1] = id
    out[#out + 1] = m
  else
    redis.call('ZREM', KEYS[1], id)
  end
end
return out
`;

// KEYS: 1 idx, 2 meta. ARGV: 1 serving, 2 limit
const PAST_SERVING_LUA = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
local out = {}
for _, id in ipairs(ids) do
  local m = redis.call('HGET', KEYS[2], id)
  if m then out[#out + 1] = id; out[#out + 1] = m end
end
return out
`;

const CLAIM_ONE = redisScript(CLAIM_ONE_LUA);
const CLAIM_MANY = redisScript(CLAIM_MANY_LUA);
const CLAIM_DUE = redisScript(CLAIM_DUE_LUA);
const PAST_SERVING = redisScript(PAST_SERVING_LUA);

function parsePairs(eventId: string, rows: unknown[]): QueueEntryMeta[] {
  const out: QueueEntryMeta[] = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const id = str(rows[i]);
    const meta = parseQueueEntryMeta(eventId, id, str(rows[i + 1]));
    if (meta) out.push(meta);
  }
  return out;
}

export class RedisQueueEntryLedger implements QueueEntryLedger {
  constructor(
    private readonly redis: HotRedis,
    private readonly pod: string,
  ) {}

  async claimOne(eventId: string, queueEntryId: string): Promise<QueueEntryMeta | null> {
    const r = (await guard(this.redis.evalScript(CLAIM_ONE, [key.idx(eventId), key.meta(eventId), key.due(eventId)], [queueEntryId]))) as unknown;
    return r === null || r === undefined ? null : parseQueueEntryMeta(eventId, queueEntryId, str(r));
  }

  async claimMany(i: { eventId: string; maxNumber: number | null; limit: number }): Promise<QueueEntryMeta[]> {
    const max = i.maxNumber === null ? '+inf' : String(i.maxNumber);
    const rows = (await guard(this.redis.evalScript(CLAIM_MANY, [key.idx(i.eventId), key.meta(i.eventId), key.due(i.eventId)], [max, String(i.limit)]))) as unknown[];
    return parsePairs(i.eventId, rows ?? []);
  }

  async markDue(i: { eventId: string; queueEntryId: string; dueAtMs: number; expireAtMs: number }): Promise<void> {
    const due = key.due(i.eventId);
    await guard(this.redis.command(['ZADD', due, 'NX', String(i.dueAtMs), i.queueEntryId], { key: due }));
    await guard(this.redis.command(['PEXPIREAT', due, String(i.expireAtMs)], { key: due }));
  }

  async claimDue(i: { eventId: string; nowMs: number; limit: number }): Promise<QueueEntryMeta[]> {
    const rows = (await guard(this.redis.evalScript(CLAIM_DUE, [key.due(i.eventId), key.idx(i.eventId), key.meta(i.eventId)], [String(i.nowMs), String(i.limit)]))) as unknown[];
    return parsePairs(i.eventId, rows ?? []);
  }

  async pastServing(i: { eventId: string; serving: number; limit: number }): Promise<QueueEntryMeta[]> {
    const rows = (await guard(this.redis.evalScript(PAST_SERVING, [key.idx(i.eventId), key.meta(i.eventId)], [String(i.serving), String(i.limit)]))) as unknown[];
    return parsePairs(i.eventId, rows ?? []);
  }

  async size(eventId: string): Promise<number> {
    const n = await guard(this.redis.command(['ZCARD', key.idx(eventId)], { key: key.idx(eventId) }));
    return Number(str(n ?? 0));
  }

  async lock(eventId: string, ttlMs: number): Promise<boolean> {
    const k = key.lock(eventId);
    const r = await guard(this.redis.command(['SET', k, this.pod, 'NX', 'PX', String(ttlMs)], { key: k }));
    return str(r) === 'OK';
  }

  async serving(eventId: string): Promise<number> {
    const k = key.serving(eventId);
    const v = await guard(this.redis.command(['GET', k], { key: k }));
    const n = Number(str(v ?? 0));
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  }

  async soldOutLastSeq(eventId: string): Promise<number | undefined> {
    const k = `q:{event:${eventId}}:notice`;
    const v = await guard(this.redis.command(['HGET', k, 'soldOutLastSeq'], { key: k }));
    if (v === null || v === undefined) return undefined;
    const n = Number(str(v));
    return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  }

  async turnAt(eventId: string, number: number): Promise<number | undefined> {
    const k = key.servingLog(eventId);
    const r = (await guard(this.redis.command(['ZRANGE', k, String(number), '+inf', 'BYSCORE', 'LIMIT', '0', '1'], { key: k }))) as unknown[];
    const sec = r?.[0] === undefined ? undefined : Number(str(r[0]));
    return sec !== undefined && Number.isFinite(sec) ? sec * 1000 : undefined;
  }

  async verifyState(eventId: string, tokenHash: string): Promise<string | undefined> {
    const k = key.verify(eventId);
    const v = await guard(this.redis.command(['HGET', k, tokenHash], { key: k }));
    if (v === null || v === undefined) return undefined;
    const m = /^([A-Z_]+):/.exec(str(v));
    return m?.[1];
  }

  async admitted(eventId: string, pid: string): Promise<boolean> {
    const k = `q:adm:{${pid}}:${eventId}`;
    return Number(await guard(this.redis.command(['EXISTS', k], { key: k }))) === 1;
  }
}
