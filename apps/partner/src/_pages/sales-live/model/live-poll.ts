// SCR-026 1분 주기 조회 운전자(d5 §6.9, docs/frontend.md §4.4.3, ADR-0091).
// 화면이 보일 때만 60초 [가정]마다 묻고, 탭을 숨기거나 화면을 떠나면 멈춘다. 다시 보이면 바로 한 번 묻는다.
// 조회가 실패해도 마지막 값을 그대로 두고, 두 번 잇달아 실패하거나 asOf가 3분 [가정]보다 오래되면 '갱신 늦음'이다.
// React를 모르는 순수 함수라 가짜 타이머로 시작·정지·연타 방지를 시험한다.
import type { PartnerLiveSnapshot } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';

/** 주기 조회 간격 [가정] */
export const LIVE_POLL_INTERVAL_MS = 60_000;
/** 이만큼 오래된 값이면 '갱신 늦음' [가정] */
export const LIVE_STALE_AFTER_MS = 3 * 60_000;
/** 이만큼 잇달아 실패하면 '갱신 늦음' [가정] */
export const LIVE_STALE_FAILURES = 2;

export interface LivePollError {
  status?: number;
  retryAfterSeconds?: number;
  /** 화면에 보일 한 줄(서버 원문을 그대로 쓰지 않는다, shared/api/problem.ts) */
  message: string;
}

export interface LivePollState {
  /** 마지막 성공 값. 조회가 실패해도 지우지 않는다 */
  snapshot: PartnerLiveSnapshot | null;
  error: LivePollError | null;
  failures: number;
  /** 첫 집계 전이면 참 */
  loading: boolean;
  /** 조회가 진행 중(수동 새로고침 잠금) */
  fetching: boolean;
  /** 탭이 숨겨져 주기 조회를 멈췄다 */
  paused: boolean;
}

export interface LivePollerTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LivePollerOptions {
  fetchSnapshot(signal: AbortSignal): Promise<PartnerLiveSnapshot>;
  onChange(state: LivePollState): void;
  intervalMs?: number;
  timers?: LivePollerTimers;
}

export interface LivePoller {
  start(): void;
  /** 수동 새로고침. 조회 중이면 무시한다(연타 방지) */
  refresh(): void;
  stop(): void;
  setVisible(visible: boolean): void;
  getState(): LivePollState;
}

const INITIAL: LivePollState = { snapshot: null, error: null, failures: 0, loading: true, fetching: false, paused: false };

const GLOBAL_TIMERS: LivePollerTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function errorOf(e: unknown): LivePollError {
  const raw = e as { status?: unknown; retryAfterSeconds?: unknown } | null;
  const status = raw && typeof raw.status === 'number' ? raw.status : undefined;
  const retryAfterSeconds = raw && typeof raw.retryAfterSeconds === 'number' ? raw.retryAfterSeconds : undefined;
  return {
    ...(status !== undefined ? { status } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    message: problemMessage(e, '실시간 집계를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.'),
  };
}

/**
 * 주기 조회 운전자. start()는 곧바로 한 번 묻고, 성공·실패와 관계없이 다음 조회를 예약한다.
 * setVisible(false)는 예약을 지우고(진행 중 요청은 그대로 둔다), setVisible(true)는 바로 한 번 묻는다.
 */
export function createLivePoller(opts: LivePollerOptions): LivePoller {
  const timers = opts.timers ?? GLOBAL_TIMERS;
  const intervalMs = opts.intervalMs ?? LIVE_POLL_INTERVAL_MS;
  let state: LivePollState = { ...INITIAL };
  let visible = true;
  let started = false;
  let stopped = false;
  let timer: unknown;
  let inFlight: AbortController | null = null;

  const emit = () => opts.onChange(state);

  function clearTimer(): void {
    if (timer === undefined) return;
    timers.clearTimeout(timer);
    timer = undefined;
  }

  function schedule(): void {
    clearTimer();
    if (stopped || !started || !visible) return;
    timer = timers.setTimeout(() => {
      timer = undefined;
      void run();
    }, intervalMs);
  }

  async function run(): Promise<void> {
    if (stopped || !visible || inFlight) return;
    clearTimer();
    const controller = new AbortController();
    inFlight = controller;
    state = { ...state, fetching: true };
    emit();
    try {
      const snapshot = await opts.fetchSnapshot(controller.signal);
      if (stopped || controller.signal.aborted) return;
      state = { ...state, snapshot, error: null, failures: 0, loading: false, fetching: false };
      emit();
    } catch (e) {
      if (stopped || controller.signal.aborted) return;
      state = { ...state, error: errorOf(e), failures: state.failures + 1, loading: false, fetching: false };
      emit();
    } finally {
      if (inFlight === controller) inFlight = null;
      schedule();
    }
  }

  return {
    start() {
      if (started) return;
      started = true;
      stopped = false;
      void run();
    },
    refresh() {
      if (stopped) return;
      void run();
    },
    stop() {
      stopped = true;
      started = false;
      clearTimer();
      inFlight?.abort();
    },
    setVisible(next) {
      if (stopped || visible === next) return;
      visible = next;
      state = { ...state, paused: !visible };
      emit();
      if (!visible) clearTimer();
      else void run();
    },
    getState() {
      return state;
    },
  };
}

/** 마지막 값이 3분 넘게 오래됐거나 두 번 잇달아 실패했으면 '갱신 늦음'이다 */
export function freshnessOf(
  snapshot: Pick<PartnerLiveSnapshot, 'asOf'> | null,
  nowMs: number,
  failures: number,
): { stale: boolean; ageSeconds: number | null } {
  if (snapshot === null) return { stale: failures >= LIVE_STALE_FAILURES, ageSeconds: null };
  const at = Date.parse(snapshot.asOf);
  const ageSeconds = Number.isFinite(at) ? Math.max(0, Math.floor((nowMs - at) / 1000)) : null;
  const stale = failures >= LIVE_STALE_FAILURES || (ageSeconds !== null && ageSeconds > LIVE_STALE_AFTER_MS / 1000);
  return { stale, ageSeconds };
}
