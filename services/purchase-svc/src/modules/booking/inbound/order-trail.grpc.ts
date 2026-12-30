// 받는 쪽: gRPC OrderTrailService.GetOrderTrail(docs/api/proto/peaket/purchase/v1/order_trail.proto, ADR-0679).
// 내부 gRPC 토큰·호출자 허용은 서버 가로채기(start.ts internal.services)가 본다. 찾는 글이 예매번호도 주문 ID도 아니면 INVALID_ARGUMENT,
// 읽지 못하면 UNAVAILABLE이다(없는 주문으로 답하지 않는다).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Ordertrail } from '@peaket/contracts/proto';
import { orderTrailActorOf, orderTrailRefOf, type OrderTrail, type OrderTrailReader, type OrderTrailRef } from '../domain/order-trail.js';
import type { OrderSeatLabels } from '../domain/ports.js';

export interface OrderTrailPackage {
  OrderTrailService: grpc.ServiceClientConstructor;
}
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
let pkg: OrderTrailPackage | undefined;
export function orderTrailPackage(): OrderTrailPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(purchaseV1Ordertrail as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: OrderTrailPackage } } }).peaket.purchase.v1;
  }
  return pkg;
}

const ms = (at: Date | null): number => at?.getTime() ?? 0;

type SeatLabels = Awaited<ReturnType<OrderSeatLabels['resolve']>>;

function replyOf({ order, statusChanges, paymentAttempts, cancellations, seatUses }: OrderTrail, labels: SeatLabels): Record<string, unknown> {
  return {
    order: {
      order_id: order.orderId,
      booking_no: order.bookingNo ?? '',
      account_id: order.accountId,
      event_id: order.eventId,
      status: order.status,
      amount: order.amount,
      created_at_ms: ms(order.createdAt),
      failure_reason: order.failureReason ?? '',
      seats: order.seats.map((s, i) => ({
        seat_id: s.seatId,
        section_id: s.sectionId,
        tier_id: s.tierId,
        unit_price: s.unitPrice,
        ticket_id: s.ticketId ?? '',
        label: labels[i]?.label ?? '',
        tier_name: labels[i]?.tierName ?? '',
      })),
    },
    status_changes: statusChanges.map((c) => {
      const actor = orderTrailActorOf(c.actor);
      return { seq: c.seq, from_status: c.fromStatus ?? '', to_status: c.toStatus, cause: c.cause, actor_kind: actor.kind, actor_id: actor.id ?? '', occurred_at_ms: ms(c.occurredAt) };
    }),
    payment_attempts: paymentAttempts.map((a) => ({ pg: a.pg, status: a.status, created_at_ms: ms(a.createdAt), accepted_at_ms: ms(a.acceptedAt) })),
    cancellations: cancellations.map((c) => ({
      ticket_id: c.ticketId,
      status: c.status,
      reason: c.reason,
      deduction_amount: c.deductionAmount,
      refund_amount: c.refundAmount,
      requested_at_ms: ms(c.requestedAt),
      status_changed_at_ms: ms(c.statusChangedAt),
    })),
    seat_uses: seatUses.map((u) => ({ seat_id: u.seatId, kind: u.kind, status: u.status, account_id: u.accountId ?? '', order_id: u.orderId ?? '', at_ms: ms(u.at), expires_at_ms: ms(u.expiresAt) })),
  };
}

/** labels는 좌석 이름을 읽는 곳이다. 이름을 읽지 못해도 이력은 준다 */
export function orderTrailHandlers(d: { reader: OrderTrailReader; labels: OrderSeatLabels }, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation {
  const answerOf = async (ref: OrderTrailRef): Promise<Record<string, unknown>> => {
    const trail = await d.reader.find(ref);
    if (!trail) return {};
    const { eventId, seats } = trail.order;
    const labels = await d.labels.resolve(eventId, seats.map((s) => s.seatId)).catch((err: unknown) => {
      onError('GetOrderTrail 좌석 이름', err);
      return [];
    });
    return replyOf(trail, labels);
  };
  return {
    GetOrderTrail: (call: grpc.ServerUnaryCall<Record<string, unknown>, Record<string, unknown>>, cb: grpc.sendUnaryData<Record<string, unknown>>) => {
      const ref = orderTrailRefOf(call.request.ref);
      if (!ref) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: 'ref는 예매번호(13자리)나 주문 ID여야 한다' });
        return;
      }
      answerOf(ref).then(
        (answer) => cb(null, answer),
        (err: unknown) => {
          onError('GetOrderTrail', err);
          cb({ code: grpc.status.UNAVAILABLE, details: '주문 이력을 읽지 못했다' });
        },
      );
    },
  };
}
