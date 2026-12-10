// 시험용 재평가 대기 격리 저장소(F-04-21-consume, 계획 §4.3·§4.4·§6.2).
// Valkey Lua와 같은 규칙을 메모리로 둔다. 서버 시각은 주입한 시계를 쓰고, 회차·사람 키를 진입 저장소와 나누지 않는다(시험이 db를 직접 채운다).
import type { Clock } from '@peaket/platform';
import { parseHeld } from '../../entry/index.js';
import { capOf, type IsolationApplied, REASSESS_WINDOW_MS, reasonOfPattern, type WaitingLookup } from '../domain/reassess.js';
import type { WaitingIsolationStore } from '../domain/ports.js';

export interface MemoryReassessDb {
  readonly dup: Map<string, string>;
  readonly adm: Map<string, string>;
  readonly seq: Map<string, number>;
  readonly serving: Map<string, number>;
  readonly removed: Map<string, Set<number>>;
  readonly verify: Map<string, Map<string, string>>;
  readonly reassess: Map<string, Map<string, number>>;
  readonly reassessMeta: Map<string, Map<string, string>>;
}

const who = (pid: string, eventId: string) => `${pid}|${eventId}`;
const at = <K, V>(m: Map<string, Map<K, V>>, eventId: string): Map<K, V> => {
  let x = m.get(eventId);
  if (!x) m.set(eventId, (x = new Map()));
  return x;
};

export class MemoryWaitingIsolation implements WaitingIsolationStore {
  readonly db: MemoryReassessDb = {
    dup: new Map(),
    adm: new Map(),
    seq: new Map(),
    serving: new Map(),
    removed: new Map(),
    verify: new Map(),
    reassess: new Map(),
    reassessMeta: new Map(),
  };
  /** 첫 lookup 뒤에 q:dup·q:adm을 바꿔 교차 슬롯 경합을 만든다(시험 훅) */
  afterLookup?: (i: { eventId: string; pid: string }) => void | Promise<void>;

  constructor(private readonly clock: Clock) {}

  async lookup(i: { eventId: string; pid: string }): Promise<WaitingLookup> {
    const k = who(i.pid, i.eventId);
    const out = this.#lookup(i, k);
    if (out.kind === 'WAITING') await this.afterLookup?.(i);
    return out;
  }

  #lookup(i: { eventId: string; pid: string }, k: string): WaitingLookup {
    if (this.db.adm.has(k)) return { kind: 'NOT_WAITING' };
    const raw = this.db.dup.get(k);
    if (raw === undefined) return { kind: 'NOT_WAITING' };
    if (raw.startsWith('LEAVING:') || raw.startsWith('PENDING:') || raw.startsWith('LEFT:')) return { kind: 'NOT_WAITING' };
    const held = parseHeld(raw);
    if (held === null) return { kind: 'NOT_WAITING' };
    if (held.kind === 'NUMBER') {
      return held.ticketHash ? { kind: 'WAITING', entry: { kind: 'NUMBER', seq: held.seq, fieldHash: held.ticketHash } } : { kind: 'NOT_WAITING' };
    }
    return { kind: 'WAITING', entry: { kind: held.kind, seq: 0, fieldHash: held.tokenHash } };
  }

  async apply(i: { eventId: string; eventKey: string; pattern: 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY'; seq: number; fieldHash: string; nowMs: number }): Promise<IsolationApplied> {
    const now = i.nowMs;
    const verify = at(this.db.verify, i.eventId);
    const reassess = at(this.db.reassess, i.eventId);
    const meta = at(this.db.reassessMeta, i.eventId);
    // 10분 칸: 정확히 600,000ms 된 항목도 지운다
    for (const [key, score] of [...reassess]) if (score <= now - REASSESS_WINDOW_MS) reassess.delete(key);

    if (reassess.has(i.eventKey) || meta.has(i.eventKey) || verify.has(i.fieldHash)) {
      return { result: 'ALREADY_ISOLATED', waiting: 0, isolations: reassess.size, cap: 0 };
    }

    const seq = this.db.seq.get(i.eventId) ?? 0;
    const serving = this.db.serving.get(i.eventId) ?? 0;
    let removedInRange = 0;
    for (const n of this.db.removed.get(i.eventId) ?? []) if (n > serving && n <= seq) removedInRange += 1;
    // 이 기능이 격리해 아직 VERIFYING인 번호는 대기 인원으로 다시 더한다(분모에서 빼지 않는다)
    let reassessVerifying = 0;
    for (const [key, score] of reassess) {
      if (score <= now - REASSESS_WINDOW_MS) continue;
      const m = meta.get(key);
      if (m === undefined) continue;
      const [n, fieldHash] = m.split(':') as [string, string];
      if (Number(n) > serving && verify.get(fieldHash)?.startsWith('VERIFYING:') === true) reassessVerifying += 1;
    }
    const waiting = Math.max(0, seq - serving - removedInRange + reassessVerifying);
    const cap = capOf(waiting);
    const isolations = reassess.size;
    if (isolations >= cap) return { result: 'CAP_REACHED', waiting, isolations, cap };

    if (i.seq > 0) {
      let bits = this.db.removed.get(i.eventId);
      if (!bits) this.db.removed.set(i.eventId, (bits = new Set()));
      bits.add(i.seq);
    }
    const writtenVerify = `VERIFYING:${now}:${reasonOfPattern(i.pattern)}`;
    verify.set(i.fieldHash, writtenVerify);
    reassess.set(i.eventKey, now);
    meta.set(i.eventKey, `${i.seq}:${i.fieldHash}`);
    return { result: 'ISOLATED', waiting, isolations: isolations + 1, cap, writtenVerify };
  }

  async compensate(i: { eventId: string; eventKey: string; fieldHash: string; writtenVerify: string }): Promise<void> {
    const verify = this.db.verify.get(i.eventId);
    if (verify?.get(i.fieldHash) === i.writtenVerify) verify.delete(i.fieldHash);
    this.db.reassess.get(i.eventId)?.delete(i.eventKey);
    this.db.reassessMeta.get(i.eventId)?.delete(i.eventKey);
  }
}
