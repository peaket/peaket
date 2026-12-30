// dbt 부르기(docs/features/analytics.md §4.1 'SQL 규칙', docs/security/asvs/analytics.md 1.2.5·15.2.2, F-04-6).
// 셸을 거치지 않고 고정 인자 목록으로 실행한다. 회차·판 ID는 UUID, 단계는 R0~R3, 품질 실패 지표 코드는 소문자·숫자·밑줄만 넣는다.
import { spawn } from 'node:child_process';
import type { CoverageFailure } from './coverage.js';
import { STAGES, type Stage } from './schedule.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE = /^[a-z0-9_]{1,64}$/;
/** 빈 구간 글: 토픽·파티션·위치만(quality_check.sql이 SQL 글자로 넣는다) */
const RANGES = /^[a-z0-9_.\-/~, …]{1,400}$/;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** 마감이 견준 차이(analytics §4.4, ADR-0703). 견주지 못한 칸은 뺀다. 0은 차이가 없다는 뜻이다 */
export interface CloseDiffs {
  seats?: number;
  sales_won?: number;
  funnel_ratio?: number;
  settlement_won?: number;
}

export interface DbtVars {
  event_id: string;
  run_id: string;
  stage: Stage;
  quality_failed?: readonly string[];
  /** 다시 채울 수 없는 빈 구간(ADR-0576). 데이터 품질의 coverage 검사가 FAIL로 적는다 */
  coverage_failed?: CoverageFailure | null;
  /** 실시간 표·정산서와의 차이. 리포트의 데이터 품질 절이 읽는다 */
  reconciliation?: CloseDiffs;
  /** R2 판(온세일 사실을 옮길 판) */
  onsale_run?: string | null;
  /** 앞 현재 판과 그 판에서 옮길 날의 기준(그보다 앞선 날) */
  carry_run?: string | null;
  carry_before?: string | null;
  /** KST 공휴일(dim_date의 영업일·공휴일 칸). 마감 실행기가 달력 파일에서 읽어 넘긴다 */
  holidays?: readonly string[];
}

/** 빈 구간 실패의 지표 코드·수·위치 글을 검사한다 */
function checkCoverage(c: CoverageFailure): void {
  for (const code of c.affects) if (!CODE.test(code)) throw new Error('coverage_failed.affects에는 지표 코드만 넣는다');
  if (!Number.isSafeInteger(c.count) || c.count < 1) throw new Error('coverage_failed.count는 1 이상 정수다');
  if (!RANGES.test(c.ranges)) throw new Error('coverage_failed.ranges에는 토픽·파티션·위치만 넣는다');
}

/** 차이는 유한한 수만 넣는다(정수 칸은 정수) */
function checkDiffs(d: CloseDiffs): void {
  for (const v of [d.seats, d.sales_won, d.settlement_won]) if (v !== undefined && !Number.isSafeInteger(v)) throw new Error('reconciliation의 좌석·금액은 정수다');
  if (d.funnel_ratio !== undefined && !Number.isFinite(d.funnel_ratio)) throw new Error('reconciliation.funnel_ratio는 수다');
}

/** dbt에 넘기기 전에 값을 검사한다(셸 없이 고정 인자로 넘기므로 형식 검사가 곧 안전 경계다) */
export function checkVars(v: DbtVars): DbtVars {
  for (const [name, id] of [['event_id', v.event_id], ['run_id', v.run_id], ['onsale_run', v.onsale_run], ['carry_run', v.carry_run]] as const) {
    if (id !== undefined && id !== null && !UUID.test(id)) throw new Error(`${name}는 소문자 UUID여야 한다`);
  }
  if (!STAGES.includes(v.stage)) throw new Error('stage는 R0~R3이어야 한다');
  for (const c of v.quality_failed ?? []) if (!CODE.test(c)) throw new Error('quality_failed에는 지표 코드만 넣는다');
  if (v.coverage_failed) checkCoverage(v.coverage_failed);
  if (v.reconciliation) checkDiffs(v.reconciliation);
  const carryRun = v.carry_run ?? null;
  const carryBefore = v.carry_before ?? null;
  if (carryBefore !== null && !DATE_KEY.test(carryBefore)) throw new Error('carry_before는 YYYY-MM-DD여야 한다');
  if (carryRun !== null && carryBefore === null) throw new Error('carry_run에는 carry_before가 함께 있어야 한다');
  const holidays = v.holidays ?? [];
  if (holidays.length > 400) throw new Error('holidays는 400개 이하여야 한다');
  for (const h of holidays) if (!DATE_KEY.test(h)) throw new Error('holidays는 YYYY-MM-DD여야 한다');
  return v;
}

/** 사실·차원(지표 폴더 밖) 빌드 */
export const factsArgs = (v: DbtVars): string[] => ['build', '--exclude', 'path:models/metrics', '--profiles-dir', '.', '--vars', JSON.stringify(checkVars(v))];
/** 지표·판정(지표 폴더) 빌드 */
export const metricsArgs = (v: DbtVars): string[] => ['build', '--select', 'path:models/metrics', '--profiles-dir', '.', '--vars', JSON.stringify(checkVars(v))];
/** 현재 판 바꾸기(macros/current_run.sql swap_current_run) */
export function swapArgs(eventId: string, runId: string): string[] {
  if (!UUID.test(eventId) || !UUID.test(runId)) throw new Error('회차·판 ID는 소문자 UUID여야 한다');
  return ['run-operation', 'swap_current_run', '--args', JSON.stringify({ event_id: eventId, run_id: runId }), '--profiles-dir', '.', '--vars', JSON.stringify({ event_id: eventId, run_id: runId })];
}

export interface DbtResult {
  code: number;
  /** 마지막 출력(실패 까닭을 남기려고. 비밀은 dbt가 출력하지 않는다) */
  tail: string;
  timedOut: boolean;
}
export type DbtExec = (args: readonly string[], timeoutMs: number) => Promise<DbtResult>;

/** dbt 실행 파일을 고정 인자로 부른다(shell: false). 시간을 넘기면 끝낸다 */
export function spawnDbt(bin: string, cwd: string, env: NodeJS.ProcessEnv): DbtExec {
  return (args, timeoutMs) =>
    new Promise((resolve) => {
      const child = spawn(bin, [...args], { cwd, env: { ...env, PYTHONUTF8: '1' }, shell: false, windowsHide: true });
      let tail = '';
      const keep = (b: Buffer) => {
        tail = (tail + b.toString('utf8')).slice(-4_000);
      };
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);
      child.on('error', (err) => {
        clearTimeout(timer);
        // 프로세스를 띄우지 못하면(실행 파일 없음 등) 셸과 같은 127로 알린다
        resolve({ code: 127, tail: `${tail}\n${err.message}`.slice(-4_000), timedOut });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, tail, timedOut });
      });
    });
}
