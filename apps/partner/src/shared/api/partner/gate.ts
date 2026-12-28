// 현장 운영의 gate-status·flags·배치(SCR-037).
import { load } from './files.ts';

/** openapi GateStatus.devices[] 한 줄. 계약에서 모든 칸이 선택이라 응답에 없을 수 있다 */
export interface PartnerGateDevice {
  deviceId?: string;
  name?: string;
  placement?: { gateZone?: string; mode?: 'IN' | 'OUT'; version?: number };
  /** 마지막 근무 준비 보고가 있는가(SCR-033) */
  ready?: boolean;
  /** 받은 목록(이벤트 패키지)의 일련번호 */
  packageSeq?: number;
  lastSyncAt?: string;
  pendingUploads?: number;
  /** 그 기기에 지금 현장 스태프가 로그인해 있는지. ticket-svc가 아직 싣지 않는다 */
  staffLoggedIn?: boolean;
}

/** GET /v1/partner/events/{eventId}/gate-status 200(openapi GateStatus). 모든 칸이 선택이다 */
export interface PartnerGateStatus {
  devices?: PartnerGateDevice[];
  /** 구역별 입장한 티켓 수. 입장이 없는 구역은 싣지 않는다 */
  entriesByZone?: Record<string, number>;
  /** 구역별 입장할 수 있는 티켓 수. 기기를 배치할 구역 목록으로도 쓴다 */
  ticketsByZone?: Record<string, number>;
  /** 거부 사유별 건수. 0건인 사유는 싣지 않는다 */
  rejectsByReason?: Record<string, number>;
  /** 확인 필요 사유별 건수. 0건인 사유는 싣지 않는다 */
  checksByReason?: Record<string, number>;
  openFlags?: number;
  boothCount?: number;
  overrideCount?: number;
  entryClosedAt?: string;
}

/** openapi GateFlag 한 줄. 사람을 가리키는 값은 없다 */
export interface PartnerGateFlag {
  flagId?: string;
  ticketId?: string;
  seatLabel?: string;
  gateZone?: string;
  kind?: string;
  awareness?: string;
  status?: string;
  createdAt?: string;
}

/** GET /v1/partner/events/{eventId}/flags 200(openapi GateFlagPage) */
export interface PartnerGateFlagPage {
  items?: PartnerGateFlag[];
  nextCursor?: string | null;
}

/** 파트너 현장 운영 현황(기기·구역·거부·이상 표시·마감). 개인정보 없음 */
export async function getPartnerEventGateStatus(eventId: string, signal?: AbortSignal): Promise<PartnerGateStatus> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerGateStatus>(OPERATIONS.getPartnerEventGateStatus, { params: { eventId }, signal });
}

/** 기기 배치 바꾸기(계약 putPartnerEventDevicePlacement). version은 지금 배치의 판이고 새로 배치하면 0이다 */
export async function putDevicePlacement(eventId: string, deviceId: string, body: { gateZone: string; mode: 'IN' | 'OUT' }, version: number): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.putPartnerEventDevicePlacement, { params: { eventId, deviceId }, body, ifMatch: `"${version}"` });
}

/** 기기 배치 빼기(계약 deletePartnerEventDevicePlacement). version은 지금 배치의 판이다 */
export async function removeDevicePlacement(eventId: string, deviceId: string, version: number): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.deletePartnerEventDevicePlacement, { params: { eventId, deviceId }, ifMatch: `"${version}"` });
}

/** 회차 입장 정책 바꾸기(계약 putPartnerEventEntryPolicy). version은 공연 상세가 준 그 회차의 판이다 */
export async function putEntryPolicy(eventId: string, reentryAllowed: boolean, version: number): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.putPartnerEventEntryPolicy, { params: { eventId }, body: { reentryAllowed }, ifMatch: `"${version}"` });
}

/** 이상 표시 목록(최근 순 커서). 더 없으면 nextCursor가 null이다 */
export async function listPartnerEventFlags(
  eventId: string,
  query: { cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PartnerGateFlagPage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerGateFlagPage>(OPERATIONS.listPartnerEventFlags, { params: { eventId }, query, signal });
}
