// 받는 쪽: gRPC AccountMergeCheckService.CheckAccountMerge(docs/api/proto/peaket/ticket/v1/ticket.proto, I-T31).
// identity-svc가 계정 병합 제안을 만들 때와 확정 직전에 부른다. 내부 gRPC 토큰은 서버 가로채기(start.ts internal.services)가 본다.
// 오류: 빈 값·UUID 아님·두 계정이 같음 → INVALID_ARGUMENT(읽기를 부르지 않는다), 읽기 실패 → INTERNAL(빈 목록으로 답하지 않는다).
// 응답 details와 onError 인자에는 계정 ID를 싣지 않는다(로그는 부르는 쪽이 errorSummary로 줄인다).
import * as grpc from '@grpc/grpc-js';
import type { AccountMergeCheck } from '../application/account-merge-check.js';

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

/** gRPC 처리기 묶음. 응답 { blocks: [{ reason: 'MERGE_BLOCK_REASON_<사유>', account_id, ref_id }] } */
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
        (blocks) => cb(null, { blocks: blocks.map((b) => ({ reason: `MERGE_BLOCK_REASON_${b.reason}`, account_id: b.accountId, ref_id: b.refId })) }),
        (err: unknown) => {
          onError('CheckAccountMerge', err);
          cb({ code: grpc.status.INTERNAL, details: '계정 병합 확인에 실패했다' });
        },
      );
    },
  };
}
