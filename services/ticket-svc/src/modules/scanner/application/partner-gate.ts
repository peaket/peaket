// 파트너 현장 운영 조회(SCR-037, openapi getPartnerEventGateStatus·listPartnerEventFlags) 쓰임새. 같은 현황을 관제 입장 탭(SCR-029)도 읽는다.
// 테넌트 확인은 core-svc 회차 판매 설정의 promoterId로만 한다(경로·본문 값을 믿지 않는다, ADR-0172).
// 없는 회차와 다른 파트너의 회차는 같은 404다. 응답에는 사람을 가리키는 값(계정·세션·IP·이메일)을 싣지 않는다.
import type { Clock } from '@peaket/platform';
import { assertFlagCursor, assertFlagLimit, ScannerGateInputError } from '../domain/scanner-gate.js';
import { EventCache } from './event-cache.js';
import type { GateInsightCounts, GateInsights, OpsGateStatusView, PartnerGateFlagPage, PartnerGateStatusView, PartnerGateSummary } from '../domain/partner-gate.js';
import { PartnerGateNotFound } from '../domain/partner-gate.js';
import type { EntryCloseStore, ScannerDeviceStore, ScannerEventPolicy, ScannerEventPolicyProvider, ScannerGateStore, ScannerShiftStore, SignedInDevices } from '../domain/ports.js';
import { assertShiftEventId } from '../domain/scanner-shift.js';

/** 회차 요약을 다시 읽기 전에 쓰는 시간. 화면은 10초 [가정]마다 갱신한다(SCR-037) */
export const PARTNER_GATE_SUMMARY_TTL_MS = 5_000;

/** 이 목록이 만든 불투명 커서의 모양([생성 시각, 표시 ID]). 틀리면 400이다(다른 목록의 커서를 그대로 쓰는 실수) */
function assertPartnerFlagCursor(raw: unknown): string | undefined {
  const cursor = assertFlagCursor(raw);
  if (cursor === undefined) return undefined;
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && Number.isSafeInteger(v[0]) && typeof v[1] === 'string' && v[1] !== '') return cursor;
  } catch {
    // 아래에서 400으로 닫는다
  }
  throw new ScannerGateInputError('CURSOR');
}

export interface PartnerGateDeps {
  gate: ScannerGateStore;
  shifts: Pick<ScannerShiftStore, 'placementsOf' | 'readinessOf'>;
  devices: Pick<ScannerDeviceStore, 'findById' | 'activeOf'>;
  /** 기기의 큐 비움 보고. 없으면 근무 준비 보고의 업로드 대기 수만 보인다 */
  queueReports?: Pick<EntryCloseStore, 'queueReportsOf'>;
  /** 기기에 스태프가 로그인해 있는가(identity-svc). 없거나 답하지 않으면 그 칸을 비운다 */
  signedIn?: SignedInDevices;
  /** core-svc 회차 판매 설정. 없으면 모든 요청을 404로 닫는다(회차 소유를 확인할 수 없으므로) */
  policy?: ScannerEventPolicyProvider;
  clock: Clock;
  /** 집계 캐시 수명(ms). 기본 5초 */
  summaryTtlMs?: number;
}

export class PartnerGate {
  readonly #summaries: EventCache<PartnerGateSummary>;
  readonly #insights: EventCache<GateInsightCounts>;

  constructor(private readonly d: PartnerGateDeps) {
    const ttlMs = d.summaryTtlMs ?? PARTNER_GATE_SUMMARY_TTL_MS;
    this.#summaries = new EventCache(d.clock, ttlMs);
    this.#insights = new EventCache(d.clock, ttlMs);
  }

  /** GET /v1/partner/events/{eventId}/gate-status. 기기·배치·준비, 구역별 입장, 거부 사유, 이상 표시 수, 마감 상태 */
  async status(i: { eventIdRaw: unknown; tenantId: string }): Promise<PartnerGateStatusView> {
    const eventId = assertShiftEventId(i.eventIdRaw);
    await this.#assertOwned(eventId, i.tenantId);
    const status = await this.#statusOf(eventId);
    // 배치한 기기 뒤에 아직 배치하지 않은 이 파트너의 기기를 더한다. 화면이 배치할 기기를 고른다
    const placed = new Set(status.devices.map((d) => d.deviceId));
    const spares = (await this.d.devices.activeOf(i.tenantId)).filter((d) => !placed.has(d.deviceId));
    const devices = [...status.devices, ...spares.map((d) => ({ deviceId: d.deviceId, name: d.name, ready: false, pendingUploads: 0 }))];
    const signedIn = await this.#signedIn(devices.map((d) => d.deviceId));
    return { ...status, devices: signedIn ? devices.map((d) => ({ ...d, staffLoggedIn: signedIn.has(d.deviceId) })) : devices };
  }

  /** 모르면 undefined다. 모르는 값을 '로그인 안 함'으로 단정하지 않는다 */
  async #signedIn(deviceIds: readonly string[]): Promise<ReadonlySet<string> | undefined> {
    if (deviceIds.length === 0) return undefined;
    return this.d.signedIn?.signedIn(deviceIds).catch(() => undefined);
  }

  /**
   * 관제 입장 탭의 현황(gRPC GateStatusService, ops-svc만 부른다). 관제는 모든 회차를 보므로 소유를 확인하지 않는다.
   * 배치한 기기만 싣는다. 없는 회차는 빈 현황이다
   */
  async statusForOps(eventIdRaw: unknown): Promise<OpsGateStatusView> {
    const eventId = assertShiftEventId(eventIdRaw);
    const [status, insights] = await Promise.all([this.#statusOf(eventId), this.#insights.read(eventId, () => this.#readInsights(eventId))]);
    const { recentChangeTimesMs, ...counts } = insights;
    const missedChangesByDevice: GateInsights['missedChangesByDevice'] = {};
    for (const { deviceId, lastSyncAt } of status.devices) {
      if (lastSyncAt === undefined) continue;
      const syncedAtMs = Date.parse(lastSyncAt);
      missedChangesByDevice[deviceId] = recentChangeTimesMs.filter((atMs) => atMs > syncedAtMs).length;
    }
    return { ...status, insights: { ...counts, missedChangesByDevice } };
  }

  async #readInsights(eventId: string) {
    // 입장 시작 시각을 모르면 그 칸만 비운다
    const policy = await this.d.policy?.get(eventId).catch(() => undefined);
    return this.d.gate.gateInsights({ eventId, nowMs: this.d.clock.now(), ...(policy?.entryOpensAtMs !== undefined ? { entryOpensAtMs: policy.entryOpensAtMs } : {}) });
  }

  async #statusOf(eventId: string): Promise<PartnerGateStatusView> {
    const placements = await this.d.shifts.placementsOf(eventId);
    const queueReports = await this.d.queueReports?.queueReportsOf(eventId);
    const devices: PartnerGateStatusView['devices'] = [];
    for (const placement of placements) {
      const device = await this.d.devices.findById(placement.deviceId);
      // 기기 원장이 지워진 배치(보존 삭제 등)는 이름을 알 수 없으므로 싣지 않는다
      if (!device) continue;
      const readiness = await this.d.shifts.readinessOf(eventId, placement.deviceId);
      const queueReport = queueReports?.get(placement.deviceId);
      devices.push({
        deviceId: placement.deviceId,
        name: device.name,
        placement: { gateZone: placement.gateZone, mode: placement.mode, version: placement.version },
        ready: readiness !== undefined,
        ...(readiness !== undefined
          ? {
              packageSeq: readiness.packageSeq,
              // 준비 보고는 근무를 시작할 때 한 번뿐이다. 그 뒤의 동기화는 변경분을 받은 시각으로 안다
              lastSyncAt: new Date(Math.max(readiness.reportedAtMs, device.lastChangesAtMs ?? 0)).toISOString(),
              pendingUploads: queueReport && queueReport.reportedAtMs >= readiness.reportedAtMs ? queueReport.pendingUploads : readiness.pendingUploads,
            }
          : { pendingUploads: 0 }),
      });
    }
    const summary = await this.#summaries.read(eventId, () => this.d.gate.gateSummary(eventId));
    return {
      devices,
      entriesByZone: summary.entriesByZone,
      ticketsByZone: summary.ticketsByZone,
      rejectsByReason: summary.rejectsByReason,
      checksByReason: summary.checksByReason,
      openFlags: summary.openFlags,
      boothCount: summary.boothCount,
      overrideCount: summary.overrideCount,
      ...(summary.entryClosedAtMs !== undefined ? { entryClosedAt: new Date(summary.entryClosedAtMs).toISOString() } : {}),
    };
  }

  /** GET /v1/partner/events/{eventId}/flags. 최근 순·커서. 회차의 모든 이상 표시(사후 검토 표시 포함) */
  async flags(i: { eventIdRaw: unknown; tenantId: string; cursor: unknown; limit: unknown }): Promise<PartnerGateFlagPage> {
    const eventId = assertShiftEventId(i.eventIdRaw);
    await this.#assertOwned(eventId, i.tenantId);
    const cursor = assertPartnerFlagCursor(i.cursor);
    const page = await this.d.gate.listFlags({
      eventId,
      ...(cursor !== undefined ? { cursor } : {}),
      limit: assertFlagLimit(i.limit),
    });
    // 계약은 nextCursor를 string|null로 적는다(openapi GateFlagPage). 더 없으면 null이다
    return { items: page.items, nextCursor: page.nextCursor ?? null };
  }

  /** 회차가 이 파트너의 것인가. core가 모르거나(없는 회차) 다른 판매자면 같은 404다 */
  async #assertOwned(eventId: string, tenantId: string): Promise<void> {
    let policy: ScannerEventPolicy | undefined;
    try {
      policy = await this.d.policy?.get(eventId);
    } catch {
      policy = undefined;
    }
    if (!policy || policy.promoterId !== tenantId) throw new PartnerGateNotFound();
  }
}
