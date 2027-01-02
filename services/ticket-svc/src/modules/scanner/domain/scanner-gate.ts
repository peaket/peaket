// 스캐너 목록·변경분·스캔·이상 표시의 값과 입력 규칙(BUILD_ORDER GAT-180·GAT-190, offline-gate §6.3~§7.2).
// 개인정보는 싣지 않는다. 티켓 ID·좌석 표시·상태·키·입장 상태만 다룬다.
export type ScannerTicketStatus = 'ISSUED' | 'ACTIVE' | 'TRANSFER_PENDING' | 'CANCEL_REQUESTED' | 'REFUNDED' | 'FLAGGED' | 'VOIDED';
export type ScannerDirection = 'IN' | 'OUT';
export type ScanMethod = 'QR' | 'OVERRIDE' | 'VERIFY';
export type ScanResult = 'PASS' | 'REJECT' | 'CHECK';
export type ScanReason =
  | 'INVALID_QR'
  | 'UNSUPPORTED_VERSION'
  | 'UNKNOWN_TICKET'
  | 'TICKET_CANCELLED'
  | 'KEY_REVOKED'
  | 'KEY_UNKNOWN'
  | 'BAD_SIGNATURE'
  | 'QR_EXPIRED'
  | 'WRONG_ZONE'
  | 'ALREADY_IN'
  | 'NO_EXIT_RECORD'
  | 'NO_ENTRY_RECORD'
  | 'VERIFY_ONLY'
  | 'OVERRIDE_CAMERA'
  | 'OVERRIDE_PHONE_DEAD'
  | 'OVERRIDE_KEY_UNKNOWN'
  | 'OVERRIDE_BOOTH_OFFLINE'
  | 'OVERRIDE_OTHER';
export type GateFlagKind = 'DUPLICATE' | 'NO_EXIT' | 'AFTER_CANCEL' | 'OUT_OF_SESSION' | 'AFTER_CLOSE' | 'TIME_UNCERTAIN' | 'OVERRIDE_REVIEW' | 'STALE_VERSION';
export type GateFlagAwareness = 'CONCURRENT' | 'KNOWN';
export type GateFlagStatus = 'OPEN' | 'OK' | 'SUSPECT' | 'UNDETERMINED';

/** 스캐너가 서명을 확인할 공개키 하나(keyId base64url 11자, 압축 공개키 base64url) */
export interface ScannerKeyView {
  readonly keyId: string;
  readonly publicKey: string;
}

export interface ScannerPackageTicket {
  ticketId: string;
  gateZone: string;
  /** 사람이 읽는 좌석 이름. 발권 때 저장한 seat_label을 쓰고, 없으면 seatId로 물러난다 */
  seatLabel: string;
  /** 초대권이면 참(ADR-0712). 유료 표에는 칸이 없다 */
  invitation?: boolean;
  status: ScannerTicketStatus;
  /** 그 표의 지금 유효한 기기 키(keyId와 압축 공개키). 등록된 키가 없으면 빈 배열이다 */
  keys: ScannerKeyView[];
  /** 온라인 표를 종이로 바꿨으면 지금 유효한 종이의 발권 시각(ADR-0708). 그보다 앞서 뽑은 종이는 받지 않는다 */
  paperValidFrom?: string;
  scanState?: {
    lastDirection: ScannerDirection;
    lastAt: string;
    lastDeviceName?: string;
    lastGateZone?: string;
  };
}

/** 저장소가 한 스냅샷에서 읽는 목록. 종이 표 공개키는 DB가 아니라 설정에 있어 쓰임새가 붙인다 */
export type ScannerPackageSnapshot = Omit<ScannerPackageView, 'paperKeys'>;

export interface ScannerPackageView {
  eventId: string;
  /** 회차 입장 정책의 원본은 core-svc event다. 저장소가 정책 사본을 맞춘 뒤 그 값을 싣고, 사본이 없으면 false다 */
  reentryAllowed: boolean;
  gateZones: string[];
  serverTime: string;
  tickets: ScannerPackageTicket[];
  /** 종이 표 QR v2를 확인할 공개키. 지금 서명 키와, 바꾸기 전 키로 뽑은 표를 읽을 옛 키다(ADR-0648) */
  paperKeys: ScannerKeyView[];
  /** 그 회차에서 폐기된 기기 키 keyId(base64url) 목록. 폐기된 키가 없으면 빈 배열이다 */
  revokedKeyIds: string[];
  lastSeq: number;
  minAppVersion?: string;
  /** 오프라인 스냅샷의 버전 벡터(offline-gate §6.3, GAT-160) */
  versionVector: ScannerVersionVector;
}

/** 오프라인 스냅샷의 버전 벡터. 각 값은 그 종류 변경의 마지막 일련번호다(0이면 없음) */
export interface ScannerVersionVector {
  eventId: string;
  /** 전체 마지막 변경 일련번호 */
  seq: number;
  /** 새 표와 티켓 상태 변경(TICKET_ISSUED·TICKET_STATUS)의 마지막 일련번호 */
  ticketSeq: number;
  /** 기기 키 등록·폐기(KEY_REGISTERED·KEY_REVOKED)의 마지막 일련번호 */
  keySeq: number;
  /** 입장 정책(POLICY)의 마지막 일련번호 */
  policySeq: number;
  /** 기기 배치(PLACEMENT)의 마지막 일련번호 */
  placementSeq: number;
  /** 이상 표시(FLAG)의 마지막 일련번호 */
  flagSeq: number;
  /** 이 벡터를 만든 서버 시각 */
  issuedAt: string;
  /** 오프라인 허용 최대 시간(ms). 이보다 오래된 스냅샷은 재동기화가 필요하다 */
  maxOfflineMs: number;
}

export interface ScannerChangeView {
  seq: number;
  kind: string;
  payload: Record<string, unknown>;
}

/** 현장 책임자(gate_lead) 변경분에만 싣는 같은 구역 지연 기기(offline-gate §7.2, F-05-10) */
export interface ScannerFreshnessDeviceView {
  deviceId: string;
  deviceName: string;
  gateZone: string;
  lastChangesAt: string;
  ageMs: number;
  thresholdMs: number;
}

export interface ScannerChangesView {
  changes: ScannerChangeView[];
  lastSeq: number;
  hasMore: boolean;
  minAppVersion?: string;
  /** gate_lead에게만 있다. 계산 실패는 빈 배열, 일반 스태프는 칸 없음 */
  staleDevices?: ScannerFreshnessDeviceView[];
  versionVector: ScannerVersionVector;
}

export type PaperTicketListing = 'LISTED' | 'UNLISTED';
const PAPER_LISTINGS: ReadonlySet<string> = new Set<PaperTicketListing>(['LISTED', 'UNLISTED']);

export interface ScanEventInput {
  id: string;
  eventId: string;
  ticketId: string;
  scannerSessionId: string;
  direction: ScannerDirection;
  method: ScanMethod;
  result: ScanResult;
  reason?: ScanReason;
  overrideNote?: string;
  gateZone?: string;
  keyId?: string;
  qrTimestamp?: string;
  /** 종이 표를 찍은 기록. UNLISTED는 그때 기기의 목록에 없던 표다. 지표로만 센다(ADR-0726) */
  paperTicket?: PaperTicketListing;
  scannedAtDevice: string;
  clockOffsetMs?: number;
  knownSeq: number;
  deviceSeq: number;
  /** 스캔 판정 때 클라이언트가 들고 있던 스냅샷 버전 벡터(GAT-160). 없으면 옛 클라이언트로 본다 */
  versionVector?: ScannerVersionVector;
}

export interface GateFlagView {
  flagId: string;
  ticketId: string;
  seatLabel: string;
  gateZone: string;
  kind: GateFlagKind;
  awareness: GateFlagAwareness;
  status: GateFlagStatus;
  createdAt: string;
}

export interface GateFlagPage {
  items: GateFlagView[];
  nextCursor?: string;
}

export interface ScanBatchResult {
  acceptedIds: string[];
  flags: GateFlagView[];
  /** 낡은 버전 벡터로 판정한 기록이 있어 클라이언트가 재동기화해야 한다 */
  resyncRequired: boolean;
  /** 낡은 버전 벡터로 판정한 기록 ID */
  staleIds: string[];
  /** 이미 있던 클라이언트 ID(내부용, 지표 duplicate). 응답 본문에는 싣지 않는다 */
  duplicateIds?: string[];
}

export class ScannerGateInputError extends Error {
  constructor(readonly code: 'EVENT' | 'TICKET' | 'SCAN' | 'AFTER' | 'LIMIT' | 'FLAG' | 'STATUS' | 'NOTE' | 'CURSOR' | 'QUEUE') {
    super(`스캐너 게이트 입력 오류: ${code}`);
    this.name = 'ScannerGateInputError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIRECTIONS = new Set(['IN', 'OUT']);
const METHODS = new Set(['QR', 'OVERRIDE', 'VERIFY']);
const RESULTS = new Set(['PASS', 'REJECT', 'CHECK']);
const REASONS = new Set([
  'INVALID_QR',
  'UNSUPPORTED_VERSION',
  'UNKNOWN_TICKET',
  'TICKET_CANCELLED',
  'KEY_REVOKED',
  'KEY_UNKNOWN',
  'BAD_SIGNATURE',
  'QR_EXPIRED',
  'WRONG_ZONE',
  'ALREADY_IN',
  'NO_EXIT_RECORD',
  'NO_ENTRY_RECORD',
  'VERIFY_ONLY',
  'OVERRIDE_CAMERA',
  'OVERRIDE_PHONE_DEAD',
  'OVERRIDE_KEY_UNKNOWN',
  'OVERRIDE_BOOTH_OFFLINE',
  'OVERRIDE_OTHER',
]);

export function assertEventId(v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new ScannerGateInputError('EVENT');
  return v.toLowerCase();
}

export function assertUuid(v: unknown, code: 'TICKET' | 'SCAN' | 'FLAG' = 'SCAN'): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new ScannerGateInputError(code);
  return v.toLowerCase();
}

export function assertAfter(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (!Number.isSafeInteger(n) || (n as number) < 0) throw new ScannerGateInputError('AFTER');
  return n as number;
}

export function assertChangesLimit(v: unknown): number {
  if (v === undefined || v === '') return 5000;
  const n = typeof v === 'string' ? Number(v) : v;
  if (!Number.isSafeInteger(n) || (n as number) < 1 || (n as number) > 5000) throw new ScannerGateInputError('LIMIT');
  return n as number;
}

export function assertFlagLimit(v: unknown): number {
  if (v === undefined || v === '') return 20;
  const n = typeof v === 'string' ? Number(v) : v;
  if (!Number.isSafeInteger(n) || (n as number) < 1 || (n as number) > 100) throw new ScannerGateInputError('LIMIT');
  return n as number;
}

export function assertFlagStatus(v: unknown): GateFlagStatus {
  if (v === 'OK' || v === 'SUSPECT' || v === 'UNDETERMINED') return v;
  throw new ScannerGateInputError('STATUS');
}

export function assertNote(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > 100) throw new ScannerGateInputError('NOTE');
  return v;
}

export function assertFlagCursor(v: unknown): string | undefined {
  if (v === undefined || v === '') return undefined;
  if (typeof v !== 'string' || v.length > 512) throw new ScannerGateInputError('CURSOR');
  return v;
}

function requireDate(name: string, v: unknown): string {
  if (typeof v !== 'string' || !Number.isFinite(Date.parse(v))) throw new ScannerGateInputError('SCAN');
  return new Date(Date.parse(v)).toISOString();
}

/** 오프라인 허용 최대 시간 [가정](offline-gate §6.3, GAT-160). 넘은 스냅샷은 재동기화가 필요하다 */
export const DEFAULT_SCANNER_MAX_OFFLINE_MS = 24 * 60 * 60_000;

const VECTOR_INT = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** 클라이언트가 보낸 버전 벡터의 모양을 본다. 회차가 다르면 거절한다 */
export function normalizeVersionVector(v: unknown, eventId: string): ScannerVersionVector | undefined {
  if (v === undefined) return undefined;
  if (!v || typeof v !== 'object') throw new ScannerGateInputError('SCAN');
  const x = v as Record<string, unknown>;
  if (typeof x.eventId !== 'string' || x.eventId !== eventId) throw new ScannerGateInputError('SCAN');
  for (const k of ['seq', 'ticketSeq', 'keySeq', 'policySeq', 'placementSeq', 'flagSeq'] as const) {
    if (!VECTOR_INT(x[k])) throw new ScannerGateInputError('SCAN');
  }
  if (typeof x.issuedAt !== 'string' || !Number.isFinite(Date.parse(x.issuedAt))) throw new ScannerGateInputError('SCAN');
  if (!VECTOR_INT(x.maxOfflineMs)) throw new ScannerGateInputError('SCAN');
  return {
    eventId: x.eventId,
    seq: x.seq as number,
    ticketSeq: x.ticketSeq as number,
    keySeq: x.keySeq as number,
    policySeq: x.policySeq as number,
    placementSeq: x.placementSeq as number,
    flagSeq: x.flagSeq as number,
    issuedAt: new Date(Date.parse(x.issuedAt)).toISOString(),
    maxOfflineMs: x.maxOfflineMs as number,
  };
}

/** 회차 목록 받기 한도 [가정](offline-gate §6.3): 기기·회차마다 고정 60초 창에 3번 */
export const SCANNER_PACKAGE_LIMIT = 3;
export const SCANNER_PACKAGE_WINDOW_MS = 60_000;

/** 스냅샷이 서버가 정한 오프라인 허용 시간을 넘겼는가 */
export function isVersionVectorStale(vector: Pick<ScannerVersionVector, 'issuedAt'>, nowMs: number, maxOfflineMs: number): boolean {
  return nowMs - Date.parse(vector.issuedAt) > maxOfflineMs;
}

const isOneOf = (allowed: ReadonlySet<string>, v: unknown): boolean => typeof v === 'string' && allowed.has(v);
const isOptionalText = (v: unknown, max = Number.POSITIVE_INFINITY): boolean => v === undefined || (typeof v === 'string' && v.length <= max);

/** ID·시각·버전 벡터를 뺀 칸의 모양이 맞는가(그 셋은 normalizeScan이 값을 고치며 따로 본다) */
function hasScanShape(s: Record<string, unknown>): boolean {
  return (
    isOneOf(DIRECTIONS, s.direction) &&
    isOneOf(METHODS, s.method) &&
    isOneOf(RESULTS, s.result) &&
    (s.reason === undefined || isOneOf(REASONS, s.reason)) &&
    isOptionalText(s.overrideNote, 100) &&
    isOptionalText(s.gateZone) &&
    isOptionalText(s.keyId) &&
    (s.paperTicket === undefined || isOneOf(PAPER_LISTINGS, s.paperTicket)) &&
    (s.clockOffsetMs === undefined || Number.isSafeInteger(s.clockOffsetMs)) &&
    VECTOR_INT(s.knownSeq) &&
    VECTOR_INT(s.deviceSeq)
  );
}

/** 업로드 한 건을 검사한다. 티켓·기기·세션 값은 서버가 정하는 값과 대조하므로 여기서는 모양만 본다. */
export function normalizeScan(v: unknown): ScanEventInput {
  if (!v || typeof v !== 'object') throw new ScannerGateInputError('SCAN');
  const s = v as Record<string, unknown>;
  if (!hasScanShape(s)) throw new ScannerGateInputError('SCAN');
  return {
    id: assertUuid(s.id, 'SCAN'),
    eventId: assertEventId(s.eventId),
    ticketId: assertUuid(s.ticketId, 'TICKET'),
    scannerSessionId: assertUuid(s.scannerSessionId, 'SCAN'),
    direction: s.direction as ScannerDirection,
    method: s.method as ScanMethod,
    result: s.result as ScanResult,
    ...(s.reason !== undefined ? { reason: s.reason as ScanReason } : {}),
    ...(s.overrideNote !== undefined ? { overrideNote: s.overrideNote as string } : {}),
    ...(s.gateZone !== undefined ? { gateZone: s.gateZone as string } : {}),
    ...(s.keyId !== undefined ? { keyId: s.keyId as string } : {}),
    ...(s.qrTimestamp !== undefined ? { qrTimestamp: requireDate('qrTimestamp', s.qrTimestamp) } : {}),
    ...(s.paperTicket !== undefined ? { paperTicket: s.paperTicket as PaperTicketListing } : {}),
    scannedAtDevice: requireDate('scannedAtDevice', s.scannedAtDevice),
    ...(s.clockOffsetMs !== undefined ? { clockOffsetMs: s.clockOffsetMs as number } : {}),
    knownSeq: s.knownSeq as number,
    deviceSeq: s.deviceSeq as number,
    ...(s.versionVector !== undefined ? { versionVector: normalizeVersionVector(s.versionVector, assertEventId(s.eventId))! } : {}),
  };
}

export function normalizeScanBatch(v: unknown): ScanEventInput[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 500) throw new ScannerGateInputError('SCAN');
  return v.map(normalizeScan);
}
