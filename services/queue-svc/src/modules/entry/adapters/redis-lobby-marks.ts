// 로비가 받은 번호 수를 읽는다(docs/data.md §3 q:{event:E}:batch_done의 lobby = {첫 번호}:{크기}:{대기표 세대}).
// 이 표시는 진입 ② Lua와 admission-ctrl 리더의 CLOSE Lua 가운데 먼저 온 쪽이 한 번만 쓴다.
import type { HotRedis } from '@peaket/platform';
import type { LobbyMarks } from '../domain/ports.js';
import { guard, keys } from './redis-entry-store.js';

const MARK = /^\d+:(\d+):\d+$/;

export class RedisLobbyMarks implements LobbyMarks {
  constructor(private readonly redis: Pick<HotRedis, 'command'>) {}

  async numbered(eventId: string): Promise<number | null> {
    const k = keys.batchDone(eventId);
    const v = await guard(this.redis.command(['HGET', k, 'lobby'], { key: k }));
    if (v === null || v === undefined) return null;
    const m = MARK.exec(Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
    if (!m) throw new Error(`로비 표시의 모양이 틀렸다: ${k}`);
    return Number(m[1]);
  }
}
