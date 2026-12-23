// 차례 임박 웹 푸시 신청의 대기열 Redis 쪽(docs/data.md §3 q:{event:E}:turnalert, ADR-0533).
// 신청 정렬 집합은 회차 슬롯, 사람 키(q:dup·q:adm)는 사람 슬롯, 셔플 결과는 토큰 슬롯이라 나눠 읽는다.
import { type HotRedis, redisScript } from '@peaket/platform';
import { guard, keys, parseHeld } from '../../entry/index.js';
import { entryOf, memberOf, type Participation, participationOf, type TurnAlertEntry, type TurnAlertStore } from '../domain/turn-alert.js';

const key = {
  alerts: (e: string) => `q:{event:${e}}:turnalert`,
  lock: (e: string) => `q:{event:${e}}:turnalert_lock`,
};
const str = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const opt = (v: unknown): string | null => (v === null || v === undefined ? null : str(v));

// KEYS: 1 turnalert. ARGV: 1 멤버, 2 번호(모르면 0), 3 수명
const ADD = redisScript(`
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[1])
if redis.call('PEXPIRETIME', KEYS[1]) < tonumber(ARGV[3]) then redis.call('PEXPIREAT', KEYS[1], ARGV[3]) end
return 1
`);

export class RedisTurnAlertStore implements TurnAlertStore {
  constructor(
    private readonly redis: HotRedis,
    private readonly pod: string,
  ) {}

  async #cmd(k: string, ...args: string[]): Promise<unknown> {
    return guard(this.redis.command([args[0]!, k, ...args.slice(1)], { key: k }));
  }

  async participation(eventId: string, pid: string): Promise<Participation> {
    const [adm, dup] = await Promise.all([this.#cmd(keys.adm(pid, eventId), 'EXISTS'), this.#cmd(keys.dup(pid, eventId), 'GET')]);
    const raw = opt(dup);
    const held = raw === null ? null : parseHeld(raw);
    let number: number | null = null;
    if (held?.kind === 'NUMBER') number = held.seq;
    else if (held) {
      const seat = /^(\d+):\d+/.exec(opt(await this.#cmd(held.kind === 'LOBBY' ? keys.lobbyResult(held.tokenHash) : keys.batchResult(held.tokenHash), 'GET')) ?? '');
      number = seat ? Number(seat[1]) : null;
    }
    const removed = number !== null && Number(await this.#cmd(keys.removed(eventId), 'GETBIT', String(number))) === 1;
    const hash = held?.kind === 'NUMBER' ? held.ticketHash : held?.tokenHash;
    const verify = removed && hash ? opt(await this.#cmd(keys.verify(eventId), 'HGET', hash)) : null;
    return participationOf({ admitted: Number(adm) === 1, held, number, removed, verify });
  }

  async add(i: { eventId: string; entry: TurnAlertEntry; number: number | null; expireAtMs: number }): Promise<void> {
    await guard(this.redis.evalScript(ADD, [key.alerts(i.eventId)], [memberOf(i.entry), String(i.number ?? 0), String(i.expireAtMs)]));
  }

  async size(eventId: string): Promise<number> {
    return Number(await this.#cmd(key.alerts(eventId), 'ZCARD'));
  }

  async lock(eventId: string, ttlMs: number): Promise<boolean> {
    return opt(await this.#cmd(key.lock(eventId), 'SET', this.pod, 'NX', 'PX', String(ttlMs))) === 'OK';
  }

  async published(eventId: string): Promise<boolean> {
    const r = (await this.#cmd(keys.batchDone(eventId), 'HMGET', 'pub:lobby', 'pub:1')) as unknown[];
    return r.some((v) => opt(v) !== null);
  }

  unnumbered(eventId: string, offset: number, limit: number): Promise<TurnAlertEntry[]> {
    return this.#range(eventId, '0', '0', offset, limit);
  }

  due(eventId: string, maxNumber: number, offset: number, limit: number): Promise<TurnAlertEntry[]> {
    return this.#range(eventId, '(0', String(maxNumber), offset, limit);
  }

  async #range(eventId: string, min: string, max: string, offset: number, limit: number): Promise<TurnAlertEntry[]> {
    const r = (await this.#cmd(key.alerts(eventId), 'ZRANGEBYSCORE', min, max, 'LIMIT', String(offset), String(limit))) as unknown[];
    return r.flatMap((m) => entryOf(str(m)) ?? []);
  }

  async setNumber(eventId: string, entry: TurnAlertEntry, number: number): Promise<void> {
    await this.#cmd(key.alerts(eventId), 'ZADD', 'XX', String(number), memberOf(entry));
  }

  async remove(eventId: string, entries: readonly TurnAlertEntry[]): Promise<void> {
    if (entries.length > 0) await this.#cmd(key.alerts(eventId), 'ZREM', ...entries.map(memberOf));
  }

  async clear(eventId: string): Promise<void> {
    await this.#cmd(key.alerts(eventId), 'DEL');
  }

  async turnAt(eventId: string, number: number): Promise<number | undefined> {
    const r = (await this.#cmd(keys.servingLog(eventId), 'ZRANGE', String(number), '+inf', 'BYSCORE', 'LIMIT', '0', '1')) as unknown[];
    const sec = r[0] === undefined ? Number.NaN : Number(str(r[0]));
    return Number.isFinite(sec) ? sec * 1000 : undefined;
  }
}
