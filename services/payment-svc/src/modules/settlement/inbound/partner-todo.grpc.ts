// 받는 층: gRPC peaket.payment.v1.PartnerTodoQueryService(docs/api/proto/peaket/payment/v1/partner_todo.proto, ADR-0506 결정 1, F-07-12-todo).
// 파트너 홈 할 일 카드의 정산 이의 기한 칸. 부르는 쪽은 core-svc뿐이다.
// - 차례: 내부 토큰(설정된 조립만, 없거나 틀리면 UNAUTHENTICATED) → 호출자 머리(없거나 core-svc가 아니면 PERMISSION_DENIED) → 요청 모양(INVALID_ARGUMENT).
//   셋 모두 저장소를 읽기 전에 끝낸다.
// - 응답은 개수와 가장 이른 기한만 싣는다(AC-08). 저장소 실패는 INTERNAL이고 오류 글에 파트너 ID를 싣지 않는다(onError에는 메서드 이름만 준다).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { paymentV1Partnertodo } from '@peaket/contracts/proto';
import { INTERNAL_GRPC_CALLER_HEADER, verifyInternalGrpcActor } from '@peaket/platform';

/** 이 서비스를 부를 수 있는 호출자(ADR-0506 결정 1) */
const ALLOWED_CALLER = 'core-svc';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

export interface PaymentPartnerTodoPackage {
  PartnerTodoQueryService: grpc.ServiceClientConstructor;
}

let pkg: PaymentPartnerTodoPackage | undefined;
/** peaket.payment.v1 PartnerTodoQueryService 설명자(계약 생성물에서 한 번 만든다) */
export function paymentPartnerTodoPackage(): PaymentPartnerTodoPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(paymentV1Partnertodo as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) F-07-12-todo
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { payment: { v1: PaymentPartnerTodoPackage } } }).peaket.payment.v1;
  }
  return pkg;
}

/** 처리기가 읽는 저장소 몫(SettlementStore의 한 메서드) */
export interface DisputeDueSummaryStore {
  disputeDueSummary(promoterId: string, now: Date): Promise<{ dueCount: number; earliestDueAt: Date | null }>;
}

type Req = Record<string, unknown>;

/** 부르는 쪽 확인. 토큰이 설정된 조립은 토큰을 먼저 보고, 그다음 호출자 머리가 core-svc인지 본다(머리가 없어도 거절한다) */
function callerCheck(md: grpc.Metadata, internalToken: string | undefined): grpc.status | undefined {
  if (internalToken !== undefined) {
    const r = verifyInternalGrpcActor(md, internalToken, { caller: ALLOWED_CALLER });
    if (r.ok) return undefined;
    return r.reason === 'token' ? grpc.status.UNAUTHENTICATED : grpc.status.PERMISSION_DENIED;
  }
  return md.get(INTERNAL_GRPC_CALLER_HEADER)[0] === ALLOWED_CALLER ? undefined : grpc.status.PERMISSION_DENIED;
}

const timestampOf = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });

/** 정산 이의 기한 처리기. deps.now는 지금 시각(ms), onError는 저장소 실패 때 메서드 이름과 오류를 받는다 */
export function partnerTodoQueryHandlers(
  deps: { readonly store: DisputeDueSummaryStore; readonly now: () => number },
  onError: (method: string, err: unknown) => void,
  o: { readonly internalToken?: string } = {},
): grpc.UntypedServiceImplementation {
  const GetSettlementDisputeSummary: grpc.handleUnaryCall<Req, Req> = (call, cb) => {
    const denied = callerCheck(call.metadata ?? new grpc.Metadata(), o.internalToken);
    if (denied !== undefined) {
      cb({ code: denied, details: denied === grpc.status.UNAUTHENTICATED ? 'internal gRPC token required' : '부를 수 없는 호출자다' });
      return;
    }
    const promoterId = call.request?.promoter_id;
    if (typeof promoterId !== 'string' || !UUID.test(promoterId)) {
      cb({ code: grpc.status.INVALID_ARGUMENT, details: 'promoter_id는 UUID여야 한다' });
      return;
    }
    deps.store.disputeDueSummary(promoterId, new Date(deps.now())).then(
      ({ dueCount, earliestDueAt }) => cb(null, { due_count: dueCount, ...(earliestDueAt !== null ? { earliest_due_at: timestampOf(earliestDueAt.getTime()) } : {}) }),
      (err: unknown) => {
        onError('GetSettlementDisputeSummary', err);
        cb({ code: grpc.status.INTERNAL, details: '정산 이의 기한을 읽지 못했다' });
      },
    );
  };
  return { GetSettlementDisputeSummary };
}
