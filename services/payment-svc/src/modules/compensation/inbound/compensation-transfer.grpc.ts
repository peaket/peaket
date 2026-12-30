// 받는 층: gRPC CompensationTransferService(payment/v1/payment.proto, BAT-425 GAT-130 잔여).
// ops-svc가 배상 송금을 요청하고 결과를 다시 묻는 통로다. 계좌 원문은 이 호출 안에서만 쓰고 저장하지 않는다(POL-014).
// 실제 지급대행(은행 송금)이 아직 없으면 유스케이스가 UNAVAILABLE 상태를 답하고, 부르는 쪽(ops-svc)이 503으로 드러낸다.
// 값을 표준 오류 코드로 바꾸는 일도 여기서 한다(아래 statusOf): 내부 오류 문구를 그대로 내보내지 않는다.
// 정본: docs/features/transfer-refund.md §6, docs/api/proto/peaket/payment/v1/payment.proto.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { paymentV1Payment } from '@peaket/contracts/proto';
import { CompensationTransferProblem, type CompensationTransfers } from '../application/compensation-transfers.js';
import type { CompensationTransferStatus } from '../domain/ports.js';

export interface CompensationTransferPackage {
  CompensationTransferService: grpc.ServiceClientConstructor;
}

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
let pkg: CompensationTransferPackage | undefined;

/** proto JSON을 한 번만 읽어 둔다(파일·패키지 정의를 매 호출 다시 만들지 않는다) */
export function compensationTransferPackage(): CompensationTransferPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(paymentV1Payment as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { payment: { v1: CompensationTransferPackage } } }).peaket.payment.v1;
  }
  return pkg;
}

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const STATUS: Readonly<Record<CompensationTransferStatus, string>> = {
  REQUESTED: 'COMPENSATION_TRANSFER_STATUS_REQUESTED',
  PAID: 'COMPENSATION_TRANSFER_STATUS_PAID',
  FAILED: 'COMPENSATION_TRANSFER_STATUS_FAILED',
  UNAVAILABLE: 'COMPENSATION_TRANSFER_STATUS_UNAVAILABLE',
};

// 유스케이스 오류를 gRPC 코드로 옮긴다. NOT_FOUND는 그대로, UNAVAILABLE은 그대로 넘겨 ops-svc가 503으로 드러내게 하고,
// 나머지 입력 오류(INVALID)는 INVALID_ARGUMENT다. 알 수 없는 오류는 내부 사정을 감추려고 UNAVAILABLE로 답한다.
const statusOf = (err: unknown): grpc.ServiceError => {
  if (err instanceof CompensationTransferProblem) {
    const code = err.code === 'NOT_FOUND' ? grpc.status.NOT_FOUND : err.code === 'UNAVAILABLE' ? grpc.status.UNAVAILABLE : grpc.status.INVALID_ARGUMENT;
    return { code, details: err.message } as grpc.ServiceError;
  }
  return { code: grpc.status.UNAVAILABLE, details: '지금은 배상 송금을 할 수 없습니다' } as grpc.ServiceError;
};

/**
 * 업무 gRPC 처리기 둘(요청·조회). 요청 칸은 proto의 snake_case를 그대로 읽어 유스케이스의 camelCase로 옮기고,
 * 답은 다시 snake_case로 만든다. 선택 칸(실패 까닭·미수금 ID·계좌 끝 4자리)은 값이 있을 때만 싣는다.
 * 계좌번호는 넘기기만 하고 답에는 넣지 않는다(POL-014).
 */
export function compensationTransferHandlers(useCases: Pick<CompensationTransfers, 'request' | 'get'>): grpc.UntypedServiceImplementation {
  const unary =
    (fn: (r: Req) => Promise<object>): grpc.handleUnaryCall<Req, object> =>
    (call, cb) => {
      fn(call.request).then(
        (v) => cb(null, v),
        (err: unknown) => cb(statusOf(err)),
      );
    };
  return {
    RequestCompensationTransfer: unary(async (r) => {
      const out = await useCases.request({
        compensationId: text(r.compensation_id),
        orderId: text(r.order_id),
        ...(text(r.account_id) === '' ? {} : { accountId: text(r.account_id) }),
        amount: Number(r.amount),
        bankCode: text(r.bank_code),
        accountNumber: text(r.account_number),
        holderName: text(r.holder_name),
        requestedBy: text(r.requested_by),
        promoterId: text(r.promoter_id),
        ...(text(r.event_id) === '' ? {} : { eventId: text(r.event_id) }),
      });
      return {
        transfer_id: out.transferId,
        status: STATUS[out.status],
        ...(out.failureReason !== undefined ? { failure_reason: out.failureReason } : {}),
        ...(out.receivableId !== undefined ? { receivable_id: out.receivableId } : {}),
        ...(out.accountLast4 !== undefined ? { account_last4: out.accountLast4 } : {}),
      };
    }),
    GetCompensationTransfer: unary(async (r) => {
      const out = await useCases.get(text(r.transfer_id));
      return {
        transfer_id: out.transferId,
        compensation_id: out.compensationId,
        amount: out.amount,
        status: STATUS[out.status],
        ...(out.failureReason !== undefined ? { failure_reason: out.failureReason } : {}),
        ...(out.receivableId !== undefined ? { receivable_id: out.receivableId } : {}),
      };
    }),
  };
}
