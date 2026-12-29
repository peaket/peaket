// 받는 층: gRPC ScannerSessionQueryService.ListActiveScannerSessions(identity.proto, ADR-0148 결정 1). ops-svc만 부른다(메시 L7 허용 목록).
import * as grpc from '@grpc/grpc-js';
import { SignedInDevicesInputError, type ListSignedInDevices } from '../application/list-signed-in-devices.js';

export function scannerSessionQueryHandlers(devices: Pick<ListSignedInDevices, 'run'>, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation {
  return {
    ListActiveScannerSessions: (call: grpc.ServerUnaryCall<{ device_ids?: unknown }, object>, cb: grpc.sendUnaryData<object>) => {
      const ids = call.request.device_ids;
      devices.run(Array.isArray(ids) ? ids.map(String) : []).then(
        (list) => cb(null, { sessions: list.map((d) => ({ device_id: d.deviceId, nickname: d.nickname, signed_in: d.isSignedIn })) }),
        (err: unknown) => {
          if (err instanceof SignedInDevicesInputError) {
            cb({ code: grpc.status.INVALID_ARGUMENT, details: 'device_ids는 UUID 100개 이하여야 한다' });
            return;
          }
          onError('ListActiveScannerSessions', err);
          cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
        },
      );
    },
  };
}
