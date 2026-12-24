// 받는 층: gRPC AdConsentService(identity.proto, notify §7.4). 부르는 쪽은 core-svc만이다.
import * as grpc from '@grpc/grpc-js';
import { verifyInternalGrpcActor } from '@peaket/platform';
import type { WithdrawAdConsent } from '../application/withdraw-ad-consent.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function adConsentHandlers(uc: Pick<WithdrawAdConsent, 'run'>, onError?: (method: string, err: unknown) => void, o?: { readonly internalToken?: string }): grpc.UntypedServiceImplementation {
  return {
    WithdrawAdConsent: (call: grpc.ServerUnaryCall<Record<string, unknown>, object>, cb: grpc.sendUnaryData<object>) => {
      if (o?.internalToken) {
        const v = verifyInternalGrpcActor(call.metadata ?? new grpc.Metadata(), o.internalToken, { caller: 'core-svc' });
        if (!v.ok) {
          cb({ code: v.reason === 'token' ? grpc.status.UNAUTHENTICATED : grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' });
          return;
        }
      }
      const id = typeof call.request.account_id === 'string' ? call.request.account_id : '';
      if (!UUID.test(id)) {
        cb({ code: grpc.status.INVALID_ARGUMENT, details: '계정 ID 모양이 올바르지 않습니다' });
        return;
      }
      uc.run(id.toLowerCase()).then(
        () => cb(null, {}),
        (err: unknown) => {
          onError?.('WithdrawAdConsent', err);
          cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
        },
      );
    },
  };
}
