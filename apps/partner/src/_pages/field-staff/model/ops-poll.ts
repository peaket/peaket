// SCR-037 현장 운영 실제 경로의 주기 조회 운전자.
// - 현황(gate-status)은 5초마다: 서버 집계 캐시도 5초(PartnerGate PARTNER_GATE_SUMMARY_TTL_MS)라 더 자주 물어도 새 값이 없다.
// - 이상 표시(flags)는 30초마다: 커서로 이어 보는 목록이라 잦은 교체가 '더 보기'를 방해하고, 처리 결과는 사후 검토 성격이다.
// 화면이 보일 때만 묻고, 실패해도 마지막 값을 지우지 않는다. 두 번 잇달아 실패하거나 15초 넘게 새 값이 없으면 '오래된 값'이다.
// React를 모르는 순수 함수라 가짜 타이머로 시작·정지·연타 방지·실패 유지를 시험한다.

/** 현황(gate-status) 주기. 서버 집계 캐시(5초)와 같은 간격이다 */
export const OPS_STATUS_INTERVAL_MS = 5_000;
/** 이상 표시(flags) 첫 장 주기. '더 보기'로 여러 장을 폈으면 자동 교체를 멈춘다 */
export const OPS_FLAGS_INTERVAL_MS = 30_000;
/** 이만큼 새 값이 없으면 '오래된 값' [가정: 주기 5초의 세 배] */
export const OPS_STALE_MS = 15_000;
/** 이만큼 잇달아 실패하면 '오래된 값' */
export const OPS_STALE_FAILURES = 2;

export interface OpsStatusState<T> {
  /** 마지막 성공 값. 조회가 실패해도 지우지 않는다 */
  data: T | null;
  error: string | null;
  failures: number;
  /** 첫 값을 아직 받지 못했다 */
  loading: boolean;
  /** 조회가 진행 중(수동 새로고침 잠금) */
  fetching: boolean;
  /** 마지막 성공 시각(ms) */
  updatedAt: number | null;
  /** 탭이 숨겨져 주기 조회를 멈췄다 */
  paused: boolean;
  /** 마지막 조회 중 탭이 숨겨져 중단했는가. 이때는 실패로 세지 않는다 */
  interrupted: boolean;
}

export function initialOpsStatusState<T>(): OpsStatusState<T> {
  return { data: null, error: null, failures: 0, loading: true, fetching: false, updatedAt: null, paused: false, interrupted: false };
}

export interface OpsStatusTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface OpsStatusPollerOptions<T> {
  fetchStatus(signal: AbortSignal): Promise<T>;
  onChange(state: OpsStatusState<T>): void;
  /** 오류를 화면 문구 한 줄로 바꾼다(서버 원문을 그대로 쓰지 않는다) */
  errorText(error: unknown): string;
  intervalMs?: number;
  timers?: OpsStatusTimers;
}

export interface OpsStatusPoller<T> {
  start(): void;
  refresh(): void;
  stop(): void;
  setVisible(visible: boolean): void;
  getState(): OpsStatusState<T>;
}

const GLOBAL_TIMERS: OpsStatusTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

/**
 * 현황 주기 조회. start()는 곧바로 한 번 묻고 성공·실패와 관계없이 다음 조회를 예약한다.
 * setVisible(false)는 예약을 지우고 진행 중 요청을 중단한다(숨은 탭의 실패를 실패로 세지 않는다).
 */
export function createOpsStatusPoller<T>(opts: OpsStatusPollerOptions<T>): OpsStatusPoller<T> {
  const timers = opts.timers ?? GLOBAL_TIMERS;
  const intervalMs = opts.intervalMs ?? OPS_STATUS_INTERVAL_MS;
  let state = initialOpsStatusState<T>();
  let visible = true;
  let started = false;
  let stopped = false;
  let timer: unknown;
  let inFlight: AbortController | null = null;

  const emit = () => opts.onChange({ ...state });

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
    state = { ...state, fetching: true, interrupted: false };
    emit();
    try {
      const data = await opts.fetchStatus(controller.signal);
      if (stopped) return;
      if (controller.signal.aborted) {
        state = { ...state, fetching: false, interrupted: true };
        emit();
        return;
      }
      state = { ...state, data, error: null, failures: 0, loading: false, fetching: false, updatedAt: timers.now() };
      emit();
    } catch (e) {
      if (stopped) return;
      if (controller.signal.aborted) {
        state = { ...state, fetching: false, interrupted: true };
        emit();
        return;
      }
      state = { ...state, error: opts.errorText(e), failures: state.failures + 1, loading: false, fetching: false };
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
      if (!started || stopped) return;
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
      if (!visible) {
        clearTimer();
        inFlight?.abort();
      } else {
        void run();
      }
    },
    getState() {
      return { ...state };
    },
  };
}

/** 마지막 값이 오래됐거나 두 번 잇달아 실패했으면 '오래된 값'이다 */
export function opsStatusFreshnessOf(
  state: Pick<OpsStatusState<unknown>, 'updatedAt' | 'failures'>,
  nowMs: number,
  staleMs = OPS_STALE_MS,
): { stale: boolean; ageSeconds: number | null } {
  const ageMs = state.updatedAt === null ? null : Math.max(0, nowMs - state.updatedAt);
  const ageSeconds = ageMs === null ? null : Math.floor(ageMs / 1000);
  const stale = state.failures >= OPS_STALE_FAILURES || (ageMs !== null && ageMs > staleMs);
  return { stale, ageSeconds };
}
