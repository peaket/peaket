// 온라인 표를 매표소에서 종이로 바꾸기(ADR-0708, docs/features/box-office.md §7.4, paper_exchange.proto).
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { fakeClock, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startGrpcServer } from '../src/grpc-server.js';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { ScannerGate } from '../src/modules/scanner/application/scanner-gate.js';
import { MemoryDeviceKeyStore } from '../src/modules/ticket/adapters/memory-device-key-store.js';
import { MemoryPaperExchangeStore } from '../src/modules/ticket/adapters/memory-paper-exchange-store.js';
import { MemoryTicketStore } from '../src/modules/ticket/adapters/memory-ticket-store.js';
import { MemoryTransferStore } from '../src/modules/ticket/adapters/memory-transfer-store.js';
import { PaperExchange } from '../src/modules/ticket/application/paper-exchange.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import { isAccountTicket, PaperTicketKeyMissingError, type TicketRecord, walletListItemOf } from '../src/modules/ticket/domain/ticket.js';
import { paperExchangeHandlers, paperExchangeServiceDefinition } from '../src/modules/ticket/inbound/paper-exchange.grpc.js';
import { EXCHANGE_NOW, paperExchangeStoreContract, STAFF } from './paper-exchange-store-contract.js';
import { newPaperKeys } from './paper-ticket-key.js';

const change = (tickets: MemoryTicketStore, t: TicketRecord, over: object) => {
  const now = tickets.tickets.get(t.ticketId)!;
  tickets.replace({ ...now, ...over } as TicketRecord);
};

const contractTickets = new MemoryTicketStore();
const contractStore = new MemoryPaperExchangeStore(contractTickets);
paperExchangeStoreContract('메모리', () => ({
  tickets: contractTickets,
  store: contractStore,
  signer: newPaperKeys().signer,
  enter: async (t) => contractTickets.recordEntry(t.ticketId),
  handOver: async (t, toAccountId) => change(contractTickets, t, { accountId: toAccountId }),
  offerTransfer: async (t) => change(contractTickets, t, { status: 'TRANSFER_PENDING', transferPending: true }),
  announced: async (orderId) => contractStore.announced.filter((e) => e.orderId === orderId),
}));

const clock = fakeClock({ now: EXCHANGE_NOW });
/** 온라인에서 산 표 한 장과 그 표를 바꾸는 창구 */
async function onlineTicket() {
  const tickets = new MemoryTicketStore();
  const keys = new MemoryDeviceKeyStore();
  const store = new MemoryPaperExchangeStore(tickets, (ticketId, nowMs) => keys.revokeActive(ticketId, nowMs));
  const paper = new PaperExchange({ store, signer: newPaperKeys().signer, clock });
  const [orderId, eventId, buyer] = [randomUUID(), randomUUID(), randomUUID()];
  const [ticket] = (await new TicketService({ store: tickets, clock }).issue({ orderId, eventId, payerAccountId: buyer, seatIds: [randomUUID()], seatLabels: ['R구역 1열 1번'], gateZones: ['동문'], issueGeneration: 0, eventStartsAtMs: EXCHANGE_NOW + 86_400_000 })).tickets;
  const exchange = (reissueReason = '') => paper.exchange({ orderId, eventId, ticketIds: [ticket!.ticketId], actor: STAFF, reissueReason });
  return { tickets, keys, store, paper, orderId, eventId, buyer, ticket: ticket!, exchange };
}

describe('종이로 바꾼 표와 휴대폰', () => {
  const registration = (t: { ticketId: string; accountId: string }, keyByte: number, over: object = {}) =>
    ({ ...t, keyId: new Uint8Array(8).fill(keyByte), publicKey: new Uint8Array(33), reason: 'ISSUE' as const, nowMs: EXCHANGE_NOW, reauthVerified: true, ...over });

  test('BX-T26 ① 휴대폰 키를 바로 폐기하고, 어떤 까닭으로도 다시 잇지 못한다', async () => {
    const o = await onlineTicket();
    const holder = { ticketId: o.ticket.ticketId, accountId: o.buyer };
    expect((await o.keys.register(registration(holder, 1))).kind).toBe('REGISTERED');
    await o.exchange();
    expect(await o.keys.keyState(o.ticket.ticketId, new Uint8Array(8).fill(1))).toBe('REVOKED');
    for (const reason of ['ISSUE', 'REISSUE', 'BOOTH'] as const) expect(await o.keys.register(registration(holder, 2, { reason }))).toEqual({ kind: 'ON_PAPER' });
    // 남의 표인지 종이인지는 보유자에게만 알린다
    expect(await o.keys.register(registration({ ...holder, accountId: randomUUID() }, 2))).toEqual({ kind: 'NOT_HOLDER' });
  });

  test('BX-T26 ② 양도하지 못하고, 월렛에는 종이로 받은 시각이 보인다', async () => {
    const o = await onlineTicket();
    const transfers = new MemoryTransferStore({ tickets: o.tickets });
    const offer = () => transfers.createOffer({ offerId: randomUUID(), ticketId: o.ticket.ticketId, fromAccountId: o.buyer, toAccountId: randomUUID(), status: 'OFFERED', expiresAtMs: EXCHANGE_NOW + 1_000, createdAtMs: EXCHANGE_NOW }, EXCHANGE_NOW);
    const listed = async () => walletListItemOf((await o.tickets.list({ accountId: o.buyer, limit: 1 })).tickets[0]!);
    expect((await listed()).paperIssuedAt).toBeNull();
    await o.exchange();
    expect(await offer()).toEqual({ kind: 'REJECTED', reason: 'ON_PAPER' });
    expect((await listed()).paperIssuedAt).toBe('2026-12-31T08:00:00.000Z');
  });

  test('BX-T26 ③ 누가 어느 기기에서 언제 바꾸고 뽑고 다시 뽑았는지 남는다. 되풀이한 요청은 남기지 않는다', async () => {
    const o = await onlineTicket();
    await o.exchange();
    await o.exchange();
    await o.paper.confirmPrint({ eventId: o.eventId, ticketIds: [o.ticket.ticketId], actor: STAFF });
    await o.exchange('DAMAGED');
    expect(o.store.log.map((l) => [l.action, l.reason, l.actor])).toEqual([
      ['EXCHANGED', undefined, STAFF],
      ['PRINTED', undefined, STAFF],
      ['REISSUED', 'DAMAGED', STAFF],
    ]);
  });

  test('BX-T26 ④ 서명 키가 없으면 휴대폰 QR을 못 쓰게 하기 전에 거절한다', async () => {
    const o = await onlineTicket();
    const keyless = new PaperExchange({ store: o.store, clock });
    await expect(keyless.exchange({ orderId: o.orderId, eventId: o.eventId, ticketIds: [o.ticket.ticketId], actor: STAFF, reissueReason: '' })).rejects.toThrow(PaperTicketKeyMissingError);
    const kept = o.tickets.tickets.get(o.ticket.ticketId)!;
    expect(isAccountTicket(kept) && kept.paperIssuedAtMs).toBeUndefined();
  });
});

describe('종이로 바꾼 표의 스캔 기록', () => {
  const { publicKeys } = newPaperKeys();
  function gateWithExchangedTicket() {
    const store = new MemoryScannerGateStore(new MemoryDeviceKeyStore());
    const [eventId, ticketId, sessionId] = [randomUUID(), randomUUID(), randomUUID()];
    store.seedTicket({ ticketId, eventId, seatId: randomUUID(), gateZone: '동문', status: 'ISSUED', paperIssuedAtMs: EXCHANGE_NOW });
    const gate = new ScannerGate({ store, clock, paperKeys: publicKeys });
    const upload = async (scannedAtMs: number, paperIssuedAtMs: number, result: 'PASS' | 'REJECT' = 'PASS') => {
      const id = randomUUID();
      const scan = { id, eventId, ticketId, scannerSessionId: sessionId, direction: 'IN', method: 'QR', result, ...(result === 'REJECT' ? { reason: 'KEY_REVOKED' } : {}), gateZone: '동문', keyId: publicKeys[0]!.keyId, qrTimestamp: new Date(paperIssuedAtMs).toISOString(), scannedAtDevice: new Date(scannedAtMs).toISOString(), knownSeq: 0, deviceSeq: 1 };
      const { flags } = await gate.scans({ eventIdRaw: eventId, sessionEventId: eventId, deviceId: 'device-1', sessionId, body: [scan] });
      const { result: saved, reason } = store.scans.get(id)!;
      return { result: saved, reason, flags: flags.map((f) => f.kind) };
    };
    return { gate, eventId, upload };
  }

  test('BX-T27 ① 회차 목록에 지금 유효한 종이의 발권 시각이 실린다', async () => {
    const { gate, eventId } = gateWithExchangedTicket();
    expect((await gate.package(eventId, eventId)).tickets.map((t) => t.paperValidFrom)).toEqual([new Date(EXCHANGE_NOW).toISOString()]);
  });

  test('BX-T27 ② 지금 종이의 기록은 입장으로 세고, 끊긴 스캐너가 통과시킨 옛 종이는 입장으로 세되 표시를 단다', async () => {
    expect(await gateWithExchangedTicket().upload(EXCHANGE_NOW + 1_000, EXCHANGE_NOW)).toEqual({ result: 'PASS', reason: undefined, flags: [] });
    expect(await gateWithExchangedTicket().upload(EXCHANGE_NOW + 1_000, EXCHANGE_NOW - 60_000)).toEqual({ result: 'PASS', reason: undefined, flags: ['STALE_VERSION'] });
    // 다시 뽑기 전에 찍고 늦게 올라온 기록은 정상이다
    expect(await gateWithExchangedTicket().upload(EXCHANGE_NOW - 1_000, EXCHANGE_NOW - 60_000)).toEqual({ result: 'PASS', reason: undefined, flags: [] });
    expect(await gateWithExchangedTicket().upload(EXCHANGE_NOW + 1_000, EXCHANGE_NOW - 60_000, 'REJECT')).toEqual({ result: 'REJECT', reason: 'KEY_REVOKED', flags: [] });
  });
});

describe('종이로 바꾸기 gRPC', () => {
  const TOKEN = 'paper-exchange-test-token';
  type Reply = Record<string, never>;
  type Method = (req: object, md: grpc.Metadata, cb: (err: grpc.ServiceError | null, res: Reply) => void) => void;
  let server: Awaited<ReturnType<typeof startGrpcServer>>;
  let client: Record<string, Method>;
  let o: Awaited<ReturnType<typeof onlineTicket>>;

  beforeAll(async () => {
    o = await onlineTicket();
    server = await startGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: paperExchangeServiceDefinition(), handlers: paperExchangeHandlers(o.paper, () => undefined, { internalToken: TOKEN }) }] });
    const Client = grpc.makeGenericClientConstructor(paperExchangeServiceDefinition(), 'PaperExchangeService');
    // type-escape: grpc-js가 proto 설명에서 만든 클라이언트에는 메서드 타입이 없다 BX-T25
    client = new Client(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure()) as unknown as typeof client;
  });
  afterAll(async () => {
    await server?.close();
  });
  const call = (method: string, req: object, caller = 'purchase-svc') =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const md = new grpc.Metadata();
      md.set(INTERNAL_GRPC_TOKEN_HEADER, TOKEN);
      md.set(INTERNAL_GRPC_CALLER_HEADER, caller);
      client[method]!.call(client, req, md, (err, res) => (err ? reject(err) : resolve(res)));
    });
  const target = () => ({ order_id: o.orderId, event_id: o.eventId });
  const staff = { staff_account_id: STAFF.staffAccountId, scanner_device_id: STAFF.deviceId };

  test('BX-T25 ⑨ [ASVS v5.0.0-8.2.1] purchase-svc만 부르고, 바꾼 표의 QR과 막힌 표의 상태를 싣는다', async () => {
    for (const method of ['ListExchangeableTickets', 'ExchangeForPaper', 'ConfirmPaperPrint']) await expect(call(method, target(), 'ops-svc')).rejects.toMatchObject({ code: grpc.status.PERMISSION_DENIED });
    const listed = (await call('ListExchangeableTickets', target())).tickets as { ticket_id: string; state: string }[];
    expect(listed.map((t) => t.state)).toEqual(['PAPER_EXCHANGE_STATE_READY']);
    const exchange = { ...target(), ...staff, ticket_ids: [listed[0]!.ticket_id] };
    const exchanged = (await call('ExchangeForPaper', exchange)) as { tickets: { paper_qr: string }[]; blocked: unknown[] };
    expect([exchanged.tickets.map((t) => t.paper_qr.length), exchanged.blocked]).toEqual([[170], []]);
    expect(await call('ConfirmPaperPrint', { event_id: o.eventId, ticket_ids: exchange.ticket_ids, ...staff })).toEqual({ confirmed: 1 });
    expect(await call('ExchangeForPaper', exchange)).toMatchObject({ tickets: [], blocked: [{ state: 'PAPER_EXCHANGE_STATE_ON_PAPER' }] });
    await expect(call('ExchangeForPaper', { ...exchange, reissue_reason: '아무거나' })).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    await expect(call('ExchangeForPaper', { ...exchange, ticket_ids: [] })).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
  });
});
