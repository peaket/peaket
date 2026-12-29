// 배상 송금 클라이언트(GrpcCompensationTransfer)와 payment-svc 받는 층의 실제 gRPC 왕복(R-T47 ③, ADR-0652).
// 받는 쪽은 payment-svc 원본의 처리기(compensationTransferHandlers)이고, 송금 결과만 시험이 정한다.
import * as grpc from '@grpc/grpc-js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { compensationTransferHandlers, compensationTransferPackage } from '../../payment-svc/src/modules/compensation/inbound/compensation-transfer.grpc.js';
import type { CompensationTransferRecord } from '../../payment-svc/src/modules/compensation/domain/ports.js';
import { GrpcCompensationTransfer } from '../src/modules/refund/adapters/grpc-compensation-transfer.js';

const RECEIVABLE = '0194f652-0000-7000-8000-000000000009';
const base = {
  transferId: 'tr-0652',
  compensationId: '0194f652-0000-7000-8000-000000000001',
  orderId: '0194f652-0000-7000-8000-000000000002',
  accountId: '0194f652-0000-7000-8000-000000000003',
  amount: 4_750,
};
let record: CompensationTransferRecord = { ...base, status: 'REQUESTED' };
let server: grpc.Server;
let client: GrpcCompensationTransfer;

beforeAll(async () => {
  server = new grpc.Server();
  server.addService(compensationTransferPackage().CompensationTransferService.service, compensationTransferHandlers({ request: async () => record, get: async () => record }));
  const port = await new Promise<number>((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  client = new GrpcCompensationTransfer({ address: `127.0.0.1:${port}` });
});

afterAll(() => {
  client?.close();
  server?.forceShutdown();
});

describe('배상 송금 결과 조회', () => {
  test('R-T47 ③_PAID_조회_답은_미수금_ID를_함께_준다', async () => {
    record = { ...base, status: 'PAID', receivableId: RECEIVABLE };
    expect(await client.get(base.transferId)).toEqual({ transferId: 'tr-0652', status: 'PAID', receivableId: RECEIVABLE });
  });

  test('R-T47 ③_REQUESTED·FAILED_조회_답에는_미수금_ID가_없다', async () => {
    record = { ...base, status: 'REQUESTED' };
    expect(await client.get(base.transferId)).toEqual({ transferId: 'tr-0652', status: 'REQUESTED' });
    record = { ...base, status: 'FAILED', failureReason: 'bank-rejected' };
    expect(await client.get(base.transferId)).toEqual({ transferId: 'tr-0652', status: 'FAILED', failureReason: 'bank-rejected' });
  });
});
