// OPS-190 사람별 대기 기록 QueueEntryRecord의 값과 식(ADR-0398, docs/features/queue-admission.md §4).
// queue-svc는 DB가 없어 Redis 원장(entryidx·entrymeta·entrydue)에 진입 정보를 두고, 대기가 끝날 때 한 건을 낸다.
// eventKey와 queueEntryId는 같은 UUIDv8이다. 같은 진입 요청은 어느 경로로 끝나도 같은 값이라 소비자가 중복을 지운다.
import { createHash } from 'node:crypto';

export const TELEMETRY_QUEUE_TOPIC = 'telemetry.queue';
export const QUEUE_ENTRY_RECORD = 'peaket.telemetry.QueueEntryRecord';

export type QueueEntryEndReason = 'LEFT' | 'NO_CONFIRM' | 'BLOCKED' | 'DUPLICATE' | 'SALE_END' | 'SOLD_OUT';
export type QueueEntryVerifyRoute = 'DIRECT' | 'CHALLENGE_PASSED' | 'CHALLENGE_FAILED' | 'BLOCKED';
export type QueueEntryMode = 'LOBBY' | 'AFTER_OPEN';

/** Redis entrymeta HASH에 두는 진입 정보. 값은 '|'로 이은 글이다(각 칸에 '|'가 들어가지 않는 값만 쓴다) */
export interface QueueEntryMeta {
  readonly eventId: string;
  readonly queueEntryId: string;
  readonly pid: string;
  readonly journeyId: string;
  readonly number: number | null;
  readonly entryMode: QueueEntryMode;
  readonly enteredAtMs: number;
  readonly tokenHash: string;
  /** 사전 검증 때 추가 검증이 필요했는가(vr). 종료 때 verify 칸과 함께 경로를 정한다 */
  readonly verificationRequired: boolean;
}

/** 종료 한 번. reason이 null이면 입장 확정(ADMITTED)이다 */
export interface QueueEntryEnd {
  readonly atMs: number;
  readonly reason: QueueEntryEndReason | null;
  readonly admissionJti?: string;
  readonly firstEtaSec?: number;
  readonly turnAtMs?: number;
  /** 종료 때 읽은 q:{event:E}:verify 값(VERIFYING·PASSED·BLOCKED·ORPHAN) */
  readonly verifyState?: string;
}

export interface QueueEntryRecord {
  readonly eventId: string;
  readonly queueEntryId: string;
  readonly journeyId: string;
  readonly pid: string;
  readonly number: number | null;
  readonly entryMode: QueueEntryMode;
  readonly enteredAt: number;
  readonly firstEtaSec: number | null;
  readonly turnAt: number | null;
  readonly admittedAt: number | null;
  readonly admissionJti: string | null;
  readonly removedAt: number | null;
  readonly removeReason: QueueEntryEndReason | null;
  readonly verifyRoute: QueueEntryVerifyRoute;
  readonly eventKey: string;
}

/** (회차, 사람, 진입 요청 ID)로 정한 UUIDv8. 로비→묶음→번호로 바뀌어도 같은 값이다 */
export function queueEntryIdOf(i: { eventId: string; pid: string; requestId: string }): string {
  const h = createHash('sha256').update(`QueueEntryRecord:${i.eventId}:${i.pid}:${i.requestId}`, 'utf8').digest();
  h[6] = (h[6]! & 0x0f) | 0x80;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** entrymeta HASH 값. number가 없으면 빈 칸, verificationRequired는 1/0이다 */
export function encodeQueueEntryMeta(m: QueueEntryMeta): string {
  return [m.pid, m.journeyId, m.number === null ? '' : String(m.number), m.entryMode, String(m.enteredAtMs), m.tokenHash, m.verificationRequired ? '1' : '0'].join('|');
}

/** entrymeta HASH 값 → 진입 정보. 모양이 틀리면 null(그 대기는 기록하지 않는다) */
export function parseQueueEntryMeta(eventId: string, queueEntryId: string, raw: string): QueueEntryMeta | null {
  const p = raw.split('|');
  if (p.length !== 7) return null;
  const [pid, journeyId, numberText, entryMode, enteredAtText, tokenHash, vrText] = p as [string, string, string, string, string, string, string];
  if (pid === '' || journeyId === '' || tokenHash === '') return null;
  if (entryMode !== 'LOBBY' && entryMode !== 'AFTER_OPEN') return null;
  const enteredAtMs = Number(enteredAtText);
  if (!Number.isSafeInteger(enteredAtMs) || enteredAtMs < 0) return null;
  const number = numberText === '' ? null : Number(numberText);
  if (number !== null && (!Number.isSafeInteger(number) || number < 1)) return null;
  if (vrText !== '0' && vrText !== '1') return null;
  return { eventId, queueEntryId, pid, journeyId, number, entryMode, enteredAtMs, tokenHash, verificationRequired: vrText === '1' };
}

/** 종료 때의 검증 경로. 추가 검증이 필요 없었으면 DIRECT, 필요했으면 verify 칸의 마지막 상태로 가른다 */
export function verifyRouteOf(meta: Pick<QueueEntryMeta, 'verificationRequired'>, verifyState: string | undefined): QueueEntryVerifyRoute {
  if (!meta.verificationRequired) return 'DIRECT';
  if (verifyState === 'PASSED') return 'CHALLENGE_PASSED';
  if (verifyState === 'BLOCKED') return 'BLOCKED';
  return 'CHALLENGE_FAILED';
}

/** Redis 원장 값과 종료 정보를 계약 모양으로 만든다 */
export function queueEntryRecordOf(meta: QueueEntryMeta, end: QueueEntryEnd): QueueEntryRecord {
  const admitted = end.reason === null;
  return {
    eventId: meta.eventId,
    queueEntryId: meta.queueEntryId,
    journeyId: meta.journeyId,
    pid: meta.pid,
    number: meta.number,
    entryMode: meta.entryMode,
    enteredAt: meta.enteredAtMs,
    firstEtaSec: admitted && end.firstEtaSec !== undefined ? end.firstEtaSec : null,
    turnAt: end.turnAtMs ?? null,
    admittedAt: admitted ? end.atMs : null,
    admissionJti: admitted ? (end.admissionJti ?? null) : null,
    removedAt: admitted ? null : end.atMs,
    removeReason: end.reason,
    verifyRoute: verifyRouteOf(meta, end.verifyState),
    eventKey: meta.queueEntryId,
  };
}
