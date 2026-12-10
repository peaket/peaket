// 받는 쪽: gRPC AccountMergeCheckService.CheckAccountMerge(docs/api/proto/peaket/purchase/v1/account.proto, I-T31).
// identity-svc가 계정 병합 제안을 만들 때와 확정 직전에 부른다. 내부 gRPC 토큰은 서버 가로채기(start.ts internal.services)가 본다.
// identity 클라이언트가 호출자 머리를 싣지 않으므로 처리기는 호출자를 보지 않는다(ticket-svc 같은 서비스와 같다).
// 오류: 빈 값·UUID 아님·두 계정이 같음 → INVALID_ARGUMENT(읽기를 부르지 않는다), 읽기 실패 → INTERNAL(빈 목록으로 답하지 않는다).
// 응답 details와 onError 인자에는 계정 ID를 싣지 않는다(로그는 부르는 쪽이 errorSummary로 줄인다).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Account } from '@peaket/contracts/proto';
import type { AccountMergeCheck } from '../application/account-merge-check.js';

export interface AccountMergeCheckPackage {
  AccountMergeCheckService: grpc.ServiceClientConstructor;
}
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
let pkg: AccountMergeCheckPackage | undefined;
export function accountMergeCheckPackage(): AccountMergeCheckPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(purchaseV1Account as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: AccountMergeCheckPackage } } }).peaket.purchase.v1;
  }
  return pkg;
}

type Req = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 앞뒤 공백을 떼고 소문자로 맞춘 UUID. 아니면 undefined */
const accountIdOf = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const id = v.trim().toLowerCase();
  return UUID.test(id) ? id : undefined;
};

export interface AccountMergeCheckUseCases {
  readonly check: AccountMergeCheck['check'];
}

/** gRPC 처리기 묶음. 응답 { blocks: [{ reason: 'MERGE_BLOCK_REASON_<사유>', account_id, ref_id }], absorbed_orders } */
export function accountMergeCheckHandlers(uc: AccountMergeCheckUseCases, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation {
  return {
    CheckAccountMerge: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      const primaryAccountId = accountIdOf(call.request.primary_account_id);
      const absorbedAccountId = accountIdOf(call.request.absorbed_account_id);
      if (primaryAccountId === undefined || absorbedAccountId === undefined) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: 'primary_account_id와 absorbed_account_id는 UUID여야 한다' });
        return;
      }
      if (primaryAccountId === absorbedAccountId) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: '대표 계정과 흡수 계정이 같다' });
        return;
      }
      uc.check({ primaryAccountId, absorbedAccountId }).then(
        (r) =>
          cb(null, {
            blocks: r.blocks.map((b) => ({ reason: `MERGE_BLOCK_REASON_${b.reason}`, account_id: b.accountId, ref_id: b.refId })),
            absorbed_orders: r.absorbedOrders,
          }),
        (err: unknown) => {
          onError('CheckAccountMerge', err);
          cb({ code: grpc.status.INTERNAL, details: '계정 병합 확인에 실패했다' });
        },
      );
    },
  };
}
