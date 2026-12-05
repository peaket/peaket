// 재평가 규칙(docs/streaming.md §5.3·§5.4·§5.8, docs/features/bot-defense.md §4.1·§8·§13 B-T13·B-T19·ST-T13).
// - R1(기기 공유 소급): 회차·deviceRef마다 10분 창에 서로 다른 pid 5명 이상이면 그 기기의 pid 전체를 후보로 낸다
// - R2(행동 요약값 복제): 회차·행동 요약값 지문마다 10분 창에 서로 다른 pid 20명 이상이면 그 지문의 pid 전체를 낸다
// - 화면은 LOBBY·EVENT_DETAIL만 받는다. SEAT·PAYMENT·UNRECOGNIZED는 원시 표·후보·Redis 어디에도 넣지 않는다
// - 원시 행에는 여정 ID를 싣지 않는다(docs/security/data-classification.md 행동 신호 행, 30일 TTL)
import { createHash } from 'node:crypto';
import { WINDOW_MS, type BehaviorRawRow, type DecodedBehavior, type Pattern, type SignalPosition } from './ports.js';

export { WINDOW_MS };

/** 재평가가 보는 화면(§4.1). 그 밖의 화면은 읽고 나서 버린다 */
const TRACKED_SCREENS: ReadonlySet<string> = new Set(['LOBBY', 'EVENT_DETAIL']);

/** 계약 features의 칸과 차례(§5.3 R2 지문). 이 차례를 바꾸면 지문·후보 eventKey가 달라진다 */
export const FEATURE_FIELDS = ['v', 'windowMs', 'pointerMoves', 'pointerEntropy', 'inputIntervalMeanMs', 'inputIntervalStdMs', 'scrollEvents', 'scrollDistancePx'] as const;

export interface PatternRule {
  readonly pattern: Pattern;
  readonly threshold: number;
  /** 이 신호가 규칙의 키를 만들 수 없으면 undefined(그 규칙만 건너뛴다) */
  keyOf(i: { eventId: string; pid: string; deviceRef?: string; features?: unknown }): string | undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** 10분 칸 시작(후보 windowStart·eventKey의 시간표시). 창 자체는 10분 미끄럼 창이다 */
export function windowStartOf(ms: number): number {
  return Math.floor(ms / WINDOW_MS) * WINDOW_MS;
}

/** 계약 features의 정해진 칸을 소수 넷째 자리까지 적은 글. 없는 칸은 null이다 */
function canonicalFeatures(features: Record<string, unknown>): string {
  return FEATURE_FIELDS.map((k) => `${k}=${typeof features[k] === 'number' ? (features[k] as number).toFixed(4) : 'null'}`).join(';');
}

/**
 * R2 지문(§5.3). 포인터 이동 엔트로피와 입력 간격 표준편차가 모두 0(또는 없음)이면 지문을 만들지 않는다
 * (보조기기·키보드만 쓴 요약을 한 무리로 묶지 않게). 그 밖에는 계약 칸만 정해진 차례로 적은 글의 SHA-256이다.
 */
export function fingerprintOfFeatures(features: unknown): string | undefined {
  if (!isObject(features)) return undefined;
  const zeroish = (v: unknown): boolean => v === undefined || v === null || v === 0;
  if (zeroish(features.pointerEntropy) && zeroish(features.inputIntervalStdMs)) return undefined;
  return createHash('sha256').update(canonicalFeatures(features), 'utf8').digest('hex');
}

/** R1(기기 공유). 같은 기기 가명이 같은 회차에서 여러 사람에게 쓰였는지 본다 */
export const R1_DEVICE_SHARE: PatternRule = Object.freeze({
  pattern: 'DEVICE_SHARE' as const,
  threshold: 5,
  keyOf(i: { eventId: string; pid: string; deviceRef?: string; features?: unknown }): string | undefined {
    const deviceRef = str(i.deviceRef);
    if (deviceRef === '') return undefined;
    return `tr:ra:dev:{${deviceRef}}:${i.eventId}`;
  },
});

/** R2(행동 요약값 복제). 같은 행동 요약값 지문이 같은 회차에서 여러 사람에게서 나왔는지 본다 */
export const R2_BEHAVIOR_REPLAY: PatternRule = Object.freeze({
  pattern: 'BEHAVIOR_REPLAY' as const,
  threshold: 20,
  keyOf(i: { eventId: string; pid: string; deviceRef?: string; features?: unknown }): string | undefined {
    const fingerprint = fingerprintOfFeatures(i.features);
    if (fingerprint === undefined) return undefined;
    return `tr:ra:fp:{${fingerprint}}:${i.eventId}`;
  },
});

/** 패턴의 문턱. 어댑터(메모리·Redis)가 같은 값을 쓴다 */
export function thresholdOf(pattern: Pattern): number {
  return pattern === 'DEVICE_SHARE' ? R1_DEVICE_SHARE.threshold : R2_BEHAVIOR_REPLAY.threshold;
}

/**
 * 후보 eventKey(§2.4). SHA-256(`PEAKET-reassess-v1|{회차}|{pid}|{패턴}|{10분 칸 시작}`)의 앞 16바이트를
 * UUIDv8로 만든다(6번째 바이트 판 8, 8번째 바이트 변형 10). 같은 후보를 다시 내도 같은 값이다.
 */
export function candidateEventKey(i: { eventId: string; pid: string; pattern: Pattern; windowStartMs: number }): string {
  const digest = createHash('sha256').update(`PEAKET-reassess-v1|${i.eventId}|${i.pid}|${i.pattern}|${i.windowStartMs}`, 'utf8').digest();
  const bytes = digest.subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UINT32_MAX = 4_294_967_295;

/** UUID 모양인가(회차 ID·eventKey). 계약은 글자지만 실제 값은 UUID다 */
export const isUuid = (v: string): boolean => UUID.test(v);

const msOf = (v: unknown): number | undefined => {
  const n = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : typeof v === 'string' ? Date.parse(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
};

const asnOf = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : Number.NaN;
  return Number.isInteger(n) && n >= 0 && n <= UINT32_MAX ? n : null;
};

/** 화면 거르기를 통과한 신호. 원시 행과 R1·R2 평가가 함께 쓴다 */
export interface AcceptedSignal {
  readonly eventId: string;
  readonly eventKey: string;
  readonly pid: string;
  readonly deviceRef: string;
  readonly refMissing: boolean;
  readonly screen: string;
  readonly netClass: string;
  readonly asn: number | null;
  readonly features?: Record<string, unknown>;
  readonly tsMs: number;
}

/**
 * 읽은 레코드를 받아들일지 정한다(§4.1). 다른 레코드·모르는 화면·빈 식별자·잘못된 eventKey·잘못된 시각은
 * 원시 행도 후보도 만들지 않는다. ClickHouse의 UUID·시각 칸이 묶음 전체를 거절해 파티션이 멈추지 않게 여기서 거른다.
 */
export function acceptedSignalOf(decoded: DecodedBehavior): AcceptedSignal | undefined {
  if (decoded.record !== 'BehaviorSignal' && decoded.record !== 'peaket.telemetry.BehaviorSignal') return undefined;
  const v = decoded.value;
  const pid = str(v.pid);
  const eventId = str(v.eventId);
  const eventKey = str(v.eventKey);
  const screen = str(v.screen);
  if (pid === '' || eventId === '' || !UUID.test(eventKey) || !TRACKED_SCREENS.has(screen)) return undefined;
  const tsMs = msOf(v.ts);
  if (tsMs === undefined) return undefined;
  return {
    eventId,
    eventKey,
    pid,
    deviceRef: str(v.deviceRef),
    refMissing: v.refMissing === true,
    screen,
    netClass: str(v.netClass),
    asn: asnOf(v.asn),
    ...(isObject(v.features) ? { features: v.features } : {}),
    tsMs,
  };
}

/** 계약 features 칸만 정해진 차례로 보존한 JSON 글. 계약 칸이 하나도 없으면 '' */
export function featuresJsonOf(features: Record<string, unknown> | undefined): string {
  if (features === undefined) return '';
  const out: Record<string, unknown> = {};
  for (const k of FEATURE_FIELDS) {
    if (features[k] !== undefined) out[k] = features[k];
  }
  return Object.keys(out).length === 0 ? '' : JSON.stringify(out);
}

/** 신호 하나를 trust.behavior_raw 행으로 옮긴다. 여정 ID 칸은 없다 */
export function behaviorRawRowOf(signal: AcceptedSignal, position: SignalPosition, receivedAtMs: number): BehaviorRawRow {
  return {
    eventId: signal.eventId,
    eventKey: signal.eventKey,
    pid: signal.pid,
    deviceRef: signal.deviceRef,
    refMissing: signal.refMissing,
    screen: signal.screen,
    netClass: signal.netClass,
    asn: signal.asn,
    featuresJson: featuresJsonOf(signal.features),
    tsMs: signal.tsMs,
    receivedAtMs,
    partition: position.partition,
    offset: position.offset,
  };
}
