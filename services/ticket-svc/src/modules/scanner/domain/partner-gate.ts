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
