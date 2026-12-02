// 팬 조회(SCR-066, F-06-5) 대기 참여 이력의 Redis 구현.
// 계정마다 q:fan:{accountId}:entries(해시, 회차별 JSON)와 q:fan:{accountId}:index(정렬 집합, 참여 시각)를 둔다.
// 회차 키 수명과 무관하게 30일 [가정]만 남긴다(개인정보 최소 보관, 문의 대응 창).
import type { HotRedis } from '@peaket/platform';
import { pageOf, sortKeyOf, type FanQueueHistory, type FanQueueHistoryEntry, type FanQueueStatus } from '../domain/fan-queue-history.js';

const TTL_SEC = 30 * 24 * 60 * 60;

const entriesKey = (accountId: string): string => `q:fan:{${accountId}}:entries`;
const indexKey = (accountId: string): string => `q:fan:{${accountId}}:index`;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : Buffer.isBuffer(v) ? v.toString('utf8') : String(v));

const parse = (raw: string | null | undefined): FanQueueHistoryEntry | undefined => {
  if (typeof raw !== 'string') return undefined;
  try {
    const v = JSON.parse(raw) as Partial<FanQueueHistoryEntry>;
    if (typeof v.eventId !== 'string' || typeof v.status !== 'string' || typeof v.enteredAtMs !== 'number') return undefined;
    return {
      eventId: v.eventId,
      status: v.status as FanQueueStatus,
      enteredAtMs: v.enteredAtMs,
      endedAtMs: typeof v.endedAtMs === 'number' ? v.endedAtMs : null,
    };
  } catch {
    return undefined;
  }
};

/** HGETALL은 RESP2 배열([필드, 값, …])과 객체 둘 다 올 수 있다 */
function fieldsOf(raw: unknown): [string, string][] {
  if (Array.isArray(raw)) {
    const out: [string, string][] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const k = str(raw[i]);
      const v = str(raw[i + 1]);
      if (k !== null && v !== null) out.push([k, v]);
    }
    return out;
  }
  if (typeof raw === 'object' && raw !== null) return Object.entries(raw).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v] as [string, string]] : []));
  return [];
}

export class RedisFanQueueHistory implements FanQueueHistory {
  constructor(private readonly redis: HotRedis) {}

  async record(i: { accountId: string; eventId: string; status: FanQueueStatus; atMs: number }): Promise<void> {
    const key = entriesKey(i.accountId);
    const prev = parse(str(await this.redis.sendCommand(['HGET', key, i.eventId])));
    // 같은 회차에 끝나지 않은 참여가 있으면 처음 시각을 지킨다(재시도로 시각이 밀리지 않게)
    if (prev && prev.endedAtMs === null) return;
    const entry: FanQueueHistoryEntry = { eventId: i.eventId, status: i.status, enteredAtMs: i.atMs, endedAtMs: null };
    await this.redis.sendCommand(['HSET', key, i.eventId, JSON.stringify(entry)]);
    await this.redis.sendCommand(['ZADD', indexKey(i.accountId), String(i.atMs), i.eventId]);
    await Promise.all([this.redis.sendCommand(['EXPIRE', key, String(TTL_SEC)]), this.redis.sendCommand(['EXPIRE', indexKey(i.accountId), String(TTL_SEC)])]);
  }

  async finish(i: { accountId: string; eventId: string; status: FanQueueStatus; atMs: number }): Promise<void> {
    const key = entriesKey(i.accountId);
    const prev = parse(str(await this.redis.sendCommand(['HGET', key, i.eventId])));
    if (!prev || prev.endedAtMs !== null) return;
    await this.redis.sendCommand(['HSET', key, i.eventId, JSON.stringify({ ...prev, status: i.status, endedAtMs: i.atMs } satisfies FanQueueHistoryEntry)]);
    await this.redis.sendCommand(['EXPIRE', key, String(TTL_SEC)]);
  }

  async list(accountIds: readonly string[], q: { after: string | null; limit: number }) {
    const rows: (FanQueueHistoryEntry & { accountId: string })[] = [];
    for (const accountId of accountIds) {
      const values = fieldsOf(await this.redis.sendCommand(['HGETALL', entriesKey(accountId)]));
      for (const [, raw] of values) {
        const entry = parse(raw);
        if (entry) rows.push({ ...entry, accountId });
      }
    }
    rows.sort((a, b) => (sortKeyOf(a) < sortKeyOf(b) ? 1 : -1));
    return pageOf(rows, q.after, q.limit);
  }
}
