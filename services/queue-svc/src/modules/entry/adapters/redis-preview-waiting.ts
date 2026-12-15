// 대기열 Redis에서 대기 인원을 한 번에 읽는 어댑터(F-02-5, ADR-0365 결정 11).
// seq·serving·skipped는 같은 {event:E} 슬롯 키라 Lua 한 번으로 읽어 쓰기 없이 한 시점의 값만 본다. 발급 번호가 없으면 undefined(no-source)다.
import { Inject, Injectable } from '@nestjs/common';
import { type HotRedis, redisScript } from '@peaket/platform';
import type { QueueWaitingReader } from '../domain/preview.js';
import { keys, QUEUE_REDIS } from './redis-entry-store.js';

const WAITING = redisScript(`
local seq = redis.call('GET', KEYS[1])
if not seq then return false end
local serving = redis.call('GET', KEYS[2])
local skipped = redis.call('LRANGE', KEYS[3], 0, -1)
return {seq, serving or '0', skipped}
`);

const str = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));

@Injectable()
export class RedisQueueWaitingReader implements QueueWaitingReader {
  constructor(@Inject(QUEUE_REDIS) private readonly redis: HotRedis) {}

  async waiting(eventId: string): Promise<{ waiting: number; measuredAtMs: number } | undefined> {
    const at = Date.now();
    const raw = await this.redis.evalScript(WAITING, [keys.seq(eventId), keys.serving(eventId), keys.skipped(eventId)], []);
    if (!Array.isArray(raw) || raw.length < 2) return undefined;
    const seqRaw = raw[0];
    if (seqRaw === null || seqRaw === undefined) return undefined;
    const seq = Number(str(seqRaw));
    if (!Number.isFinite(seq)) return undefined;
    const servingRaw = raw[1];
    const serving = servingRaw === null || servingRaw === undefined ? 0 : Number(str(servingRaw));
    const linesRaw = raw[2];
    const lines = Array.isArray(linesRaw) ? linesRaw.map(str) : [];
    let skipped = 0;
    for (const line of lines) {
      const [a, b] = line.split(':').map(Number) as [number, number];
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const lo = Math.max(a, serving + 1);
      const hi = Math.min(b, seq);
      if (hi >= lo) skipped += hi - lo + 1;
    }
    return { waiting: Math.max(0, seq - serving - skipped), measuredAtMs: at };
  }
}
