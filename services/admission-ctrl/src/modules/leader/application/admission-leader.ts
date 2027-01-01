// admission-ctrl 리더 루프(docs/features/queue-admission.md §5, FR-037, ADR-0056 결정 3, ADR-0182).
// 200ms마다: Lease 세대가 있으면 진행 중인 회차마다 (처음이면) 세대부터 올리고, 리더 상태를 읽어 자동 제어로 목표를 정하고(HOT-030, ADR-0226), 회차끼리 상한을 나눈 뒤 전진하고, 필요하면 로비·묶음을 닫고 게시를 부른다.
// FENCED를 받으면 그 세대로는 더 쓰지 않는다(Lease가 새 세대를 줄 때까지). 저장소의 Lua가 쓰기를 세대로 막으므로 이 파일은 순서만 맡는다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { BatchMembersChanged, fixAtOf, RootNotDisclosedError } from '../../batch/index.js';
import { boundsOf, changedFields, decideAimd, demandOf, memoryFromFields, memoryToFields, openGapViolationsOf, pgRateCapOf, pgTargetCapOf, shareRate, shareTargets, storedTarget, type Pg, type ShareRow } from '../domain/aimd.js';
import {
  AGGREGATE_TARGET_CAP,
  ARRIVAL_WINDOW_MS,
  AUTO_STOP_CACHE_MS,
  closeAtOf,
  DEFAULT_TARGET,
  INITIAL_SALE_STATE,
  INPUT_POLL_MS,
  isHeldForExtraOpen,
  keepUntilOf,
  MAX_ADVANCE_PER_TICK,
  OPEN_GAP_CHECK_MS,
  OPEN_GAP_MS,
  PRE_OPEN_MS,
  PUBLISH_RETRY_MS,
  RATE_CAP_PER_SEC,
  RATIO_FLOOR,
  RB05_CHECK_MS,
  RB05_SKIP_BASE,
  ROOT_RETRY_MS,
  ROOT_RETRY_WINDOW_MS,
  saleEndOf,
  SEED_REVEAL_CHECK_MS,
  SHUFFLE_PUBLISH_MS,
  STOPPED_RECHECK_MS,
  TICK_MS,
} from '../domain/plan.js';
import { pgGroupOf, pgWithRatio, type PgFields } from '../domain/pg-ratio.js';
import { AUTO_ACTION_SINK, type AutoActionSink, CONTROL_INPUTS, LEADER_CYCLE_SNAPSHOTS, type Control, type ControlInputsReader, type ControlSnapshot, ELECTOR, type Elector, type EventPlan, LEADER_STORE, type LeaderStore, PUBLISHER, type Publisher, SEED_REVEALER, type SeedRevealer, type TickInput, type TickResult } from '../domain/ports.js';
import type { LeaderCycleSnapshots } from './preview-leader.js';
import { SERVING_RATE_WINDOW_MS, servingRateOf, type ServingSample } from './preview-leader.js';
import { drandRoundTimeMs, SEED_REVEAL_AFTER_MS } from '@peaket/shuffle';
import { type ControlEvent, LEADER_METRICS, type LeaderMetrics } from './leader-metrics.js';

/** 회차 목록·일정 사본을 파드 메모리에 두는 시간 1초 [가정](queue-svc 일정 캐시와 같다) */
const CACHE_MS = 1_000;
/** 같은 회차의 같은 실패를 남기는 간격 10초 [가정](200ms 주기마다 같은 줄이 쌓이지 않게) */
const ERROR_LOG_EVERY_MS = 10_000;
/** 멈출 때 뒤에서 도는 게시를 기다리는 한도 10초 [가정](Lease를 놓기 전에 쓰기를 멈춘다, ADR-0056 결정 3) */
const STOP_WAIT_MS = 10_000;
/** 회차 판매 상태(ADR-0122). ON_SALE만 전진한다 */
const KNOWN_SALE_STATES = new Set(['UPCOMING', 'ON_SALE', 'ALL_HELD', 'SOLD_OUT', 'ENDED']);

/** 회차 하나의 이번 주기 준비(자동 제어까지 끝낸 값). 나누기 뒤 전진한다 */
interface Prep {
  eventId: string;
  plan: EventPlan;
  ctl: Control;
  /** 결제사 묶음 나누기 전의 목표 */
  want: number;
  fields: Record<string, string>;
  pg?: Pg;
  control: Omit<ControlEvent, 'target'>;
}
/** 준비가 실패한 회차(전진하지 않지만 합산에는 마지막 몫을 남긴다, ADR-0226 결정 10) */
interface Failed {
  failed: string;
}

const NO_CONTROL = { decreases: [], suppressed: 0, ignored: [], staleKinds: [] } satisfies Omit<ControlEvent, 'target'>;

/** 그림자 한 주기에서 회차마다 같은 값 */
interface ShadowShared {
  snapshot: ControlSnapshot;
  platformPg: PgFields | undefined;
  allPaused: boolean;
  autoStopped: boolean;
}
/** 저장소가 적용한 전진의 답(FENCED가 아닌 것) */
type AppliedTick = Exclude<TickResult, { kind: 'FENCED' }>;
/** 회차 하나가 나눠 받은 이번 주기의 목표와 전진 속도 */
interface Share {
  target: number;
  rate: number;
}

/** 운영자 고정값. 저장소가 고정 칸을 따로 주지 않으면 목표만 있는 고정으로 본다 */
const operatorOf = (ctl: Control): NonNullable<Control['operator']> => ctl.operator ?? { value: ctl.target ?? null, untilMs: null, resumeAtMs: null };

@Injectable()
export class AdmissionLeader {
  #timer?: NodeJS.Timeout;
  #shadowTimer?: NodeJS.Timeout;
  #busy = false;
  #shadowBusy = false;
  /** 세대를 올린 회차(세대가 바뀌면 다시 올린다) */
  #bumped: { gen: number | undefined; events: Set<string> } = { gen: undefined, events: new Set() };
  /** FENCED를 받은 세대: 이 세대로는 더 쓰지 않는다 */
  #fencedGen?: number;
  /** at은 단조 시계(ms) */
  #events?: { at: number; ids: string[] };
  readonly #plans = new Map<string, { at: number; plan: EventPlan | null }>();
  /** 게시 뒤 참가자가 바뀌어 게시를 멈춘 회차(사람이 결과 파일로 되살린다) */
  readonly #stopped = new Set<string>();
  /** 회차마다 마지막으로 본 판매 상태(판매 상태 칸이 없을 때 쓴다, ADR-0122) */
  readonly #saleStates = new Map<string, string>();
  /** 추가 오픈 앞이라 입장을 멈춘 회차 */
  readonly #held = new Set<string>();
  /** 회차마다 RB-05를 마지막으로 부른 시각(리더 시계) */
  readonly #rb05At = new Map<string, number>();
  readonly #loggedAt = new Map<string, number>();
  /** 뒤에서 도는 게시(구간마다 하나) */
  readonly #publishing = new Map<string, Promise<void>>();
  /** 게시가 오류로 끝난 구간의 다시 부를 시각(ADR-0232 결정 12) */
  readonly #publishRetryAt = new Map<string, number>();
  /** 회차마다 시드 공개를 마지막으로 본 시각과, 뒤에서 도는 시드 공개(구간마다 하나) */
  readonly #revealAt = new Map<string, number>();
  readonly #revealing = new Set<string>();
  /** 게시가 들고 있는 목록이 어느 세대의 것인가 */
  #heldGen: number | undefined;
  /** 회차마다 하나씩 뒤에서 도는 RB-05 복제 확인(WAIT가 0.5초까지 걸려 다른 회차의 전진을 막지 않게, ADR-0186) */
  readonly #confirming = new Map<string, Promise<void>>();
  /** 직전 주기의 값(나누기의 수요와 감축 확인의 예매 단계 인원, ADR-0226 결정 10) */
  readonly #last = new Map<string, { waiting: number; slots: number; soon: number; inFlight: number; ratio: number; saleState: string; gated: boolean }>();
  /** 회차마다 최근 10초 serving 표본(IR-07). servingRate는 이 창의 실제 증가 속도다 */
  readonly #servingSamples = new Map<string, ServingSample[]>();
  /** 회차마다 마지막으로 쓴 목표(준비가 실패한 회차의 몫으로 합산에 남긴다) */
  readonly #lastTargets = new Map<string, number>();
  /** 그림자가 마지막으로 계산한 목표(다음 주기의 시작 값, 리더 목표와 섞지 않는다) */
  readonly #shadowTargets = new Map<string, number>();
  /** 회차마다 아직 쓰지 못한 전진 몫(소수 몫을 주기마다 쌓는다, ADR-0226 결정 10) */
  readonly #rateCredit = new Map<string, number>();
  /** 제어 입력(첫 읽기 전에는 없다: 판단하지 않는다, ADR-0226 결정 4). 세대가 바뀌면 버린다 */
  #snapshot?: ControlSnapshot;
  #inputsEpoch = 0;
  #inputsReading = false;
  #inputsAt = Number.NEGATIVE_INFINITY;
  #autoStopped = false;
  /** 회차와 무관한 세대 키를 올린 세대(RV-02) */
  #platformBumped: number | undefined;
  /** 전체 범위 판매 일시정지(q:{admission}:ctl allPaused, ADR-0365 결정 6). 명령 11과 같은 주기로 읽는다 */
  #allPaused = false;
  /** 전체 범위 명령 6 대체 결제사 전환의 묶음(q:{admission}:ctl pgKey·pgTps, ADR-0366 결정 4). 읽기 실패면 마지막 값 */
  #platformPg: PgFields | undefined;
  /** 결제사별 낮춘 채널 상한 비율(ADR-0366 결정 10). 조회 실패면 마지막 값, 한 번도 못 읽었으면 비어 있다(100으로 본다) */
  #pgRatios: ReadonlyMap<string, number> = new Map();
  #autoStopAt = Number.NEGATIVE_INFINITY;
  #openGapAt = Number.NEGATIVE_INFINITY;
  #openGapLast = 0;

  constructor(
    @Inject(LEADER_STORE) private readonly store: LeaderStore,
    @Inject(PUBLISHER) private readonly publish: Publisher,
    @Inject(ELECTOR) private readonly elector: Elector,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: PlatformLogger,
    @Optional() @Inject(LEADER_METRICS) private readonly metrics?: LeaderMetrics,
    @Optional() @Inject(CONTROL_INPUTS) private readonly inputs?: ControlInputsReader,
    @Optional() @Inject(SEED_REVEALER) private readonly revealer?: SeedRevealer,
    @Optional() @Inject(LEADER_CYCLE_SNAPSHOTS) private readonly snapshots?: LeaderCycleSnapshots,
    @Optional() @Inject(AUTO_ACTION_SINK) private readonly autoActions?: AutoActionSink,
  ) {}

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), TICK_MS);
  }

  /** 그림자 루프: Lease에 참여하지 않고 같은 입력으로 목표를 계산만 한다 */
  startShadow(): void {
    if (this.#shadowTimer) return;
    this.#shadowTimer = setInterval(() => void this.shadowTick(), TICK_MS);
  }

  /** 루프를 멈춘다(종료 신호: 쓰기를 멈춘 뒤 Lease를 놓는 것은 시작 파일이 한다) */
  async stop(): Promise<void> {
    clearInterval(this.#timer);
    clearInterval(this.#shadowTimer);
    this.#timer = undefined;
    this.#shadowTimer = undefined;
    while (this.#busy) await new Promise((r) => setTimeout(r, 10));
    // 게시를 하다 만 채 Lease를 놓으면 새 리더가 같은 묶음을 또 게시한다. 한도 안에서 끝나기를 기다린다
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.allSettled([...this.#publishing.values(), ...this.#confirming.values()]), new Promise((r) => (timer = setTimeout(r, STOP_WAIT_MS)))]);
    clearTimeout(timer);
  }

  /** 그림자 한 주기. Lease에 참여하지 않고 입력으로 목표를 계산만 하고 리더의 aimdTarget과 비교한다 */
  async shadowTick(): Promise<void> {
    if (this.#shadowBusy || !this.inputs) return;
    this.#shadowBusy = true;
    const now = this.clock.now();
    try {
      const snapshot = await this.inputs.read();
      const platform = await this.store.platformControl();
      const platformPg = platform.pgKey !== undefined && platform.pgTps !== undefined ? { pgKey: platform.pgKey, pgTps: platform.pgTps } : undefined;
      const shared: ShadowShared = { snapshot, platformPg, allPaused: platform.allPaused === true, autoStopped: platform.autoStopped };
      const ids = await this.store.activeEvents(now);
      for (const eventId of ids) {
        try {
          await this.#shadowEvent(eventId, now, shared);
        } catch (err) {
          this.#logError(`${eventId}:shadow`, now, err, 'admission-ctrl 그림자: 회차 계산 실패');
        }
      }
    } catch (err) {
      this.#logError('*shadow', now, err, 'admission-ctrl 그림자 주기 실패');
    } finally {
      this.#shadowBusy = false;
    }
  }

  /** 회차 하나의 목표를 계산해 리더의 aimdTarget과 비교한다. 오픈 전이거나 비교할 목표가 없으면 아무것도 남기지 않는다 */
  async #shadowEvent(eventId: string, now: number, shared: ShadowShared): Promise<void> {
    const plan = await this.store.schedule(eventId);
    if (!plan || now < plan.opensAtMs) return;
    const ctl = await this.store.control(eventId, now);
    const stored = storedTarget(ctl.memory ?? {});
    // 리더가 아직 AIMD 목표를 남기지 않았으면 비교하지 않는다
    if (stored === null) return;
    const group = pgGroupOf(ctl, shared.platformPg, plan);
    // 그림자는 결제사 비율 입력을 따로 읽지 않는다. 첫 구현은 100%로 계산하고 차이는 후속이다
    const pg = group ? pgWithRatio(group, new Map()) : undefined;
    const { upper, lower } = boundsOf(pg?.tps);
    const memory = memoryFromFields(ctl.memory ?? {}, DEFAULT_TARGET, now);
    // 그림자의 다음 목표는 리더의 aimdTarget이 아니라 그림자가 직전에 계산한 목표에서 이어 간다
    const previous = this.#shadowTargets.get(eventId);
    if (previous !== undefined) memory.target = previous;
    const result = decideAimd({
      nowMs: now,
      memory,
      inputs: shared.snapshot.forEvent(eventId),
      slotsUsed: undefined,
      gated: false,
      paused: ctl.paused || shared.allPaused || isHeldForExtraOpen(plan, now),
      autoStopped: shared.autoStopped,
      operator: operatorOf(ctl),
      upper,
      lower,
      pgLimited: pg !== undefined,
    });
    this.#shadowTargets.set(eventId, result.target);
    this.metrics?.shadow(eventId, result.target - stored, result.target);
  }

  /** 한 주기. 앞 주기가 아직 돌면 건너뛴다 */
  async tick(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    const started = this.clock.monotonicMs();
    try {
      const gen = this.elector.generation();
      this.metrics?.leader(gen !== undefined);
      // 세대가 바뀌면(리더를 잃거나 새로 얻음) 게시가 들고 있던 목록을 비운다(ADR-0232)
      if (gen !== this.#heldGen) {
        this.#heldGen = gen;
        this.publish.forget?.();
      }
      if (gen === undefined || this.#fencedGen === gen) return;
      if (this.#bumped.gen !== gen) {
        this.#bumped = { gen, events: new Set() };
        // 앞 세대에서 본 판매 상태는 그사이 바뀌었을 수 있다(다른 리더가 있었다). 처음 값으로 시작한다
        this.#saleStates.clear();
        // 옛 입력 사본으로 판단하면 입력 없음으로 잘못 넘어간다. '첫 읽기 전'으로 돌린다(뒤에서 돌던 옛 읽기의 결과도 버린다)
        this.#snapshot = undefined;
        this.#inputsEpoch += 1;
        this.#inputsAt = Number.NEGATIVE_INFINITY;
        this.#last.clear();
        this.#lastTargets.clear();
        this.#rateCredit.clear();
        this.#servingSamples.clear();
      }
      // 새 세대는 회차와 무관한 세대 키(q:{admission}:leader)부터 올린다(RV-02, ADR-0056 결정 3). 옛 리더의 전체 범위 제어 쓰기와 오픈 전 회차 쓰기가 FENCED가 된다
      if (this.#platformBumped !== gen && this.store.bumpPlatform) {
        if ((await this.store.bumpPlatform(gen)) === 'FENCED') return this.#fence(gen, 'PLATFORM');
        this.#platformBumped = gen;
      }
      const now = this.clock.now();
      // 만료 회차 정리는 리더만 한다. 그림자는 activeEvents를 읽기만 한다(읽기 전용 ACL)
      await this.store.pruneEvents?.(now);
      this.#refreshInputs();
      const ids = await this.#activeEvents(now);
      this.#forgetEnded(ids);
      const { autoStopped, allPaused } = await this.#platformState(now);
      const opens: number[] = [];
      const results = await Promise.all(ids.map((e) => this.#prepare(e, gen, now, autoStopped, opens, allPaused)));
      const preps = results.filter((p): p is Prep => p !== null && !('failed' in p));
      const failed = results.filter((p): p is Failed => p !== null && 'failed' in p).map((p) => p.failed);
      this.#checkOpenGaps(opens, now);
      const shares = this.#allocate(preps, failed);
      await Promise.all(preps.map((p) => this.#advance(p, gen, now, shares)));
      // 사전 모의(PreviewControl)가 읽을 마지막 주기 값을 남긴다(값마다 따로 재지 않고 이 주기의 시각 하나)
      for (const p of preps) {
        const last = this.#last.get(p.eventId);
        if (!last) continue;
        const servingRate = servingRateOf(this.#servingSamples.get(p.eventId) ?? [], now);
        this.snapshots?.record(p.eventId, now, {
          currentTarget: shares.get(p.eventId)?.target ?? this.#lastTargets.get(p.eventId) ?? 0,
          slotsUsed: last.slots,
          soonAdmitted: last.soon,
          inFlight: last.inFlight,
          admitRatio: last.ratio,
          servingRateCap: RATE_CAP_PER_SEC,
          ...(servingRate !== undefined ? { servingRate } : {}),
        });
      }
    } catch (err) {
      this.#logError('*', this.clock.now(), err, 'admission-ctrl 리더 주기 실패');
    } finally {
      this.metrics?.loop((this.clock.monotonicMs() - started) / 1000);
      this.#busy = false;
    }
  }

  /** 세대를 올리고, 리더 상태를 읽어 자동 제어로 이번 주기의 목표를 정한다(전진은 나누기 뒤) */
  async #prepare(eventId: string, gen: number, now: number, autoStopped: boolean, opens: number[], allPaused = false): Promise<Prep | Failed | null> {
    try {
      const plan = await this.#plan(eventId);
      if (!plan || now < plan.opensAtMs - PRE_OPEN_MS || now >= saleEndOf(plan)) return null;
      opens.push(plan.opensAtMs);
      const keepUntilMs = keepUntilOf(plan);
      // 교체 순서: 세대부터 올린다(ADR-0056 결정 3)
      if (!this.#bumped.events.has(eventId)) {
        if ((await this.store.bump(eventId, gen, keepUntilMs)) === 'FENCED') return this.#fence(gen, eventId), null;
        this.#bumped.events.add(eventId);
      }
      if (now < plan.opensAtMs || this.#fencedGen === gen) return null;
      const read = await this.store.control(eventId, now);
      // 전체 범위 판매 일시정지(명령 3 PLATFORM)는 회차 paused와 같다: 모든 회차의 serving 전진 0(ADR-0365 결정 6)
      // 추가 오픈 앞에서는 차례를 멈추고 동시 입장 목표도 0으로 둔다. 목표가 남아 있으면 이미 불린 사람이 정각 전에 들어가 먼저 자리를 잡는다(ADR-0707)
      const isHeld = isHeldForExtraOpen(plan, now);
      this.#logHold(eventId, isHeld);
      const ctl: Control = allPaused || isHeld ? { ...read, paused: true } : read;
      const targetOf = (want: number): number => (isHeld ? 0 : want);
      // 결제사 묶음: 회차 ctl > 전체 ctl > cfg, 그리고 낮춘 채널 상한 비율(ADR-0366 결정 4·10). 전진 속도 상한과 동시 입장 상한이 함께 이 값으로 계산된다
      const group = pgGroupOf(ctl, this.#platformPg, plan);
      const pg = group ? pgWithRatio(group, this.#pgRatios) : undefined;
      const { upper, lower } = boundsOf(pg?.tps);
      const raw = ctl.memory ?? {};
      if (!this.inputs || !this.#snapshot) {
        // 자동 제어를 끄거나(입력 리더 없음) 첫 읽기 전이다: 운영자 값이나 지난 자기 목표를 그대로 쓴다. 안전 범위는 언제나 지킨다
        const want = Math.max(lower, Math.min(upper, ctl.target ?? storedTarget(raw) ?? DEFAULT_TARGET));
        return { eventId, plan, ctl, want: targetOf(want), fields: {}, control: NO_CONTROL, ...(pg ? { pg } : {}) };
      }
      // 시작 값은 범위로 깎지 않고 넘긴다: 판단이 깎아야 결제사 상한 감축으로 세어진다. targetNow는 시작 값으로 쓰지 않는다(나눈 값이 자기 목표로 굳는다, ADR-0226 결정 3)
      const memory = memoryFromFields(raw, DEFAULT_TARGET, now);
      const result = decideAimd({ nowMs: now, memory, inputs: this.#snapshot.forEvent(eventId), slotsUsed: this.#last.get(eventId)?.slots, gated: this.#last.get(eventId)?.gated ?? false, paused: ctl.paused, autoStopped, operator: operatorOf(ctl), upper, lower, pgLimited: pg !== undefined });
      for (const d of result.decreases) this.logger?.warn({ eventId, reason: d.reason, journey: d.journey, exposure: d.exposure, from: d.from, to: d.to }, 'admission-ctrl 리더: 동시 입장 목표를 줄였다');
      // 저장된 칸 원문과 견준다: 칸이 없는 새 회차는 처음에 모두 쓰고, 그래야 '시작 때 지금으로 채운 값'이 다음 주기에 그대로 읽힌다
      return { eventId, plan, ctl, want: targetOf(result.target), fields: changedFields(raw, memoryToFields(result.memory)), control: { decreases: result.decreases, suppressed: result.suppressed, ignored: result.ignored, staleKinds: result.staleKinds }, ...(pg ? { pg } : {}) };
    } catch (err) {
      this.#logError(eventId, now, err, 'admission-ctrl 리더: 회차 주기 실패(같은 회차는 10초에 한 번 남긴다)');
      return { failed: eventId };
    }
  }

  /** 멈춤의 시작과 끝을 한 번씩만 남긴다 */
  #logHold(eventId: string, isHeld: boolean): void {
    if (this.#held.has(eventId) === isHeld) return;
    if (isHeld) this.#held.add(eventId);
    else this.#held.delete(eventId);
    this.logger?.info({ event: isHeld ? 'extra_open_hold_started' : 'extra_open_hold_ended', eventId }, isHeld ? '추가 오픈을 앞두고 새 입장을 멈췄다' : '추가 오픈 앞의 입장 멈춤이 끝났다');
  }

  /** 회차끼리 상한을 나눈다: 결제사 묶음(목표·전진 속도) → 플랫폼 합산 상한(ADR-0226 결정 9·10). 준비가 실패한 회차는 저장소에 남은 목표로 계속 사람을 받으므로 마지막 몫을 합산에 넣는다 */
  #allocate(preps: readonly Prep[], failed: readonly string[]): Map<string, Share> {
    const out = new Map<string, Share>();
    const rows: ShareRow[] = preps.map((p) => ({ id: p.eventId, want: p.want, demand: demandOf(p.want, this.#last.get(p.eventId)) }));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const targets = new Map(rows.map((r) => [r.id, r.want]));
    const rates = new Map(preps.map((p) => [p.eventId, RATE_CAP_PER_SEC]));
    const groups = new Map<string, Prep[]>();
    for (const p of preps) if (p.pg) groups.set(p.pg.key, [...(groups.get(p.pg.key) ?? []), p]);
    for (const members of groups.values()) {
      const tps = Math.min(...members.map((m) => m.pg!.tps));
      const group = members.map((m) => byId.get(m.eventId)!);
      for (const [id, v] of shareTargets(group, pgTargetCapOf(tps))) targets.set(id, Math.min(targets.get(id)!, v));
      for (const [id, v] of shareRate(group, pgRateCapOf(tps))) rates.set(id, Math.min(rates.get(id)!, v));
    }
    // 준비가 실패한 회차의 목표는 저장소에 남아 그대로 쓰이므로 상한에서 먼저 뺀다. 마지막 몫을 모르면(새 리더의 첫 주기) 똑같이 나눈 값으로 본다
    const equal = Math.floor(AGGREGATE_TARGET_CAP / Math.max(1, rows.length + failed.length));
    const held = failed.reduce((sum, id) => sum + (this.#lastTargets.get(id) ?? equal), 0);
    const aggregate = shareTargets(
      rows.map((r) => ({ id: r.id, want: targets.get(r.id)!, demand: Math.min(r.demand, targets.get(r.id)!) })),
      Math.max(0, AGGREGATE_TARGET_CAP - held),
    );
    for (const r of rows) out.set(r.id, { target: aggregate.get(r.id)!, rate: rates.get(r.id)! });
    return out;
  }

  /** 나눈 몫으로 전진하고, 이어서 구간 닫기 → RB-05 → 도착 시각 칸 → 게시 → 시드 공개를 본다. FENCED를 받으면 거기서 멈춘다 */
  async #advance(p: Prep, gen: number, now: number, shares: ReadonlyMap<string, Share>): Promise<void> {
    const { eventId, plan } = p;
    try {
      const keepUntilMs = keepUntilOf(plan);
      const closeAtMs = closeAtOf(plan);
      const share = shares.get(eventId)!;
      const r = await this.store.tick(this.#takeTickInput(p, gen, share));
      if (r.kind === 'FENCED') return this.#fence(gen, eventId);
      // 저장소에 적용된 뒤에만 남긴다(FENCED면 옛 리더의 판단이라 버린다, ADR-0572)
      for (const decrease of p.control.decreases) this.autoActions?.offer({ eventId, generation: gen, atMs: now, decrease });
      this.#remember(eventId, share.target, r, now);
      // 모르는 판매 상태는 전진 0이 된다. 조용히 멈추지 않게 남긴다
      if (!KNOWN_SALE_STATES.has(r.saleState)) this.#logError(`${eventId}:state`, now, undefined, `모르는 판매 상태(${r.saleState})라 전진하지 않는다`);
      this.metrics?.event(eventId, r);
      this.metrics?.control(eventId, { ...p.control, target: share.target, ...(p.ctl.pauseOverdueMs !== undefined ? { pauseOverdueMs: p.ctl.pauseOverdueMs } : {}) });
      // 오픈이 지났는데 로비 표시가 없거나, 구간 끝이 지났는데 묶음 표시가 없으면 닫는다
      const closeLobby = plan.lobbyShuffle && r.lobbyMarked === 0;
      const closeBatch = plan.openBatch && r.batchMarked === 0 && now >= closeAtMs;
      if (closeLobby || closeBatch) {
        const closed = await this.#closeSections(eventId, plan, gen, now, { lobby: closeLobby, batch: closeBatch });
        if (!closed) return;
      }
      // 장애 전환 뒤 새 진입이 오지 않으면(조용한 회차) RB-05가 돌지 않아, 잃은 번호를 든 대기자는 카운터가 그 번호에 닿지 못해 차례가 오지 않는다.
      // 그래서 리더가 회차마다 1초에 한 번 RB-05를 부른다(세대 키가 같으면 Lua가 바로 끝난다, 명세 rb05의 공정성, ADR-0184)
      if (now - (this.#rb05At.get(eventId) ?? Number.NEGATIVE_INFINITY) >= RB05_CHECK_MS) await this.#rb05(eventId, plan, keepUntilMs, closeAtMs, now);
      // 진입 Degraded의 도착 시각 칸을 닫는다(칸 끝 + 20초 [가정], 쓰지 않은 번호를 빠진 번호로 돌린다, ADR-0223 결정 7). 칸이 없으면 Lua가 바로 끝난다
      const arrival = await this.store.closeArrivalSlots({ eventId, gen, keepUntilMs });
      if (arrival.kind === 'FENCED') return this.#fence(gen, eventId);
      if (arrival.kind === 'OK') this.metrics?.arrival(arrival.slots, arrival.returned);
      // 묶음이 닫혔고 게시 전이거나 다시 쓰기 표시가 있으면 게시를 부른다(비콘이 아직이면 다음 주기에 다시). 큰 묶음의 게시는 몇 초 걸리므로
      // 뒤에서 돌려 다른 회차의 전진을 막지 않는다. 게시는 세대를 확인하지 않으므로 지금도 같은 세대의 리더일 때만 시작한다
      if (plan.openBatch && r.batchMarked === 1 && (r.batchPublished === 0 || r.repair === 1)) this.#startPublish(eventId, 1, gen, plan);
      // 로비 결과도 같은 조건으로 게시한다(HOT-040, ADR-0231 결정 9). 구간마다 따로 돌아 로비 셔플이 묶음 게시를 막지 않는다
      if (plan.lobbyShuffle && r.lobbyMarked === 1 && (r.lobbyPublished === 0 || r.lobbyRepair === 1)) this.#startPublish(eventId, 'lobby', gen, plan);
      // 오픈 60분이 지나면 게시한 구간의 시드를 공개한다(POL-005, ADR-0232 결정 7). 게시 여부는 공개하는 쪽이 본다
      if (now >= plan.opensAtMs + SEED_REVEAL_AFTER_MS) this.#startReveal(eventId, plan, gen, keepUntilMs, now);
    } catch (err) {
      this.#logError(eventId, now, err, 'admission-ctrl 리더: 회차 주기 실패(같은 회차는 10초에 한 번 남긴다)');
    }
  }

  /** 이번 주기의 전진 입력을 만든다. 일시정지가 아니면 쌓아 둔 전진 몫을 쓴다 */
  #takeTickInput(p: Prep, gen: number, share: Share): TickInput {
    const { eventId, plan } = p;
    const closeAtMs = closeAtOf(plan);
    return {
      eventId,
      gen,
      target: share.target,
      ratioFloor: RATIO_FLOOR,
      saleStateFallback: this.#saleStates.get(eventId) ?? INITIAL_SALE_STATE,
      windowMs: ARRIVAL_WINDOW_MS,
      maxAdvance: p.ctl.paused ? 0 : this.#advanceAllowance(eventId, share.rate),
      keepUntilMs: keepUntilOf(plan),
      saleEndMs: saleEndOf(plan),
      lobbyShuffle: plan.lobbyShuffle,
      openBatch: plan.openBatch,
      closeAtMs,
      ...(plan.batchRound !== undefined ? { batchResultDelayMs: Math.max(0, drandRoundTimeMs(plan.batchRound) + SHUFFLE_PUBLISH_MS - closeAtMs) } : {}),
      ...(plan.lobbyRound !== undefined ? { lobbyResultAtMs: drandRoundTimeMs(plan.lobbyRound) + SHUFFLE_PUBLISH_MS } : {}),
      fields: p.fields,
    };
  }

  /** 저장소에 적용된 이번 주기의 값을 다음 주기의 판단에 쓰게 남긴다 */
  #remember(eventId: string, target: number, r: AppliedTick, now: number): void {
    this.#last.set(eventId, { waiting: r.waiting, slots: r.slots, soon: r.soon, inFlight: r.inFlight, ratio: r.ratio, saleState: r.saleState, gated: r.gated === 1 });
    // 실제 최근 10초 serving 증가 속도를 위해 이번 주기 표본을 남긴다(IR-07)
    const samples = (this.#servingSamples.get(eventId) ?? []).filter((s) => s.atMs >= now - SERVING_RATE_WINDOW_MS);
    samples.push({ atMs: now, serving: r.serving });
    this.#servingSamples.set(eventId, samples);
    this.#lastTargets.set(eventId, target);
    this.#saleStates.set(eventId, r.saleState);
  }

  /** 닫을 때가 된 구간을 닫고, 닫았으면 그 구간의 게시를 부른다. FENCED면 이 세대의 쓰기를 멈추고 false */
  async #closeSections(eventId: string, plan: EventPlan, gen: number, now: number, due: { lobby: boolean; batch: boolean }): Promise<boolean> {
    const keepUntilMs = keepUntilOf(plan);
    const closeAtMs = closeAtOf(plan);
    const c = await this.store.close({ eventId, gen, keepUntilMs, opensAtMs: plan.opensAtMs, closeAtMs, lobbyShuffle: plan.lobbyShuffle, openBatch: plan.openBatch });
    if (c === 'FENCED') {
      this.#fence(gen, eventId);
      return false;
    }
    // 장애 전환 뒤 RB-05 전이다: 진입 파드가 오지 않아도 리더가 RB-05를 돌고 다음 주기에 닫는다(ADR-0182 결정 6)
    if (c === 'RB05') await this.#rb05(eventId, plan, keepUntilMs, closeAtMs, now);
    // 루트를 라운드 전에 공시해야 하므로 다음 주기를 기다리지 않고 이번에 닫은 구간의 게시를 부른다(ADR-0459 결정 4). NONE은 표시가 이미 있던 것이다
    if (c === 'OK' || c === 'NONE') {
      if (due.lobby) this.#startPublish(eventId, 'lobby', gen, plan);
      if (due.batch) this.#startPublish(eventId, 1, gen, plan);
    }
    return true;
  }

  /** 초당 몫을 이번 주기의 전진 폭으로 바꾼다. 소수 몫은 쌓아 다음 주기에 쓴다(합이 초당 상한을 넘지 않게) */
  #advanceAllowance(eventId: string, rate: number): number {
    const credit = (this.#rateCredit.get(eventId) ?? 0) + (rate * TICK_MS) / 1000;
    const whole = Math.floor(credit + 1e-9);
    this.#rateCredit.set(eventId, credit - whole);
    return Math.min(MAX_ADVANCE_PER_TICK, whole);
  }

  /** 뒤에서 입력을 읽는다(200ms 주기를 막지 않는다, ADR-0226 결정 4). 읽기가 실패하면 마지막 값을 그대로 쓴다 */
  #refreshInputs(): void {
    if (!this.inputs || this.#inputsReading) return;
    const mono = this.clock.monotonicMs();
    if (mono - this.#inputsAt < INPUT_POLL_MS) return;
    this.#inputsAt = mono;
    this.#inputsReading = true;
    const epoch = this.#inputsEpoch;
    this.inputs
      .read()
      .then((s) => {
        if (epoch === this.#inputsEpoch) this.#snapshot = s;
        // 비율은 세대와 무관한 클러스터 값이라 세대가 바뀌어도 둔다. 조회 실패는 마지막 값(낮춘 쪽으로 안전하게, ADR-0366 결정 10)
        if (s.pgLimitRatios !== undefined && s.pgLimitRatios !== 'failed') this.#pgRatios = s.pgLimitRatios;
      })
      .catch((err: unknown) => this.#logError('*inputs', this.clock.now(), err, '제어 입력 읽기 실패(마지막 값으로 판단한다)'))
      .finally(() => {
        this.#inputsReading = false;
      });
  }

  /**
   * 회차와 무관한 리더 상태(q:{admission}:ctl)를 1초에 한 번 읽는다: 명령 11(자동화 정지)과 전체 범위 판매 일시정지(allPaused, ADR-0365 결정 6, 정할 것 1).
   * 읽지 못하면 정지일 수 있으므로 모르는 동안 자동 판단을 멈추고(지금 목표를 지킨다) 전진도 멈춘다. 자동 제어를 끈 파드(입력 없음)의 autoStopped는 늘 거짓이다
   */
  async #platformState(now: number): Promise<{ autoStopped: boolean; allPaused: boolean }> {
    const mono = this.clock.monotonicMs();
    if (mono - this.#autoStopAt >= AUTO_STOP_CACHE_MS) {
      this.#autoStopAt = mono;
      try {
        const p = await this.store.platformControl();
        this.#autoStopped = p.autoStopped;
        this.#allPaused = p.allPaused === true;
        this.#platformPg = p.pgKey && p.pgTps ? { pgKey: p.pgKey, pgTps: p.pgTps } : undefined;
      } catch (err) {
        this.#autoStopped = true;
        this.#allPaused = true;
        this.#logError('*autostop', now, err, '자동화 정지·전체 판매 일시정지 상태를 읽지 못해 자동 판단과 전진을 멈춘다');
      }
    }
    return { autoStopped: this.inputs ? this.#autoStopped : false, allPaused: this.#allPaused };
  }

  /** 지금 이 파드가 쓰기를 멈춘 세대인가(FENCED를 본 세대, 제어 받는 쪽이 본다) */
  isFenced(gen: number): boolean {
    return this.#fencedGen === gen;
  }

  /** 제어 쓰기가 FENCED를 받았다: 루프와 같이 이 세대의 쓰기를 멈춘다(대기 파드로 돌아간다, ADR-0365 결정 5) */
  markFenced(gen: number, scope: string): void {
    this.#fence(gen, scope);
  }

  /** 오픈 간격 규칙의 뒤쪽 그물: 진행 중인 회차끼리 가까우면 지표와 로그만 남긴다(ADR-0226 결정 11, POL-030). 막지 않는다 */
  #checkOpenGaps(opens: readonly number[], now: number): void {
    const mono = this.clock.monotonicMs();
    if (mono - this.#openGapAt < OPEN_GAP_CHECK_MS) return;
    this.#openGapAt = mono;
    const n = openGapViolationsOf(opens, OPEN_GAP_MS);
    this.metrics?.openGaps(n);
    // 위반 쌍의 수가 바뀔 때만 남긴다(판매 종료까지 10초마다 같은 줄이 쌓이지 않게. 지금 값은 지표로 본다)
    if (n > 0 && n !== this.#openGapLast) this.#logError(`*gaps${n}`, now, undefined, `진행 중인 회차끼리 오픈 간격이 5분보다 가깝다(${n}쌍, 등록·판매 승인 검사를 빠져나간 일정을 확인한다, POL-030)`);
    this.#openGapLast = n;
  }

  async #rb05(eventId: string, plan: EventPlan, keepUntilMs: number, closeAtMs: number, now: number): Promise<void> {
    this.#rb05At.set(eventId, now);
    const s = await this.store.rb05({ eventId, expireAtMs: keepUntilMs, skippedExpireAtMs: saleEndOf(plan), skipBase: RB05_SKIP_BASE, opensAtMs: plan.opensAtMs, closeAtMs, lobbyShuffle: plan.lobbyShuffle, openBatch: plan.openBatch });
    if (s.kind === 'SKIPPED') this.logger?.warn({ eventId, start: s.start, end: s.end, gen: s.gen }, 'RB-05(리더): 장애 전환 뒤 번호 구간을 건너뛰었다');
    // 건너뛰기를 붙은 복제본이 받은 것을 확인해야 진입이 다시 열린다(ADR-0186). 1초마다 다시 오므로 조용한 회차도 확인 전에 머물지 않는다
    if ((s.kind === 'SKIPPED' || s.kind === 'PENDING') && !this.#confirming.has(eventId)) {
      const p = this.store
        .confirmRb05({ eventId })
        .then((c) => {
          if (c === 'WAITING') this.#logError(`${eventId}:rb05-wait`, this.clock.now(), undefined, 'RB-05 복제 확인 대기: 붙은 복제본이 건너뛰기를 받지 못해 그 회차의 진입이 멈춰 있다(그 샤드 복제본의 연결·지연 확인, docs/infra.md RB-05)');
        })
        .catch((err: unknown) => this.#logError(`${eventId}:rb05-error`, this.clock.now(), err, 'RB-05 복제 확인 실패(다음 1초에 다시)'))
        .finally(() => this.#confirming.delete(eventId));
      this.#confirming.set(eventId, p);
    }
  }

  #startPublish(eventId: string, group: 'lobby' | number, gen: number, plan: EventPlan): void {
    const key = `${eventId}:${group}`;
    if (this.#stopped.has(key) || this.#publishing.has(key)) return;
    if (this.elector.generation() !== gen || this.#fencedGen === gen) return;
    // 오류 뒤에는 잠깐 쉰다(객체 저장소가 멈췄을 때 사람별 결과를 200ms마다 다시 쓰지 않게, ADR-0232 결정 12)
    if ((this.#publishRetryAt.get(key) ?? Number.NEGATIVE_INFINITY) > this.clock.now()) return;
    this.#publishing.set(key, this.#publish(eventId, group, fixAtOf(plan, group)).finally(() => this.#publishing.delete(key)));
  }

  /** 시드 공개는 큰 값을 다루지 않지만 KMS를 부를 수 있어 뒤에서 돌린다. 공개가 실패해도 다음 때 다시 한다 */
  #startReveal(eventId: string, plan: EventPlan, gen: number, keepUntilMs: number, now: number): void {
    if (!this.revealer || this.elector.generation() !== gen || this.#fencedGen === gen) return;
    if (now - (this.#revealAt.get(eventId) ?? Number.NEGATIVE_INFINITY) < SEED_REVEAL_CHECK_MS) return;
    this.#revealAt.set(eventId, now);
    const groups: ('lobby' | number)[] = [...(plan.lobbyShuffle ? ['lobby' as const] : []), ...(plan.openBatch ? [1] : [])];
    for (const group of groups) {
      const key = `${eventId}:${group}`;
      if (this.#revealing.has(key)) continue;
      this.#revealing.add(key);
      void this.revealer
        .run({ eventId, group, opensAtMs: plan.opensAtMs, expireAtMs: keepUntilMs })
        .then((r) => this.metrics?.seedReveal(r.status))
        .catch((err: unknown) => {
          this.metrics?.seedReveal('ERROR');
          this.#logError(`${eventId}:reveal`, this.clock.now(), err, '셔플 시드 공개 실패(다음 주기에 다시, POL-005)');
        })
        .finally(() => this.#revealing.delete(key));
    }
  }

  /** fixAtMs: 이 구간의 목록을 고정한 시각(로비는 오픈, 묶음은 구간 끝) */
  async #publish(eventId: string, group: 'lobby' | number, fixAtMs: number): Promise<void> {
    try {
      const r = await this.publish.run({ eventId, group });
      // 멈춘 구간은 매 주기 다시 부르지 않는다(RB-35로 풀리는 것만 드물게 본다)
      if (r.status === 'BEACON_STOPPED') this.#publishRetryAt.set(`${eventId}:${group}`, this.clock.now() + STOPPED_RECHECK_MS);
      else this.#publishRetryAt.delete(`${eventId}:${group}`);
      this.metrics?.publish(r.status);
      // 비콘 대기 상한을 넘겨 멈췄다: SEV1(RB-35). 지표는 멈춤을 처음 쓴 호출에서 한 번만 낸다(ADR-0231 결정 12)
      if (r.status === 'BEACON_STOPPED' && r.first) {
        this.metrics?.beaconStopped(r.reason ?? 'beacon');
        this.logger?.error({ eventId, group, reason: r.reason }, '셔플 게시를 멈췄다(사유는 reason, RB-35)');
      }
      // 복제본이 계속 없으면 serving이 묶음 첫 번호 - 1에 머문다. 조용히 멈추지 않게 남긴다
      if (r.status === 'WAITING_REPLICA') this.#logError(`${eventId}:replica`, this.clock.now(), undefined, '묶음 게시 전 복제 확인이 안 돼 게시를 미뤘다(복제본 수 확인)');
    } catch (err) {
      if (err instanceof BatchMembersChanged) {
        // 그 구간만 멈춘다(다른 구간의 게시는 계속 돈다, ADR-0232 결정 5)
        this.#stopped.add(`${eventId}:${group}`);
        this.logger?.error({ err, eventId, group }, '묶음 참가자가 게시 뒤 바뀌어 그 구간의 게시를 멈췄다(결과 파일로 되살린다)');
        return;
      }
      this.metrics?.publish('ERROR');
      const now = this.clock.now();
      const undisclosed = err instanceof RootNotDisclosedError;
      const retryMs = undisclosed && now < fixAtMs + ROOT_RETRY_WINDOW_MS ? ROOT_RETRY_MS : PUBLISH_RETRY_MS;
      this.#publishRetryAt.set(`${eventId}:${group}`, now + retryMs);
      // 감싼 오류는 원래 까닭을 남긴다(로그는 cause를 적지 않는다)
      this.#logError(`${eventId}:publish`, now, undisclosed ? err.cause : err, `admission-ctrl 리더: 묶음 게시 실패(${undisclosed ? '루트 공시 전, ' : ''}${retryMs / 1000}초 뒤에 다시)`);
    }
  }

  /** 같은 열쇠의 같은 실패는 10초에 한 번 남긴다(200ms 주기마다 같은 줄이 쌓이지 않게) */
  #logError(key: string, now: number, err: unknown, msg: string): void {
    const at = this.#loggedAt.get(key);
    if (at !== undefined && now - at < ERROR_LOG_EVERY_MS) return;
    this.#loggedAt.set(key, now);
    if (err === undefined) this.logger?.warn({ key }, msg);
    else this.logger?.error({ err, key }, msg);
  }

  /** 목록에서 빠진(판매 종료 + 1일이 지난) 회차의 메모리 상태와 회차 이름표 지표를 지운다 */
  #forgetEnded(ids: readonly string[]): void {
    const live = new Set(ids);
    for (const e of [...this.#plans.keys()]) {
      if (live.has(e)) continue;
      this.#plans.delete(e);
      for (const k of [...this.#stopped]) if (k.startsWith(`${e}:`)) this.#stopped.delete(k);
      this.#saleStates.delete(e);
      this.#held.delete(e);
      this.#rb05At.delete(e);
      this.#last.delete(e);
      this.#lastTargets.delete(e);
      this.#shadowTargets.delete(e);
      this.#rateCredit.delete(e);
      this.#revealAt.delete(e);
      for (const k of [...this.#publishRetryAt.keys()]) if (k.startsWith(`${e}:`)) this.#publishRetryAt.delete(k);
      // 다시 오면 세대부터 다시 올린다
      this.#bumped.events.delete(e);
      this.metrics?.forget(e);
    }
    // 일정을 읽지 못해 계획이 없던 회차의 기록도 지운다('*'로 시작하면 회차가 아니라 주기 전체의 기록이다)
    for (const k of [...this.#loggedAt.keys()]) {
      const e = k.split(':')[0]!;
      if (!k.startsWith('*') && !live.has(e)) this.#loggedAt.delete(k);
    }
  }

  #fence(gen: number, eventId: string): void {
    if (this.#fencedGen !== gen) {
      this.logger?.warn({ gen, eventId }, 'admission-ctrl 리더: 더 새 세대가 있어(FENCED) 이 세대의 쓰기를 멈춘다');
      this.publish.forget?.();
    }
    this.#fencedGen = gen;
    this.metrics?.fenced();
  }

  async #activeEvents(now: number): Promise<string[]> {
    const mono = this.clock.monotonicMs();
    if (this.#events && mono - this.#events.at < CACHE_MS) return this.#events.ids;
    const ids = await this.store.activeEvents(now);
    this.#events = { at: mono, ids };
    return ids;
  }

  async #plan(eventId: string): Promise<EventPlan | null> {
    const mono = this.clock.monotonicMs();
    const hit = this.#plans.get(eventId);
    if (hit && mono - hit.at < CACHE_MS) return hit.plan;
    const plan = await this.store.schedule(eventId);
    this.#plans.set(eventId, { at: mono, plan });
    return plan;
  }
}
