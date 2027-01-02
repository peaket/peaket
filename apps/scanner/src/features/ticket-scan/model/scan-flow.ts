// 판정 → 기기 일련번호 → 스캔 큐 → 입장 상태 → 저장의 차례(offline-gate §6.4 '쓰는 차례', 계획 §3).
// 큐 쓰기는 strict다(ScanQueue.put이 트랜잭션 complete 뒤에 끝난다). 판정 중 예외는 다시 찍기다.
import { type EntryState, type PackageState, type PackageStore, withLocalEntry } from '../../../entities/event-package/index.ts';
import type { ScanQueue } from '../../../entities/scan-record/index.ts';
import { judgeScan, type JudgeOutcome, type PaperTicketListing } from './judge.ts';
import type { verifyQrSignature } from '../../../shared/lib/qr-v1.ts';
import type { ScanMode } from './verify-mode.ts';

/** openapi ScanEvent와 같은 칸(필요한 것만). versionVector는 판정 때의 저장 벡터다 */
export interface ScanEventBody {
  id: string;
  eventId: string;
  ticketId: string;
  scannerSessionId: string;
  direction: 'IN' | 'OUT';
  method: 'QR' | 'OVERRIDE' | 'VERIFY';
  result: 'PASS' | 'REJECT' | 'CHECK';
  reason?: string;
  overrideNote?: string;
  gateZone: string;
  keyId?: string;
  qrTimestamp?: string;
  paperTicket?: PaperTicketListing;
  scannedAtDevice: string;
  clockOffsetMs: number;
  knownSeq: number;
  deviceSeq: number;
  versionVector: PackageState['versionVector'];
}

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

/** UUIDv7: 시각 48비트 + 판 7 + 변형 10 + 난수 62비트 */
export function uuidV7(nowMs: number, random: (n: number) => Uint8Array = randomBytes): string {
  const b = new Uint8Array(16);
  b.set(random(16).slice(0, 16));
  let t = Math.floor(nowMs);
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function fromB64u(text: string): Uint8Array {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** 스태프 토큰 내용의 클레임 하나. 서명은 보지 않는다(서버가 본다). 없거나 글자가 아니거나 깨지면 undefined */
function tokenClaim(token: string, name: 'sid' | 'evt'): string | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const claim = (JSON.parse(new TextDecoder().decode(fromB64u(parts[1]!))) as Record<string, unknown>)[name];
    return typeof claim === 'string' ? claim : undefined;
  } catch {
    return undefined;
  }
}

/** 스캐너 세션 ID */
export const scannerSessionIdOf = (token: string): string | undefined => tokenClaim(token, 'sid');
/** 이 세션이 일하는 회차 */
export const eventIdOf = (token: string): string | undefined => tokenClaim(token, 'evt');

/** 판정 결과 하나를 openapi ScanEvent 본문으로 만든다. 1단계 거부에는 부르지 않는다 */
export function scanEventOf(i: {
  id: string;
  outcome: Exclude<JudgeOutcome, { result: 'RETRY' }>;
  state: PackageState;
  deviceSeq: number;
  scannerSessionId: string;
  nowMs: number;
  clockOffsetMs: number;
}): ScanEventBody {
  const o = i.outcome;
  return {
    id: i.id,
    eventId: i.state.eventId,
    ticketId: o.ticketId ?? '',
    scannerSessionId: i.scannerSessionId,
    direction: o.direction,
    method: 'QR',
    result: o.result,
    ...('reason' in o && o.reason !== undefined ? { reason: o.reason } : {}),
    gateZone: i.state.placement.gateZone,
    ...(o.keyId !== undefined ? { keyId: o.keyId } : {}),
    ...(o.qrTimestampMs !== undefined ? { qrTimestamp: new Date(o.qrTimestampMs).toISOString() } : {}),
    ...(o.paperTicket !== undefined ? { paperTicket: o.paperTicket } : {}),
    scannedAtDevice: new Date(i.nowMs + i.clockOffsetMs).toISOString(),
    clockOffsetMs: i.clockOffsetMs,
    knownSeq: i.state.lastSeq,
    deviceSeq: i.deviceSeq,
    versionVector: i.state.versionVector,
  };
}

/** 1단계 거부는 큐에 쓰지 않는다(티켓 ID가 없다). 판정 화면만 보인다 */
function firstStage(o: JudgeOutcome): boolean {
  return o.result === 'REJECT' && (o.reason === 'INVALID_QR' || o.reason === 'UNSUPPORTED_VERSION');
}

/** 기록 한 건을 쓰는 데 드는 것(스캔과 예외 통과가 같다) */
export interface ScanRecordDeps {
  state: PackageState;
  store: Pick<PackageStore, 'nextDeviceSeq' | 'saveEntry'>;
  queue: ScanQueue;
  nowMs: number;
  clockOffsetMs: number;
  scannerSessionId: string;
}

/**
 * 쓰는 차례(§6.4): deviceSeq → 스캔 큐(strict) → 입장 상태 → 그 티켓의 한 줄 저장. 던지지 않는다.
 * - deviceSeq나 큐 쓰기가 실패하면 recorded 거짓이고 상태가 그대로다. 부르는 쪽은 통과를 보이지 않는다
 * - 큐 뒤의 저장이 실패해도 기록은 큐에 있으므로 recorded 참이다(persisted 거짓)
 */
export async function recordScan(
  d: ScanRecordDeps,
  o: {
    id?: () => string;
    body(id: string, deviceSeq: number): ScanEventBody;
    /** 이 기록으로 입장·퇴장한 티켓. 입장 상태를 바꾸지 않는 기록이면 없다 */
    entered?: { ticketId: string; direction: 'IN' | 'OUT' };
  },
): Promise<{ state: PackageState; recorded: boolean; persisted: boolean }> {
  const correctedMs = d.nowMs + d.clockOffsetMs;
  try {
    const deviceSeq = await d.store.nextDeviceSeq();
    const id = o.id?.() ?? uuidV7(d.nowMs);
    const body = o.body(id, deviceSeq);
    await d.queue.put({
      id,
      eventId: body.eventId,
      ticketId: body.ticketId,
      keyId: body.keyId ?? '',
      scannedAtMs: correctedMs,
      payload: JSON.stringify(body),
      attempts: 0,
      nextAttemptAtMs: d.nowMs,
    });
  } catch {
    return { state: d.state, recorded: false, persisted: false };
  }
  if (!o.entered) return { state: d.state, recorded: true, persisted: true };
  const { ticketId, direction } = o.entered;
  const entry: EntryState = { lastDirection: direction, lastAtMs: correctedMs, gateZone: d.state.placement.gateZone, source: 'LOCAL' };
  const state = withLocalEntry(d.state, ticketId, entry);
  try {
    await d.store.saveEntry(state.eventId, ticketId, entry);
    return { state, recorded: true, persisted: true };
  } catch {
    return { state, recorded: true, persisted: false };
  }
}

/** 판정에 넘기는 값. 확인 스캔이 아니면 mode를 두지 않는다 */
export interface JudgeInput {
  raw: string;
  nowMs: number;
  clockOffsetMs: number;
  mode?: ScanMode;
}

/**
 * 한 번의 스캔. 던지지 않는다.
 * - 다시 찍기·1단계 거부: recorded 거짓, 큐에 쓰지 않고 상태 그대로
 * - 기록을 쓰지 못하면 다시 찍기
 * - 통과면 입장 상태를 바꾼다. 확인 스캔은 큐에 VERIFY로 남고 입장 상태를 바꾸지 않는다
 */
export async function runScan(
  d: ScanRecordDeps & {
    raw: string;
    mode?: ScanMode;
    id?: () => string;
    verify?: typeof verifyQrSignature;
    /** 판정 Worker가 있으면 그쪽 judgeScan 결과를 쓴다(화면 스레드 밖 판정) */
    judge?: (i: JudgeInput) => Promise<JudgeOutcome>;
  },
): Promise<{ outcome: JudgeOutcome; state: PackageState; recorded: boolean; persisted: boolean }> {
  const retry = { outcome: { result: 'RETRY' }, state: d.state, recorded: false, persisted: false } as const;
  const input: JudgeInput = { raw: d.raw, nowMs: d.nowMs, clockOffsetMs: d.clockOffsetMs, ...(d.mode ? { mode: d.mode } : {}) };
  let outcome: JudgeOutcome;
  try {
    outcome = await (d.judge ? d.judge(input) : judgeScan({ ...input, state: d.state, ...(d.verify ? { verify: d.verify } : {}) }));
  } catch {
    return retry;
  }
  if (outcome.result === 'RETRY' || firstStage(outcome)) return { ...retry, outcome };

  const judged = outcome;
  const verifying = d.mode === 'VERIFY';
  const written = await recordScan(d, {
    ...(d.id ? { id: d.id } : {}),
    body: (id, deviceSeq) => ({
      ...scanEventOf({ id, outcome: judged, state: d.state, deviceSeq, scannerSessionId: d.scannerSessionId, nowMs: d.nowMs, clockOffsetMs: d.clockOffsetMs }),
      ...(verifying ? { method: 'VERIFY' as const } : {}),
    }),
    ...(judged.result === 'PASS' && !verifying ? { entered: { ticketId: judged.ticketId, direction: judged.direction } } : {}),
  });
  return written.recorded ? { outcome, ...written } : retry;
}

/**
 * 같은 QR 글자가 windowMs 안에 다시 읽히면 버린다(카메라가 같은 화면을 여러 번 읽고, 두 장이 번갈아 읽히기도 한다).
 * 버릴 것이면 true. 지난 글자는 부를 때마다 지워 메모리에 쌓이지 않는다.
 */
export function createSameQrFilter(windowMs = 3_000): (raw: string, nowMs: number) => boolean {
  const seenAtMs = new Map<string, number>();
  return (raw, nowMs) => {
    for (const [text, atMs] of seenAtMs) if (nowMs - atMs >= windowMs) seenAtMs.delete(text);
    if (seenAtMs.has(raw)) return true;
    seenAtMs.set(raw, nowMs);
    return false;
  };
}
