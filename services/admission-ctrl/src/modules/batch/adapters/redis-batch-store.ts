// 대기열 Redis의 묶음 기록(docs/data.md §3: q:{event:E}:batch_done·batch_members:{n}·cfg, q:batch:{hash}, q:{event:E}:removed).
// 값의 모양은 queue-svc 진입 Lua와 같다: 닫힘 표시 {첫 번호}:{크기}:{세대}, 게시 표시 pub:{n} = 게시 시각·root:{n} = 머클 루트, 다시 쓰기 표시 repair:{n},
// 사람별 결과 {번호}:{세대}.
// 회차 ID는 부르는 쪽(리더)이 [A-Za-z0-9_-] 1~64자만 넘긴다(해시 태그를 깨지 않게).
import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { type HotRedis, isRedisTimeout, isRedisUnavailable, type RedisScript, redisScript } from '@peaket/platform';
import { type BatchEntry, type BatchSchedule, type BatchStore, type BeaconStopReason, type ClosedBatch, type EarlyRoot, type EmergencyMark, HASH_BYTES, type MemberBytes, type PublishedBatch, type RecommitMark, type ShuffleGroup, type ShuffleRecord, type ShuffleRecords } from '../domain/ports.js';
import { removedAtPublish } from '../domain/verify-state.js';

export const ADMISSION_REDIS = Symbol('admission.QueueRedis');
/** 게시 전 복제 확인의 최소 복제본 수(운영 1, 로컬·CI 0 [가정], PEAKET_QUEUE_REDIS_MIN_REPLICAS) */
export const MIN_REPLICAS = Symbol('admission.MinReplicas');
/** WAIT 전용 연결: WAIT는 그 연결을 막으므로, 노드마다 하나뿐인 공유 연결로 보내면 같은 노드의 다른 회차 명령이 기다린다(2026-11-03 새 맥락 리뷰) */
export const WAIT_REDIS = Symbol('admission.WaitRedis');

/** PEAKET_QUEUE_REDIS_MIN_REPLICAS: 0 이상의 정수. 없으면 클러스터 1, 단일 노드 0 [가정] */
export function minReplicasOf(raw: string | undefined, cluster: boolean): number {
  if (raw === undefined) return cluster ? 1 : 0;
  if (!/^\d{1,2}$/.test(raw)) throw new Error(`PEAKET_QUEUE_REDIS_MIN_REPLICAS는 0 이상의 정수다: ${raw}`);
  return Number(raw);
}
/** WAIT 시간 한도 [가정] */
const WAIT_MS = 200;

export const keys = {
  cfg: (e: string) => `q:{event:${e}}:cfg`,
  batchDone: (e: string) => `q:{event:${e}}:batch_done`,
  batchMembers: (e: string, n: number) => `q:{event:${e}}:batch_members:${n}`,
  lobbyMembers: (e: string) => `q:{event:${e}}:lobby_members`,
  removed: (e: string) => `q:{event:${e}}:removed`,
  verify: (e: string) => `q:{event:${e}}:verify`,
  shuffle: (e: string) => `q:{event:${e}}:shuffle`,
  batchResult: (tokenHash: string) => `q:batch:{${tokenHash}}`,
  lobbyResult: (tokenHash: string) => `q:lobby:{${tokenHash}}`,
};

/** 구간별 참가자 목록·결과 키(로비 q:lobby:{hash}, 묶음 q:batch:{hash}) */
const membersKey = (e: string, g: ShuffleGroup): string => (g === 'lobby' ? keys.lobbyMembers(e) : keys.batchMembers(e, g));
const resultKey = (g: ShuffleGroup, h: string): string => (g === 'lobby' ? keys.lobbyResult(h) : keys.batchResult(h));

/** 결과 쓰기 한 번에 보내는 명령 수(같은 이벤트 루프 차례의 명령을 node-redis가 묶어 보낸다) */
const CHUNK = 1_000;
/** 참가자 읽기 한 번의 SSCAN COUNT. SMEMBERS 한 번에 100만 개를 받으면 회차 샤드가 그동안 다른 명령을 못 받는다 */
const SCAN_COUNT = 1_000;
/** 루트 공시까지의 호출(참가자 이어 읽기·루트 공시) 한 번의 마감과, 실패한 그 호출만 다시 부르는 횟수 [가정](ADR-0459 결정 2). 라운드까지 3초뿐이라 쉬지 않고 다시 부른다 */
const ROOT_CALL_DEADLINE_MS = 500;
const ROOT_CALL_ATTEMPTS = 3;
/** 16진 해시 하나의 글자 수 */
const HASH_HEX = HASH_BYTES * 2;
/** 결과 쓰기 덩어리가 잠시 안 될 때 다시 보내는 횟수와 간격 [가정] */
const WRITE_ATTEMPTS = 3;
const WRITE_RETRY_MS = 200;

// 참가자 이어 읽기: SSCAN 한 번의 해시를 글 하나로 이어 준다. 원소마다 답을 나누지 않아 10만 명도 왕복 100번에 끝난다.
// 길이가 다른 원소는 이어 붙이면 이웃과 섞이므로 여기서 거절한다. 집합 크기는 같은 노드·같은 때의 값이라 덜 읽었는지 견줄 수 있다(ADR-0459 결정 2)
const READ_MEMBERS = redisScript(`
local page = redis.call('SSCAN', KEYS[1], ARGV[1], 'COUNT', ARGV[2])
for _, h in ipairs(page[2]) do
  if #h ~= ${HASH_HEX} then return redis.error_reply('MEMBERHASH') end
end
return {page[1], #page[2], table.concat(page[2]), redis.call('SCARD', KEYS[1])}
`);
// 게시 전 복제 확인: 묶음 표시가 읽은 값과 같을 때만 확인 시각을 쓴다(장애 전환 중 표시가 없는 다른 노드를 '복제됨'으로 보지 않게)
const MARK_WAIT = redisScript(`
if redis.call('HGET', KEYS[1], ARGV[2]) ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'wait:' .. ARGV[2], ARGV[3])
return 1
`);
// 멈춤 표시: 비어 있을 때만 쓰고(HSETNX 결과를 돌려준다) 수명을 회차 키와 같게 늦은 쪽으로만 늘린다(공시 기록 없이 멈춤만 써도 키가 영원히 남지 않게)
const STOP_SHUFFLE = redisScript(`
local wrote = redis.call('HSETNX', KEYS[1], ARGV[1], ARGV[2])
if redis.call('PEXPIRETIME', KEYS[1]) < tonumber(ARGV[3]) then redis.call('PEXPIREAT', KEYS[1], ARGV[3]) end
return wrote
`);
// 게시 표시는 비어 있을 때만 쓴다
const MARK_PUBLISHED = redisScript(`
redis.call('HSETNX', KEYS[1], 'pub:' .. ARGV[1], ARGV[2])
redis.call('HSETNX', KEYS[1], 'root:' .. ARGV[1], ARGV[3])
return 1
`);
// 머클 루트 공시: 비어 있을 때만 쓰고 공시 시각은 저장소 시각이다. 파드 시계가 어긋나도 라운드 시각과 견줄 수 있게 한다(ADR-0232 결정 5). 남아 있는 값을 돌려준다
const MARK_ROOT = redisScript(`
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if redis.call('HSETNX', KEYS[1], ARGV[1], ARGV[2]) == 1 then redis.call('HSET', KEYS[1], ARGV[3], tostring(now)) end
if redis.call('PEXPIRETIME', KEYS[1]) < tonumber(ARGV[4]) then redis.call('PEXPIREAT', KEYS[1], ARGV[4]) end
return redis.call('HMGET', KEYS[1], ARGV[1], ARGV[3])
`);
// 공시 칸 두 개를 비어 있을 때만 쓴다(비콘·시드, ADR-0232). 첫 칸이 이미 있으면 둘 다 그대로 둔다. 수명은 늦은 쪽으로만 늘린다
const WRITE_ONCE_PAIR = redisScript(`
if redis.call('HSETNX', KEYS[1], ARGV[1], ARGV[2]) == 1 then redis.call('HSET', KEYS[1], ARGV[3], ARGV[4]) end
if redis.call('PEXPIRETIME', KEYS[1]) < tonumber(ARGV[5]) then redis.call('PEXPIREAT', KEYS[1], ARGV[5]) end
return 1
`);
// 비콘 기록: 공시 라운드가 게시가 쓴 라운드와 같고 비상 표시가 없을 때만 쓴다(RB-35 적용과 겹칠 때 둘 중 하나만 이기게, ADR-0239 결정 12). 값은 비어 있을 때만 쓴다
const RECORD_BEACON = redisScript(`
if redis.call('HGET', KEYS[1], 'round:' .. ARGV[1]) ~= ARGV[2] then return 0 end
if redis.call('HEXISTS', KEYS[1], 'emergency:' .. ARGV[1]) == 1 then return 0 end
if redis.call('HSETNX', KEYS[1], 'beacon:' .. ARGV[1], ARGV[3]) == 1 then redis.call('HSET', KEYS[1], 'sig:' .. ARGV[1], ARGV[4]) end
if redis.call('PEXPIRETIME', KEYS[1]) < tonumber(ARGV[5]) then redis.call('PEXPIREAT', KEYS[1], ARGV[5]) end
return 1
`);
// 본 값일 때만 지운다(그 사이 새로 청한 표시를 지우지 않게)
const CLEAR_REPAIR = redisScript(`
if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then redis.call('HDEL', KEYS[1], ARGV[1]) return 1 end
return 0
`);
const str = (v: unknown): string | null => (v === null || v === undefined ? null : Buffer.isBuffer(v) ? v.toString('utf8') : String(v));

/** 이어 읽기 한 쪽의 답 */
interface MemberPage {
  next: string;
  hashes: Buffer;
  size: number;
}
function memberPageOf(raw: unknown): MemberPage {
  const [next, count, hex, size] = (raw as unknown[]).map(str);
  if (!next || !/^\d{1,20}$/.test(next)) throw new Error(`참가자 이어 읽기의 커서가 숫자가 아니다: ${next}`);
  // 크기를 모르면 덜 읽었는지 알 수 없다
  if (!size || !/^\d{1,16}$/.test(size)) throw new Error(`참가자 이어 읽기의 집합 크기가 숫자가 아니다: ${size}`);
  // 풀었다 다시 쓴 글이 같아야 한다: 16진이 아닌 글자는 거기서 잘리고 대문자는 소문자로 바뀐다
  const hashes = Buffer.from(hex ?? '', 'hex');
  if (hashes.length !== Number(count) * HASH_BYTES || hashes.toString('hex') !== hex) throw new Error(`모양이 틀린 참가자 해시가 있다(원소 ${count}개, 글자 ${hex?.length ?? 0}개)`);
  return { next, hashes, size: Number(size) };
}

/**
 * 루트 공시까지의 Lua 호출. 실패하면 같은 인자로 쉬지 않고 다시 부르므로 두 번 실행돼도 같은 스크립트만 쓴다.
 * node-redis가 명령을 보내기 전에 시간을 넘긴 오류도 다시 부른다. 이것은 isRedisUnavailable(핫패스의 503 판정)에 들지 않아 여기서만 더한다
 */
async function rootCall(redis: HotRedis, script: RedisScript, k: string[], args: string[]): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await redis.evalScript(script, k, args, { deadlineMs: ROOT_CALL_DEADLINE_MS });
    } catch (err) {
      if (!(isRedisUnavailable(err) || isRedisTimeout(err)) || attempt >= ROOT_CALL_ATTEMPTS) throw err;
    }
  }
}

@Injectable()
export class RedisBatchStore implements BatchStore {
  constructor(
    @Inject(ADMISSION_REDIS) private readonly redis: HotRedis,
    @Optional() @Inject(MIN_REPLICAS) private readonly minReplicas: number = 0,
    @Optional() @Inject(WAIT_REDIS) private readonly waitRedis?: HotRedis,
  ) {}

  async confirmReplicated(eventId: string, batchNo: ShuffleGroup, marker: string): Promise<boolean> {
    const k = keys.batchDone(eventId);
    // 쓰기와 WAIT를 같은 연결로 보내야 그 쓰기까지의 복제를 센다. 복제는 순서대로라 이 쓰기가 복제됐으면 묶음 표시까지 복제됐다.
    // 같은 노드의 다른 회차 WAIT 뒤에 줄을 설 수 있어 쓰기에도 WAIT만큼의 마감을 준다
    const r = this.waitRedis ?? this.redis;
    const deadlineMs = WAIT_MS + 300;
    const ok = Number(await r.evalScript(MARK_WAIT, [k], [marker, String(batchNo), String(Date.now())], { deadlineMs })) === 1;
    if (!ok) return false;
    if (this.minReplicas <= 0) return true;
    // pin: WAIT는 pin이 없으면 클러스터 클라이언트가 모든 샤드로 보내 최솟값을 돌려준다(다른 샤드의 복제본이 모자라도 게시가 미뤄진다, ADR-0186 클러스터 실측)
    const acked = Number(await r.command(['WAIT', String(this.minReplicas), String(WAIT_MS)], { key: k, deadlineMs, pin: true }));
    return acked >= this.minReplicas;
  }

  async scheduleOf(eventId: string): Promise<BatchSchedule | null> {
    const k = keys.cfg(eventId);
    const [startsAt, opensAt, window] = ((await this.redis.command(['HMGET', k, 'startsAtMs', 'opensAtMs', 'batchWindowMs'], { key: k })) as unknown[]).map(str);
    const int = (v: string | null | undefined): number | null => (v !== null && v !== undefined && /^\d{1,16}$/.test(v) ? Number(v) : null);
    const startsAtMs = int(startsAt);
    const opensAtMs = int(opensAt);
    if (startsAtMs === null || opensAtMs === null) return null;
    const batchWindowMs = int(window);
    return { startsAtMs, opensAtMs, ...(batchWindowMs !== null ? { batchWindowMs } : {}) };
  }

  async closed(eventId: string, batchNo: ShuffleGroup): Promise<ClosedBatch | null> {
    const k = keys.batchDone(eventId);
    const v = str(await this.redis.command(['HGET', k, String(batchNo)], { key: k }));
    const m = v === null ? null : /^(\d+):(\d+):(\d+)$/.exec(v);
    return m ? { first: Number(m[1]), size: Number(m[2]), gen: Number(m[3]) } : null;
  }

  // SSCAN은 같은 원소를 두 번 줄 수 있어(읽는 사이 해시 표가 커질 때) 겹침을 뺀다
  async members(eventId: string, batchNo: ShuffleGroup): Promise<string[]> {
    const k = membersKey(eventId, batchNo);
    const seen = new Set<string>();
    let cursor = '0';
    do {
      const [next, items] = (await this.redis.command(['SSCAN', k, cursor, 'COUNT', String(SCAN_COUNT)], { key: k })) as [unknown, unknown[]];
      for (const x of items) seen.add(str(x)!);
      cursor = str(next)!;
    } while (cursor !== '0');
    return [...seen];
  }

  async memberBytes(eventId: string, batchNo: ShuffleGroup): Promise<MemberBytes> {
    const pages: Buffer[] = [];
    let page: MemberPage;
    let cursor = '0';
    do {
      page = memberPageOf(await rootCall(this.redis, READ_MEMBERS, [membersKey(eventId, batchNo)], [cursor, String(SCAN_COUNT)]));
      pages.push(page.hashes);
      cursor = page.next;
    } while (cursor !== '0');
    // 크기는 마지막 쪽의 값이다: 읽는 사이 노드가 바뀌었으면 다 읽은 때의 노드와 견주어야 한다
    // 정렬하는 워커 스레드가 복사하지 않고 읽게 나눠 쓰는 메모리에 둔다(ADR-0626)
    const packed = new Uint8Array(new SharedArrayBuffer(pages.reduce((n, p) => n + p.byteLength, 0)));
    let at = 0;
    for (const p of pages) {
      packed.set(p, at);
      at += p.byteLength;
    }
    return { packed, size: page.size };
  }

  async published(eventId: string, batchNo: ShuffleGroup): Promise<PublishedBatch | null> {
    const k = keys.batchDone(eventId);
    const [at, root, repair] = ((await this.redis.command(['HMGET', k, `pub:${batchNo}`, `root:${batchNo}`, `repair:${batchNo}`], { key: k })) as unknown[]).map(str);
    if (at === null || at === undefined) return null;
    return { atMs: Number(at), root: root ?? null, repairAtMs: repair === null || repair === undefined ? null : Number(repair) };
  }

  async writeResults(group: ShuffleGroup, entries: Iterable<BatchEntry>, gen: number, expireAtMs: number): Promise<void> {
    for (const chunk of chunksOf(entries, CHUNK)) await this.#writeChunk(group, chunk, gen, expireAtMs);
  }

  /** 앞 덩어리는 이미 썼으니 이 덩어리만 다시 보낸다(같은 값이라 겹쳐 써도 된다). 그래도 안 되면 게시를 처음부터 다시 부른다 */
  async #writeChunk(group: ShuffleGroup, chunk: readonly BatchEntry[], gen: number, expireAtMs: number): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await Promise.all(
          chunk.map((e) => {
            const k = resultKey(group, e.tokenHash);
            return this.redis.command(['SET', k, `${e.seq}:${gen}`, 'PXAT', String(expireAtMs)], { key: k });
          }),
        );
        return;
      } catch (err) {
        if (!isRedisUnavailable(err) || attempt >= WRITE_ATTEMPTS) throw err;
        await sleep(WRITE_RETRY_MS * attempt);
      }
    }
  }

  async markRemoved(eventId: string, seqs: readonly number[], expireAtMs: number): Promise<void> {
    const k = keys.removed(eventId);
    for (const s of seqs) await this.redis.command(['SETBIT', k, String(s), '1'], { key: k });
    // 수명은 더 늦은 쪽으로만 늘린다(queue-svc 진입 Lua와 같은 규칙)
    if (Number(await this.redis.command(['PEXPIRETIME', k], { key: k })) < expireAtMs) await this.redis.command(['PEXPIREAT', k, String(expireAtMs)], { key: k });
  }

  async markPublished(eventId: string, batchNo: ShuffleGroup, atMs: number, root: string): Promise<void> {
    const k = keys.batchDone(eventId);
    await this.redis.evalScript(MARK_PUBLISHED, [k], [String(batchNo), String(atMs), root]);
  }

  async markRoot(eventId: string, batchNo: ShuffleGroup, root: string, expireAtMs: number): Promise<EarlyRoot> {
    // 답만 잃은 호출도 다시 부른다: 비어 있을 때만 쓰므로 먼저 쓴 값과 시각이 돌아온다
    const r = (await rootCall(this.redis, MARK_ROOT, [keys.batchDone(eventId)], [`root:${batchNo}`, root, `rootAt:${batchNo}`, String(expireAtMs)])) as unknown[];
    return { root: str(r[0])!, atMs: Number(str(r[1])) };
  }

  async earlyRootOf(eventId: string, batchNo: ShuffleGroup): Promise<EarlyRoot | null> {
    const k = keys.batchDone(eventId);
    const [root, at] = ((await this.redis.command(['HMGET', k, `root:${batchNo}`, `rootAt:${batchNo}`], { key: k })) as unknown[]).map(str);
    return root && at ? { root, atMs: Number(at) } : null;
  }

  async clearRepair(eventId: string, batchNo: ShuffleGroup, repairAtMs: number): Promise<void> {
    await this.redis.evalScript(CLEAR_REPAIR, [keys.batchDone(eventId)], [`repair:${batchNo}`, String(repairAtMs)]);
  }

  async toRemoveAmong(eventId: string, group: ShuffleGroup, hashes: Iterable<string>): Promise<string[]> {
    const k = keys.verify(eventId);
    // 100만 명이면 해시를 읽는 왕복이 1,000번이다. 돌릴 것이 없다는 것을 한 번에 알면 읽지 않는다: 묶음은 취소가 남긴 표시, 로비는 verify가 빈지(ADR-0233)
    const d = keys.batchDone(eventId);
    const any = group === 'lobby' ? await this.redis.command(['HLEN', k], { key: k }) : await this.redis.command(['HEXISTS', d, `orphan:${group}`], { key: d });
    if (Number(any) === 0) return [];
    const out: string[] = [];
    for (const chunk of chunksOf(hashes, CHUNK)) {
      const vals = (await this.redis.command(['HMGET', k, ...chunk], { key: k })) as unknown[];
      chunk.forEach((h, j) => {
        if (removedAtPublish(str(vals[j]))) out.push(h);
      });
    }
    return out;
  }
}

/** size개씩 묶는다. 묶음을 달라고 할 때 비로소 꺼낸다 */
function* chunksOf<T>(items: Iterable<T>, size: number): Generator<T[]> {
  let chunk: T[] = [];
  for (const item of items) {
    chunk.push(item);
    if (chunk.length < size) continue;
    yield chunk;
    chunk = [];
  }
  if (chunk.length > 0) yield chunk;
}

const STOP_REASONS: readonly string[] = ['beacon', 'stale_round', 'late_commit', 'no_commit', 'late_root', 'members_changed', 'unauthorized', 'seed_unavailable'];
const isObject = (v: unknown): boolean => typeof v === 'object' && v !== null;

/** RB-35가 쓴 JSON 칸 읽기. 칸이 있는데 모양이 틀리면 null(게시가 없는 것으로 치지 않고 멈춘다, ADR-0239 결정 15) */
function parseEmergency(raw: string): EmergencyMark | null {
  try {
    const v = JSON.parse(raw) as { at?: unknown; stop?: unknown; reason?: unknown; signed?: unknown };
    return typeof v.at === 'number' && typeof v.stop === 'string' && STOP_REASONS.includes(v.stop) && typeof v.reason === 'string' && isObject(v.signed) ? { atMs: v.at, stopReason: v.stop as BeaconStopReason, reason: v.reason, signed: v.signed } : null;
  } catch {
    return null;
  }
}

/** RB-35 다시 공시 이력(recommit:{구간})의 JSON 배열 읽기. 한 줄이라도 모양이 틀리면 null이다(멈춘다) */
function parseRecommits(raw: string): RecommitMark[] | null {
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v) || v.length === 0) return null;
    const out = v.flatMap((e: { at?: unknown; prev?: unknown; round?: unknown; reason?: unknown; signed?: unknown }) => (typeof e?.at === 'number' && typeof e?.prev === 'number' && typeof e?.round === 'number' && typeof e?.reason === 'string' && isObject(e?.signed) ? [{ atMs: e.at, prev: e.prev, round: e.round, reason: e.reason, signed: e.signed }] : []));
    return out.length === v.length ? out : null;
  } catch {
    return null;
  }
}

/** 셔플 공시 기록 읽기와 멈춤 표시(q:{event:E}:shuffle, ADR-0231 결정 6·12) */
@Injectable()
export class RedisShuffleRecords implements ShuffleRecords {
  constructor(@Inject(ADMISSION_REDIS) private readonly redis: HotRedis) {}

  async read(eventId: string, group: ShuffleGroup): Promise<ShuffleRecord | null> {
    const k = keys.shuffle(eventId);
    const [commit, round, sealed, at, stop, beacon, signature, seed, seedAt, waitUntil, emergency, recommit] = ((await this.redis.command(['HMGET', k, `commit:${group}`, `round:${group}`, `sealed:${group}`, `at:${group}`, `stop:${group}`, `beacon:${group}`, `sig:${group}`, `seed:${group}`, `seedAt:${group}`, `waitUntil:${group}`, `emergency:${group}`, `recommit:${group}`], { key: k })) as unknown[]).map(str);
    if (!commit || !round || !sealed || !at) return null;
    const emergencyOf = emergency ? parseEmergency(emergency) : undefined;
    const recommits = recommit ? parseRecommits(recommit) : undefined;
    const runbookInvalid = emergencyOf === null || recommits === null;
    const rec: ShuffleRecord = { commit, round: Number(round), sealed, atMs: Number(at), ...(beacon ? { beacon } : {}), ...(signature ? { signature } : {}), ...(seed && seedAt ? { seed, seedAtMs: Number(seedAt) } : {}), ...(waitUntil && /^\d{1,16}$/.test(waitUntil) ? { waitUntilMs: Number(waitUntil) } : {}), ...(emergencyOf ? { emergency: emergencyOf } : {}), ...(recommits ? { recommits } : {}), ...(runbookInvalid ? { runbookInvalid } : {}) };
    if (!stop) return rec;
    // 값이 있으면 모양이 틀려도 멈춘 것으로 본다(모르는 값을 '멈춤 아님'으로 읽으면 RB-35 없이 게시가 다시 돈다)
    const m = /^(\d+):(beacon|stale_round|late_commit|no_commit|late_root|members_changed|unauthorized|seed_unavailable)$/.exec(stop);
    return { ...rec, stopped: m ? { atMs: Number(m[1]), reason: m[2] as BeaconStopReason } : { atMs: 0, reason: 'unknown' } };
  }

  async recordBeacon(eventId: string, group: ShuffleGroup, value: string, signature: string, expireAtMs: number, expectRound: number): Promise<boolean> {
    return Number(await this.redis.evalScript(RECORD_BEACON, [keys.shuffle(eventId)], [String(group), String(expectRound), value, signature, String(expireAtMs)])) === 1;
  }

  async reveal(eventId: string, group: ShuffleGroup, seed: string, atMs: number, expireAtMs: number): Promise<void> {
    await this.redis.evalScript(WRITE_ONCE_PAIR, [keys.shuffle(eventId)], [`seed:${group}`, seed, `seedAt:${group}`, String(atMs), String(expireAtMs)]);
  }

  async stop(eventId: string, group: ShuffleGroup, atMs: number, reason: BeaconStopReason, expireAtMs: number): Promise<boolean> {
    return Number(await this.redis.evalScript(STOP_SHUFFLE, [keys.shuffle(eventId)], [`stop:${group}`, `${atMs}:${reason}`, String(expireAtMs)])) === 1;
  }
}
