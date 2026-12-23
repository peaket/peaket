// core-svc TurnAlertService.SendTurnAlerts 호출(docs/api/proto/peaket/core/v1/core.proto, ADR-0533).
// 배경 일꾼만 부른다. 데드라인 2초 [가정]. 실패하면 던지고, 같은 묶음을 다시 보내도 core가 한 번만 적는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { TurnAlert, TurnAlertSender } from '../domain/turn-alert.js';

export const TURN_ALERT_DEADLINE_MS = 2_000;

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null) => void) => grpc.ClientUnaryCall;
type Client = grpc.Client & { SendTurnAlerts: Unary };

export class GrpcTurnAlertSender implements TurnAlertSender {
  readonly #client: Client;

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { internalToken?: string } = {}) {
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const root = grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { TurnAlertService: grpc.ServiceClientConstructor } } } };
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0) throw new Error(`core-svc 주소는 host:port여야 한다: ${address}`);
    this.#client = createGrpcClient(root.peaket.core.v1.TurnAlertService, {
      host: address.slice(0, at),
      port,
      profile,
      dependency: 'core-svc',
      timeoutCapMs: TURN_ALERT_DEADLINE_MS,
      caller: 'queue-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as Client;
  }

  send(eventId: string, alerts: readonly TurnAlert[]): Promise<void> {
    const request = { event_id: eventId, alerts: alerts.map((a) => ({ account_id: a.accountId, queue_entry_id: a.queueEntryId, valid_until_ms: a.validUntilMs })) };
    return new Promise((resolve, reject) => {
      this.#client.SendTurnAlerts(request, new grpc.Metadata(), { deadline: Date.now() + TURN_ALERT_DEADLINE_MS }, (e) => (e ? reject(e) : resolve()));
    });
  }

  close(): void {
    this.#client.close();
  }
}
