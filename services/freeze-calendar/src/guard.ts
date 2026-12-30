// 변경 동결 자동 중단(freeze-guard, F-02-3, docs/devops.md §8.1·§8.2, D-T3).
// 대형·중형은 T-45분, 소형은 T-15분에 아직 도는 롤아웃을 중단한다. 권한은 롤아웃 읽기와 중단뿐이다(구간 5에서 RBAC).
import { activeWindowsAt, type FreezeCalendar, type FreezeWindow } from './calendar.js';
import { guardMetrics, type FreezeMetrics } from './metrics.js';

export const ROLLOUT_PHASES = ['Progressing', 'Paused', 'Healthy', 'Degraded', 'Aborted'] as const;
export type RolloutPhase = (typeof ROLLOUT_PHASES)[number];

export interface RolloutView {
  readonly name: string;
  readonly namespace: string;
  /** 핫패스 판정에 쓰는 배포 단위 이름(예: queue-svc) */
  readonly workload: string;
  readonly phase: RolloutPhase;
}

/** 소형 창에서 막는 핫패스 배포 단위(docs/devops.md §8.1의 목록을 배포 단위 이름으로 옮긴 것) */
export const HOTPATH_WORKLOADS = new Set([
  'gw-queue',
  'gw-fan',
  'queue-svc',
  'admission-ctrl',
  'purchase-svc',
  'payment-svc',
  'realtime-gw',
  'identity-svc',
  'web',
  'queue-room',
]);

/** 중단할 수 있는 상태(진행 중). 이미 끝난 롤아웃은 건드리지 않는다 */
const ABORTABLE = new Set<RolloutPhase>(['Progressing', 'Paused']);

/** 자동 중단 구간(`abortAt ≤ now < endsAt`). 창 시작이 아니라 자동 중단 시각부터다 */
const inAbortWindow = (w: FreezeWindow, nowMs: number): boolean => Date.parse(w.abortAt) <= nowMs && nowMs < Date.parse(w.endsAt);

/** 로그에 싣는 창 정보(개인정보 없음: 공연 ID·범위·자동 중단·끝 시각만) */
const windowRef = (w: FreezeWindow) => ({ eventId: w.eventId, scope: w.scope, abortAt: w.abortAt, endsAt: w.endsAt });

/**
 * 지금 중단할 롤아웃. `abortAt ≤ now < endsAt`인 창의 범위 안에서만 고른다.
 * 대형·중형(`scope=all`)은 모든 롤아웃, 소형(`scope=hotpath`)은 핫패스 배포 단위만.
 */
export function guardPlan(calendar: FreezeCalendar, rollouts: readonly RolloutView[], nowMs: number): RolloutView[] {
  const windows = calendar.windows.filter((w) => inAbortWindow(w, nowMs));
  return inScope(rollouts, windows);
}

/** 그 창들이 막는 범위 안에서 진행 중인 롤아웃(같은 롤아웃은 한 번) */
function inScope(rollouts: readonly RolloutView[], windows: readonly FreezeWindow[]): RolloutView[] {
  const all = windows.some((w) => w.scope === 'all');
  const hotpath = windows.some((w) => w.scope === 'hotpath');
  const seen = new Set<string>();
  const out: RolloutView[] = [];
  for (const r of rollouts) {
    if (!ABORTABLE.has(r.phase)) continue;
    if (!all && !(hotpath && HOTPATH_WORKLOADS.has(r.workload))) continue;
    const key = `${r.namespace}/${r.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

export interface FreezeCalendarSource {
  read(): Promise<FreezeCalendar>;
}

export interface RolloutSource {
  list(): Promise<readonly RolloutView[]>;
}

export interface RolloutAborter {
  abort(rollout: RolloutView): Promise<void>;
}

export interface GuardDeps {
  readonly calendar: FreezeCalendarSource;
  readonly rollouts: RolloutSource;
  readonly aborter: RolloutAborter;
  /** T-30분 점검이 읽는 '진행 중 배포' 수를 낸다. 없으면 내지 않는다 */
  readonly metrics?: FreezeMetrics;
  readonly now: () => number;
  readonly log?: (line: Record<string, unknown>) => void;
}

/**
 * 가드 한 번의 결과. no-window는 중단 구간 밖, idle은 구간 안이지만 중단할 롤아웃이 없음,
 * failed는 달력·목록·중단 가운데 하나가 실패함이다(aborted에는 성공한 이름만 남는다).
 */
export interface GuardRun {
  readonly result: 'no-window' | 'aborted' | 'idle' | 'failed';
  readonly aborted: readonly string[];
  readonly errors?: readonly string[];
}

/**
 * 가드 한 번 실행(1분 주기 CronJob이 부른다, devops §8.2).
 * 동결 창 밖이면 롤아웃 목록을 부르지 않는다. 창은 열렸지만 자동 중단 시각 전이면 세기만 한다.
 * 목록·중단 실패는 실패로 남기고 다른 롤아웃을 대신 건드리지 않는다. 지표를 내지 못해도 중단 결과는 그대로다(점검은 오래된 값을 쓰지 않는다).
 */
export async function runGuardOnce(deps: GuardDeps): Promise<GuardRun> {
  const log = deps.log ?? (() => {});
  const nowMs = deps.now();
  let calendar: FreezeCalendar;
  try {
    calendar = await deps.calendar.read();
  } catch (err) {
    log({ kind: 'deploy', event: 'freeze_guard_failed', reason: 'calendar-unreadable', message: err instanceof Error ? err.message : String(err) });
    return { result: 'failed', aborted: [], errors: ['calendar-unreadable'] };
  }
  const frozen = activeWindowsAt(calendar, nowMs);
  const windows = frozen.filter((w) => inAbortWindow(w, nowMs));
  const skipOutside = (): GuardRun => {
    // 창 밖에서도 1분 주기 실행이 조용히 끝나지 않게 이유를 남긴다(계획 §8 로그 목록, IR-11)
    log({ kind: 'deploy', event: 'freeze_guard_skipped', reason: 'outside-abort-window', windows: 0 });
    return { result: 'no-window', aborted: [] };
  };
  if (frozen.length === 0) return skipOutside();

  let rollouts: readonly RolloutView[];
  try {
    rollouts = await deps.rollouts.list();
  } catch (err) {
    log({ kind: 'deploy', event: 'freeze_guard_failed', reason: 'rollouts-unavailable', message: err instanceof Error ? err.message : String(err) });
    return { result: 'failed', aborted: [], errors: ['rollouts-unavailable'] };
  }
  const report = async (abortedCount: number): Promise<void> => {
    const inProgress = inScope(rollouts, frozen).length - abortedCount;
    try {
      await deps.metrics?.push(guardMetrics(inProgress, nowMs));
    } catch (err) {
      log({ kind: 'deploy', event: 'freeze_metrics_push_failed', message: err instanceof Error ? err.message : String(err) });
    }
  };
  if (windows.length === 0) {
    await report(0);
    return skipOutside();
  }
  const plan = guardPlan(calendar, rollouts, nowMs);
  if (plan.length === 0) {
    // 창은 열렸지만 이미 끝난 롤아웃뿐이다. 중단 0건을 창 정보와 함께 남긴다(IR-11)
    log({
      kind: 'deploy',
      event: 'freeze_guard_skipped',
      reason: 'no-abortable-rollout',
      windows: windows.map(windowRef),
      rollouts: rollouts.length,
    });
    await report(0);
    return { result: 'idle', aborted: [] };
  }

  const aborted: string[] = [];
  const errors: string[] = [];
  for (const r of plan) {
    try {
      await deps.aborter.abort(r);
      aborted.push(r.name);
      log({ kind: 'deploy', event: 'freeze_rollout_aborted', namespace: r.namespace, rollout: r.name, workload: r.workload });
    } catch (err) {
      errors.push(`${r.namespace}/${r.name}`);
      log({
        kind: 'deploy',
        event: 'freeze_guard_abort_failed',
        namespace: r.namespace,
        rollout: r.name,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  await report(aborted.length);
  return errors.length > 0 ? { result: 'failed', aborted, errors } : { result: 'aborted', aborted };
}
