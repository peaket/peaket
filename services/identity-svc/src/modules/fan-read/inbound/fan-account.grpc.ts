// 팬 조회(SCR-066, F-06-5) identity 읽기 gRPC. 부르는 쪽은 ops-svc뿐이다(내부 gRPC 토큰·호출자).
// 가린 값은 이미 만들어진 값을 그대로 싣고, 원문은 UnmaskFanAccount 응답에만 싣는다.
// 오류 글에는 계정 ID·회원 코드·원문을 싣지 않는다.
import * as grpc from '@grpc/grpc-js';
import { verifyInternalGrpcActor } from '@peaket/platform';
import { type FanAccountHit, type FanAccountView, type FanAccounts, SEARCH_LIMIT_MAX, searchTermOf, unmaskFieldsOf } from '../domain/fan-account.js';

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function timestampOf(iso: string | null): { seconds: number; nanos: number } | undefined {
  if (iso === null) return undefined;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return undefined;
  return { seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 };
}

/** 찾은 목록의 한 줄. 목록에서 읽지 않은 칸(본인확인·로그인 수단·병합 이력·계정 묶음)은 비워 둔다. 고른 계정은 GetFanAccount로 읽는다 */
function hitOf(v: FanAccountHit): Record<string, unknown> {
  return {
    account_id: v.accountId,
    member_code: v.memberCode,
    nickname: v.nickname,
    status: v.status,
    ...(v.nameMasked !== null ? { name_masked: v.nameMasked } : {}),
    ...(v.phoneMasked !== null ? { phone_masked: v.phoneMasked } : {}),
    ...(v.emailMasked !== null ? { email_masked: v.emailMasked } : {}),
  };
}

function viewOf(v: FanAccountView): Record<string, unknown> {
  const verified = timestampOf(v.identityVerifiedAt);
  return {
    account_id: v.accountId,
    member_code: v.memberCode,
    nickname: v.nickname,
    status: v.status,
    ...(v.nameMasked !== null ? { name_masked: v.nameMasked } : {}),
    ...(v.phoneMasked !== null ? { phone_masked: v.phoneMasked } : {}),
    ...(v.emailMasked !== null ? { email_masked: v.emailMasked } : {}),
    ...(verified ? { identity_verified_at: verified } : {}),
    login_providers: [...v.loginProviders],
    merge_history: v.mergeHistory.map((m) => ({
      absorbed_account_id: m.absorbedAccountId,
      ...(timestampOf(m.mergedAt) ? { merged_at: timestampOf(m.mergedAt)! } : {}),
    })),
    account_ids: [...v.accountIds],
    retention_ended: v.retentionEnded,
    ...(v.mergedIntoAccountId !== null ? { merged_into_account_id: v.mergedIntoAccountId } : {}),
  };
}

export interface FanAccountGrpcOptions {
  readonly internalToken?: string;
}

export function fanAccountHandlers(uc: { readonly accounts: FanAccounts }, onError?: (method: string, err: unknown) => void, o?: FanAccountGrpcOptions): grpc.UntypedServiceImplementation {
  /** 내부 토큰이 설정된 조립은 ops-svc만 받는다. 없으면 local·ci 시험 조립이라 통과한다 */
  const allowed = (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>): boolean => {
    if (!o?.internalToken) return true;
    const v = verifyInternalGrpcActor(call.metadata ?? new grpc.Metadata(), o.internalToken, { caller: 'ops-svc' });
    if (v.ok) return true;
    cb({ code: v.reason === 'token' ? grpc.status.UNAUTHENTICATED : grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' });
    return false;
  };

  return {
    FindFanAccount: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (!allowed(call, cb)) return;
      uc.accounts.find(text(call.request.member_code)).then(
        (found) => cb(null, found ? { found: true, account: viewOf(found) } : { found: false }),
        (err: unknown) => {
          onError?.('FindFanAccount', err);
          cb({ code: grpc.status.INTERNAL, details: '팬 계정을 찾지 못했다' });
        },
      );
    },
    SearchFanAccounts: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (!allowed(call, cb)) return;
      const term = searchTermOf({ name: text(call.request.name), phone: text(call.request.phone), email: text(call.request.email) });
      const limit = Number(call.request.limit);
      if (term === undefined || !Number.isInteger(limit) || limit < 1 || limit > SEARCH_LIMIT_MAX) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: '찾는 값이나 개수가 올바르지 않다' });
        return;
      }
      uc.accounts.search(term, limit).then(
        (hits) => cb(null, { accounts: hits.map(hitOf) }),
        (err: unknown) => {
          onError?.('SearchFanAccounts', err);
          cb({ code: grpc.status.INTERNAL, details: '팬 계정을 찾지 못했다' });
        },
      );
    },
    GetFanAccount: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (!allowed(call, cb)) return;
      uc.accounts.get(text(call.request.account_id)).then(
        (found) => cb(null, found ? { found: true, account: viewOf(found) } : { found: false }),
        (err: unknown) => {
          onError?.('GetFanAccount', err);
          cb({ code: grpc.status.INTERNAL, details: '팬 계정을 읽지 못했다' });
        },
      );
    },
    UnmaskFanAccount: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (!allowed(call, cb)) return;
      const fields = unmaskFieldsOf(Array.isArray(call.request.fields) ? call.request.fields : []);
      if (fields === undefined) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: '열 칸이 올바르지 않다' });
        return;
      }
      uc.accounts.unmask(text(call.request.account_id), fields).then(
        (r) => {
          if (r.kind === 'not-found') {
            cb(null, { result: 'NOT_FOUND' });
            return;
          }
          if (r.kind === 'retention-ended') {
            cb(null, { result: 'RETENTION_ENDED' });
            return;
          }
          cb(null, {
            result: 'UNMASKED',
            ...(r.name !== null ? { name: r.name } : {}),
            ...(r.phone !== null ? { phone: r.phone } : {}),
            ...(r.email !== null ? { email: r.email } : {}),
          });
        },
        (err: unknown) => {
          onError?.('UnmaskFanAccount', err);
          cb({ code: grpc.status.INTERNAL, details: '값을 열지 못했다' });
        },
      );
    },
  };
}
