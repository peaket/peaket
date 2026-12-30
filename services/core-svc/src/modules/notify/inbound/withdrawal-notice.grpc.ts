// 탈퇴 완료 통지를 받는 내부 gRPC(core.proto WithdrawalNoticeService, ADR-0681). identity-svc만 부른다(내부 토큰은 서버 가로채기가 본다).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import type { NotificationIntake } from '../application/notification-intake.js';
import { FanNotifyProblem } from '../domain/fan-notify.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

export function withdrawalNoticeServiceDefinition(): grpc.ServiceDefinition {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  const root = grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { WithdrawalNoticeService: { service: grpc.ServiceDefinition } } } } };
  return root.peaket.core.v1.WithdrawalNoticeService.service;
}

export function withdrawalNoticeHandlers(intake: Pick<NotificationIntake, 'accountWithdrawn'>, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation {
  return {
    SendWithdrawalNotice: (call: grpc.ServerUnaryCall<{ account_id: string; email: string }, object>, cb: grpc.sendUnaryData<object>) => {
      intake.accountWithdrawn({ accountId: call.request.account_id, email: call.request.email }).then(
        (r) => cb(null, { accepted: r.created + r.duplicate > 0 }),
        (err: unknown) => {
          if (err instanceof FanNotifyProblem) {
            cb({ code: grpc.status.INVALID_ARGUMENT, details: err.message });
            return;
          }
          onError('SendWithdrawalNotice', err);
          cb({ code: grpc.status.INTERNAL, details: '탈퇴 완료 통지를 적지 못했다' });
        },
      );
    },
  };
}
