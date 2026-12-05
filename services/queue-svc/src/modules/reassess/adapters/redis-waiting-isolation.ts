// 재평가 대기 격리의 Valkey 구현(F-04-21-consume, 계획 §4.3·§4.4, docs/data.md §3).
// 조회는 사람 슬롯, 격리·보정은 회차 슬롯 Lua 하나씩이다. 회차 슬롯 키의 수명은 판매 종료 기준이다.
import type { HotRedis } from '@peaket/platform';
import { redisScript } from '@peaket/platform';
import { guard, keys } from '../../entry/index.js';
import { type IsolationApplied, REASSESS_CAP_DEN, REASSESS_CAP_NUM, REASSESS_WINDOW_MS, type ReassessPattern, type WaitingLookup } from '../domain/reassess.js';
import type { WaitingIsolationStore } from '../domain/ports.js';
import { COMPENSATE_ISOLATION_LUA, ISOLATE_WAITING_LUA, LOOKUP_WAITING_LUA } from './reassess-lua.js';

const LOOKUP = redisScript(LOOKUP_WAITING_LUA);
const ISOLATE = redisScript(ISOLATE_WAITING_LUA);
const COMPENSATE = redisScript(COMPENSATE_ISOLATION_LUA);

const str = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));

/** 판매 종료(공연 시작 24시간 전)와 빠진 번호 비트맵 수명(판매 종료 + 1일). cfg가 없으면 지금 + 2일 [가정] */
function expiresOf(cfg: unknown, nowMs: number): { removedExpireAtMs: number; verifyExpireAtMs: number } {
  const fields: Record<string, string> = {};
  if (Array.isArray(cfg)) {
    for (let i = 0; i + 1 < cfg.length; i += 2) fields[str(cfg[i])] = str(cfg[i + 1]);
  } else if (cfg && typeof cfg === 'object') {
    for (const [k, v] of Object.entries(cfg as Record<string, unknown>)) fields[k] = str(v);
  }
  const startsAtMs = fields.startsAtMs !== undefined && /^\d{1,16}$/.test(fields.startsAtMs) ? Number(fields.startsAtMs) : Number.NaN;
  if (!Number.isFinite(startsAtMs)) return { removedExpireAtMs: nowMs + 2 * 86_400_000, verifyExpireAtMs: nowMs + 2 * 86_400_000 };
  return { removedExpireAtMs: startsAtMs, verifyExpireAtMs: startsAtMs - 86_400_000 };
}

export class RedisWaitingIsolation implements WaitingIsolationStore {
  constructor(private readonly redis: HotRedis) {}

  async lookup(i: { eventId: string; pid: string }): Promise<WaitingLookup> {
    const r = (await guard(this.redis.evalScript(LOOKUP, [keys.dup(i.pid, i.eventId), keys.adm(i.pid, i.eventId)], []))) as unknown[];
    const kind = str(r[0]);
    if (kind === 'NUMBER' || kind === 'LOBBY' || kind === 'BATCH') {
      return { kind: 'WAITING', entry: { kind, seq: Number(str(r[1])), fieldHash: str(r[2]) } };
    }
    return { kind: 'NOT_WAITING' };
  }

  async apply(i: { eventId: string; eventKey: string; pattern: ReassessPattern; seq: number; fieldHash: string; nowMs: number }): Promise<IsolationApplied> {
    const cfgKey = keys.cfg(i.eventId);
    const cfg = await guard(this.redis.command(['HMGET', cfgKey, 'startsAtMs'], { key: cfgKey }));
    const ttl = expiresOf(cfg, i.nowMs);
    const r = (await guard(
      this.redis.evalScript(
        ISOLATE,
        [keys.removed(i.eventId), keys.verify(i.eventId), keys.seq(i.eventId), keys.serving(i.eventId), keys.reassess(i.eventId), keys.reassessMeta(i.eventId)],
        [
          String(i.seq),
          i.fieldHash,
          i.eventKey,
          i.pattern === 'DEVICE_SHARE' ? 'RAPID_REQUESTS' : 'SHARED_PATTERN',
          String(ttl.removedExpireAtMs),
          String(ttl.verifyExpireAtMs),
          String(REASSESS_WINDOW_MS),
          String(REASSESS_CAP_NUM),
          String(REASSESS_CAP_DEN),
        ],
      ),
    )) as unknown[];
    const result = str(r[0]);
    if (result !== 'ISOLATED' && result !== 'NOT_WAITING' && result !== 'ALREADY_ISOLATED' && result !== 'CAP_REACHED') {
      throw new Error(`격리 Lua가 모르는 값을 돌려줬다: ${result}`);
    }
    const writtenVerify = str(r[4] ?? '');
    return {
      result,
      waiting: Number(str(r[1] ?? '0')),
      isolations: Number(str(r[2] ?? '0')),
      cap: Number(str(r[3] ?? '0')),
      ...(writtenVerify !== '' ? { writtenVerify } : {}),
    };
  }

  async compensate(i: { eventId: string; eventKey: string; fieldHash: string; writtenVerify: string }): Promise<void> {
    await guard(this.redis.evalScript(COMPENSATE, [keys.verify(i.eventId), keys.reassess(i.eventId), keys.reassessMeta(i.eventId)], [i.fieldHash, i.eventKey, i.writtenVerify]));
  }
}
