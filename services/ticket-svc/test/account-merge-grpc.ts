// F-05-11-merge 시험 공용: 계약(docs/api/proto/peaket/ticket/v1/ticket.proto AccountMergeCheckService)에서 바로 만든
// 서비스 정의와 한 번 부르기. 받는 쪽 패키지 타입(TicketPackage)에 기대지 않고, identity-svc 클라이언트(grpc-merge-checkers.ts)와
// 같은 계약 설명·같은 읽기 선택지로 만든다. 타입 탈출 없이 grpc.Client.makeUnaryRequest로 부른다(peaket-test-antipatterns TA-C07).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Ticket } from '@peaket/contracts/proto';

/** 받는 층·identity 클라이언트와 같은 읽기 선택지(필드 이름 그대로, enum은 이름, int64는 숫자, 기본값 채움) */
const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

export const MERGE_SERVICE_NAME = 'peaket.ticket.v1.AccountMergeCheckService';

let cached: grpc.ServiceDefinition | undefined;
/** 계약의 AccountMergeCheckService 정의(서버에 올릴 때도, 클라이언트를 만들 때도 쓴다) */
export function mergeServiceDefinition(): grpc.ServiceDefinition {
  if (cached) return cached;
  const def = protoLoader.fromJSON(ticketV1Ticket as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  const d = def[MERGE_SERVICE_NAME];
  if (d === undefined || 'format' in d) throw new Error(`계약에 ${MERGE_SERVICE_NAME}가 없다`);
  cached = d;
  return d;
}

/** 계약에서 만든 클라이언트 생성자(identity와 같은 설명) */
export function mergeClientConstructor(): grpc.ServiceClientConstructor {
  return grpc.makeGenericClientConstructor(mergeServiceDefinition(), 'AccountMergeCheckService');
}

/** 한 번 부른 결과: 성공이면 OK와 응답 전체, 실패면 상태 이름과 details */
export type MergeOutcome = { readonly code: 'OK'; readonly value: unknown } | { readonly code: string; readonly details: string };

/** CheckAccountMerge를 한 번 부른다. 실패도 값으로 돌려줘 단언이 상태 이름을 직접 견주게 한다(UNIMPLEMENTED가 단언 실패로 보이게) */
export function callCheckAccountMerge(client: grpc.Client, request: Record<string, unknown>, metadata: grpc.Metadata = new grpc.Metadata()): Promise<MergeOutcome> {
  const m = mergeServiceDefinition()['CheckAccountMerge'];
  if (m === undefined) throw new Error('계약에 CheckAccountMerge가 없다');
  return new Promise((resolve) => {
    client.makeUnaryRequest(m.path, m.requestSerialize, m.responseDeserialize, request, metadata, { deadline: Date.now() + 5_000 }, (err, value) => {
      if (err) resolve({ code: grpc.status[err.code] ?? String(err.code), details: err.details });
      else resolve({ code: 'OK', value });
    });
  });
}

export const ABSORBED_HAS_TICKETS = 'MERGE_BLOCK_REASON_ABSORBED_HAS_TICKETS';
export const TICKET_IN_ENTRY_WINDOW = 'MERGE_BLOCK_REASON_TICKET_IN_ENTRY_WINDOW';
