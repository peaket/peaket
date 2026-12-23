// gRPC GateFlagReviewService.GetGateFlagReview의 받는 층(GAT-310, R-T56 ②, ADR-0532 결정 2, gate_flag_review.proto 머리 주석).
// 진짜: 처리기, MemoryScannerGateStore(ScannerGateStore 짝), proto 직렬화. 포트는 열지 않는다. 이력 읽기는 test-int/gate-flag-review.int.test.ts가 본다.
import * as grpc from '@grpc/grpc-js';
import { beforeEach, describe, expect, test } from 'vitest';
import { gateFlagReviewHandlers, MemoryScannerGateStore, ticketGateFlagReviewPackage } from '../src/modules/scanner/index.js';

const TOKEN = 'gat310-ticket-token';
const FLAG = '0194f310-0000-7000-8000-000000000001';
const EVENT = '0194f310-0000-7000-8000-000000000002';
const TICKET = '0194f310-0000-7000-8000-000000000003';
const HOLDER = '0194f310-0000-7000-8000-000000000004';

type Message = Record<string, unknown>;
type Unary = (call: { request: Message; metadata: grpc.Metadata }, cb: (e: grpc.ServiceError | null, v?: Message) => void) => void;
const method = ticketGateFlagReviewPackage().GateFlagReviewService.service.GetGateFlagReview!;

let store: MemoryScannerGateStore;
beforeEach(() => {
  store = new MemoryScannerGateStore();
  store.seedTicket({ ticketId: TICKET, eventId: EVENT, accountId: HOLDER, seatId: 'seat-1', seatLabel: 'A-1', gateZone: '동문', status: 'ACTIVE' });
  store.flags.set(FLAG, { flagId: FLAG, eventId: EVENT, ticketId: TICKET, kind: 'DUPLICATE', awareness: 'KNOWN', status: 'SUSPECT', resolvedAt: '2026-12-23T11:00:00.000Z', createdAt: '2026-12-23T10:00:00.000Z' });
});

function invoke(flagId: string, o: { token?: string; caller?: string }): Promise<{ code?: number | undefined; body?: Message | undefined }> {
  const metadata = new grpc.Metadata();
  if (o.token) metadata.set('x-peaket-internal-grpc-token', o.token);
  if (o.caller) metadata.set('x-peaket-internal-grpc-caller', o.caller);
  const handler = gateFlagReviewHandlers({ store }, () => {}, { internalToken: TOKEN }).GetGateFlagReview as Unary;
  return new Promise((resolve) =>
    handler({ request: { flag_id: flagId }, metadata }, (e, v) => resolve(e ? { code: e.code } : { body: method.responseDeserialize(method.responseSerialize(v)) as Message })),
  );
}

describe('R-T56 ② 대조 자료 gRPC', () => {
  test('R-T56 ② 토큰이 없으면 UNAUTHENTICATED, ops-svc가 아니면 PERMISSION_DENIED, UUID가 아니면 INVALID_ARGUMENT, 없는 표시면 NOT_FOUND다', async () => {
    expect(await invoke(FLAG, { caller: 'ops-svc' })).toEqual({ code: grpc.status.UNAUTHENTICATED });
    expect(await invoke(FLAG, { token: TOKEN, caller: 'core-svc' })).toEqual({ code: grpc.status.PERMISSION_DENIED });
    expect(await invoke('x', { token: TOKEN, caller: 'ops-svc' })).toEqual({ code: grpc.status.INVALID_ARGUMENT });
    expect(await invoke(EVENT, { token: TOKEN, caller: 'ops-svc' })).toEqual({ code: grpc.status.NOT_FOUND });
  });

  test('R-T56 ② ops-svc에 표시·좌석·넘길 계정을 계약 칸대로 준다', async () => {
    const { body } = await invoke(FLAG, { token: TOKEN, caller: 'ops-svc' });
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
    });
  });
});
