// 시험용 입장 저장소. Valkey의 Lua(admission-lua.ts)와 같은 규칙을 메모리로 둔다(같은 사례를 test/admission-cases.ts가 둘 다에 돈다).
// 서버 시각은 주입한 시계다(Lua는 Redis TIME을 쓴다). 사람 키(q:adm·q:dup)는 진입 메모리 저장소와 나누지 않는다(진입과 함께 보는 시험은 Valkey로 한다).
import type { Clock } from '@peaket/platform';
import { DEFAULT_TARGET, FIRST_USE_MS, NOT_YET_MAX_MS, NOT_YET_MIN_MS, RATE_WINDOW_SEC, SOON_RETRY_MAX_SEC, SOON_RETRY_MIN_SEC, type AdmitResult, type Claim, type LobbySeat, type Precheck, MAX_STAY_MS } from '../domain/admission.js';
import type { AdmissionStore } from '../domain/ports.js';

/** 회차 키들의 메모리 모양(시험이 직접 채운다) */
export class MemoryAdmissionDb {
  readonly dup = new Map<string, string>();
  readonly adm = new Map<string, string>();
  readonly #m = new Map<string, unknown>();

  #of<T>(kind: string, e: string, make: () => T): T {
    const key = `${kind}|${e}`;
    if (!this.#m.has(key)) this.#m.set(key, make());
    return this.#m.get(key) as T;
  }
  /** serving·admitted */
  ev = (e: string) => this.#of('ev', e, () => new Map<string, number>());
  /** serving_log: 초(문자열) → serving */
  servingLog = (e: string) => this.#of('log', e, () => new Map<string, number>());
  /** calls: 값 → 점수(마지막 번호) */
  calls = (e: string) => this.#of('calls', e, () => new Map<string, number>());
  callReq = (e: string) => this.#of('callReq', e, () => new Map<string, number>());
  removed = (e: string) => this.#of('removed', e, () => new Set<number>());
  /** q:{event:E}:verify: 대기표(로비 진입자는 참가 토큰) 해시 → VERIFYING:{ms}:{사유}·PASSED:{ms}:{사유}·BLOCKED:{ms}:{사유}·ORPHAN:{ms}. 추가 검증 저장소가 같은 db를 넘겨받아 바꾼다 */
  verify = (e: string) => this.#of('verify', e, () => new Map<string, string>());
  skipped = (e: string) => this.#of('skipped', e, () => [] as string[]);
  notice = (e: string) => this.#of('notice', e, () => new Map<string, string>());
  ctl = (e: string) => this.#of('ctl', e, () => new Map<string, string>());
  slots = (e: string) => this.#of('slots', e, () => new Map<string, number>());
  soon = (e: string) => this.#of('soon', e, () => new Map<string, number>());
  soonAt = (e: string) => this.#of('soonAt', e, () => new Map<string, number>());
  soonFirst = (e: string) => this.#of('soonFirst', e, () => new Map<string, number>());
  admits = (e: string) => this.#of('admits', e, () => new Map<string, string>());
  /** 대기표 해시 → 입장 자리 jti */
  slotOf = (e: string) => this.#of('slotOf', e, () => new Map<string, string>());
  /** 입장 토큰 jti → '{대기표 해시}|{번호}|{pid,pid}' */
  admLink = (e: string) => this.#of('admLink', e, () => new Map<string, string>());
  /** 처음 요청을 센 번호 */
  req = (e: string) => this.#of('req', e, () => new Set<number>());
  /** 판매 자격 명단 사본: 명단 키 → 계정 ID 집합(입장 토큰 `lst` 시험용, ADR-0265 결정 7) */
  elig = (e: string) => this.#of('elig', e, () => new Map<string, Set<string>>());
  /** 로비 셔플 결과 q:lobby:{토큰 해시} */
  readonly lobbyResults = new Map<string, string>();
  lobbyMembers = (e: string) => this.#of('lobbyMembers', e, () => new Set<string>());
  batchDone = (e: string) => this.#of('batchDone', e, () => new Map<string, string>());
}

/** 정렬 집합의 순서(점수, 같으면 멤버 문자열) */
const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const num = (v: string | undefined): number | undefined => {
  if (v === undefined || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
/** verify 값 {상태}:{시각}[:{사유}](Lua의 '^(%u+):(%d+):?(.*)$'와 같다) */
const verifyState = (v: string | undefined): { st: string; at: number; why: string } | null => {
  const m = /^([A-Z]+):(\d+):?(.*)$/.exec(v ?? '');
  return m ? { st: m[1]!, at: Number(m[2]), why: m[3] ?? '' } : null;
};

/** 통과 시각이 없다(모든 시각보다 앞이라 유예를 차례부터 센다) */
const NOT_PASSED = -1;
/** 초별 입장 칸 {초}:{입장 수} */
const ADMITS = /^(\d+):(\d+)$/;

/** 건너뛴 구간 {처음}:{끝}:{세대}들에서 이 번호의 처지. 건너뛴 뒤 세대가 받은 구간 안의 번호는 LATER_GENERATION(빠진 번호로 본다) */
function skipStateOf(lines: readonly string[], seq: number, gen: number): 'NONE' | 'SKIPPED' | 'LATER_GENERATION' {
  let state: 'NONE' | 'SKIPPED' = 'NONE';
  for (const line of lines) {
    const m = /^(\d+):(\d+):(\d+)$/.exec(line);
    if (!m || seq < Number(m[1]) || seq > Number(m[2])) continue;
    if (gen > Number(m[3])) return 'LATER_GENERATION';
    state = 'SKIPPED';
  }
  return state;
}

/** 최근 serving이 오른 속도로 어림한 차례까지의 시간(위·아래 끝 안). 속도를 모르면 위 끝 */
function notYetRetryMs(log: readonly [string, number][], seq: number, serving: number, now: number): number {
  const nowS = Math.floor(now / 1000);
  const tail = log.slice(-11);
  const base = [...tail].reverse().find(([s]) => Number(s) <= nowS - RATE_WINDOW_SEC) ?? tail[0];
  let ms = NOT_YET_MAX_MS;
  if (base && nowS > Number(base[0]) && serving > base[1]) ms = Math.ceil(((seq - serving) / ((serving - base[1]) / (nowS - Number(base[0])))) * 1000);
  return Math.max(NOT_YET_MIN_MS, Math.min(NOT_YET_MAX_MS, ms));
}

export class MemoryAdmissionStore implements AdmissionStore {
  /** 자리를 처음 잡은 시각(Lua의 slot_of '<해시>:at' 칸) */
  readonly #issuedAt = new Map<string, number>();

  setIssuedAtForTest(eventId: string, ticketHash: string, atMs: number): void {
    this.#issuedAt.set(`${eventId}|${ticketHash}`, atMs);
  }

  /** db를 넘기면 같은 회차 키를 다른 메모리 저장소(추가 검증)와 나눈다 */
  constructor(
    private readonly clock: Clock,
    readonly db: MemoryAdmissionDb = new MemoryAdmissionDb(),
  ) {}

  async precheck(i: { eventId: string; seq: number; gen: number; ticketHash: string; graceMs: number }): Promise<Precheck> {
    const e = i.eventId;
    const now = this.clock.now();
    const state = this.db.notice(e).get('saleState');
    if (state === 'SOLD_OUT') return { kind: 'SOLD_OUT' };
    if (state === 'ENDED') return { kind: 'ENDED' };
    const sold = num(this.db.notice(e).get('soldOutLastSeq'));
    if (sold !== undefined && i.seq <= sold) return { kind: 'SOLD_OUT' };
    let passedAt = NOT_PASSED;
    if (this.db.removed(e).has(i.seq)) {
      const v = verifyState(this.db.verify(e).get(i.ticketHash));
      if (v?.st === 'VERIFYING') return { kind: 'VERIFYING', reason: v.why };
      if (v?.st === 'BLOCKED') return { kind: 'REMOVED', removeReason: 'BLOCKED' };
      if (v?.st !== 'PASSED') return { kind: 'REMOVED' };
      passedAt = v.at;
    }
    const skip = skipStateOf(this.db.skipped(e), i.seq, i.gen);
    if (skip === 'LATER_GENERATION') return { kind: 'REMOVED' };
    const serving = this.db.ev(e).get('serving') ?? 0;
    const log = sorted(this.db.servingLog(e));
    if (i.seq > serving) return { kind: 'NOT_YET', serving, retryAfterMs: notYetRetryMs(log, i.seq, serving, now) };
    const first = log.find(([, v]) => v >= i.seq);
    const turnAtMs = first ? Number(first[0]) * 1000 : undefined;
    const inSoon = this.db.soon(e).has(i.ticketHash);
    // 유예는 차례와 통과 가운데 늦은 때부터 센다. 비트가 꺼진 통과자(셔플 전 통과)는 유예가 지났을 때만 통과 시각을 읽는다
    const isPastGrace = (turnAt: number) => now - Math.max(turnAt, passedAt) > i.graceMs;
    if (!inSoon && turnAtMs !== undefined && isPastGrace(turnAtMs)) {
      if (passedAt < 0) passedAt = this.#passedAtOf(e, i.ticketHash);
      if (isPastGrace(turnAtMs) && !this.#hasLiveSlot(e, i.ticketHash, now)) return { kind: 'EXPIRED', turnAtMs, ...(passedAt >= 0 ? { passedAtMs: passedAt } : {}) };
    }
    return { kind: 'OK', serving, ...(turnAtMs !== undefined ? { turnAtMs } : {}), inSoon, skipped: skip === 'SKIPPED', ...(passedAt >= 0 ? { passedAtMs: passedAt } : {}) };
  }

  /** 추가 검증을 통과한 시각(통과하지 않았으면 NOT_PASSED) */
  #passedAtOf(e: string, ticketHash: string): number {
    const v = verifyState(this.db.verify(e).get(ticketHash));
    return v?.st === 'PASSED' ? v.at : NOT_PASSED;
  }

  /** 이 대기표가 받은 자리가 아직 살아 있는가 */
  #hasLiveSlot(e: string, ticketHash: string, now: number): boolean {
    const jti = this.db.slotOf(e).get(ticketHash);
    const expireAt = jti === undefined ? undefined : this.db.slots(e).get(jti);
    return expireAt !== undefined && expireAt > now;
  }

  async claim(i: { pid: string; eventId: string; ticketHash: string; nonce: string; expireAtMs: number }): Promise<Claim> {
    const key = `${i.pid}|${i.eventId}`;
    const v = this.db.adm.get(key);
    if (v === undefined) {
      this.db.adm.set(key, `${i.ticketHash}:${i.nonce}`);
      return { kind: 'NEW' };
    }
    if (/^([0-9a-f]+)/.exec(v)?.[1] === i.ticketHash) return { kind: 'SAME' };
    return { kind: 'DUP' };
  }

  async admit(i: Parameters<AdmissionStore['admit']>[0]): Promise<AdmitResult> {
    const e = i.eventId;
    const now = this.clock.now();
    const serving = this.db.ev(e).get('serving') ?? 0;
    const lists = i.eligibility ? i.eligibility.listKeys.filter((listKey) => this.db.elig(e).get(listKey)?.has(i.eligibility!.accountId)) : [];
    const withLists = lists.length > 0 ? { lists } : {};
    if (i.seq > serving) return { kind: 'NOT_YET' };
    if (this.db.removed(e).has(i.seq)) {
      const st = verifyState(this.db.verify(e).get(i.ticketHash))?.st;
      if (st === 'BLOCKED') return { kind: 'REMOVED', removeReason: 'BLOCKED' };
      if (st !== 'PASSED') return { kind: 'REMOVED' };
    }
    const slots = this.db.slots(e);
    const prev = this.db.slotOf(e).get(i.ticketHash);
    const renewed = prev === undefined ? undefined : this.#renewSlot(e, i.ticketHash, prev, now);
    if (renewed === 'MAX_STAY_PASSED') return { kind: 'EXPIRED' };
    if (renewed) return { kind: 'ADMITTED', jti: renewed.jti, again: true, firstSlot: false, serving, ...(renewed.issuedAtMs !== undefined ? { issuedAtMs: renewed.issuedAtMs } : {}), ...withLists };
    const inSoon = this.db.soon(e).has(i.ticketHash);
    const arrivalDelayMs = i.skipped ? undefined : this.#countFirstRequest(e, i.seq, i.turnAtMs, now);
    const target = num(this.db.ctl(e).get('targetNow')) ?? DEFAULT_TARGET;
    const free = target - [...slots.values()].filter((at) => at > now).length;
    const ahead = [...this.db.soon(e).values()].filter((s) => s < i.seq).length;
    const sec = Math.floor(now / 1000);
    const delay = arrivalDelayMs !== undefined ? { arrivalDelayMs } : {};
    if (free > ahead) {
      slots.set(i.freshJti, now + FIRST_USE_MS);
      this.db.slotOf(e).set(i.ticketHash, i.freshJti);
      this.#issuedAt.set(`${e}|${i.ticketHash}`, now);
      this.#countAdmit(e, sec);
      const soonWaitMs = inSoon ? this.#leaveSoon(e, i.ticketHash, now) : undefined;
      return { kind: 'ADMITTED', jti: i.freshJti, again: false, firstSlot: prev === undefined, serving, issuedAtMs: now, ...delay, ...(soonWaitMs !== undefined ? { soonWaitMs } : {}), ...withLists };
    }
    this.db.soon(e).set(i.ticketHash, i.seq);
    this.db.soonAt(e).set(i.ticketHash, now);
    if (!this.db.soonFirst(e).has(i.ticketHash)) this.db.soonFirst(e).set(i.ticketHash, now);
    return { kind: 'SOON', retryAfterSeconds: this.#soonRetrySec(e, sec, ahead + 1 - free), ...delay };
  }

  /** 이 대기표의 살아 있는 자리를 늘린다. 자리가 끝났으면 undefined, 첫 발급 + 최대 체류가 지났으면 MAX_STAY_PASSED */
  #renewSlot(e: string, ticketHash: string, jti: string, now: number): { jti: string; issuedAtMs: number | undefined } | 'MAX_STAY_PASSED' | undefined {
    const slots = this.db.slots(e);
    const expireAt = slots.get(jti);
    if (expireAt === undefined || expireAt <= now) return undefined;
    const issuedAtMs = this.#issuedAt.get(`${e}|${ticketHash}`);
    if (issuedAtMs !== undefined && now >= issuedAtMs + MAX_STAY_MS) return 'MAX_STAY_PASSED';
    // 첫 발급 + 최대 체류를 넘겨 올리지 않는다(Lua와 같다)
    slots.set(jti, Math.max(expireAt, Math.min(now + FIRST_USE_MS, issuedAtMs === undefined ? Infinity : issuedAtMs + MAX_STAY_MS)));
    return { jti, issuedAtMs };
  }

  /** 그 번호의 처음 요청을 한 번만 센다. 차례를 연 호출과 같은 초면 그 호출의 요청 수를 올리고 도착까지 걸린 시간을 돌려준다 */
  #countFirstRequest(e: string, seq: number, turnAtMs: number | undefined, now: number): number | undefined {
    if (this.db.req(e).has(seq)) return undefined;
    this.db.req(e).add(seq);
    if (turnAtMs === undefined) return undefined;
    const call = sorted(this.db.calls(e)).find(([, last]) => last >= seq);
    if (!call) return undefined;
    const at = Number(/^(\d+):/.exec(call[0])?.[1]);
    if (!Number.isFinite(at) || Math.floor(at / 1000) !== Math.floor(turnAtMs / 1000)) return undefined;
    this.db.callReq(e).set(call[0], (this.db.callReq(e).get(call[0]) ?? 0) + 1);
    return now - at;
  }

  /** 입장 수와 초별 입장 칸(16초 고리)을 하나 올린다 */
  #countAdmit(e: string, sec: number): void {
    this.db.ev(e).set('admitted', (this.db.ev(e).get('admitted') ?? 0) + 1);
    const f = String(sec % 16);
    const cur = ADMITS.exec(this.db.admits(e).get(f) ?? '');
    this.db.admits(e).set(f, `${sec}:${cur && Number(cur[1]) === sec ? Number(cur[2]) + 1 : 1}`);
  }

  /** 곧 입장 대기열에서 빼고 기다린 시간을 돌려준다(처음 선 시각을 모르면 undefined) */
  #leaveSoon(e: string, ticketHash: string, now: number): number | undefined {
    const firstAt = this.db.soonFirst(e).get(ticketHash);
    this.db.soon(e).delete(ticketHash);
    this.db.soonAt(e).delete(ticketHash);
    this.db.soonFirst(e).delete(ticketHash);
    return firstAt === undefined ? undefined : now - firstAt;
  }

  /** 모자란 자리가 최근 입장 속도로 채워질 때까지의 초(위·아래 끝 안) */
  #soonRetrySec(e: string, sec: number, missing: number): number {
    let sum = 0;
    for (const v of this.db.admits(e).values()) {
      const m = ADMITS.exec(v);
      if (m && Number(m[1]) <= sec && sec - Number(m[1]) < RATE_WINDOW_SEC) sum += Number(m[2]);
    }
    const retry = sum > 0 ? Math.ceil(missing / (sum / RATE_WINDOW_SEC)) : SOON_RETRY_MAX_SEC;
    return Math.max(SOON_RETRY_MIN_SEC, Math.min(SOON_RETRY_MAX_SEC, retry));
  }

  async eligibilityLists(i: { eventId: string; accountId: string; listKeys: readonly string[] }): Promise<string[]> {
    const elig = this.db.elig(i.eventId);
    return [...new Set(i.listKeys.filter((listKey) => elig.get(listKey)?.has(i.accountId)))].sort();
  }

  async settle(i: { pid: string; eventId: string; ticketHash: string; outcome: 'ADMITTED' | 'RELEASE'; nonce: string; expireAtMs: number }): Promise<void> {
    const key = `${i.pid}|${i.eventId}`;
    const v = this.db.adm.get(key);
    const mine = `${i.ticketHash}:${i.nonce}`;
    if (i.outcome === 'ADMITTED') {
      if (v === undefined || /^([0-9a-f]+)/.exec(v)?.[1] === i.ticketHash) this.db.adm.set(key, mine);
      this.db.dup.delete(key);
      return;
    }
    if (v === mine) this.db.adm.delete(key);
  }

  async lobbySeat(i: { eventId: string; tokenHash: string; nowMs: number }): Promise<LobbySeat> {
    const v = this.db.lobbyResults.get(i.tokenHash);
    const m = v === undefined ? null : /^(\d+):(\d+)$/.exec(v);
    if (m) return { kind: 'SEAT', seq: Number(m[1]), gen: Number(m[2]) };
    if (!this.db.batchDone(i.eventId).has('pub:lobby')) return { kind: 'PENDING' };
    if (!this.db.lobbyMembers(i.eventId).has(i.tokenHash)) return { kind: 'GONE' };
    if (!this.db.batchDone(i.eventId).has('repair:lobby')) this.db.batchDone(i.eventId).set('repair:lobby', String(i.nowMs));
    return { kind: 'REPAIRING' };
  }

  async expire(i: { pid: string; eventId: string; seq: number; gen: number; dupPrefix?: string }): Promise<{ admittedBefore: boolean }> {
    const key = `${i.pid}|${i.eventId}`;
    if (this.db.dup.get(key)?.startsWith(i.dupPrefix ?? `${i.seq}:${i.gen}:`)) this.db.dup.delete(key);
    return { admittedBefore: this.db.adm.has(key) };
  }

  async markRemoved(i: { eventId: string; seq: number; ticketHash: string }): Promise<{ verifyCleared: boolean }> {
    this.db.removed(i.eventId).add(i.seq);
    const v = this.db.verify(i.eventId).get(i.ticketHash);
    if (!(v?.startsWith('PASSED:') || v?.startsWith('VERIFYING:'))) return { verifyCleared: false };
    this.db.verify(i.eventId).delete(i.ticketHash);
    return { verifyCleared: true };
  }

  async sessionStarted(i: { eventId: string; jti: string; maxStayUntilMs: number }): Promise<boolean> {
    const slots = this.db.slots(i.eventId);
    const cur = slots.get(i.jti);
    if (cur === undefined || cur >= i.maxStayUntilMs) return false;
    slots.set(i.jti, i.maxStayUntilMs);
    return true;
  }

  async remember(i: { eventId: string; jti: string; ticketHash: string; pids: readonly string[]; seq: number }): Promise<void> {
    this.db.admLink(i.eventId).set(i.jti, `${i.ticketHash}|${i.seq}|${i.pids.join(',')}`);
  }

  async sessionEnded(i: { eventId: string; jti: string }): Promise<boolean> {
    const e = i.eventId;
    const links = this.db.admLink(e);
    const raw = links.get(i.jti);
    const removed = this.db.slots(e).delete(i.jti);
    if (!raw) return removed;
    links.delete(i.jti);
    const [ticketHash, , pidText] = raw.split('|');
    if (!ticketHash || this.db.slotOf(e).get(ticketHash) !== i.jti) return removed;
    for (const pid of (pidText ?? '').split(',').filter(Boolean)) {
      const key = `${pid}|${e}`;
      const v = this.db.adm.get(key);
      if (v === ticketHash || v?.startsWith(`${ticketHash}:`)) this.db.adm.delete(key);
    }
    this.db.slotOf(e).delete(ticketHash);
    return removed;
  }
}
