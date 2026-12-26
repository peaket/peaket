// 실제 연결 화면들이 함께 보는 값(live-runtime이 만들고 훅이 구독한다). 모르는 값은 칸이 없다.
import type { GateFlagView, ScannerShiftResponse, ScannerStaleDevice } from '../../../shared/api/client';
import type { LiveSetupState } from '../../../shared/api/live';
import type { ScannerStaff } from '../../../shared/api/staff';
import type { JudgeOutcome, ScanMode } from '../../../features/ticket-scan';
import type { PackageState, Placement } from '../../../entities/event-package';
import { APP_VERSION } from '../../../shared/lib/app-version';
import type { SessionEnd } from './session-end';
import type { WakeLockStatus } from './wake-lock';

export interface LiveVerdict {
  outcome: JudgeOutcome;
  atMs: number;
  mode: ScanMode | 'OVERRIDE';
}

/** 근무 준비가 막힌 까닭. 이때는 판정을 열지 않는다 */
export interface LiveBlocked {
  setupState: LiveSetupState;
  /** 목록 받기 제한: 이 시각(기기 시각 ms)부터 다시 받을 수 있다 */
  retryAtMs?: number;
  /** 미등록·폐기 기기: 등록된 적이 없는 기기인가 */
  unregistered?: boolean;
}

/** 준비 점검 가운데 책임자가 눈으로 보고 고르는 둘(SCR-052 기기 탭) */
export interface ManualChecks {
  spareDevice: boolean;
  boothLine: boolean;
}
export const NO_CHECKS: ManualChecks = { spareDevice: false, boothLine: false };

export interface LiveView {
  /** idle은 아직 뜨지 않았거나 로그아웃한 뒤, blocked는 로그인했지만 근무를 준비할 수 없는 때다 */
  mode: 'idle' | 'loading' | 'live' | 'blocked';
  /** 스태프 세션을 확인했는가. 그 전에는 보호 화면을 그리지 않는다 */
  authenticated: boolean;
  staff?: ScannerStaff;
  /** 방금 끝난 세션의 까닭(로그인 화면이 보인다) */
  ended?: SessionEnd;
  loggingOut: boolean;
  blocked?: LiveBlocked;
  setupState: LiveSetupState;
  shift?: ScannerShiftResponse;
  state?: PackageState;
  placement?: Placement;
  clockOffsetMs?: number;
  /** 마지막 요청이 서버에 닿았는가 */
  reachable: boolean;
  queue: number;
  uploadFailed: boolean;
  lastUploadAtMs?: number;
  uploadStopped?: 'device-revoked' | 'device-unregistered';
  lastChangesAtMs?: number;
  needsResync: boolean;
  /** 목록·시계 오차·배치가 모두 있어 판정할 수 있는가 */
  ready: boolean;
  verdict?: LiveVerdict;
  /** 이 기기의 최근 판정. 새 것이 앞이고 메모리에만 있다 */
  recent: readonly LiveVerdict[];
  /** 확인 스캔 대기 중인가 */
  verifying: boolean;
  /** 같은 회차 동안 메모리에 남는다. 로그아웃하면 지운다 */
  checks: ManualChecks;
  flags: readonly GateFlagView[];
  /** 현장 책임자에게만 서버가 주는 같은 구역 지연 기기 */
  staleDevices: readonly ScannerStaleDevice[];
  appVersion: string;
  minAppVersion?: string;
  updateRequired: boolean;
  wakeLock: WakeLockStatus;
}

export function idleView(over: Partial<LiveView> = {}): LiveView {
  return {
    mode: 'idle',
    authenticated: false,
    loggingOut: false,
    setupState: '준비 중',
    reachable: true,
    queue: 0,
    uploadFailed: false,
    needsResync: false,
    ready: false,
    recent: [],
    verifying: false,
    checks: NO_CHECKS,
    flags: [],
    staleDevices: [],
    appVersion: APP_VERSION,
    updateRequired: false,
    wakeLock: 'off',
    ...over,
  };
}
