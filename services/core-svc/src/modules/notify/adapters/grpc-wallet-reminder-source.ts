// F-06-1-wallet ticket-svc `TicketService.ListWalletReminderCandidates` 클라이언트(docs/api/proto/peaket/ticket/v1/ticket.proto).
// 회차 하나의 현재 보유자·ISSUED/ACTIVE·키 등록만 받는다. 이메일·전화번호·결제자·좌석·회차 시각은 계약에 없다(ADR-0438 결정 8).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Ticket } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { hostPort } from '../../catalog/index.js';
import type { WalletReminderCandidate, WalletReminderSource, WalletReminderStatus } from '../domain/wallet-reminder.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 후보 조회 한 쪽의 데드라인. 생산자 주기(5분) 안에서 끝나야 한다 [가정] */
const DEADLINE_MS = 500;
const STATUS: Record<string, WalletReminderStatus> = {
  TICKET_STATUS_ISSUED: 'ISSUED',
  TICKET_STATUS_ACTIVE: 'ACTIVE',
};

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

export class GrpcWalletReminderSource implements WalletReminderSource {
  readonly #client: grpc.Client & { ListWalletReminderCandidates: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { readonly internalToken?: string } = {}) {
    const def = protoLoader.fromJSON(ticketV1Ticket as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: Record<string, unknown> } } }).peaket.ticket.v1;
    const { host, port } = hostPort(address, 'PEAKET_TICKET_GRPC_URL');
    this.#client = createGrpcClient(pkg.TicketService as grpc.ServiceClientConstructor, {
      host,
      port,
      profile,
      dependency: 'ticket-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'core-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & { ListWalletReminderCandidates: Unary };
  }

  async list(eventId: string, cursor: string | null, limit: number): Promise<{ candidates: readonly WalletReminderCandidate[]; nextCursor: string | null }> {
    const v = await new Promise<Record<string, unknown>>((resolve, reject) => {
      this.#client.ListWalletReminderCandidates({ event_id: eventId, cursor: cursor ?? '', limit }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, res) =>
        e ? reject(new Error(`ticket 월렛 안내 후보 조회 실패: ${grpc.status[e.code] ?? String(e.code)}`)) : resolve(res ?? {}),
      );
    });
    const rows = Array.isArray(v.candidates) ? (v.candidates as Record<string, unknown>[]) : [];
    const candidates: WalletReminderCandidate[] = [];
    for (const r of rows) {
      // 이번 안내 대상은 발급·사용 중 티켓뿐이다. 그 밖의 상태는 후보에서 빼고 다음 쪽으로 넘어간다.
      const status = STATUS[String(r.status)];
      if (!status) continue;
      candidates.push({
        ticketId: typeof r.ticket_id === 'string' ? r.ticket_id : '',
        eventId: typeof r.event_id === 'string' && r.event_id ? r.event_id : eventId,
        accountId: typeof r.account_id === 'string' ? r.account_id : '',
        keyRegistered: r.key_registered === true,
        status,
      });
    }
    return { candidates, nextCursor: typeof v.next_cursor === 'string' && v.next_cursor ? v.next_cursor : null };
  }

  close(): void {
    this.#client.close();
  }
}

/** 설정이 없거나 memory 조립일 때 쓰는 빈 원천. 생산자는 아무 작업도 만들지 않는다 */
export const emptyWalletReminderSource: WalletReminderSource = {
  list: async () => ({ candidates: [], nextCursor: null }),
};
