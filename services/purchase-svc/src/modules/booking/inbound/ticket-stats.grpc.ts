// 받는 쪽: gRPC TicketStatsService.GetDailyTicketCounts(docs/api/proto/peaket/purchase/v1/ticket_stats.proto, F-07-16 G-1).
// core-svc가 공연예술통합전산망 1일 전송에서 부른다. 내부 gRPC 토큰·호출자 허용은 서버 가로채기(start.ts internal.services)가 본다.
// 오류: 날짜 모양이 틀림 → INVALID_ARGUMENT(읽기를 부르지 않는다), 그 밖 → UNAVAILABLE(빈 목록으로 답하지 않는다).
// 응답에는 회차 ID와 표 수만 싣는다(계정·연락처·좌석·결제 참조 없음).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Ticketstats } from '@peaket/contracts/proto';
import type { GetDailyTicketCounts } from '../application/ticket-stats.js';

export interface TicketStatsPackage {
  TicketStatsService: grpc.ServiceClientConstructor;
}
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
let pkg: TicketStatsPackage | undefined;
export function ticketStatsPackage(): TicketStatsPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(purchaseV1Ticketstats as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: TicketStatsPackage } } }).peaket.purchase.v1;
  }
  return pkg;
}

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export interface TicketStatsUseCases {
  readonly getDaily: Pick<GetDailyTicketCounts, 'execute'>;
}

/** gRPC 처리기 묶음. 응답 { events: [{ event_id, sold_count, refunded_count }] } */
export function ticketStatsHandlers(uc: TicketStatsUseCases, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation {
  return {
    GetDailyTicketCounts: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      uc.getDaily.execute({ reportDate: text(call.request.report_date) }).then(
        (events) =>
          cb(null, {
            events: events.map((e) => ({
              event_id: e.eventId,
              sold_count: e.soldCount,
              refunded_count: e.refundedCount,
              ...(e.invitations ? { invitation_issued_count: e.invitations.issued, invitation_ended_count: e.invitations.ended } : {}),
            })),
          }),
        (err: unknown) => {
          if (err instanceof RangeError) {
            cb({ code: grpc.status.INVALID_ARGUMENT, details: 'report_date는 KST YYYY-MM-DD여야 한다' });
            return;
          }
          onError('GetDailyTicketCounts', err);
          cb({ code: grpc.status.UNAVAILABLE, details: '표 수를 읽지 못했다' });
        },
      );
    },
  };
}
