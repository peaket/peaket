// ops-svc → ticket-svc GateFlagReviewService 클라이언트(GAT-310, ADR-0532 결정 2). 현장 확인·사후 검토 건의 대조 자료를 읽고 사후 검토 결과를 적는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Gateflagreview } from '@peaket/contracts/proto';
import { createGrpcClient } from '@peaket/platform';
import type { GateFlagReview, GateFlagReviews } from '../domain/abuse-handover.js';
import type { OverrideReviewResult, OverrideReviews } from '../domain/override-review.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 호출 한 번의 데드라인 [가정](gate_flag_review.proto) */
const DEADLINE_MS = 2_000;

/** 읽는 응답 모양(gate_flag_review.proto. defaults: true라 빈 칸은 빈 글·0·빈 배열이다) */
interface ReviewMessage {
  readonly event_id: string;
  readonly ticket_id: string;
  readonly kind: string;
  readonly status: string;
  readonly note: string;
  readonly resolved_at_ms: number;
  readonly seat_label: string;
  readonly gate_zone: string;
  readonly ticket_status: string;
  readonly suspect_account_id: string;
  readonly scans: readonly { scanned_at_ms: number; gate_zone: string; direction: string; method: string; result: string; reason: string; key_number: number; in_flag: boolean }[];
  readonly keys: readonly { number: number; reason: string; registered_at_ms: number; revoked_at_ms: number; by_suspect: boolean }[];
  readonly transfers: readonly { status: string; created_at_ms: number; decided_at_ms: number }[];
  readonly override: { readonly reason: string; readonly note: string; readonly lead_number: number; readonly lead_passes: number; readonly lead_same_reason_passes: number } | null;
}
interface ReviewClient {
  GetGateFlagReview(req: { flag_id: string }, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: ReviewMessage) => void): grpc.ClientUnaryCall;
  RecordOverrideReview(req: { flag_id: string; result: string; reviewed_by: string }, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null) => void): grpc.ClientUnaryCall;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const isoOrNull = (ms: number): string | null => (ms > 0 ? iso(ms) : null);

const toReview = (m: ReviewMessage): GateFlagReview => ({
  flagKind: m.kind,
  flagStatus: m.status,
  note: m.note || null,
  resolvedAt: isoOrNull(m.resolved_at_ms),
  ticketId: m.ticket_id,
  eventId: m.event_id,
  seatLabel: m.seat_label,
  gateZone: m.gate_zone,
  ticketStatus: m.ticket_status,
  accountId: m.suspect_account_id || null,
  scans: m.scans.map((s) => ({
    scannedAt: iso(s.scanned_at_ms),
    gateZone: s.gate_zone,
    direction: s.direction,
    method: s.method,
    result: s.result,
    reason: s.reason || null,
    keyNumber: s.key_number || null,
    inFlag: s.in_flag,
  })),
  keys: m.keys.map((k) => ({ number: k.number, reason: k.reason, registeredAt: iso(k.registered_at_ms), revokedAt: isoOrNull(k.revoked_at_ms), byAccount: k.by_suspect })),
  transfers: m.transfers.map((t) => ({ status: t.status, createdAt: iso(t.created_at_ms), decidedAt: isoOrNull(t.decided_at_ms) })),
  override: m.override && {
    reason: m.override.reason || null,
    note: m.override.note || null,
    leadNumber: m.override.lead_number || null,
    leadPasses: m.override.lead_passes,
    leadSameReasonPasses: m.override.lead_same_reason_passes,
  },
});

export class GrpcGateFlagReviews implements GateFlagReviews, OverrideReviews {
  readonly #client: ReviewClient;

  constructor(o: { readonly address: string; readonly internalToken?: string }) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_TICKET_GRPC_URL은 host:port여야 한다');
    const def = protoLoader.fromJSON(ticketV1Gateflagreview as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) GAT-310
    const Service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: { GateFlagReviewService: grpc.ServiceClientConstructor } } } }).peaket.ticket.v1.GateFlagReviewService;
    this.#client = createGrpcClient(Service, {
      host: o.address.slice(0, at),
      port,
      profile: 'service',
      dependency: 'ticket-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'ops-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as ReviewClient;
  }

  get(flagId: string): Promise<GateFlagReview | undefined> {
    return new Promise((resolve, reject) => {
      this.#client.GetGateFlagReview({ flag_id: flagId }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, v) => {
        if (e?.code === grpc.status.NOT_FOUND) resolve(undefined);
        else if (e || !v) reject(e ?? new Error('빈 응답'));
        else resolve(toReview(v));
      });
    });
  }

  record(i: { flagId: string; result: OverrideReviewResult; reviewedBy: string }): Promise<'RECORDED' | 'NOT_FOUND' | 'CONFLICT'> {
    return new Promise((resolve, reject) => {
      this.#client.RecordOverrideReview({ flag_id: i.flagId, result: i.result, reviewed_by: i.reviewedBy }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e) => {
        if (!e) resolve('RECORDED');
        else if (e.code === grpc.status.NOT_FOUND) resolve('NOT_FOUND');
        else if (e.code === grpc.status.FAILED_PRECONDITION) resolve('CONFLICT');
        else reject(e);
      });
    });
  }
}
