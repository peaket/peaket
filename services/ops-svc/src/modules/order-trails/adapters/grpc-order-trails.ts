// ops-svc → purchase-svc OrderTrailService(docs/api/proto/peaket/purchase/v1/order_trail.proto, ADR-0679).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { GetOpsOrderTrailResponse } from '@peaket/contracts/openapi/ops';
import { purchaseV1Ordertrail } from '@peaket/contracts/proto';
import { createGrpcClient } from '@peaket/platform';
import type { OrderTrail, OrderTrails } from '../application/order-trail.js';

const CALL_MS = 2_000;
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

type Client = grpc.Client & { GetOrderTrail(req: object, md: grpc.Metadata, o: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Reply) => void): grpc.ClientUnaryCall };

interface Reply {
  order: null | {
    order_id: string; booking_no: string; account_id: string; event_id: string; status: string; amount: number; created_at_ms: number; failure_reason: string;
    seats: { seat_id: string; tier_id: string; unit_price: number; ticket_id: string; label: string; tier_name: string }[];
  };
  status_changes: { seq: number; from_status: string; to_status: string; cause: string; actor_kind: string; actor_id: string; occurred_at_ms: number }[];
  payment_attempts: { pg: string; status: string; created_at_ms: number; accepted_at_ms: number }[];
  cancellations: { ticket_id: string; status: string; reason: string; deduction_amount: number; refund_amount: number; requested_at_ms: number; status_changed_at_ms: number }[];
  seat_uses: { seat_id: string; kind: string; status: string; account_id: string; order_id: string; at_ms: number; expires_at_ms: number }[];
}

const orNull = (v: string): string | null => (v === '' ? null : v);
const iso = (ms: number): string => new Date(ms).toISOString();
const isoOrNull = (ms: number): string | null => (ms === 0 ? null : iso(ms));

function trailOf(order: NonNullable<Reply['order']>, r: Reply): OrderTrail {
  const labelOf = new Map(order.seats.map((s) => [s.seat_id, orNull(s.label)]));
  // 계약에 없는 값(모르는 행위자 종류 등)이 오면 여기서 던져 503으로 닫힌다
  return GetOpsOrderTrailResponse.parse({
    order: {
      orderId: order.order_id,
      bookingNo: orNull(order.booking_no),
      accountId: order.account_id,
      eventId: order.event_id,
      status: order.status,
      amount: order.amount,
      createdAt: iso(order.created_at_ms),
      failureReason: orNull(order.failure_reason),
      seats: order.seats.map((s) => ({ seatId: s.seat_id, seatLabel: orNull(s.label), tierName: orNull(s.tier_name), unitPrice: s.unit_price, ticketId: orNull(s.ticket_id) })),
    },
    statusChanges: r.status_changes.map((c) => ({ seq: c.seq, fromStatus: orNull(c.from_status), toStatus: c.to_status, cause: c.cause, actorKind: c.actor_kind, actorId: orNull(c.actor_id), occurredAt: iso(c.occurred_at_ms) })),
    paymentAttempts: r.payment_attempts.map((a) => ({ pg: a.pg, status: a.status, createdAt: iso(a.created_at_ms), acceptedAt: isoOrNull(a.accepted_at_ms) })),
    cancellations: r.cancellations.map((c) => ({
      ticketId: c.ticket_id,
      status: c.status,
      reason: c.reason,
      deductionAmount: c.deduction_amount,
      refundAmount: c.refund_amount,
      requestedAt: iso(c.requested_at_ms),
      statusChangedAt: iso(c.status_changed_at_ms),
    })),
    seatUses: r.seat_uses.map((u) => ({
      seatId: u.seat_id,
      seatLabel: labelOf.get(u.seat_id) ?? null,
      kind: u.kind,
      status: u.status,
      accountId: orNull(u.account_id),
      orderId: orNull(u.order_id),
      occurredAt: iso(u.at_ms),
      expiresAt: isoOrNull(u.expires_at_ms),
    })),
  });
}

export class GrpcOrderTrails implements OrderTrails {
  readonly #client: Client;

  constructor({ address, token }: { readonly address: string; readonly token?: string }) {
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_PURCHASE_GRPC_ADDR은 host:port여야 한다');
    const root = grpc.loadPackageDefinition(protoLoader.fromJSON(purchaseV1Ordertrail as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS)) as unknown as { peaket: { purchase: { v1: { OrderTrailService: grpc.ServiceClientConstructor } } } };
    this.#client = createGrpcClient(root.peaket.purchase.v1.OrderTrailService, {
      host: address.slice(0, at),
      port,
      profile: 'service',
      dependency: 'purchase-svc',
      timeoutCapMs: CALL_MS,
      caller: 'ops-svc',
      ...(token ? { internalToken: token } : {}),
    }) as unknown as Client;
  }

  async find(ref: string): Promise<OrderTrail | undefined> {
    const reply = await new Promise<Reply>((resolve, reject) => {
      this.#client.GetOrderTrail({ ref }, new grpc.Metadata(), { deadline: Date.now() + CALL_MS }, (e, v) => (e || !v ? reject(e ?? new Error('빈 응답')) : resolve(v)));
    });
    return reply.order ? trailOf(reply.order, reply) : undefined;
  }

  close(): void {
    this.#client.close();
  }
}

/** 주소가 없는 조립. 없는 주문이라고 하지 않고 503으로 닫힌다 */
export class UnavailableOrderTrails implements OrderTrails {
  async find(): Promise<never> {
    throw new Error('주문 이력을 읽을 서비스 주소가 없다');
  }
}
