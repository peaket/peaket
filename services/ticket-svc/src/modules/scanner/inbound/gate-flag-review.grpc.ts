// 받는 층: gRPC peaket.ticket.v1.GateFlagReviewService(docs/api/proto/peaket/ticket/v1/gate_flag_review.proto, GAT-310, ADR-0532 결정 2).
// CS 처리함의 현장 확인 건·예외 통과 사후 검토 건의 대조 자료와, 사후 검토 결과 적기. 부르는 쪽은 ops-svc뿐이다.
// 차례: 내부 토큰(설정된 조립만, UNAUTHENTICATED) → 호출자 머리(PERMISSION_DENIED) → 요청 모양(INVALID_ARGUMENT) → 읽기·쓰기(NOT_FOUND·FAILED_PRECONDITION·INTERNAL).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import type { Clock } from '@peaket/platform';
import { ticketV1Gateflagreview } from '@peaket/contracts/proto';
import { createHash, timingSafeEqual } from 'node:crypto';
import { OVERRIDE_REVIEW_RESULTS, type GateFlagReview, type OverrideReviewResult } from '../domain/gate-flag-review.js';
import type { ScannerGateStore } from '../domain/ports.js';

const ALLOWED_CALLER = 'ops-svc';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const TOKEN_HEADER = 'x-peaket-internal-grpc-token';
const CALLER_HEADER = 'x-peaket-internal-grpc-caller';

export interface TicketGateFlagReviewPackage {
  GateFlagReviewService: grpc.ServiceClientConstructor;
}

let pkg: TicketGateFlagReviewPackage | undefined;
/** peaket.ticket.v1 GateFlagReviewService 설명자(계약 생성물에서 한 번 만든다) */
export function ticketGateFlagReviewPackage(): TicketGateFlagReviewPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(ticketV1Gateflagreview as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) GAT-310
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: TicketGateFlagReviewPackage } } }).peaket.ticket.v1;
  }
  return pkg;
}

type Message = Record<string, unknown>;

const digest = (v: string): Buffer => createHash('sha256').update(v, 'utf8').digest();
const sameSecret = (got: unknown, want: string): boolean => typeof got === 'string' && timingSafeEqual(digest(got), digest(want));

const toMessage = (r: GateFlagReview): Message => ({
  flag_id: r.flagId,
  event_id: r.eventId,
  ticket_id: r.ticketId,
  kind: r.kind,
  awareness: r.awareness,
  status: r.status,
  note: r.note ?? '',
  created_at_ms: r.createdAtMs,
  resolved_at_ms: r.resolvedAtMs ?? 0,
  seat_label: r.ticket?.seatLabel ?? '',
  gate_zone: r.ticket?.gateZone ?? '',
  ticket_status: r.ticket?.status ?? '',
  suspect_account_id: r.suspectAccountId ?? '',
  scans: r.scans.map((s) => ({
    scanned_at_ms: s.scannedAtMs,
    gate_zone: s.gateZone,
    direction: s.direction,
    method: s.method,
    result: s.result,
    reason: s.reason ?? '',
    key_number: s.keyNumber ?? 0,
    in_flag: s.inFlag,
  })),
  keys: r.keys.map((k) => ({ number: k.number, reason: k.reason, registered_at_ms: k.registeredAtMs, revoked_at_ms: k.revokedAtMs ?? 0, by_suspect: k.bySuspect })),
  transfers: r.transfers.map((t) => ({ status: t.status, created_at_ms: t.createdAtMs, decided_at_ms: t.decidedAtMs ?? 0 })),
  override: r.override && {
    reason: r.override.reason ?? '',
    note: r.override.note ?? '',
    lead_number: r.override.leadNumber ?? 0,
    lead_passes: r.override.leadPasses,
    lead_same_reason_passes: r.override.leadSameReasonPasses,
  },
});

const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const isOverrideReviewResult = (v: unknown): v is OverrideReviewResult => (OVERRIDE_REVIEW_RESULTS as readonly unknown[]).includes(v);

/** onError는 저장소 실패 때 메서드 이름과 오류를 받는다 */
export function gateFlagReviewHandlers(
  deps: { readonly store: Pick<ScannerGateStore, 'flagReview' | 'recordOverrideReview'>; readonly clock: Clock },
  onError: (method: string, err: unknown) => void,
  o: { readonly internalToken?: string } = {},
): grpc.UntypedServiceImplementation {
  /** 부를 수 없는 호출자면 그 까닭 */
  const refusalOf = (metadata: grpc.Metadata): Partial<grpc.StatusObject> | undefined => {
    if (o.internalToken !== undefined && !sameSecret(metadata.get(TOKEN_HEADER)[0], o.internalToken)) return { code: grpc.status.UNAUTHENTICATED, details: 'internal gRPC token required' };
    if (metadata.get(CALLER_HEADER)[0] !== ALLOWED_CALLER) return { code: grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' };
    return undefined;
  };

  const GetGateFlagReview: grpc.handleUnaryCall<Message, Message> = (call, cb) => {
    const refusal = refusalOf(call.metadata);
    if (refusal) {
      cb(refusal);
      return;
    }
    const flagId = call.request.flag_id;
    if (!isUuid(flagId)) {
      cb({ code: grpc.status.INVALID_ARGUMENT, details: 'flag_id는 UUID여야 한다' });
      return;
    }
    deps.store.flagReview(flagId).then(
      (r) => (r ? cb(null, toMessage(r)) : cb({ code: grpc.status.NOT_FOUND, details: '없는 이상 표시다' })),
      (err: unknown) => {
        onError('GetGateFlagReview', err);
        cb({ code: grpc.status.INTERNAL, details: '이상 표시의 대조 자료를 읽지 못했다' });
      },
    );
  };

  const RecordOverrideReview: grpc.handleUnaryCall<Message, Message> = (call, cb) => {
    const refusal = refusalOf(call.metadata);
    if (refusal) {
      cb(refusal);
      return;
    }
    const { flag_id: flagId, reviewed_by: reviewedBy, result } = call.request;
    if (!isUuid(flagId) || !isUuid(reviewedBy) || !isOverrideReviewResult(result)) {
      cb({ code: grpc.status.INVALID_ARGUMENT, details: 'flag_id·reviewed_by는 UUID, result는 OK·SUSPECT여야 한다' });
      return;
    }
    deps.store.recordOverrideReview({ flagId, result, reviewedBy, nowMs: deps.clock.now() }).then(
      (outcome) => {
        if (outcome === 'RECORDED') cb(null, {});
        else if (outcome === 'NOT_FOUND') cb({ code: grpc.status.NOT_FOUND, details: '없는 이상 표시다' });
        else cb({ code: grpc.status.FAILED_PRECONDITION, details: '사후 검토 표시가 아니거나 다른 결과가 이미 적혔다' });
      },
      (err: unknown) => {
        onError('RecordOverrideReview', err);
        cb({ code: grpc.status.INTERNAL, details: '사후 검토 결과를 적지 못했다' });
      },
    );
  };
  return { GetGateFlagReview, RecordOverrideReview };
}
