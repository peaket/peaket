// 파트너 현장 현황의 로그인 여부가 identity.proto 모양 그대로 오가는지(ADR-0688, O-T61 ②). 상대는 계약의 서비스 정의로 띄운 대역이다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { GrpcSignedInDevices } from '../src/modules/scanner/index.js';

let server: grpc.Server | undefined;
afterEach(() => server?.forceShutdown());

test('O-T61 ② 기기 101대를 100대씩 나눠 묻고, 로그인한 기기만 받는다', async () => {
  const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, defaults: true });
  const { ScannerSessionQueryService } = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: { ScannerSessionQueryService: grpc.ServiceClientConstructor } } } }).peaket.identity.v1; // type-escape: loadPackageDefinition 반환은 타입이 없다 SCR-037
  const devices = Array.from({ length: 101 }, () => randomUUID());
  const [first, last] = [devices[0]!, devices[100]!];
  const asked: number[] = [];
  server = new grpc.Server();
  server.addService(ScannerSessionQueryService.service, {
    ListActiveScannerSessions: (call: grpc.ServerUnaryCall<{ device_ids: string[] }, object>, cb: grpc.sendUnaryData<object>) => {
      asked.push(call.request.device_ids.length);
      cb(null, { sessions: call.request.device_ids.map((device_id) => ({ device_id, nickname: '', signed_in: device_id === first || device_id === last })) });
    },
  });
  const port = await new Promise<number>((resolve, reject) => server!.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  const client = new GrpcSignedInDevices(`127.0.0.1:${port}`);
  try {
    expect(await client.signedIn(devices)).toEqual(new Set([first, last]));
    expect(asked.sort((a, b) => b - a)).toEqual([100, 1]);
  } finally {
    client.close();
  }
});
