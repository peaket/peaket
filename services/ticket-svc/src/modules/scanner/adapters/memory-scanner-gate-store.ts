// 시험·로컬용 스캐너 목록·스캔·이상 표시 저장소. 운영은 DrizzleScannerGateStore다.
import { randomUUID } from 'node:crypto';
import { TicketEventOutbox, type DeviceKeyStore, type EntryScannedRecord, type TransferEventCodec, type TransferOutboxMessage } from '../../ticket/index.js';
import type { PlacementArea, ScannerGateStore, StaffScanCount } from '../domain/ports.js';
import { reviewHistoryOf, type GateFlagReview, type OverridePassReview, type OverrideReviewOutcome, type OverrideReviewResult, type PendingGateFlagCase } from '../domain/gate-flag-review.js';
import { ENTERABLE_TICKET_STATUSES, FALSE_REJECT_WINDOW_MS, RECENT_ENTRY_WINDOW_MS, entryTrendOf, type GateInsightCounts, type PartnerGateSummary } from '../domain/partner-gate.js';
import type {
  GateFlagAwareness,
  GateFlagKind,
  GateFlagPage,
  GateFlagStatus,
  GateFlagView,
  ScanBatchResult,
  ScanEventInput,
  ScanResult,
  ScannerChangesView,
  ScannerPackageSnapshot,
  ScannerTicketStatus,
  ScannerVersionVector,
} from '../domain/scanner-gate.js';
import { judgeExchangedPaper, KEY_OK, type KeyVerdict } from '../domain/key-verdict.js';

export interface ScannerGateTicketSeed {
  ticketId: string;
  eventId: string;
  /** ENTRY_SCANNED Outbox의 주문 칸(없으면 빈 값) */
  orderId?: string;
  /** ENTRY_SCANNED Outbox의 보유자 칸(없으면 빈 값) */
  accountId?: string;
  /** 매표소에서 판 종이 표인가(ticket.paper) */
  paper?: boolean;
  /** 초대권인가(ticket.invitation) */
  invitation?: boolean;
  /** 종이로 바꾼 온라인 표면 지금 유효한 종이의 발권 시각(ticket.paper_issued_at) */
  paperIssuedAtMs?: number;
  seatId: string;
  /** 사람이 읽는 좌석 이름(없으면 seatId로 물러난다, F-05-12 O-T2 ②) */
  seatLabel?: string;
  gateZone: string;
  status: ScannerTicketStatus;
  /** 취소 접수 시각. 있으면 이보다 이른 입장은 취소 뒤 입장으로 보지 않는다(C1-04) */
  cancelledAtMs?: number;
}

interface StoredScan extends Omit<ScanEventInput, 'result' | 'reason'> {
  result: ScanResult;
  reason?: string;
  receivedAt: string;
  flag: GateFlagKind | 'NONE';
  /** 그 기록으로 적은 SCAN_STATE 변경 번호(중복 입장의 갈림, offline-gate §7.1) */
  stateSeq?: number;
  /** 서버가 scannerSessionId로 정한 스태프 계정(C1-11) */
  staffAccountId?: string;
}

/** 보정 시각 = scannedAtDevice(이미 기기 시계 오차를 더한 값). 서버는 clockOffsetMs를 다시 더하지 않는다(offline-gate §7.1) */
const correctedMs = (s: Pick<ScanEventInput, 'scannedAtDevice'>): number => Date.parse(s.scannedAtDevice);
const orderOf = (a: Pick<ScanEventInput, 'scannedAtDevice' | 'deviceSeq'>, b: Pick<ScanEventInput, 'scannedAtDevice' | 'deviceSeq'>): number =>
  correctedMs(a) - correctedMs(b) || a.deviceSeq - b.deviceSeq;
/** 늦게 올라온 더 이른 입장이 중복으로 내릴 수 있는 기록. 예외 통과는 거부로 바꾸지 않는다(ADR-0521 결정 3) */
const demotable = (s: Pick<ScanEventInput, 'direction' | 'method'>): boolean => s.direction === 'IN' && s.method !== 'OVERRIDE';
/** 바로 앞에 입장이 끼어들면 '퇴장 기록 없음'이 되는 기록. 이미 표시된 기록은 다시 표시하지 않는다 */
const missesExit = (s: StoredScan): boolean => demotable(s) && s.flag !== 'NO_EXIT';
/** 마지막 보정 뒤 ±2분 [가정] 넘게 어긋나면 시각 불확실(offline-gate §7.1) */
const CLOCK_UNCERTAIN_MS = 2 * 60_000;

interface StoredFlag {
  flagId: string;
  eventId: string;
  ticketId: string;
  kind: GateFlagKind;
  awareness: GateFlagAwareness;
  status: GateFlagStatus;
  /** 이 표시를 만든 스캔(IR-06: 같은 티켓의 여러 예외 통과를 스캔별로 가른다) */
  scanEventId?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  /** CS 처리함 건으로 보낸 시각(gate_flag.case_opened_at 대역) */
  caseOpenedAtMs?: number;
  note?: string;
  createdAt: string;
}

interface StoredChange {
  seq: number;
  kind: string;
  payload: Record<string, unknown>;
}

const cursorOf = (createdAt: string, flagId: string): string => Buffer.from(JSON.stringify([Date.parse(createdAt), flagId]), 'utf8').toString('base64url');
const parseCursor = (raw: string): { atMs: number; flagId: string } | undefined => {
  try {
    const v: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'number' || typeof v[1] !== 'string') return undefined;
    return { atMs: v[0], flagId: v[1] };
  } catch {
    return undefined;
  }
};

type AcceptScansInput = Parameters<ScannerGateStore['acceptScans']>[0];

interface ScanContext {
  readonly scan: ScanEventInput;
  readonly ticket: ScannerGateTicketSeed | undefined;
  readonly key: KeyVerdict;
  /** 찍은 시각(보정 뒤) */
  readonly corrected: number;
  readonly placements: AcceptScansInput['placements'];
  readonly reentryAllowed: boolean;
  /** 그 표의 정상(PASS) 기록. 찍은 차례다 */
  readonly passRows: readonly StoredScan[];
  /** 찍은 시각의 바로 앞·뒤 기록 */
  readonly previous: StoredScan | undefined;
  readonly following: StoredScan | undefined;
}

interface ScanVerdict {
  readonly result: ScanResult;
  readonly reason: string | undefined;
  readonly kinds: readonly GateFlagKind[];
  /** 이 기록이 정상이 되어 중복으로 내려가는 기록 */
  readonly demoted: readonly StoredScan[];
  /** 이 기록이 끼어들어 '퇴장 기록 없음'이 된 바로 뒤 입장 */
  readonly noExitAfter?: StoredScan;
  /** 이 기록이 '중복 입장'일 때 견줄 정상 기록의 state_seq(null이면 옛 행) */
  readonly duplicateBase?: number | null;
}

const CANCELLED_STATUSES: ReadonlySet<ScannerTicketStatus> = new Set(['CANCEL_REQUESTED', 'REFUNDED', 'VOIDED']);
/** keyId 칸의 글(base64url 11자)을 8바이트로 푼다. 모양이 틀리면 undefined */
const keyIdBytesOf = (raw: string): Buffer | undefined => {
  const bytes = /^[A-Za-z0-9_-]{11}$/.test(raw) ? Buffer.from(raw, 'base64url') : undefined;
  return bytes?.length === 8 ? bytes : undefined;
};

/** 찍은 때의 키로 본다(운영 Drizzle 어댑터와 같은 규칙) */
function judgeKey(k: { scan: ScanEventInput; corrected: number; hasValidKeyId: boolean; isUnknown: boolean; revokedAtMs: number | undefined; ticket: ScannerGateTicketSeed | undefined }): KeyVerdict {
  if (!k.hasValidKeyId) return { bad: 'INVALID_QR', revokedPass: false };
  // 종이 표의 키는 표마다 등록하지 않는다. 서명은 스캐너가 목록의 paperKeys로 확인했다(ADR-0648)
  if (k.ticket?.paper) return KEY_OK;
  if (k.isUnknown) return k.ticket?.paperIssuedAtMs === undefined ? { bad: 'KEY_UNKNOWN', revokedPass: false } : judgeExchangedPaper(k.scan, k.ticket.paperIssuedAtMs);
  if (k.revokedAtMs === undefined || !(k.corrected >= k.revokedAtMs)) return KEY_OK;
  return k.scan.result === 'PASS' ? { revokedPass: true } : { bad: 'KEY_REVOKED', revokedPass: false };
}
/** 취소 접수 뒤의 입장만 취소다. 취소 시각보다 이른 기록은 정상 판정으로 넘긴다(C1-04). */
const isCancelledAt = (ticket: ScannerGateTicketSeed, corrected: number): boolean =>
  CANCELLED_STATUSES.has(ticket.status) && !(ticket.cancelledAtMs !== undefined && corrected < ticket.cancelledAtMs);
/** 이 기기가 티켓의 구역을 그 방향으로 맡은 적이 없거나, 다른 구역에서 찍었다고 적힌 기록인가. 지금 배치만 보면 배치를 바꾸기 전에 찍은 입장을 거절한다(ADR-0687) */
const isWrongGate = (ticket: ScannerGateTicketSeed, scan: ScanEventInput, placements: readonly PlacementArea[]): boolean =>
  (scan.gateZone !== undefined && scan.gateZone !== ticket.gateZone) || !placements.some((p) => p.gateZone === ticket.gateZone && p.mode === scan.direction);

const verdictOf = (result: ScanResult, reason: string | undefined, extra: Partial<Omit<ScanVerdict, 'result' | 'reason'>> = {}): ScanVerdict => ({
  result,
  reason,
  kinds: [],
  demoted: [],
  ...extra,
});

/** 올라온 기록 한 건을 티켓·키·배치·앞뒤 기록과 견줘 다시 판정한다. 아래 가지는 차례가 뜻이다(취소가 확인·예외 통과보다, 그 둘이 키·구역보다 먼저) */
function judgeScan(c: ScanContext): ScanVerdict {
  const { scan, ticket } = c;
  const asScanned = verdictOf(scan.result, scan.reason);
  if (!ticket) return verdictOf('REJECT', 'UNKNOWN_TICKET');
  if (isCancelledAt(ticket, c.corrected)) return judgeCancelled(c);
  if (scan.method === 'VERIFY') return verdictOf('CHECK', 'VERIFY_ONLY');
  if (scan.method === 'OVERRIDE') return judgeOverride(c);
  if (c.key.bad) return verdictOf('REJECT', c.key.bad);
  if (c.placements && isWrongGate(ticket, scan, c.placements)) return verdictOf('REJECT', 'WRONG_ZONE');
  if (scan.direction === 'OUT') return c.previous?.direction === 'IN' ? asScanned : verdictOf('CHECK', 'NO_ENTRY_RECORD');
  if (c.reentryAllowed && scan.result !== 'REJECT') return judgeReentry(c);
  if (scan.result === 'PASS') return judgeSingleEntry(c);
  return asScanned;
}

function judgeCancelled({ scan, key, passRows }: ScanContext): ScanVerdict {
  const kinds: GateFlagKind[] = scan.direction === 'IN' ? ['AFTER_CANCEL'] : [];
  // 취소를 모르는 스캐너가 이미 들여보낸 사람은 입장으로 센다: 거절로 두면 '입장 기록 없음'이 되어 환급되고 CS가 취소를 무효로 할 수 없다(ADR-0545).
  // 스캐너가 거절했거나, 키가 틀렸거나, 앞선 입장이 이미 있거나, 예외 통과(ADR-0521 결정 3)면 거절로 남긴다
  const letIn = scan.direction === 'IN' && scan.result === 'PASS' && scan.method !== 'VERIFY' && scan.method !== 'OVERRIDE' && !key.bad && !passRows.some((s) => s.direction === 'IN');
  return letIn ? verdictOf(scan.result, scan.reason, { kinds }) : verdictOf('REJECT', 'TICKET_CANCELLED', { kinds });
}

/**
 * 예외 통과는 구역·모드·재입장·이미 입장으로 거부하지 않는다(offline-gate §7.1, ADR-0521 결정 3).
 * 재입장 불허 회차에서 그보다 늦은 QR 입장이 먼저 올라와 있으면 그 기록을 중복으로 내린다.
 */
function judgeOverride({ scan, reentryAllowed, passRows, following }: ScanContext): ScanVerdict {
  if (scan.direction !== 'IN') return verdictOf('PASS', scan.reason);
  if (!reentryAllowed) return verdictOf('PASS', scan.reason, { demoted: passRows.filter((old) => demotable(old) && orderOf(scan, old) < 0) });
  return verdictOf('PASS', scan.reason, following && missesExit(following) ? { noExitAfter: following } : {});
}

/** 재입장을 허용하는 회차의 QR 입장: 바로 앞이 입장이면 퇴장 기록이 빠진 것이고, 두 입장 사이에 끼어들면 뒤 입장이 그렇게 된다 */
function judgeReentry({ scan, previous, following }: ScanContext): ScanVerdict {
  if (previous?.direction === 'IN') return verdictOf('CHECK', 'NO_EXIT_RECORD', { kinds: ['NO_EXIT'] });
  return verdictOf(scan.result, scan.reason, scan.result === 'PASS' && following && missesExit(following) ? { noExitAfter: following } : {});
}

/** 재입장을 허용하지 않는 회차의 QR 입장: 찍은 시각이 가장 이른 기록 하나만 정상이다 */
function judgeSingleEntry({ scan, passRows }: ScanContext): ScanVerdict {
  const firstIn = passRows.find((s) => s.direction === 'IN');
  if (!firstIn) return verdictOf(scan.result, scan.reason);
  // 시각과 번호가 모두 같으면 먼저 저장된 기록이 정상이다. 옛 행(state_seq 없음)은 PG와 같이 null로 넘겨 CONCURRENT가 되게 한다(offline-gate §7.1, IR-06)
  if (orderOf(scan, firstIn) >= 0) return verdictOf('REJECT', 'ALREADY_IN', { kinds: ['DUPLICATE'], duplicateBase: firstIn.stateSeq ?? null });
  // 늦게 올라온 더 이른 기록이 정상이 된다. 먼저 통과했던 뒤 기록은 중복으로 내린다(C1-03).
  return verdictOf(scan.result, scan.reason, { demoted: passRows.filter(demotable) });
}

/** 판정과 별개로 세션·마감·시계·목록 판으로 다는 이상 표시. 첫 표시가 scan_event.flag가 되므로 차례를 지킨다 */
function contextFlagsOf(i: AcceptScansInput, scan: ScanEventInput, o: { corrected: number; closedAtMs: number | undefined; staleVersion: boolean }): GateFlagKind[] {
  const kinds: GateFlagKind[] = [];
  if (isOutOfSession(i, scan, o.corrected)) kinds.push('OUT_OF_SESSION');
  // '마감 뒤 도착'은 받은 시각이 마감 행의 시각보다 뒤일 때다(offline-gate §7.3). 마감 행이 없으면 표시하지 않는다.
  // core 사본의 entryClosesAtMs나 보정 시각으로 물러나지 않는다(운영 Drizzle 어댑터와 같은 규칙, IR-12)
  if (o.closedAtMs !== undefined && i.nowMs > o.closedAtMs) kinds.push('AFTER_CLOSE');
  if (scan.clockOffsetMs !== undefined && Math.abs(scan.clockOffsetMs) > CLOCK_UNCERTAIN_MS) kinds.push('TIME_UNCERTAIN');
  if (o.staleVersion) kinds.push('STALE_VERSION');
  if (scan.method === 'OVERRIDE') kinds.push('OVERRIDE_REVIEW');
  return kinds;
}

/** 세션을 알면 그 유효 창으로, 모르면 지금 세션 ID와 같은지로 본다 */
function isOutOfSession(i: AcceptScansInput, scan: ScanEventInput, corrected: number): boolean {
  const session = i.sessions?.[scan.scannerSessionId];
  if (!session) return i.sessionId === undefined || scan.scannerSessionId !== i.sessionId;
  return session.validFromMs !== undefined && session.validUntilMs !== undefined && (corrected < session.validFromMs || corrected > session.validUntilMs);
}

/** 서버가 scannerSessionId로 정한 스태프 계정(C1-11). 세션이 알려 준 계정이 먼저다 */
function staffAccountOf(i: AcceptScansInput, scan: ScanEventInput): string | undefined {
  return i.sessions?.[scan.scannerSessionId]?.accountId ?? (scan.scannerSessionId === i.sessionId ? i.staffAccountId : undefined);
}

export class MemoryScannerGateStore implements ScannerGateStore {
  readonly tickets = new Map<string, ScannerGateTicketSeed>();
  readonly scans = new Map<string, StoredScan>();
  readonly flags = new Map<string, StoredFlag>();
  readonly changeLog = new Map<string, StoredChange[]>();
  readonly seq = new Map<string, number>();
  /** 회차 입장 정책 사본(scanner_event_policy). policySeq는 마지막 POLICY 변경 번호다 */
  readonly policy = new Map<string, { reentryAllowed: boolean; policySeq: number }>();
  /**
   * 시험·로컬용 마감 행 대역(entry_close.closed_at). 운영은 DrizzleScannerGateStore가 표에서 읽는다.
   * 마감 행이 없으면 '마감 뒤 도착' 표시를 만들지 않는다(운영과 같은 규칙, IR-12).
   */
  readonly entryCloses = new Map<string, number>();
  /** 시험·로컬용 부스 재발급 건수 대역(booth_authorization USED). 운영은 DrizzleScannerGateStore가 표에서 센다 */
  readonly boothCounts = new Map<string, number>();
  /** 시험·로컬용 trade.tickets Outbox 대역(운영은 outbox 표에 쓴다) */
  readonly events: TransferOutboxMessage[] = [];
  readonly #outbox: TicketEventOutbox;
  readonly #policyChains = new Map<string, Promise<unknown>>();

  constructor(
    private readonly deviceKeys?: DeviceKeyStore & { revokedAtMs(ticketId: string, keyId: Uint8Array): Promise<number | undefined> },
    options: { readonly outboxCodec?: TransferEventCodec } = {},
  ) {
    this.#outbox = new TicketEventOutbox(options.outboxCodec === undefined ? {} : { codec: options.outboxCodec });
  }

  seedTicket(t: ScannerGateTicketSeed): void {
    this.tickets.set(t.ticketId, { ...t });
  }

  /** 시험·로컬: 마감 행이 있다고 심는다(entry_close.closed_at 대역) */
  seedEntryClose(eventId: string, closedAtMs: number): void {
    this.entryCloses.set(eventId, closedAtMs);
  }

  /** 시험·로컬: 부스 재발급 사용 건수를 심는다(booth_authorization USED 대역) */
  seedBoothAuthorizations(eventId: string, count: number): void {
    this.boothCounts.set(eventId, count);
  }

  #appendChange(eventId: string, kind: string, payload: Record<string, unknown>): number {
    const seq = (this.seq.get(eventId) ?? 0) + 1;
    this.seq.set(eventId, seq);
    const list = this.changeLog.get(eventId) ?? [];
    list.push({ seq, kind, payload });
    this.changeLog.set(eventId, list);
    return seq;
  }

  /** 배치 저장소가 같은 변경 기록·일련번호를 쓰게 연다(시험·로컬). 운영은 DrizzleScannerShiftStore가 같은 트랜잭션에서 적는다 */
  appendChange(eventId: string, kind: string, payload: Record<string, unknown>): number {
    return this.#appendChange(eventId, kind, payload);
  }

  lastSeq(eventId: string): number {
    return this.seq.get(eventId) ?? 0;
  }

  #versionVector(eventId: string, nowMs: number) {
    const list = this.changeLog.get(eventId) ?? [];
    const lastOf = (...kinds: string[]) => list.filter((c) => kinds.includes(c.kind)).at(-1)?.seq ?? 0;
    return {
      eventId,
      seq: this.seq.get(eventId) ?? 0,
      ticketSeq: lastOf('TICKET_ISSUED', 'TICKET_STATUS'),
      keySeq: lastOf('KEY_REGISTERED', 'KEY_REVOKED'),
      policySeq: lastOf('POLICY'),
      placementSeq: lastOf('PLACEMENT'),
      flagSeq: lastOf('FLAG'),
      issuedAt: new Date(nowMs).toISOString(),
      maxOfflineMs: 0,
    };
  }

  async versionVector(eventId: string, nowMs: number): Promise<ScannerVersionVector> {
    return this.#versionVector(eventId, nowMs);
  }

  /** 정책 사본을 core 값과 견준다. 같은 바뀜이 겹쳐도 POLICY는 한 줄이다 */
  syncPolicy(i: { eventId: string; coreReentryAllowed?: boolean; atMs: number }): Promise<{ reentryAllowed?: boolean; changedSeq?: number }> {
    const prev = this.#policyChains.get(i.eventId) ?? Promise.resolve();
    const next = prev.then(
      () => this.#syncPolicy(i),
      () => this.#syncPolicy(i),
    );
    this.#policyChains.set(
      i.eventId,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  #syncPolicy(i: { eventId: string; coreReentryAllowed?: boolean }): { reentryAllowed?: boolean; changedSeq?: number } {
    const copy = this.policy.get(i.eventId);
    if (!copy) {
      if (i.coreReentryAllowed === undefined) return {};
      this.policy.set(i.eventId, { reentryAllowed: i.coreReentryAllowed, policySeq: 0 });
      return { reentryAllowed: i.coreReentryAllowed };
    }
    if (i.coreReentryAllowed === undefined || i.coreReentryAllowed === copy.reentryAllowed) return { reentryAllowed: copy.reentryAllowed };
    const seq = this.#appendChange(i.eventId, 'POLICY', { v: 1, reentryAllowed: i.coreReentryAllowed });
    this.policy.set(i.eventId, { reentryAllowed: i.coreReentryAllowed, policySeq: seq });
    return { reentryAllowed: i.coreReentryAllowed, changedSeq: seq };
  }

  async package(i: { eventId: string; nowMs: number }): Promise<ScannerPackageSnapshot> {
    const tickets = [...this.tickets.values()].filter((t) => t.eventId === i.eventId).sort((a, b) => a.ticketId.localeCompare(b.ticketId));
    const zones = [...new Set(tickets.map((t) => t.gateZone).filter((z) => z !== ''))].sort();
    const keysByTicket = this.deviceKeys ? await this.deviceKeys.activeKeysByEvent(i.eventId) : new Map<string, { keyId: string; publicKey: string }[]>();
    const revokedKeyIds = this.deviceKeys ? await this.deviceKeys.revokedKeyIdsByEvent(i.eventId) : [];
    const views = tickets.map((t) => {
      const last = this.#latestScan(t.ticketId);
      return {
        ticketId: t.ticketId,
        gateZone: t.gateZone,
        seatLabel: t.seatLabel ?? t.seatId,
        ...(t.invitation ? { invitation: true } : {}),
        status: t.status,
        keys: keysByTicket.get(t.ticketId) ?? [],
        ...(t.paperIssuedAtMs === undefined ? {} : { paperValidFrom: new Date(t.paperIssuedAtMs).toISOString() }),
        ...(last && last.method !== 'VERIFY'
          ? {
              scanState: {
                lastDirection: last.direction,
                lastAt: last.scannedAtDevice,
                ...(last.gateZone ? { lastGateZone: last.gateZone } : {}),
              },
            }
          : {}),
      };
    });
    return {
      eventId: i.eventId,
      reentryAllowed: false,
      gateZones: zones,
      serverTime: new Date(i.nowMs).toISOString(),
      tickets: views,
      revokedKeyIds,
      lastSeq: this.seq.get(i.eventId) ?? 0,
      versionVector: this.#versionVector(i.eventId, i.nowMs),
    };
  }

  async changes(i: { eventId: string; after: number; limit: number; nowMs?: number }): Promise<ScannerChangesView> {
    const all = (this.changeLog.get(i.eventId) ?? []).filter((c) => c.seq > i.after).sort((a, b) => a.seq - b.seq);
    const page = all.slice(0, i.limit);
    return {
      changes: page.map((c) => ({ seq: c.seq, kind: c.kind, payload: c.payload })),
      // 페이지 끝 번호를 커서로 준다(C1-05).
      lastSeq: page.length > 0 ? page.at(-1)!.seq : i.after,
      hasMore: all.length > i.limit,
      versionVector: this.#versionVector(i.eventId, i.nowMs ?? Date.now()),
    };
  }

  async acceptScans(i: AcceptScansInput): Promise<ScanBatchResult> {
    const acceptedIds: string[] = [];
    const duplicateIds: string[] = [];
    const createdFlags: GateFlagView[] = [];
    /** 같은 묶음 안에서 뒤 기록이 앞 기록을 내리면(C1-03) 내보내기 전에 판정을 고친다 */
    const outboxByScan = new Map<string, EntryScannedRecord>();
    const stale = new Set(i.staleVersionIds ?? []);
    for (const scan of i.scans) {
      if (this.scans.has(scan.id)) {
        acceptedIds.push(scan.id);
        duplicateIds.push(scan.id);
        continue;
      }
      const known = this.tickets.get(scan.ticketId);
      const corrected = correctedMs(scan);
      const records = this.#orderedScans(scan.ticketId);
      // 키를 볼 저장소가 있고 keyId 모양이 맞을 때만 기다린다. 그 밖에는 기다리지 않고 저장까지 간다(같은 ID가 겹쳐 들어올 틈을 늘리지 않는다)
      const keyId = scan.keyId === undefined ? undefined : keyIdBytesOf(scan.keyId);
      const keyState = keyId && this.deviceKeys ? await this.deviceKeys.keyState(scan.ticketId, new Uint8Array(keyId)) : 'UNKNOWN';
      const revokedAtMs = keyId && keyState === 'REVOKED' ? ((await this.deviceKeys?.revokedAtMs(scan.ticketId, new Uint8Array(keyId))) ?? 0) : undefined;
      const key = scan.keyId === undefined ? KEY_OK : judgeKey({ scan, corrected, hasValidKeyId: keyId !== undefined, isUnknown: keyState === 'UNKNOWN', revokedAtMs, ticket: known });
      // 늦게 올라온 기록은 찍은 시각의 바로 앞·뒤 기록과 견준다(운영 Drizzle 어댑터와 같은 규칙).
      // 이미 '퇴장 기록 없음'이 붙은 입장과 '입장 기록 없음'으로 받은 퇴장도 순서에 든다: 빼면 그 뒤 입장을 놓치거나, 출구 기록이 입구 기록보다 먼저 올라온 정상 관객에게 표시가 붙는다
      const verdict = judgeScan({
        scan,
        ticket: known?.eventId === i.eventId ? known : undefined,
        key,
        corrected,
        placements: i.placements,
        reentryAllowed: i.reentryAllowed === true,
        passRows: records.filter((s) => s.result === 'PASS'),
        previous: records.filter((old) => orderOf(scan, old) >= 0).at(-1),
        following: records.find((old) => orderOf(scan, old) < 0),
      });
      const { result, reason } = verdict;
      const staleVersion = stale.has(scan.id) || key.revokedPass;
      const kinds = [...verdict.kinds, ...contextFlagsOf(i, scan, { corrected, closedAtMs: this.entryCloses.get(i.eventId), staleVersion })];
      const staffAccountId = staffAccountOf(i, scan);
      const stored: StoredScan = {
        ...scan,
        result,
        ...(reason !== undefined ? { reason } : {}),
        ...(staffAccountId !== undefined ? { staffAccountId } : {}),
        receivedAt: new Date(i.nowMs).toISOString(),
        flag: kinds[0] ?? 'NONE',
      };
      this.scans.set(scan.id, stored);
      acceptedIds.push(scan.id);
      for (const kind of kinds) {
        createdFlags.push(this.#raiseFlag(i, { ticketId: scan.ticketId, kind, knownSeq: scan.knownSeq, scanId: scan.id, awarenessBase: kind === 'DUPLICATE' ? verdict.duplicateBase : undefined }));
      }
      let stateSeq: number | undefined;
      if (result === 'PASS' && scan.method !== 'VERIFY') {
        stateSeq = this.#appendChange(i.eventId, 'SCAN_STATE', {
          v: 1,
          ticketId: scan.ticketId,
          direction: scan.direction,
          scannedAtDevice: scan.scannedAtDevice,
          gateZone: scan.gateZone ?? known?.gateZone ?? '',
          deviceId: i.deviceId,
        });
        // 이 기록이 적은 SCAN_STATE 변경 번호(중복 입장의 갈림이 이 값과 견준다, C1-03)
        this.scans.set(scan.id, { ...stored, stateSeq });
      }
      const amend = (old: StoredScan, to: { readonly result: ScanResult; readonly reason: string; readonly flag: GateFlagKind }): void => {
        this.scans.set(old.id, { ...old, ...to });
        // 내려간 기록은 새로 정상이 된 기록의 state_seq와 견준다
        createdFlags.push(this.#raiseFlag(i, { ticketId: old.ticketId, kind: to.flag, knownSeq: old.knownSeq, scanId: old.id, awarenessBase: stateSeq ?? null }));
        const before = outboxByScan.get(old.id);
        if (before) outboxByScan.set(old.id, { ...before, scanResult: to.result, reason: to.reason });
      };
      for (const old of verdict.demoted) amend(old, { result: 'REJECT', reason: 'ALREADY_IN', flag: 'DUPLICATE' });
      if (verdict.noExitAfter) amend(verdict.noExitAfter, { result: 'CHECK', reason: 'NO_EXIT_RECORD', flag: 'NO_EXIT' });
      outboxByScan.set(scan.id, {
        scanId: scan.id,
        ticketId: scan.ticketId,
        eventId: i.eventId,
        orderId: known?.orderId ?? '',
        accountId: known?.accountId ?? '',
        scanResult: result,
        ...(reason === undefined ? {} : { reason }),
        gateZone: scan.gateZone ?? known?.gateZone ?? '',
        direction: scan.direction,
        scannedAtMs: corrected,
        occurredAtMs: corrected,
      });
    }
    this.events.push(...[...outboxByScan.values()].flatMap((e) => this.#outbox.entryScanned(e)));
    for (const { flagId, ticketId, gateZone } of createdFlags) this.events.push(...this.#outbox.scanFlagged(this.#incidentOf(i.eventId, ticketId, i.nowMs), { flagId, gateZone }));
    return { acceptedIds, flags: createdFlags, resyncRequired: stale.size > 0, staleIds: [...stale], duplicateIds };
  }

  #incidentOf(eventId: string, ticketId: string, occurredAtMs: number) {
    const ticket = this.tickets.get(ticketId);
    return { ticketId, eventId, orderId: ticket?.orderId ?? '', accountId: ticket?.accountId ?? null, occurredAtMs };
  }

  /** 이상 표시를 만들고 FLAG 변경분을 적는다 */
  #raiseFlag(i: AcceptScansInput, f: { ticketId: string; kind: GateFlagKind; knownSeq: number; scanId: string; awarenessBase: number | null | undefined }): GateFlagView {
    const flag = this.#createFlag(i.eventId, f.ticketId, f.kind, f.knownSeq, i.nowMs, f.awarenessBase, f.scanId);
    const view = this.#flagView(flag);
    this.#appendChange(i.eventId, 'FLAG', { v: 1, flagId: flag.flagId, ticketId: flag.ticketId, kind: flag.kind, status: flag.status });
    return view;
  }

  async listFlags(i: { eventId: string; gateZone?: string; cursor?: string; limit: number }): Promise<GateFlagPage> {
    const cursor = i.cursor ? parseCursor(i.cursor) : undefined;
    // 요청한 기기의 배치 구역과 티켓 구역이 같은 표시만. 사후 검토 표시(OVERRIDE_REVIEW)는 넣지 않는다(offline-gate §7.2, C1-16).
    // 구역을 모르는 단위 조립은 예전처럼 거르지 않는다(HTTP 경로는 배치가 없으면 409라 늘 구역이 있다)
    const all = [...this.flags.values()]
      .filter((f) => f.eventId === i.eventId)
      .filter((f) => i.gateZone === undefined || (f.kind !== 'OVERRIDE_REVIEW' && this.tickets.get(f.ticketId)?.gateZone === i.gateZone))
      .sort((a, b) => (Date.parse(b.createdAt) - Date.parse(a.createdAt)) || b.flagId.localeCompare(a.flagId));
    const filtered = cursor ? all.filter((f) => Date.parse(f.createdAt) < cursor.atMs || (Date.parse(f.createdAt) === cursor.atMs && f.flagId < cursor.flagId)) : all;
    const page = filtered.slice(0, i.limit);
    const last = page.at(-1);
    return { items: page.map((f) => this.#flagView(f)), ...(filtered.length > i.limit && last ? { nextCursor: cursorOf(last.createdAt, last.flagId) } : {}) };
  }

  async flagRef(flagId: string): Promise<{ eventId: string; kind: GateFlagKind } | undefined> {
    const flag = this.flags.get(flagId);
    return flag && { eventId: flag.eventId, kind: flag.kind };
  }

  async countDuplicateFlags(i: { eventId: string; sinceMs: number }): Promise<number> {
    return [...this.flags.values()].filter((f) => f.eventId === i.eventId && f.kind === 'DUPLICATE' && Date.parse(f.createdAt) >= i.sinceMs).length;
  }

  async countOpenFlags(eventIds: readonly string[]): Promise<number> {
    const wanted = new Set(eventIds);
    let n = 0;
    for (const f of this.flags.values()) if (f.status === 'OPEN' && wanted.has(f.eventId)) n++;
    return n;
  }

  async gateSummary(eventId: string): Promise<PartnerGateSummary> {
    const enteredByZone = new Map<string, Set<string>>();
    const rejectsByReason: Record<string, number> = {};
    const checksByReason: Record<string, number> = {};
    let overrideCount = 0;
    for (const s of this.scans.values()) {
      if (s.eventId !== eventId) continue;
      if (s.method === 'OVERRIDE') overrideCount++;
      const zone = s.gateZone ?? '';
      if (s.direction === 'IN' && s.result === 'PASS' && s.method !== 'VERIFY' && zone !== '') enteredByZone.set(zone, (enteredByZone.get(zone) ?? new Set()).add(s.ticketId));
      if (s.result === 'REJECT' && s.reason !== undefined) rejectsByReason[s.reason] = (rejectsByReason[s.reason] ?? 0) + 1;
      if (s.result === 'CHECK' && s.method !== 'VERIFY' && s.reason !== undefined) checksByReason[s.reason] = (checksByReason[s.reason] ?? 0) + 1;
    }
    const ticketsByZone: Record<string, number> = {};
    for (const t of this.tickets.values()) {
      if (t.eventId !== eventId || t.gateZone === '' || !(ENTERABLE_TICKET_STATUSES as readonly string[]).includes(t.status)) continue;
      ticketsByZone[t.gateZone] = (ticketsByZone[t.gateZone] ?? 0) + 1;
    }
    const openFlags = [...this.flags.values()].filter((f) => f.eventId === eventId && f.status === 'OPEN').length;
    const closedAtMs = this.entryCloses.get(eventId);
    return {
      entriesByZone: Object.fromEntries([...enteredByZone].map(([zone, tickets]) => [zone, tickets.size])),
      ticketsByZone,
      rejectsByReason,
      checksByReason,
      openFlags,
      boothCount: this.boothCounts.get(eventId) ?? 0,
      overrideCount,
      ...(closedAtMs !== undefined ? { entryClosedAtMs: closedAtMs } : {}),
    };
  }

  async staffScanCounts(i: { eventId: string; accountIds: readonly string[] }): Promise<StaffScanCount[]> {
    const wanted = new Set(i.accountIds);
    const counts = new Map<string, StaffScanCount>();
    for (const s of this.scans.values()) {
      if (s.eventId !== i.eventId || s.staffAccountId === undefined || !wanted.has(s.staffAccountId)) continue;
      const count = counts.get(s.staffAccountId) ?? { accountId: s.staffAccountId, scans: 0, overrides: 0 };
      if (s.method === 'QR') count.scans++;
      if (s.method === 'OVERRIDE') count.overrides++;
      counts.set(s.staffAccountId, count);
    }
    return [...counts.values()];
  }

  /** 시험·로컬 대역은 입장 키 등록·미보고 건·변경 시각을 갖지 않아 그 칸은 비거나 0이다(운영은 DrizzleScannerGateStore가 표에서 읽는다) */
  async gateInsights({ eventId, nowMs }: { eventId: string; nowMs: number }): Promise<GateInsightCounts> {
    const scans = [...this.scans.values()].filter((s) => s.eventId === eventId);
    const passes = scans.filter((s) => s.result === 'PASS' && s.method !== 'VERIFY');
    const recentEntriesByZone: Record<string, number> = {};
    for (const s of passes) {
      const agoMs = nowMs - correctedMs(s);
      if (s.direction !== 'IN' || !s.gateZone || agoMs < 0 || agoMs >= RECENT_ENTRY_WINDOW_MS) continue;
      recentEntriesByZone[s.gateZone] = (recentEntriesByZone[s.gateZone] ?? 0) + 1;
    }
    const passedAfter = (r: StoredScan): boolean =>
      passes.some((p) => p.method === 'QR' && p.ticketId === r.ticketId && p.direction === r.direction && correctedMs(p) > correctedMs(r) && correctedMs(p) - correctedMs(r) <= FALSE_REJECT_WINDOW_MS);
    const openFlagsByKind: Record<string, number> = {};
    for (const f of this.flags.values()) if (f.eventId === eventId && f.status === 'OPEN') openFlagsByKind[f.kind] = (openFlagsByKind[f.kind] ?? 0) + 1;
    // Map은 받은 차례를 지킨다
    const byLead = new Map<string, number>();
    for (const s of scans) if (s.method === 'OVERRIDE' && s.staffAccountId !== undefined) byLead.set(s.staffAccountId, (byLead.get(s.staffAccountId) ?? 0) + 1);
    const entries = passes.filter((s) => s.direction === 'IN' && correctedMs(s) <= nowMs).map((s) => ({ zone: s.gateZone ?? '', atMs: correctedMs(s), count: 1 }));
    return {
      recentEntriesByZone,
      entryTrend: entryTrendOf(entries, nowMs),
      falseRejectCandidates: scans.filter((s) => s.result === 'REJECT' && s.method !== 'VERIFY' && passedAfter(s)).length,
      openFlagsByKind,
      overridesByLead: [...byLead.values()],
      unreportedDevices: 0,
      recentChangeTimesMs: [],
    };
  }

  async resolveFlag(i: { eventId: string; flagId: string; status: GateFlagStatus; note?: string; resolvedBy: string; nowMs: number }): Promise<GateFlagView | undefined> {
    const flag = this.flags.get(i.flagId);
    if (!flag || flag.eventId !== i.eventId) return undefined;
    const next: StoredFlag = { ...flag, status: i.status, resolvedBy: i.resolvedBy, resolvedAt: new Date(i.nowMs).toISOString(), ...(i.note !== undefined ? { note: i.note } : {}) };
    this.flags.set(i.flagId, next);
    this.#appendChange(i.eventId, 'FLAG', { v: 1, flagId: next.flagId, ticketId: next.ticketId, kind: next.kind, status: next.status });
    this.events.push(...this.#outbox.scanFlagResolved(this.#incidentOf(i.eventId, next.ticketId, i.nowMs), { flagId: next.flagId, status: next.status }));
    return this.#flagView(next);
  }

  async pendingFlagCases(limit: number): Promise<PendingGateFlagCase[]> {
    const pending: PendingGateFlagCase[] = [];
    for (const f of this.flags.values()) {
      if (f.caseOpenedAtMs !== undefined) continue;
      const closedAtMs = this.entryCloses.get(f.eventId);
      if ((f.status === 'SUSPECT' || f.status === 'UNDETERMINED') && f.resolvedAt !== undefined) pending.push({ flagId: f.flagId, eventId: f.eventId, category: f.status, dueBaseAtMs: Date.parse(f.resolvedAt) });
      else if (f.kind === 'OVERRIDE_REVIEW' && f.status === 'OPEN' && closedAtMs !== undefined) pending.push({ flagId: f.flagId, eventId: f.eventId, category: 'OVERRIDE_REVIEW', dueBaseAtMs: Math.max(closedAtMs, Date.parse(f.createdAt)) });
    }
    return pending.sort((a, b) => a.dueBaseAtMs - b.dueBaseAtMs || (a.flagId < b.flagId ? -1 : 1)).slice(0, limit);
  }

  async recordOverrideReview(i: { flagId: string; result: OverrideReviewResult; reviewedBy: string; nowMs: number }): Promise<OverrideReviewOutcome> {
    const flag = this.flags.get(i.flagId);
    if (!flag) return 'NOT_FOUND';
    if (flag.kind !== 'OVERRIDE_REVIEW') return 'CONFLICT';
    if (flag.status !== 'OPEN') return flag.status === i.result ? 'RECORDED' : 'CONFLICT';
    await this.resolveFlag({ eventId: flag.eventId, flagId: i.flagId, status: i.result, resolvedBy: i.reviewedBy, nowMs: i.nowMs });
    return 'RECORDED';
  }

  async markFlagCaseOpened(flagId: string, nowMs: number): Promise<void> {
    const f = this.flags.get(flagId);
    if (f && f.caseOpenedAtMs === undefined) this.flags.set(flagId, { ...f, caseOpenedAtMs: nowMs });
  }

  /** 시험·로컬 대역은 키 등록·양도 이력을 갖지 않는다(운영은 DrizzleScannerGateStore가 표에서 읽는다) */
  async flagReview(flagId: string): Promise<GateFlagReview | undefined> {
    const f = this.flags.get(flagId);
    if (!f) return undefined;
    const ticket = this.tickets.get(f.ticketId);
    const scans = [...this.scans.values()].filter((s) => s.eventId === f.eventId && s.ticketId === f.ticketId).sort(orderOf);
    return {
      flagId: f.flagId,
      eventId: f.eventId,
      ticketId: f.ticketId,
      kind: f.kind,
      awareness: f.awareness,
      status: f.status,
      note: f.note ?? null,
      createdAtMs: Date.parse(f.createdAt),
      resolvedAtMs: f.resolvedAt === undefined ? null : Date.parse(f.resolvedAt),
      ticket: ticket ? { seatLabel: ticket.seatLabel ?? ticket.seatId, gateZone: ticket.gateZone, status: ticket.status } : null,
      ...reviewHistoryOf({
        holderAccountId: ticket?.accountId ?? null,
        scans: scans.map((s) => ({
          scannedAtMs: correctedMs(s),
          gateZone: s.gateZone ?? '',
          direction: s.direction,
          method: s.method,
          result: s.result,
          reason: s.reason ?? null,
          keyId: s.keyId ?? null,
          inFlag: s.id === f.scanEventId,
        })),
        keys: [],
      }),
      transfers: [],
      override: f.kind === 'OVERRIDE_REVIEW' ? this.#overridePassOf(f) : null,
    };
  }

  #overridePassOf(f: StoredFlag): OverridePassReview | null {
    const pass = f.scanEventId === undefined ? undefined : this.scans.get(f.scanEventId);
    if (!pass) return null;
    // Map은 받은 차례를 지킨다
    const passes = [...this.scans.values()].filter((s) => s.eventId === f.eventId && s.method === 'OVERRIDE');
    const leads = [...new Set(passes.flatMap((s) => s.staffAccountId ?? []))];
    const own = pass.staffAccountId === undefined ? [] : passes.filter((s) => s.staffAccountId === pass.staffAccountId);
    return {
      reason: pass.reason ?? null,
      note: pass.overrideNote ?? null,
      leadNumber: pass.staffAccountId === undefined ? null : leads.indexOf(pass.staffAccountId) + 1,
      leadPasses: own.length,
      leadSameReasonPasses: own.filter((s) => s.reason === pass.reason).length,
    };
  }

  /** 그 티켓의 통과 기록을 보정 시각·기기 일련번호 순으로. 마지막이 지금 입장 상태다 */
  /** 통과 기록과, 입퇴장 순서에 드는 확인 기록을 찍은 시각 순으로 준다 */
  #orderedScans(ticketId: string): StoredScan[] {
    return [...this.scans.values()]
      .filter((s) => s.ticketId === ticketId && s.method !== 'VERIFY' && (s.result === 'PASS' || (s.direction === 'OUT' ? s.reason === 'NO_ENTRY_RECORD' : s.flag === 'NO_EXIT')))
      .sort(orderOf);
  }

  #latestScan(ticketId: string): StoredScan | undefined {
    return this.#orderedScans(ticketId).filter((s) => s.result === 'PASS').at(-1);
  }

  #createFlag(eventId: string, ticketId: string, kind: GateFlagKind, knownSeq: number, nowMs: number, awarenessBase?: number | null, scanEventId?: string): StoredFlag {
    // '몰랐음/알고도 통과'는 정상 기록의 state_seq와 견준다. null이면 옛 행이라 CONCURRENT(offline-gate §7.1)
    const base = awarenessBase === null ? null : (awarenessBase ?? (this.seq.get(eventId) ?? 0));
    const flag: StoredFlag = {
      flagId: randomUUID(),
      eventId,
      ticketId,
      kind,
      awareness: base === null || knownSeq < base ? 'CONCURRENT' : 'KNOWN',
      status: 'OPEN',
      ...(scanEventId !== undefined ? { scanEventId } : {}),
      createdAt: new Date(nowMs).toISOString(),
    };
    this.flags.set(flag.flagId, flag);
    return flag;
  }

  #flagView(f: StoredFlag): GateFlagView {
    const ticket = this.tickets.get(f.ticketId);
    return {
      flagId: f.flagId,
      ticketId: f.ticketId,
      seatLabel: ticket ? (ticket.seatLabel ?? ticket.seatId) : '',
      gateZone: ticket?.gateZone ?? '',
      kind: f.kind,
      awareness: f.awareness,
      status: f.status,
      createdAt: f.createdAt,
    };
  }
}
