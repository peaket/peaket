// 팬 조회(SCR-066, F-06-5)의 ticket-svc 읽기 gRPC. 부르는 쪽은 ops-svc뿐이다(내부 gRPC 토큰·호출자).
// 티켓·양도 목록만 주고 입장 코드·티켓 키·서명은 싣지 않는다. 잘못된 입력은 INVALID_ARGUMENT다.
import * as grpc from '@grpc/grpc-js';
import { verifyInternalGrpcActor } from '@peaket/platform';
import type { FanTicketQuery } from '../application/fan-ticket-query.js';
import { decodeCursor, FAN_PAGE_LIMIT_DEFAULT, FAN_PAGE_LIMIT_MAX, type FanPageQuery } from '../domain/fan-ticket-query.js';

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function timestampOf(ms: number | null): { seconds: number; nanos: number } | undefined {
  if (ms === null || !Number.isFinite(ms)) return undefined;
  return { seconds: Math.floor(ms / 1000), nanos: Math.floor(ms % 1000) * 1_000_000 };
}

export interface FanTicketQueryGrpcOptions {
  readonly internalToken?: string;
}

export function fanTicketQueryHandlers(uc: { readonly query: FanTicketQuery }, onError?: (method: string, err: unknown) => void, o?: FanTicketQueryGrpcOptions): grpc.UntypedServiceImplementation {
  const allowed = (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>): boolean => {
    if (!o?.internalToken) return true;
    const v = verifyInternalGrpcActor(call.metadata ?? new grpc.Metadata(), o.internalToken, { caller: 'ops-svc' });
    if (v.ok) return true;
    cb({ code: v.reason === 'token' ? grpc.status.UNAUTHENTICATED : grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' });
    return false;
  };

  const accountsOf = (raw: unknown): string[] | undefined => {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 10) return undefined;
    const ids = raw.map(text);
    if (ids.some((id) => !UUID.test(id))) return undefined;
    return [...new Set(ids.map((id) => id.toLowerCase()))];
  };

  const pageOf = (req: Req): FanPageQuery | undefined => {
    const after = decodeCursor(text(req.cursor) || undefined);
    if (after === undefined) return undefined;
    const limit = typeof req.limit === 'number' ? req.limit : FAN_PAGE_LIMIT_DEFAULT;
    if (!Number.isInteger(limit) || limit < 1 || limit > FAN_PAGE_LIMIT_MAX) return undefined;
    return { after, limit };
  };

  return {
    ListFanTickets: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (!allowed(call, cb)) return;
      const accountIds = accountsOf(call.request.account_ids);
      const q = pageOf(call.request);
      if (accountIds === undefined || q === undefined) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: '요청이 올바르지 않다' });
        return;
      }
      uc.query.tickets(accountIds, q).then(
        (page) =>
          cb(null, {
            tickets: page.items.map((t) => ({
              ticket_id: t.ticketId,
              order_id: t.orderId,
              event_id: t.eventId,
              seat_label: t.seatLabel,
              status: t.status,
              transfer_locked: t.transferLocked,
              holder_is_payer: t.holderIsPayer,
              issued_at_ms: t.issuedAtMs,
            })),
            ...(page.nextCursor ? { next_cursor: page.nextCursor } : {}),
          }),
        (err: unknown) => {
          onError?.('ListFanTickets', err);
          cb({ code: grpc.status.INTERNAL, details: '티켓을 읽지 못했다' });
        },
      );
    },
    ListFanTransfers: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (!allowed(call, cb)) return;
      const accountIds = accountsOf(call.request.account_ids);
      const q = pageOf(call.request);
      if (accountIds === undefined || q === undefined) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: '요청이 올바르지 않다' });
        return;
      }
      uc.query.transfers(accountIds, q).then(
        (page) =>
          cb(null, {
            transfers: page.items.map((t) => ({
              offer_id: t.offerId,
              ticket_id: t.ticketId,
              direction: t.direction,
              ...(t.counterpartNicknameMasked !== null ? { counterpart_nickname_masked: t.counterpartNicknameMasked } : {}),
              status: t.status,
              ...(timestampOf(t.createdAtMs) ? { created_at: timestampOf(t.createdAtMs)! } : {}),
              ...(timestampOf(t.closedAtMs) ? { closed_at: timestampOf(t.closedAtMs)! } : {}),
              created_at_ms: t.createdAtMs,
            })),
            ...(page.nextCursor ? { next_cursor: page.nextCursor } : {}),
          }),
        (err: unknown) => {
          onError?.('ListFanTransfers', err);
          cb({ code: grpc.status.INTERNAL, details: '양도를 읽지 못했다' });
        },
      );
    },
  };
}
