// 양도 회수 예고의 화면용 사본(운영 세션·캐시 Redis, docs/data.md §3 `sup:rcl:{account}`, ADR-0623).
// 해시 필드는 승인 업무 ID이고 값은 사본 JSON이다. 열린 사본은 ops-svc가 5분마다 다시 보내므로 Redis를 잃어도 돌아온다.
import { type HotRedis, redisScript } from '@peaket/platform';
import type { ReclaimAppealViews } from '../domain/ports.js';
import type { ReclaimAppealViewRecord } from '../domain/reclaim-appeal.js';

const keyOf = (accountId: string): string => `sup:rcl:${accountId}`;
const DEADLINE_MS = 300;
/** 마지막으로 쓴 뒤 30일 [가정] */
const TTL_MS = 30 * 86_400_000;

/** 결과가 정해진 사본을 늦게 온 열린 사본이 되돌리지 않는다 */
const SET = redisScript(`
if ARGV[3] == '0' then
  local current = redis.call('HGET', KEYS[1], ARGV[1])
  if current then
    local ok, v = pcall(cjson.decode, current)
    if ok and type(v) == 'table' and type(v.outcome) == 'string' then return 0 end
  end
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1
`);

export class RedisReclaimAppealViews implements ReclaimAppealViews {
  constructor(private readonly redis: Pick<HotRedis, 'command' | 'evalScript'>) {}

  async set(v: ReclaimAppealViewRecord): Promise<void> {
    await this.redis.evalScript(SET, [keyOf(v.accountId)], [v.approvalId, JSON.stringify(v), v.outcome ? '1' : '0', String(TTL_MS)], { deadlineMs: DEADLINE_MS });
  }

  async list(accountId: string): Promise<readonly ReclaimAppealViewRecord[]> {
    const key = keyOf(accountId);
    const reply = await this.redis.command(['HVALS', key], { key, deadlineMs: DEADLINE_MS });
    if (!Array.isArray(reply)) throw new Error('양도 회수 사본 읽기가 모르는 값을 돌려줬다');
    return reply.flatMap((raw) => {
      try {
        const v = JSON.parse(String(raw)) as ReclaimAppealViewRecord;
        return typeof v?.approvalId === 'string' && typeof v.dueAtMs === 'number' ? [v] : [];
      } catch {
        return [];
      }
    });
  }
}
