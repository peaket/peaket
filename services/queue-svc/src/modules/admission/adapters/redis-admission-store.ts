// 입장 확정을 대기열 Redis(Valkey) Lua로 한다(docs/features/queue-admission.md §6 '입장 확정의 첫 구현', docs/data.md §3).
// 사람 키는 pid를 해시 태그로(q:adm·q:dup이 한 슬롯), 회차 키는 {event:E} 태그로 둔다. 키에 넣는 값은 받는 층이 [A-Za-z0-9_-] 1~64자만 넘긴다.
import { Inject, Injectable } from '@nestjs/common';
import { type HotRedis, redisScript } from '@peaket/platform';
import { guard, keys, QUEUE_REDIS } from '../../entry/index.js';
import { DEFAULT_TARGET, FIRST_USE_MS, MAX_STAY_MS, NOT_YET_MAX_MS, NOT_YET_MIN_MS, RATE_WINDOW_SEC, SOON_RETRY_MAX_SEC, SOON_RETRY_MIN_SEC, type AdmitResult, type Claim, type LobbySeat, type Precheck } from '../domain/admission.js';
import type { AdmissionStore } from '../domain/ports.js';
import { ADMIT_LUA, CLAIM_LUA, CLEAR_ADM_LUA, ELIGIBILITY_LISTS_LUA, EXPIRE_LUA, LOBBY_STATE_LUA, MARK_REMOVED_LUA, PRECHECK_LUA, SETTLE_LUA } from './admission-lua.js';

export const admissionKeys = {
  ...keys,
  notice: (e: string) => `q:{event:${e}}:notice`,
  ctl: (e: string) => `q:{event:${e}}:ctl`,
  callReq: (e: string) => `q:{event:${e}}:call_req`,
  slots: (e: string) => `q:{event:${e}}:slots`,
  soon: (e: string) => `q:{event:${e}}:soon`,
  soonAt: (e: string) => `q:{event:${e}}:soon_at`,
  soonFirst: (e: string) => `q:{event:${e}}:soon_first`,
  admitted: (e: string) => `q:{event:${e}}:admitted`,
  /** 최근 입장 속도(1초 칸 16개, ADR-0183) */
  admits: (e: string) => `q:{event:${e}}:admits`,
  /** 대기표 해시 → 그 대기표가 받은 입장 자리 jti(ADR-0183) */
  slotOf: (e: string) => `q:{event:${e}}:slot_of`,
  /** 처음 요청을 센 번호의 비트맵(ADR-0183) */
  req: (e: string) => `q:{event:${e}}:req`,
  /** 입장 토큰 jti → '{대기표 해시}|{번호}|{pid,pid}'. 구매 세션 종료 때 q:adm을 정리하는 표 */
  admLink: (e: string) => `q:{event:${e}}:adm_link`,
};
const k = admissionKeys;

const PRECHECK = redisScript(PRECHECK_LUA);
const CLAIM = redisScript(CLAIM_LUA);
const ADMIT = redisScript(ADMIT_LUA);
const SETTLE = redisScript(SETTLE_LUA);
const CLEAR_ADM = redisScript(CLEAR_ADM_LUA);
const EXPIRE = redisScript(EXPIRE_LUA);
const LOBBY_STATE = redisScript(LOBBY_STATE_LUA);
const MARK_REMOVED = redisScript(MARK_REMOVED_LUA);
const ELIGIBILITY_LISTS = redisScript(ELIGIBILITY_LISTS_LUA);

const str = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
/** Lua의 -1(없음)을 undefined로 */
const opt = (v: unknown): number | undefined => {
  const n = Number(str(v));
  return n >= 0 ? n : undefined;
};
/** REMOVED의 둘째 칸: 'BLOCKED'면 확장 칸, 빈 글자(또는 없음)면 칸 없음 */
const removed = (why: unknown): { kind: 'REMOVED'; removeReason?: 'BLOCKED' } => (why !== undefined && str(why) === 'BLOCKED' ? { kind: 'REMOVED', removeReason: 'BLOCKED' } : { kind: 'REMOVED' });

/** q:{event:E}:adm_link 값 '{대기표 해시}|{번호}|{pid,pid}'. 모양이 틀리면 null */
function parseAdmLink(v: string): { ticketHash: string; seq: number; pids: string[] } | null {
  const [ticketHash, seqText, pidText] = v.split('|');
  if (!ticketHash || !seqText || !pidText) return null;
  const seq = Number(seqText);
  const pids = pidText.split(',').filter(Boolean);
  if (!Number.isSafeInteger(seq) || seq < 1 || pids.length === 0) return null;
  return { ticketHash, seq, pids };
}

@Injectable()
export class RedisAdmissionStore implements AdmissionStore {
  constructor(@Inject(QUEUE_REDIS) private readonly redis: HotRedis) {}

  async precheck(i: { eventId: string; seq: number; gen: number; ticketHash: string; graceMs: number }): Promise<Precheck> {
    const e = i.eventId;
    const ks = [k.serving(e), k.servingLog(e), k.removed(e), k.skipped(e), k.verify(e), k.notice(e), k.soon(e), k.slotOf(e), k.slots(e)];
    const args = [i.seq, i.gen, i.ticketHash, i.graceMs, NOT_YET_MIN_MS, NOT_YET_MAX_MS, RATE_WINDOW_SEC].map(String);
    const r = (await guard(this.redis.evalScript(PRECHECK, ks, args))) as unknown[];
    const kind = str(r[0]);
    switch (kind) {
      case 'SOLD_OUT':
      case 'ENDED':
        return { kind };
      case 'REMOVED':
        return removed(r[1]);
      case 'VERIFYING':
        return { kind, reason: str(r[1] ?? '') };
      case 'NOT_YET':
        return { kind, serving: Number(str(r[1])), retryAfterMs: Number(str(r[2])) };
      case 'EXPIRED': {
        const passedAtMs = opt(r[2]);
        return { kind, turnAtMs: Number(str(r[1])), ...(passedAtMs !== undefined ? { passedAtMs } : {}) };
      }
      case 'OK': {
        const turnAtMs = opt(r[2]);
        const passedAtMs = opt(r[5]);
        return {
          kind,
          serving: Number(str(r[1])),
          ...(turnAtMs !== undefined ? { turnAtMs } : {}),
          inSoon: str(r[3]) === '1',
          skipped: str(r[4]) === '1',
          ...(passedAtMs !== undefined ? { passedAtMs } : {}),
        };
      }
      default:
        throw new Error(`입장 확인 Lua가 모르는 값을 돌려줬다: ${kind}`);
    }
  }

  async claim(i: { pid: string; eventId: string; ticketHash: string; nonce: string; expireAtMs: number }): Promise<Claim> {
    const kind = str(await guard(this.redis.evalScript(CLAIM, [k.adm(i.pid, i.eventId)], [i.ticketHash, i.nonce, String(i.expireAtMs)])));
    if (kind === 'NEW' || kind === 'SAME' || kind === 'DUP') return { kind };
    throw new Error(`1인 1순번 Lua가 모르는 값을 돌려줬다: ${kind}`);
  }

  async admit(i: Parameters<AdmissionStore['admit']>[0]): Promise<AdmitResult> {
    const e = i.eventId;
    const lists = i.eligibility?.listKeys;
    const ks = [k.serving(e), k.removed(e), k.slots(e), k.soon(e), k.soonAt(e), k.soonFirst(e), k.admitted(e), k.calls(e), k.callReq(e), k.ctl(e), k.admits(e), k.slotOf(e), k.req(e), k.verify(e), ...(lists ? lists.map((listKey) => k.elig(e, listKey)) : [])];
    const args = [
      i.seq,
      i.ticketHash,
      i.freshJti,
      i.turnAtMs ?? -1,
      i.skipped ? 1 : 0,
      FIRST_USE_MS,
      DEFAULT_TARGET,
      i.keepUntilMs,
      i.soonExpireAtMs,
      SOON_RETRY_MIN_SEC,
      SOON_RETRY_MAX_SEC,
      RATE_WINDOW_SEC,
      MAX_STAY_MS,
      ...(lists ? [i.eligibility!.accountId, ...lists] : []),
    ].map(String);
    const r = (await guard(this.redis.evalScript(ADMIT, ks, args))) as unknown[];
    const kind = str(r[0]);
    if (kind === 'ADMITTED') {
      const arrivalDelayMs = opt(r[4]);
      const soonWaitMs = opt(r[5]);
      const issuedAtMs = opt(r[7]);
      const lists = r.slice(8).map(str);
      return {
        kind,
        jti: str(r[1]),
        again: str(r[2]) === '1',
        firstSlot: str(r[6]) === '1',
        serving: Number(str(r[3])),
        ...(arrivalDelayMs !== undefined ? { arrivalDelayMs } : {}),
        ...(soonWaitMs !== undefined ? { soonWaitMs } : {}),
        ...(issuedAtMs !== undefined ? { issuedAtMs } : {}),
        ...(lists.length > 0 ? { lists } : {}),
      };
    }
    if (kind === 'SOON') {
      const arrivalDelayMs = opt(r[2]);
      return { kind, retryAfterSeconds: Number(str(r[1])), ...(arrivalDelayMs !== undefined ? { arrivalDelayMs } : {}) };
    }
    if (kind === 'REMOVED') return removed(r[1]);
    if (kind === 'NOT_YET' || kind === 'EXPIRED') return { kind };
    throw new Error(`입장 Lua가 모르는 값을 돌려줬다: ${kind}`);
  }

  async eligibilityLists(i: { eventId: string; accountId: string; listKeys: readonly string[] }): Promise<string[]> {
    const listKeys = [...new Set(i.listKeys)];
    if (listKeys.length === 0) return [];
    const ks = listKeys.map((listKey) => k.elig(i.eventId, listKey));
    const r = (await guard(this.redis.evalScript(ELIGIBILITY_LISTS, ks, [i.accountId, ...listKeys]))) as unknown[];
    return r.map(str);
  }

  async settle(i: { pid: string; eventId: string; ticketHash: string; outcome: 'ADMITTED' | 'RELEASE'; nonce: string; expireAtMs: number }): Promise<void> {
    await guard(this.redis.evalScript(SETTLE, [k.adm(i.pid, i.eventId), k.dup(i.pid, i.eventId)], [i.outcome, i.ticketHash, i.nonce, String(i.expireAtMs)]));
  }

  async expire(i: { pid: string; eventId: string; seq: number; gen: number; dupPrefix?: string }): Promise<{ admittedBefore: boolean }> {
    const r = await guard(this.redis.evalScript(EXPIRE, [k.dup(i.pid, i.eventId), k.adm(i.pid, i.eventId)], [i.dupPrefix ?? `${i.seq}:${i.gen}:`]));
    return { admittedBefore: Number(str(r)) === 1 };
  }

  async lobbySeat(i: { eventId: string; tokenHash: string; nowMs: number }): Promise<LobbySeat> {
    const key = k.lobbyResult(i.tokenHash);
    const readSeat = async (): Promise<LobbySeat | null> => {
      const v = await guard(this.redis.command(['GET', key], { key }));
      const m = v === null || v === undefined ? null : /^(\d+):(\d+)$/.exec(str(v));
      return m ? { kind: 'SEAT', seq: Number(m[1]), gen: Number(m[2]) } : null;
    };
    const seat = await readSeat();
    if (seat) return seat;
    const r = str(await guard(this.redis.evalScript(LOBBY_STATE, [k.batchDone(i.eventId), k.lobbyMembers(i.eventId)], [i.tokenHash, String(i.nowMs)])));
    if (r === 'PENDING') return { kind: 'PENDING' };
    if (r === 'GONE') return { kind: 'GONE' };
    // 게시가 끝나 가는 사이에 결과 키를 놓쳤을 수 있어 한 번 더 본다(표시가 남아도 같은 값을 다시 쓸 뿐이다)
    return (await readSeat()) ?? { kind: 'REPAIRING' };
  }

  async markRemoved(i: { eventId: string; seq: number; ticketHash: string; expireAtMs: number }): Promise<{ verifyCleared: boolean }> {
    const r = await guard(this.redis.evalScript(MARK_REMOVED, [k.removed(i.eventId), k.verify(i.eventId)], [String(i.seq), String(i.expireAtMs), i.ticketHash]));
    return { verifyCleared: Number(str(r)) === 1 };
  }

  async sessionStarted(i: { eventId: string; jti: string; maxStayUntilMs: number }): Promise<boolean> {
    const key = k.slots(i.eventId);
    // 자리가 남아 있고 더 늦을 때만 올린다(회수된 자리를 늦게 온 사건이 되살리지 않게, ADR-0183 결정 11)
    return Number(str(await guard(this.redis.command(['ZADD', key, 'XX', 'GT', 'CH', String(i.maxStayUntilMs), i.jti], { key })))) === 1;
  }

  async remember(i: { eventId: string; jti: string; ticketHash: string; pids: readonly string[]; seq: number }): Promise<void> {
    const key = k.admLink(i.eventId);
    await guard(this.redis.command(['HSET', key, i.jti, `${i.ticketHash}|${i.seq}|${i.pids.join(',')}`], { key }));
  }

  async sessionEnded(i: { eventId: string; jti: string }): Promise<boolean> {
    const e = i.eventId;
    const linkKey = k.admLink(e);
    const raw = await guard(this.redis.command(['HGET', linkKey, i.jti], { key: linkKey }));
    const link = raw === null || raw === undefined ? null : parseAdmLink(str(raw));
    const slotKey = k.slots(e);
    const removed = Number(str(await guard(this.redis.command(['ZREM', slotKey, i.jti], { key: slotKey })))) === 1;
    if (!link) return removed;
    const slotOfKey = k.slotOf(e);
    const cur = str(await guard(this.redis.command(['HGET', slotOfKey, link.ticketHash], { key: slotOfKey })));
    // 이 세션이 그 대기표의 현재 입장일 때만 사람 슬롯을 지운다(같은 사람이 새 대기표로 받은 기록은 남긴다)
    if (cur === i.jti) {
      for (const pid of link.pids) await guard(this.redis.evalScript(CLEAR_ADM, [k.adm(pid, e)], [link.ticketHash]));
      await guard(this.redis.command(['HDEL', slotOfKey, link.ticketHash], { key: slotOfKey }));
    }
    await guard(this.redis.command(['HDEL', linkKey, i.jti], { key: linkKey }));
    return removed;
  }
}
