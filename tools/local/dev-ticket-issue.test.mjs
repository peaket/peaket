// 로컬 발권 거절 도구의 시험(dev-ticket-issue.mjs, SCR-045, F-06-3). 중계의 양쪽은 진짜 gRPC 서버와 클라이언트다.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { readRefusedEvents, refusedEventsFileOf, setRefused, startTicketRelay } from './dev-ticket-issue.mjs';

const REFUSED = '0192f3a4-1111-7abc-8def-0123456789ab';
const NORMAL = '0192f3a4-2222-7abc-8def-0123456789ab';
const ORDER = '0192f3a4-3333-7abc-8def-0123456789ab';
const SEAT = '0192f3a4-4444-7abc-8def-0123456789ab';
const PROTO_ROOT = fileURLToPath(new URL('../../docs/api/proto', import.meta.url));
const { TicketService } = grpc.loadPackageDefinition(protoLoader.loadSync('peaket/ticket/v1/ticket.proto', { includeDirs: [PROTO_ROOT], keepCase: true, enums: String, defaults: true })).peaket.ticket.v1;

const call = (client, method, request) => new Promise((resolve, reject) => client[method](request, new grpc.Metadata(), { deadline: Date.now() + 10_000 }, (e, answer) => (e ? reject(e) : resolve(answer))));
const issue = (client, eventId) => call(client, 'IssueTickets', { order_id: ORDER, event_id: eventId, payer_account_id: ORDER, seat_ids: [SEAT] });

/** 티켓 서버 흉내 앞에 중계를 세운다. 티켓 서버가 받은 발권 요청은 issued에 쌓인다 */
async function stage(t, refused = []) {
  const issued = [];
  const tickets = new grpc.Server();
  tickets.addService(TicketService.service, {
    IssueTickets: ({ request }, done) => {
      issued.push(request.event_id);
      done(null, { tickets: [{ ticket_id: ORDER, seat_id: SEAT, status: 'TICKET_STATUS_ISSUED' }] });
    },
    VoidTickets: (_, done) => done({ code: grpc.status.NOT_FOUND, details: '없는 주문' }),
  });
  const port = await new Promise((resolve, reject) => tickets.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  const relay = startTicketRelay({ port: 0, upstream: `http://127.0.0.1:${port}`, refused: () => refused });
  await once(relay, 'listening');
  const client = new TicketService(`127.0.0.1:${relay.address().port}`, grpc.credentials.createInsecure());
  t.after(() => {
    client.close();
    tickets.forceShutdown();
    relay.close();
  });
  return { client, issued, tickets, refused };
}

test('F-06-3 정한 회차의 발권만 거절하고, 티켓 서버에는 닿지 않는다', async (t) => {
  const s = await stage(t, [REFUSED]);
  await assert.rejects(issue(s.client, REFUSED), (e) => e.code === grpc.status.FAILED_PRECONDITION);
  const { tickets } = await issue(s.client, NORMAL);
  assert.deepEqual(tickets.map((x) => [x.seat_id, x.status]), [[SEAT, 'TICKET_STATUS_ISSUED']]);
  assert.deepEqual(s.issued, [NORMAL]);
});

test('F-06-3 되돌리면 같은 주문의 발권이 그대로 지나간다', async (t) => {
  const s = await stage(t, [REFUSED]);
  await assert.rejects(issue(s.client, REFUSED));
  s.refused.length = 0;
  assert.equal((await issue(s.client, REFUSED)).tickets.length, 1);
});

test('F-06-3 티켓 서버가 낸 오류는 바꾸지 않고 돌려준다', async (t) => {
  const s = await stage(t);
  await assert.rejects(call(s.client, 'VoidTickets', { order_id: ORDER, event_id: NORMAL }), (e) => e.code === grpc.status.NOT_FOUND && e.details === '없는 주문');
});

test('F-06-3 티켓 서버가 꺼져 있으면 다시 보낼 수 있는 오류로 답한다', async (t) => {
  const s = await stage(t);
  s.tickets.forceShutdown();
  await assert.rejects(issue(s.client, NORMAL), (e) => e.code === grpc.status.UNAVAILABLE);
});

test('F-06-3 회차마다 따로 켜고 끈다', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-issue-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = refusedEventsFileOf(dir);
  assert.deepEqual(readRefusedEvents(file), []);
  setRefused(file, REFUSED, 'refuse');
  setRefused(file, NORMAL, 'refuse');
  setRefused(file, NORMAL, 'refuse');
  assert.deepEqual(readRefusedEvents(file), [REFUSED, NORMAL]);
  setRefused(file, REFUSED, 'normal');
  assert.deepEqual(readRefusedEvents(file), [NORMAL]);
});
