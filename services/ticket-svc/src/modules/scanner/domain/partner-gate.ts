// 파트너 현장 운영 조회(SCR-037, openapi getPartnerEventGateStatus·listPartnerEventFlags)의 값과 오류.
// 계약(docs/api/openapi.yaml GateStatus·GateFlagPage)과 같은 칸만 싣는다. 사람을 가리키는 값(계정·세션 ID·IP·이메일)은 없다.
import type { ScannerPlacementMode } from './scanner-shift.js';
import type { GateFlagView } from './scanner-gate.js';

/** 회차 하나의 집계(파트너 현장 운영 현황의 요약 칸). 개인정보 없음 */
export interface PartnerGateSummary {
  /** 구역별 입장한 티켓 수(IN·PASS, VERIFY 제외). 나갔다 다시 들어온 티켓은 한 번만 센다. 빈 구역은 넣지 않는다 */
  entriesByZone: Record<string, number>;
  /** 구역별 입장할 수 있는 티켓 수(ISSUED·ACTIVE·TRANSFER_PENDING·FLAGGED). 빈 구역은 넣지 않는다 */
  ticketsByZone: Record<string, number>;
  /** 거부 사유별 건수(result REJECT, reason 있음) */
  rejectsByReason: Record<string, number>;
  /** 확인 필요 사유별 건수(result CHECK, reason 있음, VERIFY 제외) */
  checksByReason: Record<string, number>;
  /** 아직 처리하지 않은(OPEN) 이상 표시 수 */
  openFlags: number;
  /** 부스 재발급(사용 완료) 건수 */
  boothCount: number;
  /** 예외 통과(OVERRIDE) 건수 */
  overrideCount: number;
  /** 입장 기록 마감 시각(ms). 아직 마감하지 않았으면 없다 */
  entryClosedAtMs?: number;
}

/** 분당 입장을 세는 창 [가정] */
export const RECENT_ENTRY_WINDOW_MS = 5 * 60_000;
/** 구역별 입장 추이의 길이 [가정]와 간격 */
export const ENTRY_TREND_MINUTES = 30;
const MINUTE_MS = 60_000;

/** 구역마다의 1분 입장 통과 수. 끝 점은 지금 지나는 1분이다 */
export interface EntryTrend {
  fromMs: number;
  stepSeconds: number;
  zones: Record<string, number[]>;
}

/** 추이의 첫 1분이 시작하는 시각 */
export const entryTrendFromMs = (nowMs: number): number => (Math.floor(nowMs / MINUTE_MS) - ENTRY_TREND_MINUTES + 1) * MINUTE_MS;

/** 구역·1분마다 센 수를 빈 분은 0으로 채운 추이로 편다. 구역 이름이 없는 것은 뺀다 */
export function entryTrendOf(counts: readonly { zone: string; atMs: number; count: number }[], nowMs: number): EntryTrend {
  const fromMs = entryTrendFromMs(nowMs);
  const zones: EntryTrend['zones'] = {};
  for (const { zone, atMs, count } of counts) {
    const minute = Math.floor((atMs - fromMs) / MINUTE_MS);
    if (zone === '' || minute < 0 || minute >= ENTRY_TREND_MINUTES) continue;
    const line = (zones[zone] ??= new Array<number>(ENTRY_TREND_MINUTES).fill(0));
    line[minute] = (line[minute] ?? 0) + count;
  }
  return { fromMs, stepSeconds: MINUTE_MS / 1_000, zones };
}

/** 거부 뒤 이 안에 같은 티켓이 QR로 통과하면 잘못 거부했을 수 있다(offline-gate §5) [가정] */
export const FALSE_REJECT_WINDOW_MS = 10 * 60_000;
/** 받지 못한 변경 수를 세는 상한. 넘으면 이 값에서 멈춘다 */
export const MISSED_CHANGES_MAX = 1_000;

/** 관제 입장 탭만 보는 회차 집계(SCR-029, ADR-0653). 스태프 계정은 싣지 않는다 */
export interface GateInsightCounts {
  /** 구역별 최근 RECENT_ENTRY_WINDOW_MS의 입장 통과 수. 빈 구역은 넣지 않는다 */
  recentEntriesByZone: Record<string, number>;
  entryTrend: EntryTrend;
  /** 거부 뒤 FALSE_REJECT_WINDOW_MS 안에 같은 티켓이 QR로 통과한 거부 수 */
  falseRejectCandidates: number;
  /** 종류별 OPEN 이상 표시 수 */
  openFlagsByKind: Record<string, number>;
  /** 책임자마다의 예외 통과 수(처음 올린 차례) */
  overridesByLead: number[];
  /** 입장 시작 뒤 키를 처음 등록한 티켓 수와 입장할 수 있는 티켓 수. 입장 시작 시각을 모르면 없다 */
  lateFirstKeys?: { count: number; tickets: number };
  /** 마감 때 큐 비움을 보고하지 않았고 그 뒤에도 보고가 없는 기기 수 */
  unreportedDevices: number;
  /** 최근 변경이 생긴 시각(ms, 새것부터 MISSED_CHANGES_MAX개까지) */
  recentChangeTimesMs: number[];
}

/** 관제 입장 탭 현황(gRPC GateStatusService)의 관제 전용 칸 */
export interface GateInsights extends Omit<GateInsightCounts, 'recentChangeTimesMs'> {
  /** 기기 ID → 마지막 동기화 뒤에 생긴 변경 수. 준비를 보고한 기기만 */
  missedChangesByDevice: Record<string, number>;
}

/** 아직 입장할 수 있는 티켓 상태(취소 접수·환불·무효 제외) */
export const ENTERABLE_TICKET_STATUSES = ['ISSUED', 'ACTIVE', 'TRANSFER_PENDING', 'FLAGGED'] as const;

/** gate-status의 기기 한 줄(openapi GateStatus.devices[]). 배치하지 않은 기기는 placement가 없다 */
export interface PartnerGateDeviceView {
  deviceId: string;
  name: string;
  placement?: { gateZone: string; mode: ScannerPlacementMode; version: number };
  /** 마지막 근무 준비 보고가 있는가(SCR-033 보고) */
  ready: boolean;
  packageSeq?: number;
  /** 마지막으로 변경분을 받은 시각. 아직 받지 않았으면 근무 준비를 보고한 시각이다 */
  lastSyncAt?: string;
  /** 근무 준비 보고와 큐 비움 보고 가운데 나중 것 */
  pendingUploads: number;
}

/** GET /v1/partner/events/{eventId}/gate-status 응답(openapi GateStatus) */
export interface PartnerGateStatusView {
  devices: PartnerGateDeviceView[];
  entriesByZone: Record<string, number>;
  ticketsByZone: Record<string, number>;
  rejectsByReason: Record<string, number>;
  checksByReason: Record<string, number>;
  openFlags: number;
  boothCount: number;
  overrideCount: number;
  entryClosedAt?: string;
}

/** 관제 입장 탭의 현황. 파트너 현황에 관제 전용 칸을 더한다 */
export interface OpsGateStatusView extends PartnerGateStatusView {
  insights: GateInsights;
}

/** GET /v1/partner/events/{eventId}/flags 응답(openapi GateFlagPage). 더 없으면 nextCursor는 null이다 */
export interface PartnerGateFlagPage {
  items: GateFlagView[];
  nextCursor: string | null;
}

/** 없는 회차이거나 요청한 파트너의 회차가 아니다. 둘을 같은 404로 답한다(정보 노출 없음) */
export class PartnerGateNotFound extends Error {
  constructor() {
    super('회차를 찾을 수 없거나 이 파트너의 회차가 아니다');
    this.name = 'PartnerGateNotFound';
  }
}
