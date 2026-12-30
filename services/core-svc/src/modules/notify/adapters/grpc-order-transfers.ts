// ticket-svc GetOrderTransfers 클라이언트(ticket.proto, ADR-0680). 회차 취소·연기를 표를 양도받은 사람에게도 알리려고 부른다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Ticket } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { hostPort } from '../../catalog/index.js';
import type { OrderTransferReader, OrderTransfers } from '../domain/fan-notify-ports.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 사건 하나를 처리하는 동안 한 번 부른다 [가정]. 넘으면 사건을 다시 받는다 */
const DEADLINE_MS = 1_000;

type Reply = { holder_account_ids: string[]; withdrawn_offers: number };
type Client = grpc.Client & { GetOrderTransfers(req: object, md: grpc.Metadata, o: grpc.CallOptions, cb: (e: grpc.ServiceError | null, r?: Reply) => void): grpc.ClientUnaryCall };

export class GrpcOrderTransfers implements OrderTransferReader {
  readonly #client: Client;

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { readonly internalToken?: string } = {}) {
    const definition = protoLoader.fromJSON(ticketV1Ticket as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const root = grpc.loadPackageDefinition(definition) as unknown as { peaket: { ticket: { v1: { TicketService: grpc.ServiceClientConstructor } } } };
    this.#client = createGrpcClient(root.peaket.ticket.v1.TicketService, {
      ...hostPort(address, 'PEAKET_TICKET_GRPC_URL'),
      profile,
      dependency: 'ticket-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'core-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as Client;
  }

  async read(q: Parameters<OrderTransferReader['read']>[0]): Promise<OrderTransfers> {
    const reply = await new Promise<Reply>((resolve, reject) => {
      this.#client.GetOrderTransfers({ order_id: q.orderId, seat_ids: q.seatIds, change: `EVENT_CHANGE_${q.change}` }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (err, r) =>
        err || !r ? reject(new Error(`ticket-svc 양도 상황 조회 실패: ${err ? (grpc.status[err.code] ?? err.code) : '빈 답'}`)) : resolve(r),
      );
    });
    return { holderAccountIds: reply.holder_account_ids, withdrawnOffers: reply.withdrawn_offers };
  }

  close(): void {
    this.#client.close();
  }
}
