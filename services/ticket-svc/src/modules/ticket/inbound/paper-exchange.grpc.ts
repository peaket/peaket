// 받는 층: gRPC peaket.ticket.v1.PaperExchangeService(paper_exchange.proto, ADR-0708). purchase-svc만 부른다.
// 오류: 호출자 → PERMISSION_DENIED, TicketInputError → INVALID_ARGUMENT, 서명 키 없음 → FAILED_PRECONDITION, 그 밖 → INTERNAL. QR 글자는 로그에 남기지 않는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Paperexchange } from '@peaket/contracts/proto';
import { verifyInternalGrpcActor } from '@peaket/platform';
import type { PaperExchange } from '../application/paper-exchange.js';
import type { ExchangeableTicket } from '../domain/paper-exchange.js';
import { PaperTicketKeyMissingError, TicketInputError } from '../domain/ticket.js';

const ALLOWED_CALLER = 'purchase-svc';
const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

type Message = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(text) : []);

let definition: grpc.ServiceDefinition | undefined;
/** PaperExchangeService 설명자(계약 생성물에서 한 번 만든다) */
export function paperExchangeServiceDefinition(): grpc.ServiceDefinition {
  if (!definition) {
    const def = protoLoader.fromJSON(ticketV1Paperexchange as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) BX-T25
    const root = grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: { PaperExchangeService: grpc.ServiceClientConstructor } } } };
    definition = root.peaket.ticket.v1.PaperExchangeService.service;
  }
  return definition;
}

const exchangeableMessage = (t: ExchangeableTicket): Message => ({ ticket_id: t.ticketId, seat_id: t.seatId, seat_label: t.seatLabel, gate_zone: t.gateZone, state: `PAPER_EXCHANGE_STATE_${t.state}` });
const actorOf = (r: Message) => ({ staffAccountId: text(r.staff_account_id), deviceId: text(r.scanner_device_id) });

export function paperExchangeHandlers(paper: PaperExchange, onError: (method: string, err: unknown) => void, o: { readonly internalToken?: string } = {}): grpc.UntypedServiceImplementation {
  const unary =
    (method: string, answer: (request: Message) => Promise<Message>): grpc.handleUnaryCall<Message, Message> =>
    (call, cb) => {
      if (o.internalToken && !verifyInternalGrpcActor(call.metadata, o.internalToken, { caller: ALLOWED_CALLER }).ok) {
        cb({ code: grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' });
        return;
      }
      answer(call.request).then(
        (message) => cb(null, message),
        (err: unknown) => {
          const code = codeOf(err);
          if (code === grpc.status.INTERNAL) onError(method, err);
          cb({ code, details: code === grpc.status.INTERNAL ? '종이로 바꾸지 못했다' : (err as Error).message });
        },
      );
    };
  return {
    ListExchangeableTickets: unary('ListExchangeableTickets', async (r) => ({ tickets: (await paper.list({ orderId: text(r.order_id), eventId: text(r.event_id) })).map(exchangeableMessage) })),
    ExchangeForPaper: unary('ExchangeForPaper', async (r) => {
      const { tickets, blocked } = await paper.exchange({ orderId: text(r.order_id), eventId: text(r.event_id), ticketIds: texts(r.ticket_ids), actor: actorOf(r), reissueReason: text(r.reissue_reason) });
      return {
        tickets: tickets.map((t) => ({ ticket_id: t.ticketId, seat_id: t.seatId, seat_label: t.seatLabel, gate_zone: t.gateZone, paper_qr: t.paperQr })),
        blocked: blocked.map(exchangeableMessage),
      };
    }),
    ConfirmPaperPrint: unary('ConfirmPaperPrint', async (r) => ({ confirmed: await paper.confirmPrint({ eventId: text(r.event_id), ticketIds: texts(r.ticket_ids), actor: actorOf(r) }) })),
  };
}

function codeOf(err: unknown): grpc.status {
  if (err instanceof TicketInputError) return grpc.status.INVALID_ARGUMENT;
  return err instanceof PaperTicketKeyMissingError ? grpc.status.FAILED_PRECONDITION : grpc.status.INTERNAL;
}
