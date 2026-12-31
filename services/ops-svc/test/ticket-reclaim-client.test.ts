// ops-svc → ticket-svc 양도 회수·표 무효 gRPC 클라이언트를 실제 gRPC 서버로 부른다(F-06-3, ADR-0623).
// 승인 업무 시험은 이 클라이언트를 대역으로 바꿔 끼우므로, 부르는 것 자체가 되는지는 여기서만 본다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Ticket } from '@peaket/contracts/proto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { HttpApprovalLifecyclePorts, TicketReclaimClient } from '../src/modules/approvals/index.js';

const TICKET = '0194f0aa-0000-7000-8000-000000000001';
const EVENT = '0194f0aa-0000-7000-8000-000000000002';
const PAYER = '0194f0aa-0000-7000-8000-000000000003';
const HOLDER = '0194f0aa-0000-7000-8000-000000000004';
const ENTRY = Date.parse('2027-01-02T09:00:00.000Z');
const MISSING = '0194f0aa-0000-7000-8000-000000000005';
const UNREADABLE = '0194f0aa-0000-7000-8000-000000000006';
const REFUSALS = new Map([[MISSING, grpc.status.NOT_FOUND], [UNREADABLE, grpc.status.INTERNAL]]);
const seen: Record<string, unknown>[] = [];
let server: grpc.Server;
let ports: HttpApprovalLifecyclePorts;

beforeAll(async () => {
  const def = protoLoader.fromJSON(ticketV1Ticket as never, { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  const pkg = grpc.loadPackageDefinition(def) as any;
  const reply = (v: object) => (call: { request: Record<string, unknown> }, cb: (e: null, v: object) => void) => {
    seen.push(call.request);
    cb(null, v);
  };
  server = new grpc.Server();
  server.addService(pkg.peaket.ticket.v1.TicketService.service, {
    GetReclaimBasis: (call: { request: Record<string, unknown> }, cb: (e: object | null, v?: object) => void) => {
      const code = REFUSALS.get(String(call.request.ticket_id));
      if (code !== undefined) return cb({ code });
      return reply({ ticket_id: TICKET, payer_account_id: PAYER, holder_account_id: HOLDER, entry_starts_at: { seconds: ENTRY / 1000, nanos: 0 }, entry_recorded: false, status: 'ACTIVE', event_id: EVENT, seat_label: 'R구역 12열 7번' })(call, cb);
    },
    ReclaimTransfer: reply({ result: 'RECLAIMED', ticket_id: TICKET, previous_holder_account_id: HOLDER }),
    VoidTickets: reply({ voided: 1, already_entered: 0 }),
  } as never);
  const port = await new Promise<number>((ok, no) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? no(e) : ok(p))));
  ports = new HttpApprovalLifecyclePorts(undefined, new TicketReclaimClient(`127.0.0.1:${port}`, undefined), undefined);
});
afterAll(() => server.forceShutdown());

test('회수 근거에 보유자·입장 시작·회차·좌석 이름을 싣고, 회수와 표 무효를 부른다', async () => {
  expect(await ports.basis('TRANSFER_RECLAIM', TICKET)).toEqual({ targetAccountId: PAYER, expectedHolderAccountId: HOLDER, entryStartsAtMs: ENTRY, eventId: EVENT, seatLabel: 'R구역 12열 7번' });
  expect(await ports.reclaim({ approvalId: EVENT, targetRef: TICKET, targetAccountId: PAYER, expectedHolderAccountId: HOLDER, deadlineMs: ENTRY })).toEqual({ result: 'RECLAIMED', previousHolderAccountId: HOLDER });
  expect(await ports.voidOrder({ orderId: EVENT, reason: '입금 오류' })).toEqual({ voided: 1, alreadyEntered: 0 });
  expect(seen).toMatchObject([{ ticket_id: TICKET }, { approval_id: EVENT, expected_holder_account_id: HOLDER, deadline_ms: ENTRY }, { order_id: EVENT }]);
});

test('없는 표는 대상 없음(404)으로 답하고, 읽지 못한 것은 없음으로 바꾸지 않는다', async () => {
  expect(await ports.basis('TRANSFER_RECLAIM', MISSING)).toBeUndefined();
  await expect(ports.basis('TRANSFER_RECLAIM', UNREADABLE)).rejects.toMatchObject({ code: grpc.status.INTERNAL });
});
