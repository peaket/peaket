// ops-svc → ticket-svc GateStatusService 클라이언트(gate_status.proto, SCR-029 입장 탭). 회차 입장 현황을 읽기만 한다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Gatestatus } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { GateStatus, GateStatusInsights, GateStatusReader } from '../domain/ports.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 호출 한 번의 데드라인 [가정](gate_status.proto) */
const DEADLINE_MS = 2_000;

/** 읽는 응답 모양(gate_status.proto. defaults: true라 빈 칸은 빈 글·0·빈 배열이다) */
interface GateStatusMessage {
  readonly devices: readonly {
    device_id: string;
    name: string;
    gate_zone: string;
    mode: string;
    placement_version: number;
    ready: boolean;
    package_seq: number;
    last_sync_at_ms: number;
    pending_uploads: number;
  }[];
  readonly entries_by_zone: Record<string, number>;
  readonly tickets_by_zone: Record<string, number>;
  readonly rejects_by_reason: Record<string, number>;
  readonly checks_by_reason: Record<string, number>;
  readonly open_flags: number;
  readonly booth_count: number;
  readonly override_count: number;
  readonly entry_closed_at_ms: number;
  readonly insights: InsightsMessage | null;
}
interface InsightsMessage {
  readonly recent_entries_by_zone: Record<string, number>;
  readonly false_reject_candidates: number;
  readonly open_flags_by_kind: Record<string, number>;
  readonly overrides_by_lead: readonly number[];
  readonly late_first_keys: { readonly count: number; readonly tickets: number } | null;
  readonly unreported_devices: number;
  readonly missed_changes_by_device: Record<string, number>;
  /** 추이를 모르는 옛 ticket-svc의 답에는 없다 */
  readonly entry_trend: { readonly from_ms: number; readonly step_seconds: number; readonly zones: readonly { readonly gate_zone: string; readonly counts: readonly number[] }[] } | null;
}
interface GateStatusClient {
  GetGateStatus(req: { event_id: string }, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: GateStatusMessage) => void): grpc.ClientUnaryCall;
  close(): void;
}

/** recent_entries_by_zone을 세는 창(분, gate_status.proto) */
const RECENT_MINUTES = 5;

const toInsights = (m: InsightsMessage): GateStatusInsights => ({
  recentEntriesByZone: { ...m.recent_entries_by_zone },
  recentMinutes: RECENT_MINUTES,
  falseRejectCandidates: m.false_reject_candidates,
  openFlagsByKind: { ...m.open_flags_by_kind },
  overridesByLead: [...m.overrides_by_lead],
  ...(m.late_first_keys ? { lateFirstKeys: { count: m.late_first_keys.count, tickets: m.late_first_keys.tickets } } : {}),
  unreportedDevices: m.unreported_devices,
  missedChangesByDevice: { ...m.missed_changes_by_device },
  ...(m.entry_trend
    ? { entryTrend: { from: new Date(m.entry_trend.from_ms).toISOString(), stepSeconds: m.entry_trend.step_seconds, zones: Object.fromEntries(m.entry_trend.zones.map((z) => [z.gate_zone, [...z.counts]])) } }
    : {}),
});

const toGateStatus = (m: GateStatusMessage): GateStatus => ({
  devices: m.devices.map((d) => ({
    deviceId: d.device_id,
    name: d.name,
    placement: { gateZone: d.gate_zone, mode: d.mode === 'OUT' ? 'OUT' : 'IN', version: d.placement_version },
    ready: d.ready,
    ...(d.ready ? { packageSeq: d.package_seq } : {}),
    ...(d.last_sync_at_ms > 0 ? { lastSyncAt: new Date(d.last_sync_at_ms).toISOString() } : {}),
    pendingUploads: d.pending_uploads,
  })),
  entriesByZone: { ...m.entries_by_zone },
  ticketsByZone: { ...m.tickets_by_zone },
  rejectsByReason: { ...m.rejects_by_reason },
  checksByReason: { ...m.checks_by_reason },
  openFlags: m.open_flags,
  boothCount: m.booth_count,
  overrideCount: m.override_count,
  ...(m.entry_closed_at_ms > 0 ? { entryClosedAt: new Date(m.entry_closed_at_ms).toISOString() } : {}),
  ...(m.insights ? { insights: toInsights(m.insights) } : {}),
});

export class GrpcTicketGateStatus implements GateStatusReader {
  readonly #client: GateStatusClient;

  constructor(o: { readonly address: string; readonly internalToken?: string; readonly profile?: GrpcLbProfile }) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_TICKET_GRPC_URL은 host:port여야 한다');
    const def = protoLoader.fromJSON(ticketV1Gatestatus as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) SCR-029
    const Service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: { GateStatusService: grpc.ServiceClientConstructor } } } }).peaket.ticket.v1.GateStatusService;
    this.#client = createGrpcClient(Service, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'ticket-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'ops-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as GateStatusClient;
  }

  read(eventId: string): Promise<GateStatus> {
    return new Promise((resolve, reject) => {
      this.#client.GetGateStatus({ event_id: eventId }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, v) => {
        if (e || !v) reject(e ?? new Error('빈 응답'));
        else resolve(toGateStatus(v));
      });
    });
  }

  close(): void {
    this.#client.close();
  }
}
