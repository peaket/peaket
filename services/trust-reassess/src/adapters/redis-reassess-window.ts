// Redis 재평가 창(docs/streaming.md §5.8, docs/data.md `tr:ra:` 키). 한 키(base)와 그 ':over' 키만 쓰고,
// 두 키는 해시 태그가 같아 같은 슬롯이다. Lua 한 번으로 만료·넣기·문턱·문턱 뒤 새 pid를 원자적으로 정한다.
// ':over' 값은 `{partition}:{offset}:{windowStartMs}:{detectedAtMs}:{evidenceCount}`다. 정본은 (파티션, 오프셋)을 적지만,
// 재읽기에 같은 eventKey를 내려면 10분 칸 시작·검출 시각이 필요해 셋을 더한다(계획 §2.4 3).
import { redisScript } from '@peaket/platform';
import { thresholdOf, windowStartOf, WINDOW_MS } from '../domain/reassess.js';
import type { CandidateSeed, Pattern, ReassessWindow, SignalPosition } from '../domain/ports.js';

/** Redis 호출 면(운영은 HotRedis, 시험은 evalScript만 있는 가짜) */
export interface ReassessRedis {
  evalScript(script: unknown, keys: string[], args: string[], o?: unknown): Promise<unknown>;
}

const OFFER_LUA = redisScript(`
local key, overKey = KEYS[1], KEYS[2]
local now, pid = tonumber(ARGV[1]), ARGV[2]
local part, off = ARGV[3], ARGV[4]
local ws, threshold, ttl = ARGV[5], tonumber(ARGV[6]), tonumber(ARGV[7])
if not now or not threshold or not ttl then return redis.error_reply('bad args') end
-- 정확히 600,000ms 된 원소도 지운다(경계 포함)
redis.call('ZREMRANGEBYSCORE', key, '-inf', tostring(now - 600000))
local over = redis.call('GET', overKey)
local member = redis.call('ZSCORE', key, pid)
if over then
  local p, o, ows, oda, oec = string.match(over, '^([^:]+):([^:]+):([^:]+):([^:]+):([^:]+)$')
  if not p then return redis.error_reply('bad over') end
  redis.call('PEXPIRE', key, ttl)
  redis.call('PEXPIRE', overKey, ttl)
  if p == part and o == off then
    -- 같은 (partition, offset) 재읽기: 문턱 때의 pid 전체를 같은 windowStart·detectedAt으로
    local members = redis.call('ZRANGE', key, 0, -1)
    local out = {'1', ows, oda, oec}
    for i = 1, #members do out[#out + 1] = members[i] end
    return out
  end
  if member then return {} end
  -- 문턱 뒤 새 pid는 그 pid 하나만. 집합에는 넣지 않는다(문턱에서 멈춘다)
  return {'1', ows, oda, oec, pid}
end
redis.call('ZADD', key, tostring(now), pid)
redis.call('PEXPIRE', key, ttl)
local n = redis.call('ZCARD', key)
if n < threshold then return {} end
redis.call('SET', overKey, part .. ':' .. off .. ':' .. ws .. ':' .. tostring(now) .. ':' .. tostring(n), 'PX', ttl)
local members = redis.call('ZRANGE', key, 0, -1)
local out = {'1', ws, tostring(now), tostring(n)}
for i = 1, #members do out[#out + 1] = members[i] end
return out
`);

/** Lua 답(평평한 글 배열)을 후보 씨앗으로 푼다. `{'1', windowStart, detectedAt, evidenceCount, pid…}` */
function seedsOf(answer: unknown, i: { eventId: string; pattern: Pattern }): CandidateSeed[] {
  if (!Array.isArray(answer) || answer.length < 5) return [];
  const parts = answer.map((v) => String(v));
  if (parts[0] !== '1') return [];
  const windowStartMs = Number(parts[1]);
  const detectedAtMs = Number(parts[2]);
  const evidenceCount = Number(parts[3]);
  if (!Number.isFinite(windowStartMs) || !Number.isFinite(detectedAtMs) || !Number.isFinite(evidenceCount)) return [];
  return parts.slice(4).map((pid) => ({ eventId: i.eventId, pid, pattern: i.pattern, evidenceCount, windowStartMs, detectedAtMs }));
}

export class RedisReassessWindow implements ReassessWindow {
  constructor(private readonly redis: ReassessRedis) {}

  async offer(i: {
    readonly eventId: string;
    readonly pid: string;
    readonly pattern: Pattern;
    readonly key: string;
    readonly position: SignalPosition;
    readonly receivedAtMs: number;
  }): Promise<readonly CandidateSeed[]> {
    const answer = await this.redis.evalScript(
      OFFER_LUA,
      [i.key, `${i.key}:over`],
      [String(i.receivedAtMs), i.pid, String(i.position.partition), i.position.offset, String(windowStartOf(i.receivedAtMs)), String(thresholdOf(i.pattern)), String(WINDOW_MS)],
    );
    return seedsOf(answer, { eventId: i.eventId, pattern: i.pattern });
  }
}
