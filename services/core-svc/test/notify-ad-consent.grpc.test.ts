// N-T28 광고 수신 거부와 동의 값의 identity-svc 연결(identity.proto AdConsentService·Recipient.ad_consent, ADR-0550, notify §7.4).
// identity-svc를 계약 설명자로 띄운 gRPC 서버 대역으로 두고 core-svc의 실제 클라이언트로 부른다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { startGrpcServer, type StartedGrpcServer } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { GrpcAdConsentDirectory, GrpcRecipientDirectory } from '../src/modules/notify/adapters/grpc-recipient-directory.js';

const TOKEN = 'ad-consent-internal-grpc-token-0000';
const A = '01900000-0000-7000-8000-000000000031';
const B = '01900000-0000-7000-8000-000000000032';
const pkg = (grpc.loadPackageDefinition(protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true })) as unknown as {
  peaket: { identity: { v1: Record<'AdConsentService' | 'RecipientQueryService', grpc.ServiceClientConstructor> } };
}).peaket.identity.v1;
type Call = grpc.ServerUnaryCall<Record<string, unknown>, object>;
let server: StartedGrpcServer;
let withdrawn: string[] = [];
let down = false;

beforeAll(async () => {
  server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    internal: { token: TOKEN, services: ['peaket.identity.v1.AdConsentService', 'peaket.identity.v1.RecipientQueryService'] },
    services: [
      {
        definition: pkg.AdConsentService.service,
        handlers: {
          WithdrawAdConsent: (c: Call, cb: grpc.sendUnaryData<object>) => {
            if (down) return cb({ code: grpc.status.UNAVAILABLE, details: 'down' });
            withdrawn.push(String(c.request.account_id));
            cb(null, {});
          },
        },
      },
      {
        definition: pkg.RecipientQueryService.service,
        handlers: {
          BatchGetRecipients: (_c: Call, cb: grpc.sendUnaryData<object>) =>
            cb(null, { recipients: [{ account_id: A, status: 'RECIPIENT_STATUS_ACTIVE', ad_consent: true }, { account_id: B, status: 'RECIPIENT_STATUS_ACTIVE' }] }),
          ResolvePhone: (_c: Call, cb: grpc.sendUnaryData<object>) => cb({ code: grpc.status.UNIMPLEMENTED, details: '' }),
          BatchGetNicknames: (_c: Call, cb: grpc.sendUnaryData<object>) => cb({ code: grpc.status.UNIMPLEMENTED, details: '' }),
        },
      },
    ],
  });
});
afterAll(async () => {
  await server?.close();
});

test('N-T28 연결 ① 받는 사람 조회가 identity의 광고 동의 값을 옮기고, 값이 없으면 동의하지 않은 것으로 본다', async () => {
  const directory = new GrpcRecipientDirectory(`127.0.0.1:${server.port}`, 'service', { internalToken: TOKEN });
  const got = await directory.getMany([A, B], false, false);
  expect([...got.values()].map((r) => r.adConsent)).toEqual([true, false]);
});

test('N-T28 연결 ② 수신 거부는 그 계정으로 identity를 부르고, identity가 답하지 못하면 처리했다고 하지 않는다', async () => {
  const consents = new GrpcAdConsentDirectory(`127.0.0.1:${server.port}`, 'service', { internalToken: TOKEN });
  await consents.withdraw(A);
  expect(withdrawn).toEqual([A]);
  down = true;
  await expect(consents.withdraw(A)).rejects.toThrow('광고 수신 거부 실패');
  consents.close();
});
