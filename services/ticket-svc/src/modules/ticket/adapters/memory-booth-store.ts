// 시험·로컬용 부스 재발급 저장소(운영은 DrizzleBoothStore). MemoryDeviceKeyStore의 티켓·기기·배치·스캔·이상 표시를 읽어
// 부스 코드·허용·BOOTH 사용 표시와 SCR-052 기기 현황·내 예외 통과를 메모리에서 지킨다.
import { randomUUID } from 'node:crypto';
import { ENTERABLE_TICKET_STATUSES, ScannerPlacementMissing } from '../../scanner/index.js';
import type { GateStatusDeviceView, GateStatusView, OverridePassView, OverrideReviewStatus } from '../domain/booth.js';
import type { BoothStore } from '../domain/ports.js';

const byName = (a: GateStatusDeviceView, b: GateStatusDeviceView): number => a.name.localeCompare(b.name) || a.deviceId.localeCompare(b.deviceId);

interface TicketLike {
  ticketId: string;
  eventId: string;
  accountId?: string;
  eventStartsAtMs?: number;
  entryOpensAtMs?: number;
  seatId?: string;
  seatLabel?: string;
  gateZone?: string;
  status?: string;
}
interface ScanLike {
  id: string;
  ticketId: string;
  direction: string;
  method: string;
  result: string;
  reason?: string;
  gateZone?: string;
  scannedAtDevice: string;
  staffAccountId?: string;
  overrideNote?: string;
}
interface FlagLike {
  flagId: string;
  eventId: string;
  ticketId: string;
  kind: string;
  status: string;
  /** 그 표시를 만든 스캔(IR-06: 티켓이 아니라 스캔으로 잇는다) */
  scanEventId?: string;
}
interface Deps {
  deviceKeys: { tickets: Map<string, TicketLike> };
  devices: {
    findById(deviceId: string): Promise<{ name: string; promoterId: string; lastChangesAtMs?: number } | undefined>;
    list(i: { limit: number }): Promise<{ devices: readonly { deviceId: string; name: string; promoterId: string; status: string }[] }>;
  };
  shift: {
    placementOf(eventId: string, deviceId: string): Promise<{ gateZone: string; mode: 'IN' | 'OUT'; version?: number } | undefined>;
    placementsOf(eventId: string): Promise<{ deviceId: string; gateZone: string; mode: 'IN' | 'OUT'; version?: number }[]>;
    readinessOf(eventId: string, deviceId: string): Promise<{ packageSeq: number; pendingUploads: number; reportedAtMs: number } | undefined>;
  };
  queueReports?: { queueReportsOf(eventId: string): Promise<ReadonlyMap<string, { pendingUploads: number; reportedAtMs: number }>> };
  gate: { scans: Map<string, ScanLike>; flags: Map<string, FlagLike>; entryCloses: Map<string, number>; tickets?: Map<string, TicketLike> };
}

interface BoothRow {
  id: string;
  ticketId: string;
  eventId: string;
  codeHash: string;
  reverificationId?: string;
  status: 'PENDING' | 'ALLOWED' | 'USED' | 'EXPIRED';
  dayKey: string;
  requestedAtMs: number;
  codeExpiresAtMs: number;
  allowedBy?: string;
  allowedAtMs?: number;
  expiresAtMs?: number;
  usedAtMs?: number;
}

export class MemoryBoothStore implements BoothStore {
  readonly rows = new Map<string, BoothRow>();
  constructor(private readonly d: Deps) {}

  #ticket(ticketId: string): TicketLike | undefined {
    return this.d.gate.tickets?.get(ticketId) ?? this.d.deviceKeys.tickets.get(ticketId);
  }

  #label(t: TicketLike): string {
    return t.seatLabel ?? t.seatId ?? t.ticketId;
  }

  async ownerOf(ticketId: string): Promise<string | undefined> {
    return this.d.deviceKeys.tickets.get(ticketId)?.accountId;
  }

  async eventOf(ticketId: string): Promise<string | undefined> {
    // createRequest와 같은 티켓 출처(deviceKeys)를 먼저 본다. 스캐너 목록(gate)의 사본은 eventId가 다를 수 있다
    return this.d.deviceKeys.tickets.get(ticketId)?.eventId ?? this.#ticket(ticketId)?.eventId;
  }

  async createRequest(i: { ticketId: string; accountId: string; codeHash: string; nowMs: number; dayKey: string; expiresAtMs: number; reverificationId?: string; entryOpensAtMs?: number }) {
    const t = this.d.deviceKeys.tickets.get(i.ticketId);
    if (!t || t.accountId !== i.accountId) return { kind: 'not_found' as const };
    // Drizzle 짝과 같은 차례: 회차 시각 → core 정책 값 → 공연 시작
    const entryAt = t.entryOpensAtMs ?? i.entryOpensAtMs ?? t.eventStartsAtMs;
    if (entryAt === undefined || i.nowMs < entryAt) return { kind: 'before_entry' as const };
    if ([...this.rows.values()].filter((r) => r.ticketId === i.ticketId && r.dayKey === i.dayKey).length >= 3) return { kind: 'limit' as const };
    // 새 요청은 아직 찍히지 않은 옛 코드(PENDING)만 무효로 한다. 이미 허용된(ALLOWED) 코드는 그 허용으로 쓴다
    for (const r of this.rows.values()) if (r.ticketId === i.ticketId && r.status === 'PENDING') r.status = 'EXPIRED';
    const id = randomUUID();
    this.rows.set(id, {
      id,
      ticketId: i.ticketId,
      eventId: t.eventId,
      codeHash: i.codeHash,
      ...(i.reverificationId !== undefined ? { reverificationId: i.reverificationId } : {}),
      status: 'PENDING',
      dayKey: i.dayKey,
      requestedAtMs: i.nowMs,
      codeExpiresAtMs: i.expiresAtMs,
      expiresAtMs: i.expiresAtMs,
    });
    return { kind: 'created' as const, boothRequestId: id, expiresAtMs: i.expiresAtMs };
  }

  async authorize(i: { eventId: string; deviceId: string; staffAccountId: string; codeHash: string; nowMs: number; allowUntilMs: number }) {
    // 회차를 먼저 거르면 다른 회차 기기의 코드가 not_found(410)가 된다. 코드로 먼저 찾고 회차 불일치는 event_mismatch(403)다(TR-25).
    // 같은 코드 해시가 여럿이면(시험이 같은 해시를 다시 쓴다) 아직 쓸 수 있는 PENDING·ALLOWED를 USED보다 먼저 고른다.
    const rank = (s: string): number => (s === 'PENDING' ? 0 : s === 'ALLOWED' ? 1 : 2);
    const row = [...this.rows.values()]
      .filter((r) => r.codeHash === i.codeHash && (r.status === 'PENDING' || r.status === 'ALLOWED' || r.status === 'USED'))
      .sort((a, b) => rank(a.status) - rank(b.status) || b.requestedAtMs - a.requestedAtMs)[0];
    if (!row) return { kind: 'not_found' as const };
    if (row.eventId !== i.eventId) return { kind: 'event_mismatch' as const };
    if (row.status === 'USED' || row.usedAtMs !== undefined) return { kind: 'expired' as const };
    if (row.codeExpiresAtMs <= i.nowMs) return { kind: 'expired' as const };
    if (row.status === 'PENDING') {
      row.status = 'ALLOWED';
      row.allowedBy = i.staffAccountId;
      row.allowedAtMs = i.nowMs;
      row.expiresAtMs = i.allowUntilMs;
    }
    return { kind: 'authorized' as const, ticketId: row.ticketId, seatLabel: this.#label(this.#ticket(row.ticketId)!), allowUntilMs: row.expiresAtMs! };
  }

  async consumeForRegistration(i: { ticketId: string; boothRequestId: string; nowMs: number }): Promise<boolean> {
    const row = this.rows.get(i.boothRequestId);
    if (!row || row.ticketId !== i.ticketId || row.status !== 'ALLOWED' || row.usedAtMs !== undefined) return false;
    if (row.expiresAtMs === undefined || row.expiresAtMs <= i.nowMs) return false;
    row.usedAtMs = i.nowMs;
    row.status = 'USED';
    return true;
  }

  async gateStatus(i: { eventId: string; deviceId: string }): Promise<GateStatusView> {
    const queueReports = await this.d.queueReports?.queueReportsOf(i.eventId);
    const placements = await this.d.shift.placementsOf(i.eventId);
    const devices: GateStatusDeviceView[] = [];
    for (const p of placements) {
      const device = await this.d.devices.findById(p.deviceId);
      const ready = await this.d.shift.readinessOf(i.eventId, p.deviceId);
      const report = queueReports?.get(p.deviceId);
      devices.push({
        deviceId: p.deviceId,
        name: device?.name ?? p.deviceId,
        placement: { gateZone: p.gateZone, mode: p.mode, ...(p.version !== undefined ? { version: p.version } : {}) },
        ready: ready !== undefined,
        ...(ready ? { packageSeq: ready.packageSeq, lastSyncAt: new Date(Math.max(ready.reportedAtMs, device?.lastChangesAtMs ?? 0)).toISOString(), pendingUploads: report && report.reportedAtMs >= ready.reportedAtMs ? report.pendingUploads : ready.pendingUploads } : { pendingUploads: 0 }),
      });
    }
    // 배치 없는 같은 파트너의 ACTIVE 기기는 배치한 기기 뒤에 둔다(책임자가 배치할 기기를 고르게)
    const placed = new Set(placements.map((p) => p.deviceId));
    const promoterId = (await this.d.devices.findById(i.deviceId))?.promoterId;
    const spares = (await this.d.devices.list({ limit: Number.MAX_SAFE_INTEGER })).devices
      .filter((d) => d.promoterId === promoterId && d.status === 'ACTIVE' && !placed.has(d.deviceId))
      .map((d): GateStatusDeviceView => ({ deviceId: d.deviceId, name: d.name, ready: false, pendingUploads: 0 }));
    const scans = [...this.d.gate.scans.values()].filter((s) => s.ticketId && this.#ticket(s.ticketId)?.eventId === i.eventId);
    const enteredByZone = new Map<string, Set<string>>();
    const rejectsByReason: Record<string, number> = {};
    let overrideCount = 0;
    for (const s of scans) {
      if (s.result === 'PASS') {
        const zone = s.gateZone ?? '';
        if (zone && s.direction === 'IN' && s.method !== 'VERIFY') enteredByZone.set(zone, (enteredByZone.get(zone) ?? new Set()).add(s.ticketId));
      } else if (s.result === 'REJECT' && s.reason) {
        rejectsByReason[s.reason] = (rejectsByReason[s.reason] ?? 0) + 1;
      }
      if (s.method === 'OVERRIDE') overrideCount++;
    }
    const flags = [...this.d.gate.flags.values()].filter((f) => f.eventId === i.eventId);
    return {
      devices: [...devices.sort(byName), ...spares.sort(byName)],
      ticketsByZone: this.#ticketsByZone(i.eventId),
      entriesByZone: Object.fromEntries([...enteredByZone].map(([zone, tickets]) => [zone, tickets.size])),
      rejectsByReason,
      openFlags: flags.filter((f) => f.status === 'OPEN').length,
      boothCount: [...this.rows.values()].filter((r) => r.eventId === i.eventId && r.status === 'USED').length,
      overrideCount,
      ...(this.d.gate.entryCloses.get(i.eventId) !== undefined ? { entryClosedAt: new Date(this.d.gate.entryCloses.get(i.eventId)!).toISOString() } : {}),
    };
  }

  #ticketsByZone(eventId: string): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const t of this.d.gate.tickets?.values() ?? []) {
      if (t.eventId !== eventId || !t.gateZone || !ENTERABLE_TICKET_STATUSES.some((s) => s === t.status)) continue;
      counts[t.gateZone] = (counts[t.gateZone] ?? 0) + 1;
    }
    return counts;
  }

  async overridePasses(i: { eventId: string; staffAccountId: string; deviceId: string; limit: number }): Promise<OverridePassView[]> {
    if (!(await this.d.shift.placementOf(i.eventId, i.deviceId))) throw new ScannerPlacementMissing();
    const scans = [...this.d.gate.scans.values()]
      .filter((s) => s.method === 'OVERRIDE' && s.staffAccountId === i.staffAccountId && this.#ticket(s.ticketId)?.eventId === i.eventId)
      .sort((a, b) => Date.parse(b.scannedAtDevice) - Date.parse(a.scannedAtDevice))
      .slice(0, i.limit);
    const flags = [...this.d.gate.flags.values()];
    return scans.map((s) => {
      const flag = flags.find((f) => f.scanEventId === s.id && f.kind === 'OVERRIDE_REVIEW');
      const status: OverrideReviewStatus =
        flag?.status === 'OK' ? 'OK' : flag?.status === 'SUSPECT' ? 'SUSPECT' : flag?.status === 'UNDETERMINED' ? 'UNDETERMINED' : 'WAITING';
      return {
        scanId: s.id,
        at: s.scannedAtDevice,
        ticketId: s.ticketId,
        seatLabel: this.#label(this.#ticket(s.ticketId)!),
        reason: s.reason ?? 'OVERRIDE_OTHER',
        ...(s.overrideNote !== undefined ? { note: s.overrideNote } : {}),
        reviewStatus: status,
      };
    });
  }
}
