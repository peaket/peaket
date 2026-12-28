// gRPC GateFlagReviewService의 받는 층(GAT-310, R-T56 ②, O-T34 ⑦, ADR-0532 결정 2, gate_flag_review.proto 머리 주석).
// 진짜: 처리기, MemoryScannerGateStore(ScannerGateStore 짝), proto 직렬화. 포트는 열지 않는다. 이력 읽기는 test-int/gate-flag-review.int.test.ts가 본다.
import * as grpc from '@grpc/grpc-js';
import { fakeClock } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import { gateFlagReviewHandlers, MemoryScannerGateStore, ticketGateFlagReviewPackage } from '../src/modules/scanner/index.js';

const TOKEN = 'gat310-ticket-token';
const FLAG = '0194f310-0000-7000-8000-000000000001';
const EVENT = '0194f310-0000-7000-8000-000000000002';
const TICKET = '0194f310-0000-7000-8000-000000000003';
const HOLDER = '0194f310-0000-7000-8000-000000000004';

type Message = Record<string, unknown>;
type Unary = (call: { request: Message; metadata: grpc.Metadata }, cb: (e: grpc.ServiceError | null, v?: Message) => void) => void;
const methods = ticketGateFlagReviewPackage().GateFlagReviewService.service;
const NOW = Date.parse('2026-12-28T01:00:00.000Z');
const REVIEWER = '0194f310-0000-7000-8000-000000000005';

let store: MemoryScannerGateStore;
beforeEach(() => {
  store = new MemoryScannerGateStore();
  store.seedTicket({ ticketId: TICKET, eventId: EVENT, accountId: HOLDER, seatId: 'seat-1', seatLabel: 'A-1', gateZone: '동문', status: 'ACTIVE' });
  store.flags.set(FLAG, { flagId: FLAG, eventId: EVENT, ticketId: TICKET, kind: 'DUPLICATE', awareness: 'KNOWN', status: 'SUSPECT', resolvedAt: '2026-12-23T11:00:00.000Z', createdAt: '2026-12-23T10:00:00.000Z' });
});

function invoke(name: 'GetGateFlagReview' | 'RecordOverrideReview', request: Message, o: { token?: string; caller?: string }): Promise<{ code?: number | undefined; body?: Message | undefined }> {
  const metadata = new grpc.Metadata();
  if (o.token) metadata.set('x-peaket-internal-grpc-token', o.token);
  if (o.caller) metadata.set('x-peaket-internal-grpc-caller', o.caller);
  const handler = gateFlagReviewHandlers({ store, clock: fakeClock({ now: NOW }) }, () => {}, { internalToken: TOKEN })[name] as Unary;
  const method = methods[name]!;
  return new Promise((resolve) =>
    handler({ request, metadata }, (e, v) => resolve(e ? { code: e.code } : { body: method.responseDeserialize(method.responseSerialize(v)) as Message })),
  );
}

describe('R-T56 ② 대조 자료 gRPC', () => {
  const read = (flagId: string, o: { token?: string; caller?: string }) => invoke('GetGateFlagReview', { flag_id: flagId }, o);
  test('R-T56 ② 토큰이 없으면 UNAUTHENTICATED, ops-svc가 아니면 PERMISSION_DENIED, UUID가 아니면 INVALID_ARGUMENT, 없는 표시면 NOT_FOUND다', async () => {
    expect(await read(FLAG, { caller: 'ops-svc' })).toEqual({ code: grpc.status.UNAUTHENTICATED });
    expect(await read(FLAG, { token: TOKEN, caller: 'core-svc' })).toEqual({ code: grpc.status.PERMISSION_DENIED });
    expect(await read('x', { token: TOKEN, caller: 'ops-svc' })).toEqual({ code: grpc.status.INVALID_ARGUMENT });
    expect(await read(EVENT, { token: TOKEN, caller: 'ops-svc' })).toEqual({ code: grpc.status.NOT_FOUND });
  });

  test('R-T56 ② ops-svc에 표시·좌석·넘길 계정을 계약 칸대로 준다', async () => {
    const { body } = await read(FLAG, { token: TOKEN, caller: 'ops-svc' });
    expect(body).toEqual({
      flag_id: FLAG,
      event_id: EVENT,
      ticket_id: TICKET,
      kind: 'DUPLICATE',
      awareness: 'KNOWN',
      status: 'SUSPECT',
      note: '',
      created_at_ms: Date.parse('2026-12-23T10:00:00.000Z'),
      resolved_at_ms: Date.parse('2026-12-23T11:00:00.000Z'),
      seat_label: 'A-1',
      gate_zone: '동문',
      ticket_status: 'ACTIVE',
      suspect_account_id: HOLDER,
      scans: [],
      keys: [],
      transfers: [],
      override: null,
    });
  });
});

describe('O-T34 ⑦ 사후 검토 결과 gRPC', () => {
  const OPS = { token: TOKEN, caller: 'ops-svc' };
  const record = (over: Message = {}, o: { token?: string; caller?: string } = OPS) => invoke('RecordOverrideReview', { flag_id: FLAG, result: 'SUSPECT', reviewed_by: REVIEWER, ...over }, o);
  beforeEach(() => {
    store.flags.set(FLAG, { flagId: FLAG, eventId: EVENT, ticketId: TICKET, kind: 'OVERRIDE_REVIEW', awareness: 'CONCURRENT', status: 'OPEN', createdAt: '2026-12-23T10:00:00.000Z' });
  });

  test('O-T34 ⑦ ops-svc만 부를 수 있고, 모르는 결과와 UUID가 아닌 값은 받지 않으며 표시를 바꾸지 않는다', async () => {
    expect(await record({}, { caller: 'ops-svc' })).toEqual({ code: grpc.status.UNAUTHENTICATED });
    expect(await record({}, { token: TOKEN, caller: 'core-svc' })).toEqual({ code: grpc.status.PERMISSION_DENIED });
    for (const bad of [{ flag_id: 'x' }, { reviewed_by: '' }, { result: 'UNDETERMINED' }, { result: 'OPEN' }]) expect(await record(bad), JSON.stringify(bad)).toEqual({ code: grpc.status.INVALID_ARGUMENT });
    expect(store.flags.get(FLAG)?.status).toBe('OPEN');
  });

  test('O-T34 ⑦ 결과와 검토한 사람·시각을 적고, 다시 보내면 같은 답이며, 다른 결과는 FAILED_PRECONDITION, 없는 표시는 NOT_FOUND다', async () => {
    expect(await record()).toEqual({ body: {} });
    expect(store.flags.get(FLAG)).toMatchObject({ status: 'SUSPECT', resolvedBy: REVIEWER, resolvedAt: new Date(NOW).toISOString() });
    expect(await record()).toEqual({ body: {} });
    expect(await record({ result: 'OK' })).toEqual({ code: grpc.status.FAILED_PRECONDITION });
    expect(await record({ flag_id: EVENT })).toEqual({ code: grpc.status.NOT_FOUND });
  });
});
