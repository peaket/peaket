// 시험·로컬용 스캐너 목록·스캔·이상 표시 저장소. 운영은 DrizzleScannerGateStore다.
import { randomUUID } from 'node:crypto';
import { TicketEventOutbox, type DeviceKeyStore, type EntryScannedRecord, type TransferEventCodec, type TransferOutboxMessage } from '../../ticket/index.js';
import type { ScannerGateStore } from '../domain/ports.js';
import { reviewHistoryOf, type GateFlagReview, type PendingGateFlagCase } from '../domain/gate-flag-review.js';
import { ENTERABLE_TICKET_STATUSES, type PartnerGateSummary } from '../domain/partner-gate.js';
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
  ScannerPackageView,
  ScannerTicketStatus,
  ScannerVersionVector,
} from '../domain/scanner-gate.js';

export interface ScannerGateTicketSeed {
  ticketId: string;
  eventId: string;
  /** ENTRY_SCANNED Outbox의 주문 칸(없으면 빈 값) */
  orderId?: string;
  /** ENTRY_SCANNED Outbox의 보유자 칸(없으면 빈 값) */
  accountId?: string;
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
      ticketSeq: lastOf('TICKET_STATUS'),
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

  async package(i: { eventId: string; nowMs: number }): Promise<ScannerPackageView> {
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
        status: t.status,
        keys: keysByTicket.get(t.ticketId) ?? [],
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

  async acceptScans(i: {
    eventId: string;
    deviceId: string;
    staffAccountId?: string;
    sessionId?: string;
    placement?: { gateZone: string; mode: 'IN' | 'OUT' };
    reentryAllowed?: boolean;
    sessions?: Readonly<Record<string, { accountId?: string; validFromMs?: number; validUntilMs?: number }>>;
    scans: readonly ScanEventInput[];
    nowMs: number;
    staleVersionIds?: readonly string[];
  }): Promise<ScanBatchResult> {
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
      const ticket = this.tickets.get(scan.ticketId);
      const session = i.sessions?.[scan.scannerSessionId];
      const corrected = correctedMs(scan);
      const records = this.#orderedScans(scan.ticketId);
      const existing = records.filter((s) => s.result === 'PASS');
      // 늦게 올라온 기록은 찍은 시각의 바로 앞·뒤 기록과 견준다(운영 Drizzle 어댑터와 같은 규칙).
      // 이미 '퇴장 기록 없음'이 붙은 입장과 '입장 기록 없음'으로 받은 퇴장도 순서에 든다: 빼면 그 뒤 입장을 놓치거나, 출구 기록이 입구 기록보다 먼저 올라온 정상 관객에게 표시가 붙는다
      const previous = records.filter((old) => orderOf(scan, old) >= 0).at(-1);
      const following = records.find((old) => orderOf(scan, old) < 0);
      let result: ScanResult = scan.result;
      let reason: string | undefined = scan.reason;
      const kinds: GateFlagKind[] = [];
      const demoted: StoredScan[] = [];
      /** 이 기록이 끼어들어 '퇴장 기록 없음'이 된 바로 뒤 입장 */
      let noExitAfter: StoredScan | undefined;
      /** 이 기록이 '중복 입장'일 때 견줄 정상 기록의 state_seq(null이면 옛 행) */
      let duplicateBase: number | null | undefined;
      /** 폐기된 뒤에 그 사실을 모르는 스캐너를 통과한 옛 QR */
      let revokedPass = false;
      let keyBad: 'INVALID_QR' | 'KEY_REVOKED' | 'KEY_UNKNOWN' | undefined;
      if (scan.keyId !== undefined) {
        const keyId = /^[A-Za-z0-9_-]{11}$/.test(scan.keyId) ? Buffer.from(scan.keyId, 'base64url') : undefined;
        if (!keyId || keyId.length !== 8) keyBad = 'INVALID_QR';
        else {
          const state = this.deviceKeys ? await this.deviceKeys.keyState(scan.ticketId, new Uint8Array(keyId)) : 'UNKNOWN';
          // 찍은 때의 키로 본다(운영 Drizzle 어댑터와 같은 규칙)
          if (state === 'REVOKED' && corrected >= ((await this.deviceKeys?.revokedAtMs(scan.ticketId, new Uint8Array(keyId))) ?? 0)) {
            if (scan.result === 'PASS') revokedPass = true;
            else keyBad = 'KEY_REVOKED';
          }
          else if (state === 'UNKNOWN') keyBad = 'KEY_UNKNOWN';
        }
      }
      // 취소 접수 뒤의 입장만 취소다. 취소 시각보다 이른 기록은 정상 판정으로 넘긴다(C1-04).
      const cancelledAfter = ticket?.cancelledAtMs !== undefined && corrected < ticket.cancelledAtMs;
      if (!ticket || ticket.eventId !== i.eventId) {
        result = 'REJECT';
        reason = 'UNKNOWN_TICKET';
      } else if ((ticket.status === 'CANCEL_REQUESTED' || ticket.status === 'REFUNDED' || ticket.status === 'VOIDED') && !cancelledAfter) {
        if (scan.direction === 'IN') kinds.push('AFTER_CANCEL');
        // 취소를 모르는 스캐너가 이미 들여보낸 사람은 입장으로 센다: 거절로 두면 '입장 기록 없음'이 되어 환급되고 CS가 취소를 무효로 할 수 없다(ADR-0545).
        // 스캐너가 거절했거나, 키가 틀렸거나, 앞선 입장이 이미 있거나, 예외 통과(ADR-0521 결정 3)면 거절로 남긴다
        const letIn = scan.direction === 'IN' && scan.result === 'PASS' && scan.method !== 'VERIFY' && scan.method !== 'OVERRIDE' && !keyBad && !existing.some((s) => s.direction === 'IN' && s.result === 'PASS');
        if (!letIn) {
          result = 'REJECT';
          reason = 'TICKET_CANCELLED';
        }
      } else if (scan.method === 'VERIFY') {
        result = 'CHECK';
        reason = 'VERIFY_ONLY';
      } else if (scan.method === 'OVERRIDE') {
        // 예외 통과는 구역·모드·재입장·이미 입장으로 거부하지 않는다(offline-gate §7.1, ADR-0521 결정 3).
        // 재입장 불허 회차에서 그보다 늦은 QR 입장이 먼저 올라와 있으면 그 기록을 중복으로 내린다.
        result = 'PASS';
        if (scan.direction === 'IN' && i.reentryAllowed !== true) demoted.push(...existing.filter((old) => demotable(old) && orderOf(scan, old) < 0));
        else if (scan.direction === 'IN' && following && missesExit(following)) noExitAfter = following;
      } else if (keyBad) {
        result = 'REJECT';
        reason = keyBad;
      } else if (i.placement && (ticket.gateZone !== i.placement.gateZone || (scan.gateZone !== undefined && scan.gateZone !== i.placement.gateZone) || i.placement.mode !== scan.direction)) {
        // 티켓 구역·기기 배치 구역·배치 모드가 다르면 거부한다(offline-gate §6.4 8, §7.1).
        result = 'REJECT';
        reason = 'WRONG_ZONE';
      } else if (scan.direction === 'IN' && i.reentryAllowed === true && result !== 'REJECT') {
        if (previous?.direction === 'IN') {
          result = 'CHECK';
          reason = 'NO_EXIT_RECORD';
          kinds.push('NO_EXIT');
        } else if (result === 'PASS' && following && missesExit(following)) {
          noExitAfter = following;
        }
      } else if (scan.direction === 'IN' && result === 'PASS') {
        const firstIn = existing.find((s) => s.direction === 'IN');
        // 시각과 번호가 모두 같으면 먼저 저장된 기록이 정상이다
        if (firstIn && orderOf(scan, firstIn) >= 0) {
          result = 'REJECT';
          reason = 'ALREADY_IN';
          kinds.push('DUPLICATE');
          // 옛 행(state_seq 없음)은 PG와 같이 null로 넘겨 CONCURRENT가 되게 한다(offline-gate §7.1, IR-06)
          duplicateBase = firstIn.stateSeq ?? null;
        } else if (firstIn) {
          // 늦게 올라온 더 이른 기록이 정상이 된다. 먼저 통과했던 뒤 기록은 중복으로 내린다(C1-03).
          demoted.push(...existing.filter(demotable));
        }
      } else if (scan.direction === 'OUT' && previous?.direction !== 'IN') {
        result = 'CHECK';
        reason = 'NO_ENTRY_RECORD';
      }
      if (session) {
        if (session.validFromMs !== undefined && session.validUntilMs !== undefined && (corrected < session.validFromMs || corrected > session.validUntilMs)) kinds.push('OUT_OF_SESSION');
      } else if (i.sessionId === undefined || scan.scannerSessionId !== i.sessionId) {
        kinds.push('OUT_OF_SESSION');
      }
      // '마감 뒤 도착'은 받은 시각이 마감 행의 시각보다 뒤일 때다(offline-gate §7.3). 마감 행이 없으면 표시하지 않는다.
      // core 사본의 entryClosesAtMs나 보정 시각으로 물러나지 않는다(운영 Drizzle 어댑터와 같은 규칙, IR-12)
      const closedAtMs = this.entryCloses.get(i.eventId);
      if (closedAtMs !== undefined && i.nowMs > closedAtMs) kinds.push('AFTER_CLOSE');
      if (scan.clockOffsetMs !== undefined && Math.abs(scan.clockOffsetMs) > CLOCK_UNCERTAIN_MS) kinds.push('TIME_UNCERTAIN');
      if (stale.has(scan.id) || revokedPass) kinds.push('STALE_VERSION');
      if (scan.method === 'OVERRIDE') kinds.push('OVERRIDE_REVIEW');
      const stored: StoredScan = {
        ...scan,
        result,
        ...(reason !== undefined ? { reason } : {}),
        ...(session?.accountId !== undefined ? { staffAccountId: session.accountId } : i.staffAccountId !== undefined && scan.scannerSessionId === i.sessionId ? { staffAccountId: i.staffAccountId } : {}),
        receivedAt: new Date(i.nowMs).toISOString(),
        flag: kinds[0] ?? 'NONE',
      };
      this.scans.set(scan.id, stored);
      acceptedIds.push(scan.id);
      for (const kind of kinds) {
        const flag = this.#createFlag(i.eventId, scan.ticketId, kind, scan.knownSeq, i.nowMs, kind === 'DUPLICATE' ? duplicateBase : undefined, scan.id);
        createdFlags.push(this.#flagView(flag));
        this.#appendChange(i.eventId, 'FLAG', { v: 1, flagId: flag.flagId, ticketId: flag.ticketId, kind: flag.kind, status: flag.status });
      }
      let stateSeq: number | undefined;
      if (result === 'PASS' && scan.method !== 'VERIFY') {
        stateSeq = this.#appendChange(i.eventId, 'SCAN_STATE', {
          v: 1,
          ticketId: scan.ticketId,
          direction: scan.direction,
          scannedAtDevice: scan.scannedAtDevice,
          gateZone: scan.gateZone ?? '',
          deviceId: i.deviceId,
        });
        // 이 기록이 적은 SCAN_STATE 변경 번호(중복 입장의 갈림이 이 값과 견준다, C1-03)
        this.scans.set(scan.id, { ...stored, stateSeq });
      }
      for (const [old, kind] of [...demoted.map((s) => [s, 'DUPLICATE'] as const), ...(noExitAfter ? [[noExitAfter, 'NO_EXIT'] as const] : [])]) {
        const verdict = kind === 'DUPLICATE' ? ({ result: 'REJECT', reason: 'ALREADY_IN' } as const) : ({ result: 'CHECK', reason: 'NO_EXIT_RECORD' } as const);
        const next: StoredScan = { ...old, ...verdict, flag: kind };
        this.scans.set(old.id, next);
        // 내려간 기록은 새로 정상이 된 기록의 state_seq와 견준다
        const flag = this.#createFlag(i.eventId, old.ticketId, kind, old.knownSeq, i.nowMs, stateSeq ?? null, old.id);
        createdFlags.push(this.#flagView(flag));
        this.#appendChange(i.eventId, 'FLAG', { v: 1, flagId: flag.flagId, ticketId: flag.ticketId, kind: flag.kind, status: flag.status });
        const before = outboxByScan.get(old.id);
        if (before) outboxByScan.set(old.id, { ...before, scanResult: verdict.result, reason: verdict.reason });
      }
      outboxByScan.set(scan.id, {
        scanId: scan.id,
        ticketId: scan.ticketId,
        eventId: i.eventId,
        orderId: ticket?.orderId ?? '',
        accountId: ticket?.accountId ?? '',
        scanResult: result,
        ...(reason === undefined ? {} : { reason }),
        gateZone: scan.gateZone ?? ticket?.gateZone ?? '',
        direction: scan.direction,
        scannedAtMs: corrected,
        occurredAtMs: corrected,
      });
    }
    this.events.push(...[...outboxByScan.values()].flatMap((e) => this.#outbox.entryScanned(e)));
    return { acceptedIds, flags: createdFlags, resyncRequired: stale.size > 0, staleIds: [...stale], duplicateIds };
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

  async flagEventId(flagId: string): Promise<string | undefined> {
    return this.flags.get(flagId)?.eventId;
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
    const entriesByZone: Record<string, number> = {};
    const rejectsByReason: Record<string, number> = {};
    let overrideCount = 0;
    for (const s of this.scans.values()) {
      if (s.eventId !== eventId) continue;
      if (s.method === 'OVERRIDE') overrideCount++;
      const zone = s.gateZone ?? '';
      if (s.result === 'PASS' && s.method !== 'VERIFY' && zone !== '') entriesByZone[zone] = (entriesByZone[zone] ?? 0) + 1;
      if (s.result === 'REJECT' && s.reason !== undefined) rejectsByReason[s.reason] = (rejectsByReason[s.reason] ?? 0) + 1;
    }
    const ticketsByZone: Record<string, number> = {};
    for (const t of this.tickets.values()) {
      if (t.eventId !== eventId || t.gateZone === '' || !(ENTERABLE_TICKET_STATUSES as readonly string[]).includes(t.status)) continue;
      ticketsByZone[t.gateZone] = (ticketsByZone[t.gateZone] ?? 0) + 1;
    }
    const openFlags = [...this.flags.values()].filter((f) => f.eventId === eventId && f.status === 'OPEN').length;
    const closedAtMs = this.entryCloses.get(eventId);
    return {
      entriesByZone,
      ticketsByZone,
      rejectsByReason,
      openFlags,
      boothCount: this.boothCounts.get(eventId) ?? 0,
      overrideCount,
      ...(closedAtMs !== undefined ? { entryClosedAtMs: closedAtMs } : {}),
    };
  }

  async resolveFlag(i: { eventId: string; flagId: string; status: GateFlagStatus; note?: string; resolvedBy: string; nowMs: number }): Promise<GateFlagView | undefined> {
    const flag = this.flags.get(i.flagId);
    if (!flag || flag.eventId !== i.eventId) return undefined;
    const next: StoredFlag = { ...flag, status: i.status, resolvedBy: i.resolvedBy, resolvedAt: new Date(i.nowMs).toISOString(), ...(i.note !== undefined ? { note: i.note } : {}) };
    this.flags.set(i.flagId, next);
    this.#appendChange(i.eventId, 'FLAG', { v: 1, flagId: next.flagId, ticketId: next.ticketId, kind: next.kind, status: next.status });
    return this.#flagView(next);
  }

  async pendingFlagCases(limit: number): Promise<PendingGateFlagCase[]> {
    const pending: PendingGateFlagCase[] = [];
    for (const f of this.flags.values()) {
      if ((f.status !== 'SUSPECT' && f.status !== 'UNDETERMINED') || f.resolvedAt === undefined || f.caseOpenedAtMs !== undefined) continue;
      pending.push({ flagId: f.flagId, category: f.status, resolvedAtMs: Date.parse(f.resolvedAt) });
    }
    return pending.sort((a, b) => a.resolvedAtMs - b.resolvedAtMs || (a.flagId < b.flagId ? -1 : 1)).slice(0, limit);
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
