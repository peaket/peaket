// 스캐너 목록·변경분·스캔·이상 표시 쓰임새(BUILD_ORDER GAT-180·GAT-190, offline-gate §6.3~§7.2).
// 회차는 스태프 세션의 회차와 같아야 한다. 다른 회차를 경로로 부르면 403으로 닫는다.
import type { Clock, ScannerSessionAnswer, ScannerSessionCheck } from '@peaket/platform';
import { assertQueueReport } from '../domain/entry-close.js';
import type { EntryCloseStore, PackageRateLimiter, ScannerDeviceStore, ScannerEventPolicyProvider, ScannerGateStore, ScannerShiftStore } from '../domain/ports.js';
import { ScannerPlacementMissing } from '../domain/scanner-shift.js';
import {
  assertAfter,
  assertChangesLimit,
  assertEventId,
  assertFlagCursor,
  assertFlagLimit,
  assertFlagStatus,
  assertNote,
  assertUuid,
  DEFAULT_SCANNER_MAX_OFFLINE_MS,
  isVersionVectorStale,
  normalizeScanBatch,
  type PaperTicketListing,
  type ScanEventInput,
  type GateFlagPage,
  type GateFlagStatus,
  type GateFlagView,
  type ScanBatchResult,
  type ScannerChangesView,
  type ScannerFreshnessDeviceView,
  type ScannerKeyView,
  type ScannerPackageView,
} from '../domain/scanner-gate.js';

export class ScannerGateForbidden extends Error {
  constructor() {
    super('스캐너 세션의 회차와 요청 회차가 다르다');
    this.name = 'ScannerGateForbidden';
  }
}

export class ScannerFlagNotFound extends Error {
  constructor() {
    super('이상 표시를 찾을 수 없다');
    this.name = 'ScannerFlagNotFound';
  }
}

/** 예외 통과·확인 스캔은 현장 책임자(gate_lead) 본인 세션이 만든 기록만 받는다. 대리 승인·일반 스태프·모르는 세션은 403(C1-01, ADR-0521 결정 2) */
export class ScannerGateOverrideForbidden extends Error {
  constructor() {
    super('예외 통과는 현장 책임자 본인 세션에서만 할 수 있다');
    this.name = 'ScannerGateOverrideForbidden';
  }
}

/** 예외 통과·확인 스캔을 만든 세션을 identity-svc에 확인하지 못했다. 기록을 저장하지 않고 503으로 닫아 앱이 다시 보내게 한다 */
export class ScannerGateSessionUnavailable extends Error {
  constructor(cause: unknown) {
    super('기록을 만든 스캐너 세션을 확인하지 못했다', { cause });
    this.name = 'ScannerGateSessionUnavailable';
  }
}

export class ScannerPackageRateLimited extends Error {
  constructor(readonly retryAfterSec: number) {
    super('회차 목록을 너무 자주 받았다');
    this.name = 'ScannerPackageRateLimited';
  }
}

/** 한 묶음에서 identity-svc에 나란히 확인하는 세션 수. 묶음에는 서로 다른 세션이 500개까지 들 수 있다 */
const SESSION_CHECK_CONCURRENCY = 8;

/** 기록을 만든 세션. 계정·유효 창은 저장소가 기록마다 쓰고, lead는 책임자 본인 세션인가다 */
interface ScanSession {
  lead: boolean;
  stored: { accountId?: string; validFromMs?: number; validUntilMs?: number };
}

/** 정상인 종이 표에서는 나오지 않아야 하는 거절. 이미 입장·취소·다른 게이트는 옳은 거절이라 넣지 않는다(docs/features/box-office.md §10) */
export const UNREADABLE_PAPER_REASONS = ['KEY_UNKNOWN', 'UNKNOWN_TICKET', 'BAD_SIGNATURE', 'QR_EXPIRED'] as const;

/** 지표로 세는 종이 표 기록 한 건 */
export type PaperScan = Pick<ScanEventInput, 'result' | 'reason'> & { listing: PaperTicketListing };

export interface ScannerGateDeps {
  store: ScannerGateStore;
  clock: Clock;
  /** 기기 배치 확인. 운영은 늘 있고, 시험 기본값은 없다 */
  shifts?: Pick<ScannerShiftStore, 'placementOf' | 'placementHistoryOf'>;
  /** 변경분을 받은 기기의 수신 시각(O-T20 신선도 경보). 없으면 세지 않는다 */
  devices?: Pick<ScannerDeviceStore, 'touchChanges'>;
  /** 회차 입장 정책(core-svc). 목록의 reentryAllowed·마감 시각과 재판정에 쓴다 */
  policy?: ScannerEventPolicyProvider;
  /** scannerSessionId로 세션 계정·유효 창·역할을 찾는 포트(지난 세션의 기록, C1-11·ADR-0521 결정 2) */
  sessions?: Pick<ScannerSessionCheck, 'check'>;
  /** 회차 목록 받기 한도. 없으면 세지 않는다 */
  packageLimiter?: PackageRateLimiter;
  /** 오프라인 허용 최대 시간(ms). 없으면 24시간 [가정] */
  maxOfflineMs?: number;
  /** 종이 표 QR v2를 확인할 공개키(ADR-0648). 없으면 빈 목록 */
  paperKeys?: readonly ScannerKeyView[];
  /** 처음 저장한 기록의 판정·중복 지표(scanner_scans_received_total). 없으면 세지 않는다 */
  onScanStored?: (result: 'PASS' | 'REJECT' | 'CHECK' | 'duplicate') => void;
  /** 처음 저장한 종이 표 기록(scanner_paper_scans_total). 없으면 세지 않는다 */
  onPaperScanStored?: (scan: PaperScan) => void;
  /** POLICY 변경분을 적었을 때(로그 줄·지표, offline-gate §10.2) */
  onPolicyChanged?: (i: { eventId: string; reentryAllowed: boolean; seq: number }) => void;
  /** 큐 비움 보고 결과(ticket_scanner_queue_reports_total{result}: empty·pending·no_placement, §7.4) */
  onQueueReport?: (result: 'empty' | 'pending' | 'no_placement') => void;
  /** 입장 기록 마감 저장소(큐 비움 보고). 없으면 보고 경로가 503이다 */
  entryClose?: Pick<EntryCloseStore, 'putQueueReport'>;
  /** 현장 책임자 변경분에 실을 같은 구역 지연 기기(O-T20). 없으면 gate_lead에게 빈 목록 */
  freshness?: { staleDevices(i: { eventId: string; gateZone?: string; selfDeviceId?: string; nowMs: number }): Promise<ScannerFreshnessDeviceView[]> };
  /** 스캐너 앱 최소 지원 판. 실제 응답에 싣는다(C1-15). 없으면 싣지 않는다 */
  minAppVersion?: string;
}

export class ScannerGate {
  readonly #maxOfflineMs: number;

  constructor(private readonly d: ScannerGateDeps) {
    this.#maxOfflineMs = d.maxOfflineMs ?? DEFAULT_SCANNER_MAX_OFFLINE_MS;
  }

  get #minApp(): { minAppVersion?: string } {
    return this.d.minAppVersion === undefined ? {} : { minAppVersion: this.d.minAppVersion };
  }

  async package(eventIdRaw: unknown, sessionEventId: string | undefined, deviceId?: string): Promise<ScannerPackageView> {
    const eventId = assertEventId(eventIdRaw);
    this.#sameEvent(eventId, sessionEventId);
    const now = this.d.clock.now();
    if (deviceId !== undefined && this.d.packageLimiter) {
      const taken = await this.d.packageLimiter.take({ eventId, deviceId, nowMs: now });
      if (!taken.allowed) throw new ScannerPackageRateLimited(taken.retryAfterSec);
    }
    // 재입장 정책의 원본은 core-svc 회차다. 사본을 먼저 맞춘 뒤 목록을 읽어 POLICY 번호까지 함께 싣는다(C1-10, §6.3).
    const core = await this.#policy(eventId);
    const synced = await this.d.store.syncPolicy({ eventId, ...(core ? { coreReentryAllowed: core.reentryAllowed } : {}), atMs: now });
    this.#policyChanged(eventId, synced);
    const p = await this.d.store.package({ eventId, nowMs: now });
    return { ...p, paperKeys: [...(this.d.paperKeys ?? [])], reentryAllowed: synced.reentryAllowed ?? false, ...this.#minApp, versionVector: { ...p.versionVector, maxOfflineMs: this.#maxOfflineMs } };
  }

  async changes(eventIdRaw: unknown, afterRaw: unknown, limitRaw: unknown, sessionEventId: string | undefined, deviceId?: string, role?: string): Promise<ScannerChangesView> {
    const eventId = assertEventId(eventIdRaw);
    this.#sameEvent(eventId, sessionEventId);
    const now = this.d.clock.now();
    const core = await this.#policy(eventId);
    const synced = await this.d.store.syncPolicy({ eventId, ...(core ? { coreReentryAllowed: core.reentryAllowed } : {}), atMs: now });
    this.#policyChanged(eventId, synced);
    const c = await this.d.store.changes({ eventId, after: assertAfter(afterRaw), limit: assertChangesLimit(limitRaw), nowMs: now });
    // 신선도 경보(O-T20)의 기준은 '변경분을 실제로 받은 시각'이다. 실패해도 응답을 막지 않는다.
    if (deviceId !== undefined && this.d.devices) await this.d.devices.touchChanges(deviceId, now).catch(() => undefined);
    let staleDevices: ScannerFreshnessDeviceView[] | undefined;
    if (role === 'gate_lead') {
      let gateZone: string | undefined;
      if (deviceId !== undefined && this.d.shifts) {
        try {
          gateZone = (await this.d.shifts.placementOf(eventId, deviceId))?.gateZone;
        } catch {
          gateZone = undefined;
        }
      }
      if (this.d.freshness) {
        try {
          staleDevices = await this.d.freshness.staleDevices({
            eventId,
            ...(gateZone !== undefined ? { gateZone } : {}),
            ...(deviceId !== undefined ? { selfDeviceId: deviceId } : {}),
            nowMs: now,
          });
        } catch {
          staleDevices = [];
        }
      } else {
        staleDevices = [];
      }
    }
    return {
      ...c,
      ...this.#minApp,
      ...(staleDevices !== undefined ? { staleDevices } : {}),
      versionVector: { ...c.versionVector, maxOfflineMs: this.#maxOfflineMs },
    };
  }

  /** 업로드는 스태프 세션의 회차나(기기 인증만이면) 본문의 회차를 받는다. 다른 회차 기록은 403으로 닫고 저장하지 않는다 */
  async scans(i: {
    eventIdRaw: unknown;
    sessionEventId: string | undefined;
    deviceId: string;
    staffAccountId?: string;
    sessionId?: string;
    /** platform ScannerGuard가 채운 역할·대리 승인·역할 유효 창 */
    role?: string;
    proxy?: boolean;
    sessionValidFromMs?: number;
    sessionValidUntilMs?: number;
    body: unknown;
  }): Promise<ScanBatchResult> {
    const eventId = assertEventId(i.eventIdRaw);
    this.#sameEvent(eventId, i.sessionEventId);
    const scans = normalizeScanBatch(i.body);
    if (scans.some((s) => s.eventId !== eventId)) throw new ScannerGateForbidden();
    // 배치가 없는 기기의 기록은 스태프 토큰이 있어도 받지 않는다(offline-gate §6.2). 기기 단독 업로드도 같다.
    const placement = this.d.shifts ? await this.d.shifts.placementOf(eventId, i.deviceId) : undefined;
    if (this.d.shifts && !placement) throw new ScannerGateForbidden();
    const placements = await this.d.shifts?.placementHistoryOf(eventId, i.deviceId);
    // 세션 확인은 바깥 호출이라 배치 확인 뒤에 한다. 배치 없는 기기가 identity-svc를 부르게 하지 않는다
    const { sessions, failures } = await this.#sessionsOf(eventId, scans, i);
    this.#assertLeadScans(scans, sessions, failures);
    const now = this.d.clock.now();
    const reentryAllowed = await this.#reentryAllowed(eventId, now);
    const staleIds = scans
      .filter((s) => s.versionVector !== undefined && isVersionVectorStale(s.versionVector, now, this.#maxOfflineMs))
      .map((s) => s.id);
    return this.d.store
      .acceptScans({
        eventId,
        deviceId: i.deviceId,
        ...(i.staffAccountId !== undefined ? { staffAccountId: i.staffAccountId } : {}),
        ...(i.sessionId !== undefined ? { sessionId: i.sessionId } : {}),
        ...(placements ? { placements } : {}),
        ...(reentryAllowed !== undefined ? { reentryAllowed } : {}),
        ...(sessions.size > 0 ? { sessions: Object.fromEntries([...sessions].map(([id, v]) => [id, v.stored])) } : {}),
        scans,
        nowMs: now,
        staleVersionIds: staleIds,
      })
      .then((r) => {
        this.#countStored(scans, new Set(r.duplicateIds ?? []));
        return r;
      });
  }

  #countStored(scans: readonly ScanEventInput[], duplicateIds: ReadonlySet<string>): void {
    for (const s of scans) {
      const isDuplicate = duplicateIds.has(s.id);
      this.d.onScanStored?.(isDuplicate ? 'duplicate' : s.result);
      if (!isDuplicate && s.paperTicket) this.d.onPaperScanStored?.({ result: s.result, reason: s.reason, listing: s.paperTicket });
    }
  }

  async listFlags(i: { eventIdRaw: unknown; sessionEventId: string | undefined; deviceId?: string; cursor: unknown; limit: unknown }): Promise<GateFlagPage> {
    const eventId = assertEventId(i.eventIdRaw);
    this.#sameEvent(eventId, i.sessionEventId);
    // 그 회차 배치가 없는 기기는 409 no-placement다(offline-gate §7.2). 배치가 있으면 그 구역만 본다
    const placement = this.d.shifts ? await this.d.shifts.placementOf(eventId, i.deviceId ?? '') : undefined;
    if (this.d.shifts && !placement) throw new ScannerPlacementMissing();
    const cursor = assertFlagCursor(i.cursor);
    return this.d.store.listFlags({
      eventId,
      ...(placement ? { gateZone: placement.gateZone } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
      limit: assertFlagLimit(i.limit),
    });
  }

  /** 큐 비움 보고(offline-gate §7.3). 기기 인증만으로도 되고, 배치가 없으면 저장하지 않고 409다 */
  async queueReport(i: { eventIdRaw: unknown; sessionEventId: string | undefined; deviceId: string; body: unknown }): Promise<void> {
    const eventId = assertEventId(i.eventIdRaw);
    this.#sameEvent(eventId, i.sessionEventId);
    const { pendingUploads } = assertQueueReport(i.body);
    const placement = this.d.shifts ? await this.d.shifts.placementOf(eventId, i.deviceId) : undefined;
    if (this.d.shifts && !placement) {
      this.d.onQueueReport?.('no_placement');
      throw new ScannerPlacementMissing();
    }
    if (!this.d.entryClose) throw new Error('입장 기록 마감 저장소가 조립되지 않았다');
    const stored = await this.d.entryClose.putQueueReport({ eventId, deviceId: i.deviceId, pendingUploads, nowMs: this.d.clock.now() });
    if (stored === 'no_placement') {
      this.d.onQueueReport?.('no_placement');
      throw new ScannerPlacementMissing();
    }
    this.d.onQueueReport?.(pendingUploads === 0 ? 'empty' : 'pending');
  }

  async resolveFlag(i: {
    eventIdRaw: unknown;
    sessionEventId: string | undefined;
    flagIdRaw: unknown;
    status: unknown;
    note?: unknown;
    resolvedBy: string;
  }): Promise<GateFlagView> {
    const eventId = assertEventId(i.eventIdRaw);
    this.#sameEvent(eventId, i.sessionEventId);
    const flagId = assertUuid(i.flagIdRaw, 'FLAG');
    const flagged = await this.d.store.flagRef(flagId);
    // 예외 통과의 사후 검토는 CS 처리함이 한다. 받으면 예외 통과를 한 책임자가 자기 기록을 '정상'으로 적을 수 있다
    if (!flagged || flagged.kind === 'OVERRIDE_REVIEW') throw new ScannerFlagNotFound();
    if (flagged.eventId !== eventId) throw new ScannerGateForbidden();
    const status: GateFlagStatus = assertFlagStatus(i.status);
    const note = assertNote(i.note);
    const flag = await this.d.store.resolveFlag({
      eventId,
      flagId,
      status,
      ...(note !== undefined ? { note } : {}),
      resolvedBy: i.resolvedBy,
      nowMs: this.d.clock.now(),
    });
    if (!flag) throw new ScannerFlagNotFound();
    return flag;
  }

  /**
   * 기록을 만든 세션을 한 번씩만 찾는다. 지금 세션이면 가드가 이미 확인한 값을 쓰고, 지난 세션(기기 단독 업로드·교대 전 큐)이면
   * identity-svc에 기기 ID와 함께 묻는다(C1-11). 모르는 세션과 다른 회차의 세션은 sessions에 넣지 않고, 확인 호출이 실패한 세션은
   * failures에 까닭을 남긴다.
   */
  async #sessionsOf(
    eventId: string,
    scans: readonly ScanEventInput[],
    i: { deviceId: string; sessionId?: string; staffAccountId?: string; role?: string; proxy?: boolean; sessionValidFromMs?: number; sessionValidUntilMs?: number },
  ): Promise<{ sessions: Map<string, ScanSession>; failures: Map<string, unknown> }> {
    const sessions = new Map<string, ScanSession>();
    const failures = new Map<string, unknown>();
    const past: string[] = [];
    for (const sessionId of new Set(scans.map((s) => s.scannerSessionId))) {
      if (i.sessionId !== sessionId) {
        past.push(sessionId);
        continue;
      }
      sessions.set(sessionId, {
        lead: i.role === 'gate_lead' && i.proxy !== true,
        stored: {
          ...(i.staffAccountId !== undefined ? { accountId: i.staffAccountId } : {}),
          ...(i.sessionValidFromMs !== undefined ? { validFromMs: i.sessionValidFromMs } : {}),
          ...(i.sessionValidUntilMs !== undefined ? { validUntilMs: i.sessionValidUntilMs } : {}),
        },
      });
    }
    const check = this.d.sessions;
    if (!check) return { sessions, failures };
    const checkNext = async (): Promise<void> => {
      for (let id = past.pop(); id !== undefined; id = past.pop()) {
        try {
          const found = this.#pastSession(await check.check({ scannerSessionId: id, deviceId: i.deviceId }), eventId);
          if (found) sessions.set(id, found);
        } catch (e) {
          // 보통 스캔은 저장소가 OUT_OF_SESSION으로 표시하고 받는다(버리지 않는다). 책임자만 만드는 기록은 #assertLeadScans가 막는다
          failures.set(id, e);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SESSION_CHECK_CONCURRENCY, past.length) }, checkNext));
    return { sessions, failures };
  }

  /** identity-svc의 답을 기록의 세션으로 옮긴다. 모르는 세션이거나 다른 회차의 세션이면 undefined다 */
  #pastSession(a: ScannerSessionAnswer, eventId: string): ScanSession | undefined {
    // 모르는 세션·다른 기기의 세션에는 identity-svc가 valid만 준다(CheckScannerSession)
    if (a.accountId === undefined && a.validFromMs === undefined && a.validUntilMs === undefined) return undefined;
    if (a.eventId !== undefined && a.eventId !== eventId) return undefined;
    return {
      // 세션이 끝났는지(valid)는 보지 않는다. 오프라인에서 남긴 기록은 로그아웃·교대 뒤에 올라온다(ADR-0521 결정 2)
      lead: a.role === 'gate_lead' && a.proxy !== true && a.eventId === eventId,
      stored: {
        ...(a.accountId !== undefined ? { accountId: a.accountId } : {}),
        ...(a.validFromMs !== undefined ? { validFromMs: a.validFromMs } : {}),
        ...(a.validUntilMs !== undefined ? { validUntilMs: a.validUntilMs } : {}),
      },
    };
  }

  /** 예외 통과·확인 스캔은 책임자 본인 세션이 만든 것만 받는다. 하나라도 아니면 묶음을 저장하기 전에 닫는다 */
  #assertLeadScans(scans: readonly ScanEventInput[], sessions: ReadonlyMap<string, ScanSession>, failures: ReadonlyMap<string, unknown>): void {
    const notLead = [...new Set(scans.filter((s) => s.method !== 'QR').map((s) => s.scannerSessionId))].filter((id) => sessions.get(id)?.lead !== true);
    if (notLead.length === 0) return;
    // 권한이 없다고 확인된 기록이 하나라도 있으면 다시 보내도 받지 못하므로 503보다 403이 먼저다
    if (notLead.some((id) => !failures.has(id))) throw new ScannerGateOverrideForbidden();
    throw new ScannerGateSessionUnavailable(failures.get(notLead[0]!));
  }

  #policyChanged(eventId: string, synced: { reentryAllowed?: boolean; changedSeq?: number }): void {
    if (synced.changedSeq === undefined || synced.reentryAllowed === undefined) return;
    this.d.onPolicyChanged?.({ eventId, reentryAllowed: synced.reentryAllowed, seq: synced.changedSeq });
  }

  /** 업로드 판정에 쓸 재입장 정책. core-svc에 닿지 못하면 정책 사본을 쓰고, 사본도 없으면 undefined(저장소가 불허로 본다)다 */
  async #reentryAllowed(eventId: string, nowMs: number): Promise<boolean | undefined> {
    const core = await this.#policy(eventId);
    if (core) return core.reentryAllowed;
    // core 값을 넘기지 않으면 사본을 읽기만 한다
    return (await this.d.store.syncPolicy({ eventId, atMs: nowMs })).reentryAllowed;
  }

  async #policy(eventId: string) {
    try {
      return await this.d.policy?.get(eventId);
    } catch {
      return undefined;
    }
  }

  #sameEvent(eventId: string, sessionEventId: string | undefined): void {
    if (sessionEventId !== undefined && sessionEventId !== eventId) throw new ScannerGateForbidden();
  }
}
