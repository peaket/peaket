// 받는 층: gRPC peaket.identity.v1.PartnerTodoQueryService(docs/api/proto/peaket/identity/v1/partner_todo.proto, ADR-0506 결정 1, F-07-12-todo).
// 파트너 홈 할 일 카드의 수락 안 한 스태프 초대 칸. 부르는 쪽은 core-svc뿐이다.
// - 차례: 내부 토큰(설정된 조립만, 없거나 틀리면 UNAUTHENTICATED) → 호출자 머리(없거나 core-svc가 아니면 PERMISSION_DENIED) → 요청 모양(INVALID_ARGUMENT).
//   셋 모두 저장소를 읽기 전에 끝낸다.
// - 응답은 개수만 싣는다(AC-08). 저장소 실패는 INTERNAL이고 오류 글에 파트너 ID를 싣지 않는다(onError에는 메서드 이름만 준다).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Partnertodo } from '@peaket/contracts/proto';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { StaffAssignmentStore } from '../domain/staff.js';

/** 이 서비스를 부를 수 있는 호출자(ADR-0506 결정 1) */
const ALLOWED_CALLER = 'core-svc';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

export interface IdentityPartnerTodoPackage {
  PartnerTodoQueryService: grpc.ServiceClientConstructor;
}

let pkg: IdentityPartnerTodoPackage | undefined;
/** peaket.identity.v1 PartnerTodoQueryService 설명자(계약 생성물에서 한 번 만든다) */
export function identityPartnerTodoPackage(): IdentityPartnerTodoPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(identityV1Partnertodo as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) F-07-12-todo
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: IdentityPartnerTodoPackage } } }).peaket.identity.v1;
  }
  return pkg;
}

type Req = Record<string, unknown>;

// 머리 이름은 @peaket/platform internal-grpc.ts와 같다. 이 처리기는 공용 뼈대 전체를 싣지 않으려고(세션 모듈의 다른 gRPC 처리기처럼 가볍게)
// 토큰 비교를 node:crypto로 직접 한다: 두 값의 SHA-256을 같은 길이로 맞춘 뒤 상수 시간으로 견준다(platform constantTimeEqual과 같은 뜻)
const TOKEN_HEADER = 'x-peaket-internal-grpc-token';
const CALLER_HEADER = 'x-peaket-internal-grpc-caller';
const digest = (v: string): Buffer => createHash('sha256').update(v, 'utf8').digest();
const sameSecret = (got: unknown, want: string): boolean => typeof got === 'string' && timingSafeEqual(digest(got), digest(want));

/** 부르는 쪽 확인. 토큰이 설정된 조립은 토큰을 먼저 보고, 그다음 호출자 머리가 core-svc인지 본다(머리가 없어도 거절한다) */
function callerCheck(md: grpc.Metadata, internalToken: string | undefined): grpc.status | undefined {
  if (internalToken !== undefined && !sameSecret(md.get(TOKEN_HEADER)[0], internalToken)) return grpc.status.UNAUTHENTICATED;
  return md.get(CALLER_HEADER)[0] === ALLOWED_CALLER ? undefined : grpc.status.PERMISSION_DENIED;
}

/** 수락 안 한 초대 개수 처리기. deps.now는 지금 시각(ms), onError는 저장소 실패 때 메서드 이름과 오류를 받는다 */
export function partnerTodoQueryHandlers(
  deps: { readonly store: Pick<StaffAssignmentStore, 'countPendingInvitations'>; readonly now: () => number },
  onError: (method: string, err: unknown) => void,
  o: { readonly internalToken?: string } = {},
): grpc.UntypedServiceImplementation {
  const CountPendingStaffInvitations: grpc.handleUnaryCall<Req, Req> = (call, cb) => {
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
    deps.store.countPendingInvitations({ promoterId, nowMs: deps.now() }).then(
      (count) => cb(null, { count }),
      (err: unknown) => {
        onError('CountPendingStaffInvitations', err);
        cb({ code: grpc.status.INTERNAL, details: '스태프 초대 개수를 읽지 못했다' });
      },
    );
  };
  return { CountPendingStaffInvitations };
}
