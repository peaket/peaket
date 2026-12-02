// ops-svc → ticket-svc FanTicketQueryService 클라이언트(F-06-5, SCR-066). 티켓·양도 목록만 읽는다.
// 입장 코드·티켓 키·서명은 계약에 없다. 공연명은 core 판매 설정에서 붙인다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Ticket } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { encodeCursor, type FanPage, type FanTicket, type FanTransfer } from '../domain/fan-lookup.js';
import type { PageQuery } from '../domain/ports.js';
import type { EventTitles } from './http-event-titles.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 2_000;
type Reply = Record<string, unknown>;
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Reply) => void) => grpc.ClientUnaryCall;

const iso = (ms: unknown): string | null => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const txt = (v: unknown): string => (typeof v === 'string' ? v : '');

export interface TicketFanTickets {
  page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanTicket>>;
}

export interface TicketFanTransfers {
  page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanTransfer>>;
}

export interface GrpcTicketFanOptions {
  readonly address: string;
  readonly profile?: GrpcLbProfile;
  readonly internalToken?: string;
}

export class GrpcTicketFan {
  readonly #client: grpc.Client & Record<string, Unary>;
  readonly #titles: EventTitles;

  constructor(o: GrpcTicketFanOptions & { readonly titles: EventTitles }) {
    this.#titles = o.titles;
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_TICKET_GRPC_URL은 host:port여야 한다');
    const def = protoLoader.fromJSON(ticketV1Ticket as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const Service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: { FanTicketQueryService: grpc.ServiceClientConstructor } } } }).peaket.ticket.v1.FanTicketQueryService;
    this.#client = createGrpcClient(Service, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'ticket-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'ops-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & Record<string, Unary>;
  }

  #call<T>(method: 'ListFanTickets' | 'ListFanTransfers', req: object, answer: (v: Reply) => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.#client[method](req, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, v) => {
        if (e) reject(e);
        else resolve(answer(v ?? {}));
      });
    });
  }

  readonly tickets: TicketFanTickets = {
    page: async (accountIds, q) => {
      const r = await this.#call('ListFanTickets', {
        account_ids: [...accountIds],
        ...(q.after !== null ? { cursor: q.after } : {}),
        limit: q.limit,
      }, (v) => v);
      const raw = Array.isArray(r.tickets) ? r.tickets : [];
      const items = await Promise.all(
        raw.flatMap((v) => {
          const t = (v ?? {}) as Record<string, unknown>;
          if (typeof t.ticket_id !== 'string') return [];
          const eventId = txt(t.event_id);
          return [
            this.#titles.titleOf(eventId).catch(() => '').then((title) => ({
              ticketId: t.ticket_id as string,
              orderId: txt(t.order_id),
              eventId,
              title,
              seatLabel: txt(t.seat_label),
              status: txt(t.status),
              transferLocked: t.transfer_locked === true,
              holderIsPayer: t.holder_is_payer === true,
            })),
          ];
        }),
      );
      return { items, nextCursor: typeof r.next_cursor === 'string' && r.next_cursor !== '' ? encodeCursor(r.next_cursor) : null };
    },
  };

  readonly transfers: TicketFanTransfers = {
    page: async (accountIds, q) => {
      const r = await this.#call('ListFanTransfers', {
        account_ids: [...accountIds],
        ...(q.after !== null ? { cursor: q.after } : {}),
        limit: q.limit,
      }, (v) => v);
      const raw = Array.isArray(r.transfers) ? r.transfers : [];
      return {
        items: raw.flatMap((v) => {
          const t = (v ?? {}) as Record<string, unknown>;
          if (typeof t.offer_id !== 'string' || typeof t.ticket_id !== 'string') return [];
          const direction = t.direction === 'RECEIVED' ? 'RECEIVED' : 'SENT';
          const createdAt = iso(t.created_at_ms);
          if (createdAt === null) return [];
          return [
            {
              offerId: t.offer_id,
              ticketId: t.ticket_id,
              direction,
              counterpartNicknameMasked: typeof t.counterpart_nickname_masked === 'string' ? t.counterpart_nickname_masked : null,
              status: txt(t.status),
              createdAt,
              closedAt: iso(t.closed_at_ms),
            } satisfies FanTransfer,
          ];
        }),
        nextCursor: typeof r.next_cursor === 'string' && r.next_cursor !== '' ? encodeCursor(r.next_cursor) : null,
      };
    },
  };
}
