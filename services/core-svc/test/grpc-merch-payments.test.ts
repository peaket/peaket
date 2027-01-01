// P-T61 ① 세부 1: 실제 payment proto(paymentV1Payment)로 띄운 로컬 grpc-js 서버와 GrpcMerchPayments.getPayment를 이어
// 가상계좌 안내(virtual_account)가 없는 답(로더가 null로 디코드)과 있는 답, virtualAccountPaid 참/거짓, NOT_FOUND·다른 오류를 본다.
// 정본: docs/api/proto/peaket/payment/v1/payment.proto GetPaymentResponse, docs/features/payment.md §6 '결제 상태 응답'·§11 P-T61 ①.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { paymentV1Payment } from '@peaket/contracts/proto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { GrpcMerchPayments } from '../src/modules/shop/index.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

type Answer = { error?: grpc.status; response?: Record<string, unknown> };
const answers = new Map<string, Answer>();
const seen: string[] = [];
let server: grpc.Server;
let port = 0;
let client: GrpcMerchPayments;

beforeAll(async () => {
  const def = protoLoader.fromJSON(paymentV1Payment as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { payment: { v1: Record<string, grpc.ServiceClientConstructor> } } }).peaket.payment.v1;
  server = new grpc.Server();
  server.addService(pkg.PaymentService!.service, {
    GetPayment: (call: grpc.ServerUnaryCall<{ order_id: string }, unknown>, cb: grpc.sendUnaryData<unknown>) => {
      seen.push(call.request.order_id);
      const a = answers.get(call.request.order_id) ?? {};
      if (a.error !== undefined) return cb({ code: a.error, details: '시험이 넣음' } as grpc.ServiceError);
      // virtual_account 칸을 넣지 않은 답은 서버 직렬화에서 칸 자체가 빠지고, 클라이언트 로더가 null로 디코드한다
      cb(null, a.response ?? {});
    },
  });
  port = await new Promise<number>((res, rej) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
  client = new GrpcMerchPayments(`127.0.0.1:${port}`);
  // 첫 호출에는 연결을 맺는 시간이 든다. 바쁜 CI에서는 그것만으로 호출 마감(0.4초)을 넘으므로 연결을 맺은 뒤 시험을 시작한다
  const giveUpAt = Date.now() + 10_000;
  const connected = () => client.getPayment(orderId(0), 1_000).then(() => true, () => false);
  while (!(await connected())) if (Date.now() > giveUpAt) throw new Error('결제 시험 서버에 연결하지 못했다');
  seen.length = 0;
});

afterAll(() => {
  client?.close();
  server?.forceShutdown();
});

const reply = (orderId: string, response: Record<string, unknown>) => answers.set(orderId, { response });
const fail = (orderId: string, error: grpc.status) => answers.set(orderId, { error });
const orderId = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('GrpcMerchPayments.getPayment(P-T61 ① 세부 1)', () => {
  test('P-T61 ① 세부 1 GrpcMerchPayments.getPayment는 가상계좌 안내가 없는 답을 503 오류 없이 읽고 virtualAccountPaid를 그대로 옮긴다', async () => {
    // ① 카드: virtual_account 칸 없음, virtual_account_paid 거짓
    const card = orderId(1);
    reply(card, { order_id: card, pg: 'PG_PROVIDER_SIMULATOR', status: 'PAYMENT_STATUS_APPROVED' });
    const cardDetail = await client.getPayment(card, 1_000);
    expect(cardDetail).toMatchObject({ status: 'APPROVED', pg: 'SIMULATOR', orderId: card, virtualAccountPaid: false });
    expect(cardDetail!.virtualAccount).toBeUndefined();
    expect('virtualAccount' in cardDetail!).toBe(false);
    expect(cardDetail!.depositDueAtMs).toBeUndefined();

    // ② 입금이 끝난 가상계좌: virtual_account 칸 없음, virtual_account_paid 참
    const paid = orderId(2);
    reply(paid, { order_id: paid, pg: 'PG_PROVIDER_TOSS', status: 'PAYMENT_STATUS_APPROVED', virtual_account_paid: true });
    const paidDetail = await client.getPayment(paid, 1_000);
    expect(paidDetail).toMatchObject({ status: 'APPROVED', pg: 'TOSS', orderId: paid, virtualAccountPaid: true });
    expect(paidDetail!.virtualAccount).toBeUndefined();
    expect('virtualAccount' in paidDetail!).toBe(false);

    // ③ virtual_account가 있는 답: 은행·계좌번호·기한(ms)을 옮기고 virtualAccountPaid는 별도
    const waiting = orderId(3);
    reply(waiting, {
      order_id: waiting,
      pg: 'PG_PROVIDER_TOSS',
      status: 'PAYMENT_STATUS_AWAITING_DEPOSIT',
      virtual_account: { bank: '88', account_number: '110-222-333333', due_at: { seconds: 1_800_000_000, nanos: 500_000_000 } },
      virtual_account_paid: false,
    });
    const waitingDetail = await client.getPayment(waiting, 1_000);
    expect(waitingDetail).toMatchObject({
      status: 'AWAITING_DEPOSIT',
      pg: 'TOSS',
      orderId: waiting,
      virtualAccount: { bank: '88', accountNumber: '110-222-333333', dueAtMs: 1_800_000_000_500 },
      virtualAccountPaid: false,
    });
    // 빈 칸은 뺀다(virtual_account가 비어 있어도 칸은 객체로 싣고, virtualAccountPaid는 응답 값 그대로다)
    const empty = orderId(4);
    reply(empty, { order_id: empty, status: 'PAYMENT_STATUS_AWAITING_DEPOSIT', virtual_account: {}, virtual_account_paid: true });
    const emptyDetail = await client.getPayment(empty, 1_000);
    expect(emptyDetail!.virtualAccount).toEqual({});
    expect(emptyDetail!.virtualAccountPaid).toBe(true);

    // ④ NOT_FOUND는 undefined, 그 밖 오류는 던진다
    const missing = orderId(5);
    fail(missing, grpc.status.NOT_FOUND);
    expect(await client.getPayment(missing, 1_000)).toBeUndefined();
    const broken = orderId(6);
    fail(broken, grpc.status.INTERNAL);
    await expect(client.getPayment(broken, 1_000)).rejects.toMatchObject({ code: grpc.status.INTERNAL });

    expect(seen).toEqual([card, paid, waiting, empty, missing, broken]);
  });
});
