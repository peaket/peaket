// 대기열 진입(openapi POST /v1/queues/{eventId}/entries, docs/features/queue-admission.md §3·'묶음의 첫 구현', FR-006, POL-002, ADR-0041).
// ① 사람 슬롯 선점 → ② 회차 슬롯 번호(구간 안의 묶음 대상은 묶음에 넣음) → ③ 사람 슬롯 기록(묶음이면 묶음 기록, OPEN[14]).
// 세 단계는 원자적이지 않아 선점 값 PENDING:{요청 ID}로 같은 사람이 갇히지 않게 한다(중간-035). 이름은 명세 specs/queue.qnt의 동작 이름이다.
// pid 키 전환 기간에는 옛 pid → 새 pid 차례로 선점하고, 앞 키의 기록을 다른 키에 옮겨 쓴다(§3 'pid 키 전환 기간'의 첫 구현, BUILD_ORDER BOT-025, Q-T45).
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, HOT_PATH_METRICS, type HotPathMetrics, type HotPathOutcome, PLATFORM_LOGGER, type PlatformLogger, timeHotPath } from '@peaket/platform';
import { drandRoundTimeMs } from '@peaket/shuffle';
import { ARRIVAL_COOKIES, ARRIVAL_SIGNALS, type ArrivalCookies, type ArrivalSignals, type BatchedEntry, ELIGIBILITY_SIGNALS, type EligibilitySignals, ENTRY_STORE, EVENT_SCHEDULES, type EntryStore, type EventSchedules, noEligibilitySignals, noQueueCounts, type NumberResult, type PreemptResult, QUEUE_COUNTS, type QueueCounts, QUEUE_TOKENS, type QueueTokens, type RecordResult } from '../domain/ports.js';
import {
  ARRIVAL_COOKIE_TTL_MS,
  ARRIVAL_FUTURE_MS,
  ARRIVAL_SLOT_INITIAL,
  arrivalSlotOf,
  BATCH_REPAIR_RETRY_SEC,
  BATCH_NO,
  BATCH_RESULT_DELAY_MS,
  BATCH_SPREAD_SEC,
  batchCloseAtOf,
  eligibilityAt,
  type EligibilityConfig,
  type EventSchedule,
  keepUntilOf,
  NUMBER_BATCH_MAX,
  SHUFFLE_PUBLISH_MS,
  RB05_SKIP_BASE,
  RECOVERING_RETRY_SEC,
  NUMBER_BATCH_WINDOW_MS,
  PENDING_TTL_MS,
  QueueStoreUnavailable,
  type ReasonCategory,
  RESULT_PREFIX_LEN,
  saleEndOf,
  segmentOf,
} from '../domain/queue.js';
import { EligibilityLog } from './eligibility-log.js';
import { EntryError } from './entry-error.js';
import { ShuffleCommits } from './shuffle-commits.js';
import { NumberBatcher } from './number-batcher.js';

export const ENTRY_OPTIONS = Symbol('queue.EntryOptions');
export interface EntryOptions {
  /** 선점 값 수명(시험이 줄인다) */
  pendingTtlMs: number;
  /** 진입 ② 파드별 묶음의 모으는 시간과 최대 건수(ADR-0179, 없으면 2ms·500건) */
  batchWindowMs?: number;
  batchMax?: number;
  /** RB-05가 건너뛰는 양의 바탕 값(ADR-0181·0243, 없으면 42만 [가정]. 시험이 줄인다) */
  rb05SkipBase?: number;
  /** 도착 시각 칸의 첫 크기(ADR-0223, 없으면 3만 [가정]. 시험이 줄인다) */
  arrivalSlotInitial?: number;
}
export const DEFAULT_ENTRY_OPTIONS: EntryOptions = { pendingTtlMs: PENDING_TTL_MS, batchWindowMs: NUMBER_BATCH_WINDOW_MS, batchMax: NUMBER_BATCH_MAX };

export interface EnterInput {
  accountId: string;
  pid: string;
  /** pid 키 전환 기간의 옛 pid(게이트웨이 머리 X-User-Pid-Prev). 있고 pid와 다르면 두 키로 처리한다 */
  pidPrev?: string;
  /** 게이트웨이가 확인한 세션 ID(도착 시각 쿠키의 sid와 견준다) */
  sessionId?: string;
  /** 도착 시각 쿠키 값(`__Host-peaket_arr`, 진입 Degraded, ADR-0223) */
  arrivalCookie?: string;
  /** 엣지가 Degraded인데 서명 없이 보낸 요청(머리 x-peaket-arrival: unsigned) */
  arrivalUnsigned?: boolean;
  eventId: string;
  body: { preverifyToken: string; deviceId?: string; entryRequestId?: string };
}

/** 201 대기표(openapi QueueTicket) */
export interface EnterResult {
  kind: 'TICKET';
  queueTicket: string;
  seq: number;
  generation: number;
  segment: number;
  verification?: 'REQUIRED';
  verificationReason: ReasonCategory | null;
  serverTimeMs: number;
}

/** 202 BATCHING(openapi BatchingResponse) */
export interface BatchingResult {
  kind: 'BATCHING';
  /** 이 묶음 참가의 진입 요청 ID(본문에 없었으면 만든 값). 결과 뒤 같은 값으로 진입을 다시 보낸다 */
  entryRequestId: string;
  resultPath: string;
  resultAt: string;
  spreadSec: number;
  serverTimeMs: number;
}

export type EnterOutcome = EnterResult | BatchingResult;

interface Ctx {
  i: EnterInput;
  schedule: EventSchedule;
  requestId: string;
  keepUntil: number;
  saleEnd: number;
  /** 사람 키를 부를 pid(앞 키). 한 키로 처리하면 pid, 두 키면 옛 pid(옛 키에 이 요청의 값을 잃었으면 새 pid) */
  pid: string;
}

@Injectable()
export class EnterQueue {
  readonly #numbers: NumberBatcher;
  /** 회차마다 동시에 하나만 도는 RB-05(파드 안) */
  readonly #recovering = new Map<string, Promise<unknown>>();
  /** 회차마다 하나씩 뒤에서 도는 RB-05 복제 확인(ADR-0186) */
  readonly #confirming = new Map<string, Promise<void>>();

  constructor(
    @Inject(ENTRY_STORE) private readonly store: EntryStore,
    @Inject(EVENT_SCHEDULES) private readonly schedules: EventSchedules,
    @Inject(QUEUE_TOKENS) private readonly tokens: QueueTokens,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENTRY_OPTIONS) private readonly options: EntryOptions,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: PlatformLogger,
    @Optional() @Inject(ARRIVAL_COOKIES) private readonly arrivals?: ArrivalCookies,
    @Optional() @Inject(ARRIVAL_SIGNALS) private readonly signals?: ArrivalSignals,
    @Optional() private readonly commits?: ShuffleCommits,
    @Optional() @Inject(ELIGIBILITY_SIGNALS) private readonly eligibilitySignals: EligibilitySignals = noEligibilitySignals,
    @Optional() private readonly eligibilityLog?: EligibilityLog,
    /** 핫패스 구간 진단(BAT-027). 없으면 계측하지 않는다 */
    @Optional() @Inject(HOT_PATH_METRICS) private readonly hotPath?: HotPathMetrics,
    /** 관제 1초 대기 집계(F-04-20). 새 번호를 받았을 때만 센다. 없으면 세지 않는다 */
    @Optional() @Inject(QUEUE_COUNTS) private readonly counts: QueueCounts = noQueueCounts,
  ) {
    this.#numbers = new NumberBatcher(store, options.batchWindowMs ?? NUMBER_BATCH_WINDOW_MS, options.batchMax ?? NUMBER_BATCH_MAX);
  }

  /**
   * 도착 시각 쿠키를 받아 칸 번호를 돌려준다(ADR-0053 결정 2, ADR-0223 결정 5). 쿠키가 없거나 어긋나면 undefined(일반 진입).
   * MAC을 먼저 보고 회차·sid·수명을 본 뒤 요청 ID를 잡는다. 대기열 Redis가 잠시 안 되면 503으로 끝내 같은 진입 요청 ID로 다시 오게 한다(§4 HOT-020 절).
   * 쿠키를 넘기지 않고 맨 뒤 번호로 보내면 그 사람의 도착 순서를 잃는다
   */
  async #arrivalSlot(c: Ctx): Promise<number | undefined> {
    const raw = c.i.arrivalCookie;
    if (!raw) {
      if (c.i.arrivalUnsigned) this.signals?.cookie('absent');
      return undefined;
    }
    if (!this.arrivals) return undefined;
    const v = this.arrivals.read(raw);
    const now = this.clock.now();
    if (!v || v.e !== c.i.eventId || v.sid !== c.i.sessionId || now - v.t > ARRIVAL_COOKIE_TTL_MS || v.t - now > ARRIVAL_FUTURE_MS) {
      this.signals?.cookie('invalid');
      return undefined;
    }
    let claimed: boolean;
    try {
      claimed = await this.store.claimArrival({ eventId: c.i.eventId, reqId: v.rid, requestId: c.requestId, ttlMs: ARRIVAL_COOKIE_TTL_MS });
    } catch (e) {
      if (e instanceof QueueStoreUnavailable) this.signals?.cookie('unavailable');
      throw e;
    }
    this.signals?.cookie(claimed ? 'ok' : 'reused');
    return claimed ? arrivalSlotOf(v.t) : undefined;
  }

  /**
   * 진입 요청 하나를 계측하고 #run으로 넘긴다(BAT-027, HOT-462).
   * 전체 시간(queue.entry.total)과 최종 결과(queue.entry.outcomes)만 여기서 남기고, 구간 시간은 #run 안에서 남긴다.
   */
  async run(i: EnterInput): Promise<EnterOutcome> {
    const done = this.hotPath?.start('queue.entry.total');
    try {
      const out = await this.#run(i);
      this.hotPath?.outcome(out.kind === 'TICKET' ? 'ticket' : 'batching');
      return out;
    } catch (err) {
      this.hotPath?.outcome(entryOutcomeOf(err));
      throw err;
    } finally {
      done?.();
    }
  }

  async #run(i: EnterInput): Promise<EnterOutcome> {
    const schedule = await timeHotPath(this.hotPath, 'queue.entry.schedule', () => this.schedules.get(i.eventId));
    if (!schedule) throw new EntryError('NOT_FOUND', '이 회차의 대기열이 열리지 않았다');
    const now = this.clock.now();
    if (now >= saleEndOf(schedule)) throw new EntryError('SALE_ENDED', '판매가 끝났다(공연 시작 24시간 전)');
    if (now < schedule.opensAtMs) throw new EntryError('NOT_OPEN', '아직 오픈 전이다');

    const device = i.body.deviceId ?? '';
    const pre = this.tokens.readPreverify(i.body.preverifyToken);
    if (!pre || pre.e !== i.eventId || pre.a !== i.accountId || pre.d !== device || now >= pre.exp) {
      throw new EntryError('PREVERIFY_INVALID', '사전 검증 토큰이 없거나 맞지 않는다');
    }
    const c: Ctx = { i, schedule, requestId: i.body.entryRequestId ?? randomUUID(), keepUntil: keepUntilOf(schedule), saleEnd: saleEndOf(schedule), pid: i.pid };
    const eligible = pre.i0 < schedule.opensAtMs;
    const tokenHash = this.tokens.hash(i.body.preverifyToken);
    if (i.pidPrev && i.pidPrev !== i.pid) return this.#enterTwoKeys(c, i.pidPrev, pre.jny, pre.vr, eligible, tokenHash);
    return this.#enter(c, pre.jny, pre.vr, eligible, tokenHash, true);
  }

  /**
   * pid 키 전환 기간의 진입: 옛 pid → 새 pid 차례로 선점하고, 그 뒤 단계는 앞 키에서 한 뒤 앞 키의 값을 다른 키에 옮겨 쓴다.
   * 두 pid의 키는 해시 슬롯이 달라 한 Lua로 묶지 못한다. 옛 pid부터 부르는 것은 교체 직전 토큰(옛 pid만)과 두 pid 토큰이 옛 키에서 만나 하나만 통과하게 하려는 것이다
   */
  async #enterTwoKeys(c: Ctx, old: string, jny: string, vr: ReasonCategory | undefined, eligible: boolean, tokenHash: string): Promise<EnterOutcome> {
    const { i, requestId } = c;
    const p1 = await timeHotPath(this.hotPath, 'queue.entry.preempt', () => this.store.preempt({ pid: old, eventId: i.eventId, requestId, pendingTtlMs: this.options.pendingTtlMs }));
    if (p1.kind === 'ADMITTED') throw new EntryError('ALREADY_ADMITTED', '이 회차에 이미 입장했다(옛 pid)');
    if (p1.kind === 'BUSY') throw new EntryError('ALREADY_WAITING', '이미 대기 중이다(옛 pid)');
    if (p1.kind === 'LEFT') throw new EntryError('ENTRY_CANCELLED', '이 요청 ID의 참가는 취소됐다(옛 pid)');
    let p2: PreemptResult;
    try {
      p2 = await timeHotPath(this.hotPath, 'queue.entry.preempt', () => this.store.preempt({ pid: i.pid, eventId: i.eventId, requestId, pendingTtlMs: this.options.pendingTtlMs }));
    } catch (e) {
      // 새 pid 쪽 오류: 옛 선점을 지우고 503(같은 요청 ID로 다시 보내면 처음부터 한다)
      await this.#release(c, old);
      throw e;
    }
    if (p2.kind === 'ADMITTED' || p2.kind === 'BUSY' || p2.kind === 'LEFT') {
      await this.#release(c, old);
      throw new EntryError(p2.kind === 'ADMITTED' ? 'ALREADY_ADMITTED' : p2.kind === 'LEFT' ? 'ENTRY_CANCELLED' : 'ALREADY_WAITING', '새 pid 쪽이 거절했다');
    }
    // 앞 키는 옛 pid다. 옛 키에 이 요청의 값이 없고 새 키에만 있으면(장애 전환으로 옛 키의 쓰기를 잃음) 새 pid가 앞 키다
    const newLeads = p1.kind === 'PROCEED' && p2.kind !== 'PROCEED';
    const lead = newLeads ? i.pid : old;
    const other = newLeads ? old : i.pid;
    let out: EnterOutcome;
    try {
      out = await this.#after({ ...c, pid: lead }, newLeads ? p2 : p1, jny, vr, eligible, tokenHash, true);
    } catch (e) {
      // 번호를 받지 못하고 끝났다: 다른 키의 선점도 푼다(값이 이 요청의 PENDING일 때만)
      await this.#release(c, other);
      throw e;
    }
    // 대기표·202를 주기 전에 앞 키의 값과 수명을 다른 키에 옮겨 쓴다. 오류면 503이고, 같은 요청 ID로 다시 보내면 같은 대기표와 옮겨 쓰기를 다시 한다
    const m = await timeHotPath(this.hotPath, 'queue.entry.mirror', () => this.store.mirror({ from: lead, to: other, eventId: i.eventId, requestId }));
    if (m === 'COPIED') return out;
    // 다른 키에 다른 요청의 값이나 입장 키가 있다: 한 사람이 번호 둘을 갖지 않게 앞 키의 이 요청 값을 지우고 받은 번호를 빠진 번호로 돌린다
    await this.store.dropOwn({ pid: lead, eventId: i.eventId, requestId });
    if (out.kind === 'TICKET') await this.store.markRemoved({ eventId: i.eventId, seq: out.seq, expireAtMs: c.keepUntil });
    throw new EntryError(m === 'ADMITTED' ? 'ALREADY_ADMITTED' : 'ALREADY_WAITING', '다른 pid 키에 다른 요청의 값이 있다');
  }

  async #enter(c: Ctx, jny: string, vr: ReasonCategory | undefined, eligible: boolean, tokenHash: string, firstTry: boolean): Promise<EnterOutcome> {
    const pre1 = await timeHotPath(this.hotPath, 'queue.entry.preempt', () => this.store.preempt({ pid: c.pid, eventId: c.i.eventId, requestId: c.requestId, pendingTtlMs: this.options.pendingTtlMs }));
    return this.#after(c, pre1, jny, vr, eligible, tokenHash, firstTry);
  }

  /** ① 선점 결과 뒤의 단계(② 번호·묶음, ③ 기록). 사람 키는 c.pid로 부른다 */
  async #after(c: Ctx, pre1: PreemptResult, jny: string, vr: ReasonCategory | undefined, eligible: boolean, tokenHash: string, firstTry: boolean): Promise<EnterOutcome> {
    const { i, schedule, requestId, keepUntil, saleEnd } = c;
    if (pre1.kind === 'ADMITTED') throw new EntryError('ALREADY_ADMITTED', '이 회차에 이미 입장했다');
    if (pre1.kind === 'BUSY') throw new EntryError('ALREADY_WAITING', '이미 대기 중이다');
    // 취소한 참가의 재전송(처음 기기): 새 번호를 주지 않는다. 도착 시각 쿠키보다 앞서 끝나므로 원래 칸의 번호도 다시 받지 못한다(ADR-0233)
    if (pre1.kind === 'LEFT') throw new EntryError('ENTRY_CANCELLED', '이 요청 ID의 참가는 취소됐다');
    // 응답을 잃은 재시도: 기록 값(번호·세대·jny·vr)으로 처음 대기표를 그대로 다시 만든다. 그 사이 사전 검증 토큰을 갱신했어도 같다
    if (pre1.kind === 'RECORDED') return this.#issue(c, pre1.seq, pre1.gen, pre1.jny, pre1.vr);
    if (pre1.kind === 'BATCH') return this.#batched(c, pre1, jny, vr, eligible, tokenHash, firstTry);

    // 판매 자격(ADR-0265 결정 1·5): 진입은 요청을 받은 지금으로 창을 고르고, 번호를 내는 묶음 Lua 안에서 계정 ID로 대조한다.
    // 설정 모양이 틀리면 창을 알 수 없으므로 번호를 내지 않고 선점을 푼다. 이미 기록된 재시도(위)가 이 판정보다 앞선다
    const checkedAt = this.clock.now();
    const elig = eligibilityAt(schedule, checkedAt);
    if (elig.kind === 'INVALID') {
      await this.#release(c);
      this.eligibilitySignals.check({ path: 'entry', result: 'config_invalid' });
      this.eligibilityLog?.warn('config_invalid', i.eventId, [], checkedAt);
      throw new EntryError('SALE_ELIGIBILITY_REQUIRED', '판매 자격 설정이 틀렸다');
    }
    // 진입 Degraded의 도착 시각 쿠키는 번호를 받기 직전에 한 번만 받는다(응답을 잃은 재시도는 RECORDED로 위에서 끝났다)
    const arrivalSlot = await timeHotPath(this.hotPath, 'queue.entry.arrival', () => this.#arrivalSlot(c));
    // ②는 파드별 묶음으로 보낸다(같은 회차의 요청을 2ms 모아 Lua 한 번, ADR-0179). 고른 명단 키가 같은 요청끼리만 모은다
    const num = await timeHotPath(this.hotPath, 'queue.entry.number', () =>
      this.#numbers.take(
        {
          eventId: i.eventId,
          expireAtMs: keepUntil,
          opensAtMs: schedule.opensAtMs,
          closeAtMs: batchCloseAtOf(schedule),
          lobbyShuffle: schedule.lobbyShuffle,
          openBatch: schedule.openBatch,
          batchExpireAtMs: saleEnd,
          arrivalInitial: this.options.arrivalSlotInitial ?? ARRIVAL_SLOT_INITIAL,
          ...(elig.kind === 'GATED' ? { eligibility: { listKeys: elig.lists } } : {}),
        },
        { eligible, tokenHash, ...(arrivalSlot !== undefined ? { arrivalSlot } : {}), ...(elig.kind === 'GATED' ? { accountId: i.accountId } : {}) },
      ),
    );
    if (num.kind === 'NUMBERED' && num.arrival) this.signals?.number(num.arrival);
    if (num.kind === 'ELIGIBILITY_REQUIRED') return this.#refuseIneligible(c, num.cause, elig, checkedAt);
    // 창 안 대조를 지나 번호·묶음·기다림으로 간 요청만 allowed다(회복 중·매진·판매 종료는 대조 전에 끝난다)
    if (elig.kind === 'GATED' && (num.kind === 'NUMBERED' || num.kind === 'BATCHING' || num.kind === 'WAIT')) this.eligibilitySignals.check({ path: 'entry', result: 'allowed' });
    if (num.kind === 'BATCHING') {
      const br = await timeHotPath(this.hotPath, 'queue.entry.batch_record', () => this.store.batchRecord({ pid: c.pid, eventId: i.eventId, requestId, tokenHash, jny, ...(vr ? { vr } : {}), expireAtMs: saleEnd, enteredAtMs: this.clock.now() }));
      // 같은 요청이 다른 토큰으로 먼저 기록했으면 그 토큰의 결과 파일을 알려 준다(이 토큰의 자리는 아무도 갖지 않는 번호가 된다)
      if (br.kind === 'BATCHED') return this.#batching(c, br.tokenHash);
      // 같은 요청이 구간 끝을 걸쳐 둘로 와서 뒤 요청이 먼저 번호를 기록했다: 그 대기표를 준다(이 토큰의 묶음 자리는 아무도 갖지 않는 번호가 된다)
      if (br.kind === 'SAME') return this.#issue(c, br.seq, br.gen, br.jny, br.vr);
      // 묶음 안 그 토큰의 자리는 아무도 갖지 않는 번호가 된다(②와 ③ 사이 틈과 같은 한계, OPEN[14])
      if (br.kind === 'ADMITTED') throw new EntryError('ALREADY_ADMITTED', '선점과 묶음 기록 사이에 이 회차에 입장했다');
      throw new EntryError('ALREADY_WAITING', '선점 수명이 지난 사이 다른 요청이 대기를 차지했다');
    }
    if (num.kind !== 'NUMBERED') return this.#refuseUnnumbered(c, num);

    const { seq, gen } = num;
    // 대기 취소에는 대기표가 없어, 대기표 해시를 사람 키의 번호 기록에 둔다(ADR-0233)
    const rec = await timeHotPath(this.hotPath, 'queue.entry.record', () =>
      this.store.record({ pid: c.pid, eventId: i.eventId, requestId, seq, gen, jny, ...(vr ? { vr } : {}), expireAtMs: saleEnd, ticketHash: this.tokens.hash(this.#ticket(c, seq, gen, jny, vr)), enteredAtMs: this.clock.now() }),
    );
    if (rec.kind === 'RECORDED') return this.#counted(c, await this.#issue(c, seq, gen, jny, vr));
    return this.#unrecorded(c, seq, rec);
  }

  /** 판매 자격이 없어 번호를 받지 못했다. 번호·묶음 자리를 쓰지 않았으니 선점을 풀어 같은 사람이 바로 다시 시도할 수 있게 한다(ADR-0265 결정 5·8) */
  async #refuseIneligible(c: Ctx, cause: Extract<NumberResult, { kind: 'ELIGIBILITY_REQUIRED' }>['cause'], elig: EligibilityConfig, checkedAt: number): Promise<never> {
    await this.#release(c);
    this.eligibilitySignals.check({ path: 'entry', result: cause });
    if (cause === 'copy_missing') this.eligibilityLog?.warn('copy_missing', c.i.eventId, elig.kind === 'GATED' ? elig.lists : [], checkedAt);
    throw new EntryError('SALE_ELIGIBILITY_REQUIRED', '이 판매 단계의 예매 대상이 아니다');
  }

  /** ②가 번호도 묶음 자리도 주지 않은 결과를 거절한다. 선점을 남기면 새 요청 ID로 다시 온 같은 사람이 선점 수명(10초) 동안 409를 받으므로 먼저 푼다 */
  async #refuseUnnumbered(c: Ctx, num: Extract<NumberResult, { kind: 'RECOVERING' | 'SOLD_OUT' | 'ENDED' | 'EARLY' | 'WAIT' }>): Promise<never> {
    await this.#release(c);
    switch (num.kind) {
      case 'RECOVERING':
        // 장애 전환 뒤 RB-05 전이라 번호를 받지 않았다(OPEN[13], ADR-0181). RB-05를 돈 뒤 다시 오게 한다
        await this.#rb05(c);
        throw new EntryError('QUEUE_RECOVERING', '대기열 장애 전환 뒤 건너뛸 번호를 적는 중이다', RECOVERING_RETRY_SEC);
      // 매진·판매 종료 판이 섰다(원본 410, 엣지 응답이 퍼지기 전에 온 진입, ADR-0122·0214)
      case 'SOLD_OUT':
        throw new EntryError('SOLD_OUT', '매진되었다');
      case 'ENDED':
        throw new EntryError('SALE_ENDED', '판매가 끝났다(회차 판매 상태)');
      case 'EARLY':
        // 서버 시각으로는 아직 오픈 전이다(파드 시계가 앞섬)
        throw new EntryError('NOT_OPEN', '아직 오픈 전이다');
      case 'WAIT':
        // 오픈 뒤 발급 토큰이 묶음 구간에 왔다: 구간이 닫힌 뒤 다시 오게 한다(중간-028)
        throw new EntryError('BATCHING', '오픈 직후 묶음 구간이다', num.retryAfterSeconds);
    }
  }

  /** 받은 번호를 사람 키에 기록하지 못했다. 아무도 갖지 않는 번호이므로 빠진 번호로 돌리고, 먼저 기록된 것이 이 요청의 것이면 그 결과를 준다 */
  async #unrecorded(c: Ctx, seq: number, rec: Exclude<RecordResult, { kind: 'RECORDED' }>): Promise<EnterOutcome> {
    await this.store.markRemoved({ eventId: c.i.eventId, seq, expireAtMs: c.keepUntil });
    if (rec.kind === 'SAME') return this.#issue(c, rec.seq, rec.gen, rec.jny, rec.vr);
    // 같은 요청이 구간 끝을 걸쳐 동시에 와서 먼저 묶음에 들었다: 묶음의 202를 준다
    if (rec.kind === 'BATCH') return this.#batching(c, rec.tokenHash);
    if (rec.kind === 'ADMITTED') throw new EntryError('ALREADY_ADMITTED', '선점과 기록 사이에 이 회차에 입장했다');
    throw new EntryError('ALREADY_WAITING', '선점 수명이 지난 사이 다른 요청이 대기를 차지했다');
  }

  /** 묶음 기록이 있다: 결과가 있으면 대기표, 게시 전이면 202 다시, 참가자인데 결과 키를 잃었으면 503(다시 쓰기를 청했다),
   * 참가자 목록에 없으면(batchMissing, 장애 전환으로 SADD를 잃음) 기록을 지우고 일반 진입 */
  async #batched(c: Ctx, rec: BatchedEntry, jny: string, vr: ReasonCategory | undefined, eligible: boolean, tokenHash: string, firstTry: boolean): Promise<EnterOutcome> {
    const { i, requestId, saleEnd } = c;
    const res = await timeHotPath(this.hotPath, 'queue.entry.batch_result', () => this.store.batchResult({ eventId: i.eventId, tokenHash: rec.tokenHash }));
    if (res.kind === 'PENDING') return this.#batching(c, rec.tokenHash);
    // 묶음 기록은 그대로 두고 잠시 뒤 다시 오게 한다. admission-ctrl이 같은 입력으로 결과를 다시 쓴다
    if (res.kind === 'REPAIRING') throw new EntryError('BATCH_REPAIRING', '묶음 결과를 다시 쓰는 중이다', BATCH_REPAIR_RETRY_SEC);
    if (res.kind === 'RESULT') {
      const conv = await this.store.convertBatch({ pid: c.pid, eventId: i.eventId, requestId, tokenHash: rec.tokenHash, seq: res.seq, gen: res.gen, expireAtMs: saleEnd, ticketHash: this.tokens.hash(this.#ticket(c, res.seq, res.gen, rec.jny, rec.vr)) });
      if (conv.kind === 'RECORDED') return this.#counted(c, await this.#issue(c, conv.seq, conv.gen, conv.jny, conv.vr));
      throw new EntryError('ALREADY_WAITING', '묶음 기록이 바뀌었다');
    }
    await this.store.dropBatch({ pid: c.pid, eventId: i.eventId, requestId, tokenHash: rec.tokenHash });
    if (!firstTry) throw new EntryError('ALREADY_WAITING', '묶음 기록을 지운 뒤에도 다시 묶음 기록이 보인다');
    // 결과가 이미 게시돼 묶음 구간은 닫혔다. 같은 요청 ID로 일반 진입(맨 뒤 번호)을 한다
    return this.#enter(c, jny, vr, eligible, tokenHash, false);
  }

  /** RB-05를 회차마다 한 번만 동시에 부른다. 다른 파드가 먼저 했으면 Lua가 아무것도 하지 않는다 */
  async #rb05(c: Ctx): Promise<void> {
    const e = c.i.eventId;
    let p = this.#recovering.get(e);
    if (!p) {
      const s = c.schedule;
      p = this.store
        .rb05({
          eventId: e,
          expireAtMs: c.keepUntil,
          skippedExpireAtMs: c.saleEnd,
          skipBase: this.options.rb05SkipBase ?? RB05_SKIP_BASE,
          opensAtMs: s.opensAtMs,
          closeAtMs: batchCloseAtOf(s),
          lobbyShuffle: s.lobbyShuffle,
          openBatch: s.openBatch,
        })
        .then((r) => {
          // 운영자는 건너뛴 줄과 진입 재개를 확인한다(docs/infra.md RB-05)
          if (r.kind === 'SKIPPED') this.logger?.warn({ eventId: e, start: r.start, end: r.end, gen: r.gen }, 'RB-05: 장애 전환 뒤 번호 구간을 건너뛰었다');
          // 건너뛰기를 붙은 복제본이 받은 것을 확인해야 진입 ②가 다시 번호를 낸다(ADR-0186). WAIT가 0.5초까지 걸려 요청은 기다리지 않고 바로 503을 받고,
          // 확인은 회차마다 하나씩 뒤에서 돈다. 안 되면 다음 진입이나 리더(1초마다)가 다시 하고, 계속 안 되는 것은 리더가 회차마다 10초에 한 번 남긴다
          if (r.kind === 'SKIPPED' || r.kind === 'PENDING') this.#confirm(e);
        })
        .finally(() => this.#recovering.delete(e));
      this.#recovering.set(e, p);
    }
    await p;
  }

  /** RB-05 복제 확인을 회차마다 하나씩 뒤에서 돈다. 대기열 Redis 일시 장애는 다음 진입이나 리더가 다시 하므로 삼키고, 그 밖(버그)은 남긴다 */
  #confirm(e: string): void {
    if (this.#confirming.has(e)) return;
    const p = this.store
      .confirmRb05({ eventId: e })
      .then(
        () => undefined,
        (err: unknown) => {
          if (!(err instanceof QueueStoreUnavailable)) this.logger?.error({ err, eventId: e }, 'RB-05 복제 확인 실패');
        },
      )
      .finally(() => this.#confirming.delete(e));
    this.#confirming.set(e, p);
  }

  /** 뒤에서 도는 RB-05 복제 확인이 끝나기를 기다린다(멈출 때와 시험) */
  async confirmsSettled(): Promise<void> {
    await Promise.all([...this.#confirming.values()]);
  }

  async onModuleDestroy(): Promise<void> {
    await this.confirmsSettled();
  }

  /** 선점 풀기는 덤이다: 대기열 Redis가 잠시 안 되면 선점 수명이 지나 풀린다. pid를 주지 않으면 앞 키 */
  async #release(c: Ctx, pid: string = c.pid): Promise<void> {
    try {
      await timeHotPath(this.hotPath, 'queue.entry.release', () => this.store.release({ pid, eventId: c.i.eventId, requestId: c.requestId }));
    } catch (e) {
      if (!(e instanceof QueueStoreUnavailable)) throw e;
    }
  }

  /** 새 번호를 낸 결과를 1초 집계에 센다(F-04-20, 응답을 바꾸지 않는다) */
  #counted(c: Ctx, r: EnterResult): EnterResult {
    this.counts.entered(c.i.eventId);
    return r;
  }

  async #batching(c: Ctx, tokenHash: string): Promise<BatchingResult> {
    return {
      kind: 'BATCHING',
      entryRequestId: c.requestId,
      resultPath: `/v1/queues/${c.i.eventId}/batch-results/${tokenHash.slice(0, RESULT_PREFIX_LEN)}.json`,
      resultAt: new Date(await this.#resultAt(c)).toISOString(),
      spreadSec: BATCH_SPREAD_SEC,
      serverTimeMs: this.clock.now(),
    };
  }

  /** 202의 결과 공개 예정 시각: 공시 라운드의 예정 시각 + 게시 목표. 기록을 읽지 못하면 지금까지의 추정(구간 끝 + 11초 [가정])이다(T=0 진입이라 KMS를 부르지 않는다, ADR-0231 결정 8) */
  async #resultAt(c: Ctx): Promise<number> {
    const rec = await this.commits?.peek(c.i.eventId, BATCH_NO).catch(() => null);
    return rec ? drandRoundTimeMs(rec.round) + SHUFFLE_PUBLISH_MS : batchCloseAtOf(c.schedule) + BATCH_RESULT_DELAY_MS;
  }

  /** 대기표 문자열. 같은 칸이면 같은 문자열이다(발급 시각을 넣지 않는다) */
  #ticket(c: Ctx, seq: number, gen: number, jny: string, vr: ReasonCategory | undefined): string {
    return this.tokens.ticket({ e: c.i.eventId, a: c.i.accountId, d: c.i.body.deviceId ?? '', s: seq, g: gen, seg: segmentOf(seq), rq: c.requestId, jny, ...(vr ? { vr } : {}) });
  }

  async #issue(c: Ctx, seq: number, gen: number, jny: string, vr: ReasonCategory | undefined): Promise<EnterResult> {
    const { i, keepUntil, saleEnd } = c;
    const ticket = this.#ticket(c, seq, gen, jny, vr);
    const now = this.clock.now();
    // 고위험: 번호는 그대로 내고 빠진 번호·VERIFYING으로 기록해 추가 검증으로 보낸다(ADR-0062, 303 대신 본문 필드 ADR-0079 결정 4)
    if (vr) {
      const ticketHash = this.tokens.hash(ticket);
      await this.store.markVerifying({ eventId: i.eventId, seq, ticketHash, atMs: now, reason: vr, expireAtMs: keepUntil, verifyExpireAtMs: saleEnd });
      // 사람 키와 verify는 슬롯이 달라 한 Lua로 묶지 못한다. 쓴 뒤 기록을 다시 본다: 그사이 취소가 끝났거나 진행 중이면 되살린 표시를 지운다(취소는 사람 키를 잡은 뒤 verify를 지워 둘 중 하나는 본다, ADR-0233)
      const held = await this.store.readHeld({ pid: c.pid, eventId: i.eventId });
      if (!held || held.requestId !== c.requestId || held.value !== held.plain) {
        await this.store.leaveNumber({ eventId: i.eventId, seq, ticketHash, expireAtMs: keepUntil });
        throw new EntryError('ENTRY_CANCELLED', '기록한 뒤 취소됐다');
      }
    }
    return {
      kind: 'TICKET',
      queueTicket: ticket,
      seq,
      generation: gen,
      segment: segmentOf(seq),
      ...(vr ? { verification: 'REQUIRED' as const } : {}),
      verificationReason: vr ?? null,
      serverTimeMs: now,
    };
  }
}

/** EntryError를 핫패스 결과 이름으로 바꾼다(고정 목록, 카디널리티 낮춤). 모르는 오류는 error다 */
function entryOutcomeOf(err: unknown): HotPathOutcome {
  if (!(err instanceof EntryError)) return 'error';
  switch (err.code) {
    case 'NOT_FOUND':
      return 'not_found';
    case 'NOT_OPEN':
      return 'not_open';
    case 'SALE_ENDED':
      return 'sale_ended';
    case 'SOLD_OUT':
      return 'sold_out';
    case 'BATCHING':
    case 'BATCH_REPAIRING':
      return 'batching';
    case 'QUEUE_RECOVERING':
      return 'queue_recovering';
    case 'PREVERIFY_INVALID':
      return 'preverify_invalid';
    case 'ALREADY_ADMITTED':
      return 'already_admitted';
    case 'ALREADY_WAITING':
      return 'already_waiting';
    case 'LOBBY_CLOSED':
      return 'lobby_closed';
    case 'LOBBY_PARTICIPANT_NOT_FOUND':
      return 'lobby_participant_not_found';
    case 'ENTRY_CANCELLED':
      return 'entry_cancelled';
    case 'SALE_ELIGIBILITY_REQUIRED':
      return 'eligibility_required';
    case 'DEGRADED_LIMITED':
      return 'degraded_limited';
    case 'IDENTITY_VERIFICATION_EXPIRED':
    case 'IDENTITY_VERIFICATION_REQUIRED':
      return 'identity_verification_required';
    default:
      return 'error';
  }
}
