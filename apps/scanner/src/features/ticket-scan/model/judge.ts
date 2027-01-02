// 스캐너 앱 판정 10단계(offline-gate §6.4 '스캐너 앱 판정 첫 구현', 계획 docs/review/plans/F-05-4.md §3).
// 휴대폰의 회전 QR(v1)과 매표소의 종이 표(v2, ADR-0648)를 읽는다.
// 순수 함수다. 판정 중 예외는 통과가 아니라 다시 찍기(RETRY)다(fail-closed).
import type { EntryState, PackageState, StoredTicket } from '../../../entities/event-package/index.ts';
import { isReadablePublicKey, parseQrV1, verifyQrSignature, type ScannedQr } from '../../../shared/lib/qr-v1.ts';
import { gateZoneTagOf, parseQrV2, type PaperQr } from '../../../shared/lib/qr-v2.ts';
import type { ScanMode } from './verify-mode.ts';

export type RejectReason =
  | 'INVALID_QR'
  | 'UNSUPPORTED_VERSION'
  | 'UNKNOWN_TICKET'
  | 'TICKET_CANCELLED'
  | 'KEY_REVOKED'
  | 'KEY_UNKNOWN'
  | 'BAD_SIGNATURE'
  | 'QR_EXPIRED'
  | 'WRONG_ZONE'
  | 'ALREADY_IN';
export type CheckReason = 'NO_EXIT_RECORD' | 'NO_ENTRY_RECORD';
/** 종이 표가 판정할 때 이 기기의 목록에 있었는가. 휴대폰 표에는 없는 칸이다(ADR-0726) */
export type PaperTicketListing = 'LISTED' | 'UNLISTED';
export type JudgeOutcome =
  /** 예외 통과는 QR 없이 통과하므로 keyId·qrTimestampMs가 없다. seatLabel과 초대권 표시는 목록에 있는 티켓일 때만 */
  | { result: 'PASS'; direction: 'IN' | 'OUT'; ticketId: string; keyId?: string; qrTimestampMs?: number; seatLabel?: string; invitation?: true; paperTicket?: PaperTicketListing }
  | { result: 'REJECT'; reason: RejectReason; direction: 'IN' | 'OUT'; ticketId?: string; keyId?: string; qrTimestampMs?: number; seatLabel?: string; ticketGateZone?: string; lastEntry?: EntryState; paperTicket?: PaperTicketListing }
  | { result: 'CHECK'; reason: CheckReason; direction: 'IN' | 'OUT'; ticketId: string; keyId: string; qrTimestampMs: number; seatLabel?: string; lastEntry?: EntryState; paperTicket?: PaperTicketListing }
  | { result: 'RETRY' };

type ScannedTicket = { direction: 'IN' | 'OUT'; ticketId: string; keyId: string; seatLabel?: string; invitation?: true; paperTicket?: PaperTicketListing };
/** 서명을 확인한 표. qrTimestampMs는 휴대폰 QR의 서명 시각이나 종이 표의 발권 시각이다 */
type SignedTicket = ScannedTicket & { qrTimestampMs: number };

/** 앱 판정 7단계의 허용 오차(±30초, offline-gate §3·§6.4) */
const QR_TOLERANCE_MS = 30_000;
/** 종이 표의 발권 시각이 스캐너의 보정 시각보다 앞서도 되는 만큼 [가정](offline-gate §6.4 '종이 표') */
const PAPER_ISSUED_AHEAD_MS = 2 * 60_000;
/** 거부로 닫는 티켓 상태(§6.4 3) */
export const CANCELLED_STATUSES: ReadonlySet<string> = new Set(['CANCEL_REQUESTED', 'REFUNDED', 'VOIDED']);
/** 통과로 여는 티켓 상태. 목록이 모르는 값은 다시 찍기다(§6.4 3) */
const OPEN_STATUSES = new Set(['ISSUED', 'ACTIVE', 'TRANSFER_PENDING', 'FLAGGED']);

const directionOf = (state: PackageState): 'IN' | 'OUT' => state.placement.mode;

/** 한국 시각(Asia/Seoul) HH:MM. 판정 문구의 시각은 이 표기를 쓴다(d5 §8.3 예 '19:02') */
function kstHourMinute(ms: number): string {
  const kst = new Date(ms + 9 * 3_600_000);
  const h = String(kst.getUTCHours()).padStart(2, '0');
  const m = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export interface JudgeScanInput {
  raw: string;
  state: PackageState;
  /** 기기 시각 */
  nowMs: number;
  /** 근무 준비가 잰 서버 오차. 보정 시각 = 기기 시각 + 오차 */
  clockOffsetMs: number;
  /** VERIFY(확인 스캔)는 9단계(입장 상태)를 보지 않는다(ADR-0521 결정 7) */
  mode?: ScanMode;
  verify?: typeof verifyQrSignature;
}

export async function judgeScan(i: JudgeScanInput): Promise<JudgeOutcome> {
  // 1. 풀기·형식 버전. 휴대폰 QR(v1)과 매표소 종이 표(v2)는 믿는 키와 시각 규칙이 달라 따로 판정한다
  const phone = parseQrV1(i.raw);
  if (phone.ok) return judgePhoneQr(i, phone.qr);
  const paper = parseQrV2(i.raw);
  if (paper.ok) return judgePaperQr(i, paper.qr);
  const unsupported = phone.reason === 'UNSUPPORTED_VERSION' && paper.reason === 'UNSUPPORTED_VERSION';
  return { result: 'REJECT', reason: unsupported ? 'UNSUPPORTED_VERSION' : 'INVALID_QR', direction: directionOf(i.state) };
}

async function judgePhoneQr(i: JudgeScanInput, qr: ScannedQr): Promise<JudgeOutcome> {
  const scanned = { direction: directionOf(i.state), ticketId: qr.ticketId, keyId: qr.keyId };
  // 2. 목록에 없는 티켓
  const ticket = i.state.tickets.get(qr.ticketId);
  if (!ticket) return { result: 'REJECT', reason: 'UNKNOWN_TICKET', ...scanned };
  // 3. 취소·환급·무효
  const listed = { ...scanned, seatLabel: ticket.seatLabel };
  const ended = endedOutcomeOf(ticket, listed);
  if (ended) return ended;
  // 4. 폐기된 키. 한 휴대폰의 키를 여러 표가 함께 쓰므로 이 표에서 유효한 키면 다른 표에서 폐기됐어도 받는다(ADR-0685)
  const key = ticket.keys.find((k) => k.keyId === qr.keyId);
  if (!key && i.state.revoked.has(qr.keyId)) return { result: 'REJECT', reason: 'KEY_REVOKED', ...listed };
  // 5. 유효 키가 아님(공개키가 없거나 읽히지 않아도 모르는 키다)
  if (!key || !key.publicKey || !isReadablePublicKey(key.publicKey)) return { result: 'REJECT', reason: 'KEY_UNKNOWN', ...listed };
  // 6. 서명 검증. 검증기가 던지면 다시 찍기
  let ok: boolean;
  try {
    ok = await (i.verify ?? verifyQrSignature)(key.publicKey, qr);
  } catch {
    return { result: 'RETRY' };
  }
  if (!ok) return { result: 'REJECT', reason: 'BAD_SIGNATURE', ...listed };
  const signed = { ...listed, qrTimestampMs: qr.timestampSec * 1000 };
  // 7. 시각 ±30초
  if (Math.abs(signed.qrTimestampMs - correctedMsOf(i)) > QR_TOLERANCE_MS) return { result: 'REJECT', reason: 'QR_EXPIRED', ...signed };
  // 8. 구역
  if (ticket.gateZone !== i.state.placement.gateZone) return { result: 'REJECT', reason: 'WRONG_ZONE', ...signed, ticketGateZone: ticket.gateZone };
  return entryOutcomeOf(i, signed);
}

/**
 * 매표소 종이 표(offline-gate §6.4 '종이 표', ADR-0648). 서버가 서명했으므로 목록보다 서명을 먼저 믿는다:
 * 방금 판 표는 끊긴 스캐너의 목록에 없지만, 서명·회차·구역이 맞으면 통과시킨다.
 */
async function judgePaperQr(i: JudgeScanInput, qr: PaperQr): Promise<JudgeOutcome> {
  const { state } = i;
  const ticket = state.tickets.get(qr.ticketId);
  const scanned = { direction: directionOf(state), ticketId: qr.ticketId, keyId: qr.keyId, paperTicket: ticket ? ('LISTED' as const) : ('UNLISTED' as const) };
  const key = state.paperKeys.find((k) => k.keyId === qr.keyId);
  if (!key || !isReadablePublicKey(key.publicKey)) return { result: 'REJECT', reason: 'KEY_UNKNOWN', ...scanned };
  if (qr.eventId !== state.eventId) return { result: 'REJECT', reason: 'UNKNOWN_TICKET', ...scanned };
  let ok: boolean;
  let gateZone: string | undefined;
  try {
    ok = await (i.verify ?? verifyQrSignature)(key.publicKey, qr);
    gateZone = ticket ? ticket.gateZone : await gateZoneByTag(state, qr.gateZoneTag);
  } catch {
    return { result: 'RETRY' };
  }
  if (!ok) return { result: 'REJECT', reason: 'BAD_SIGNATURE', ...scanned };
  const signed = { ...scanned, ...(ticket ? { seatLabel: ticket.seatLabel } : {}), ...(ticket?.invitation ? { invitation: true as const } : {}), qrTimestampMs: qr.issuedAtSec * 1000 };
  // 인쇄한 시각은 바뀌지 않아 ±30초로 보지 않는다. 아직 오지 않은 시각에 발권한 표만 거절한다
  if (signed.qrTimestampMs - correctedMsOf(i) > PAPER_ISSUED_AHEAD_MS) return { result: 'REJECT', reason: 'QR_EXPIRED', ...signed };
  const ended = ticket && endedOutcomeOf(ticket, signed);
  if (ended) return ended;
  // 온라인 표를 종이로 바꾼 뒤 다시 뽑았으면 앞서 뽑은 종이는 폐기된 휴대폰 QR과 같다(ADR-0708)
  if (ticket?.paperValidFromMs !== undefined && signed.qrTimestampMs < ticket.paperValidFromMs) return { result: 'REJECT', reason: 'KEY_REVOKED', ...signed };
  if (gateZone !== state.placement.gateZone) return { result: 'REJECT', reason: 'WRONG_ZONE', ...signed, ...(gateZone !== undefined ? { ticketGateZone: gateZone } : {}) };
  return entryOutcomeOf(i, signed);
}

/** 구역 표시가 같은 구역 이름. 이 스캐너의 배치 구역과 목록이 아는 구역에서 찾고, 모르는 구역이면 undefined다 */
async function gateZoneByTag(state: PackageState, tag: string): Promise<string | undefined> {
  for (const gateZone of [state.placement.gateZone, ...state.gateZones]) {
    if ((await gateZoneTagOf(gateZone)) === tag) return gateZone;
  }
  return undefined;
}

const correctedMsOf = (i: Pick<JudgeScanInput, 'nowMs' | 'clockOffsetMs'>): number => i.nowMs + i.clockOffsetMs;

/** 3. 취소·환급·무효면 거부, 목록이 모르는 상태면 다시 찍기, 들어갈 수 있는 표면 undefined */
function endedOutcomeOf(ticket: StoredTicket, scanned: ScannedTicket): JudgeOutcome | undefined {
  if (CANCELLED_STATUSES.has(ticket.status)) return { result: 'REJECT', reason: 'TICKET_CANCELLED', ...scanned };
  return OPEN_STATUSES.has(ticket.status) ? undefined : { result: 'RETRY' };
}

/** 9·10. 이 기기 기록과 변경분의 입장 상태를 보고 끝낸다. 확인 스캔은 입장 상태를 보지 않는다 */
function entryOutcomeOf(i: JudgeScanInput, signed: SignedTicket): JudgeOutcome {
  if (i.mode === 'VERIFY') return { result: 'PASS', ...signed };
  const lastEntry = i.state.entries.get(signed.ticketId);
  if (signed.direction === 'IN') {
    if (lastEntry && !i.state.reentryAllowed) return { result: 'REJECT', reason: 'ALREADY_IN', ...signed, lastEntry };
    if (lastEntry?.lastDirection === 'IN') return { result: 'CHECK', reason: 'NO_EXIT_RECORD', ...signed, lastEntry };
  } else if (!lastEntry || lastEntry.lastDirection === 'OUT') {
    return { result: 'CHECK', reason: 'NO_ENTRY_RECORD', ...signed, ...(lastEntry ? { lastEntry } : {}) };
  }
  return { result: 'PASS', ...signed };
}

/** 판정 화면 문구(d5 §8.3 판정 표) */
export function messageOf(o: JudgeOutcome): string {
  if (o.result === 'PASS') return '통과';
  if (o.result === 'RETRY') return '다시 찍어 주세요';
  if (o.result === 'CHECK') return o.reason === 'NO_EXIT_RECORD' ? '퇴장 기록 없음' : '입장 기록 없음';
  switch (o.reason) {
    case 'INVALID_QR':
    case 'UNSUPPORTED_VERSION':
      return '유효하지 않은 QR입니다';
    case 'UNKNOWN_TICKET':
      return '이 회차 티켓이 아니거나 발권되지 않은 티켓입니다';
    case 'TICKET_CANCELLED':
      return '취소되었거나 무효가 된 티켓입니다';
    case 'KEY_REVOKED':
      return '양도·취소·재발급된 티켓의 옛 QR입니다';
    case 'KEY_UNKNOWN':
      return '키가 아직 반영되지 않았습니다. 부스나 책임자에게 안내하세요';
    case 'BAD_SIGNATURE':
      return '위조가 의심됩니다';
    case 'QR_EXPIRED':
      return '유효시간이 지난 QR입니다';
    case 'WRONG_ZONE':
      return o.ticketGateZone === undefined ? '다른 게이트 티켓입니다' : `다른 게이트 티켓입니다(${o.ticketGateZone})`;
    case 'ALREADY_IN':
      return `이미 입장한 티켓입니다(${o.lastEntry ? kstHourMinute(o.lastEntry.lastAtMs) : '--:--'}, ${o.lastEntry?.gateZone ?? ''})`;
  }
}
