// 차례 임박 웹 푸시를 받는 내부 gRPC(core.proto TurnAlertService, ADR-0533). queue-svc만 부른다(내부 토큰은 서버 가로채기, 부르는 쪽은 메시가 본다).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import type { NotificationIntake } from '../application/notification-intake.js';
import { FanNotifyProblem } from '../domain/fan-notify.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

export function turnAlertServiceDefinition(): grpc.ServiceDefinition {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  const root = grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { TurnAlertService: { service: grpc.ServiceDefinition } } } } };
  return root.peaket.core.v1.TurnAlertService.service;
}

interface TurnAlertsRequest {
  event_id: string;
  alerts: { account_id: string; queue_entry_id: string; valid_until_ms: number }[];
}

export function turnAlertHandlers(intake: Pick<NotificationIntake, 'turnAlerts'>, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation {
  return {
    SendTurnAlerts: (call: grpc.ServerUnaryCall<TurnAlertsRequest, object>, cb: grpc.sendUnaryData<object>) => {
      const { event_id: eventId, alerts } = call.request;
      intake.turnAlerts({ eventId, alerts: alerts.map((a) => ({ accountId: a.account_id, queueEntryId: a.queue_entry_id, validUntilMs: a.valid_until_ms })) }).then(
        (r) => cb(null, r),
        (err: unknown) => {
          if (err instanceof FanNotifyProblem) {
            cb({ code: grpc.status.INVALID_ARGUMENT, details: err.message });
            return;
          }
          onError('SendTurnAlerts', err);
          cb({ code: grpc.status.INTERNAL, details: '차례 임박 알림을 적지 못했다' });
        },
      );
    },
  };
}
