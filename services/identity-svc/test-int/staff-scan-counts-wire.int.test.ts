// 스태프 명단의 건수가 ticket.proto 모양 그대로 오가는지(ADR-0688, I-T102 ⑦). 상대는 계약의 서비스 정의로 띄운 대역이다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Ticket } from '@peaket/contracts/proto';
import { afterEach, expect, test } from 'vitest';
import { GrpcScannerDeviceRegistry } from '../src/modules/session/index.js';

const EVENT = '0190f3a1-7c2e-7a00-8000-00000000c001';
const [LEAD, STAFF] = ['0190f3a1-7c2e-7a00-8000-00000000c002', '0190f3a1-7c2e-7a00-8000-00000000c003'] as const;

let server: grpc.Server | undefined;
afterEach(() => server?.forceShutdown());

test('I-T102 ⑦ 회차와 계정을 보내 계정마다 스캔·예외 통과 건수를 받는다', async () => {
  const def = protoLoader.fromJSON(ticketV1Ticket as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, defaults: true });
  const { ScannerDeviceLookupService } = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: { ScannerDeviceLookupService: grpc.ServiceClientConstructor } } } }).peaket.ticket.v1; // type-escape: loadPackageDefinition 반환은 타입이 없다 SCR-037
  const asked: object[] = [];
  server = new grpc.Server();
  server.addService(ScannerDeviceLookupService.service, {
    GetScannerDeviceByCredential: (_: unknown, cb: grpc.sendUnaryData<object>) => cb({ code: grpc.status.UNIMPLEMENTED }),
    CountStaffScans: (call: grpc.ServerUnaryCall<object, object>, cb: grpc.sendUnaryData<object>) => {
      asked.push(call.request);
      cb(null, { counts: [{ account_id: LEAD, scans: 12, overrides: 2 }, { account_id: STAFF, scans: 340, overrides: 0 }] });
    },
  });
  const port = await new Promise<number>((resolve, reject) => server!.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  const registry = new GrpcScannerDeviceRegistry(`127.0.0.1:${port}`);
  try {
    expect(await registry.staffScanCounts({ eventId: EVENT, accountIds: [LEAD, STAFF] })).toEqual(new Map([[LEAD, { scans: 12, overrides: 2 }], [STAFF, { scans: 340, overrides: 0 }]]));
    expect(asked).toEqual([{ event_id: EVENT, account_ids: [LEAD, STAFF] }]);
  } finally {
    registry.close();
  }
});
