// 받는 층: gRPC peaket.ticket.v1.GateStatusService(docs/api/proto/peaket/ticket/v1/gate_status.proto, SCR-029 입장 탭).
// 테넌트를 확인하지 않는 읽기라 부르는 쪽을 ops-svc로만 좁힌다.
// 차례: 내부 토큰(설정된 조립만, UNAUTHENTICATED) → 호출자 머리(PERMISSION_DENIED) → 요청 모양(INVALID_ARGUMENT) → 읽기(INTERNAL).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Gatestatus } from '@peaket/contracts/proto';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { PartnerGate } from '../application/partner-gate.js';
import type { GateInsights, OpsGateStatusView } from '../domain/partner-gate.js';

const ALLOWED_CALLER = 'ops-svc';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const TOKEN_HEADER = 'x-peaket-internal-grpc-token';
const CALLER_HEADER = 'x-peaket-internal-grpc-caller';

export interface TicketGateStatusPackage {
  GateStatusService: grpc.ServiceClientConstructor;
}

let pkg: TicketGateStatusPackage | undefined;
/** peaket.ticket.v1 GateStatusService 설명자(계약 생성물에서 한 번 만든다) */
export function ticketGateStatusPackage(): TicketGateStatusPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(ticketV1Gatestatus as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) SCR-029
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: TicketGateStatusPackage } } }).peaket.ticket.v1;
  }
  return pkg;
}

type Message = Record<string, unknown>;

const digest = (v: string): Buffer => createHash('sha256').update(v, 'utf8').digest();
const sameSecret = (got: unknown, want: string): boolean => typeof got === 'string' && timingSafeEqual(digest(got), digest(want));

const insightsMessage = (i: GateInsights): Message => ({
  recent_entries_by_zone: i.recentEntriesByZone,
  false_reject_candidates: i.falseRejectCandidates,
  open_flags_by_kind: i.openFlagsByKind,
  overrides_by_lead: i.overridesByLead,
  ...(i.lateFirstKeys ? { late_first_keys: i.lateFirstKeys } : {}),
  unreported_devices: i.unreportedDevices,
  missed_changes_by_device: i.missedChangesByDevice,
  entry_trend: {
    from_ms: i.entryTrend.fromMs,
    step_seconds: i.entryTrend.stepSeconds,
    zones: Object.entries(i.entryTrend.zones).map(([gate_zone, counts]) => ({ gate_zone, counts })),
  },
});

const toMessage = (s: OpsGateStatusView): Message => ({
  devices: s.devices.map((d) => ({
    device_id: d.deviceId,
    name: d.name,
    gate_zone: d.placement?.gateZone ?? '',
    mode: d.placement?.mode ?? '',
    placement_version: d.placement?.version ?? 0,
    ready: d.ready,
    package_seq: d.packageSeq ?? 0,
    last_sync_at_ms: d.lastSyncAt ? Date.parse(d.lastSyncAt) : 0,
    pending_uploads: d.pendingUploads,
  })),
  entries_by_zone: s.entriesByZone,
  tickets_by_zone: s.ticketsByZone,
  rejects_by_reason: s.rejectsByReason,
  checks_by_reason: s.checksByReason,
  open_flags: s.openFlags,
  booth_count: s.boothCount,
  override_count: s.overrideCount,
  entry_closed_at_ms: s.entryClosedAt ? Date.parse(s.entryClosedAt) : 0,
  insights: insightsMessage(s.insights),
});

/** onError는 저장소 실패 때 메서드 이름과 오류를 받는다 */
export function gateStatusHandlers(
  deps: { readonly gate: Pick<PartnerGate, 'statusForOps'> },
  onError: (method: string, err: unknown) => void,
  o: { readonly internalToken?: string } = {},
): grpc.UntypedServiceImplementation {
  const GetGateStatus: grpc.handleUnaryCall<Message, Message> = (call, cb) => {
    if (o.internalToken !== undefined && !sameSecret(call.metadata.get(TOKEN_HEADER)[0], o.internalToken)) {
      cb({ code: grpc.status.UNAUTHENTICATED, details: 'internal gRPC token required' });
      return;
    }
    if (call.metadata.get(CALLER_HEADER)[0] !== ALLOWED_CALLER) {
      cb({ code: grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' });
      return;
    }
    const eventId = call.request.event_id;
    if (typeof eventId !== 'string' || !UUID.test(eventId)) {
      cb({ code: grpc.status.INVALID_ARGUMENT, details: 'event_id는 UUID여야 한다' });
      return;
    }
    deps.gate.statusForOps(eventId).then(
      (s) => cb(null, toMessage(s)),
      (err: unknown) => {
        onError('GetGateStatus', err);
        cb({ code: grpc.status.INTERNAL, details: '입장 현황을 읽지 못했다' });
      },
    );
  };
  return { GetGateStatus };
}
