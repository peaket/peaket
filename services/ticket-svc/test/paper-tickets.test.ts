// 매표소 종이 표 발권·무효(ADR-0648, docs/features/box-office.md §7, ticket.proto IssueTickets.paper·VoidTickets.only_if_not_entered).
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { fakeClock, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startGrpcServer } from '../src/grpc-server.js';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { type PaperScan, ScannerGate } from '../src/modules/scanner/application/scanner-gate.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';
import { MemoryDeviceKeyStore } from '../src/modules/ticket/adapters/memory-device-key-store.js';
import { MemoryTicketStore } from '../src/modules/ticket/adapters/memory-ticket-store.js';
import { MemoryTransferStore } from '../src/modules/ticket/adapters/memory-transfer-store.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import { issuedScannerChangeOf } from '../src/modules/ticket/domain/ticket.js';
import { ticketPackage, ticketServiceHandlers } from '../src/modules/ticket/inbound/ticket.grpc.js';
import { newPaperKeys } from './paper-ticket-key.js';
import { PAPER_NOW, paperTicketStoreContract } from './paper-ticket-store-contract.js';

const contractStore = new MemoryTicketStore();
paperTicketStoreContract('메모리', () => ({
  store: contractStore,
  signer: newPaperKeys().signer,
  enter: async (t) => contractStore.recordEntry(t.ticketId),
}));

const clock = fakeClock({ now: PAPER_NOW });
const paperOrder = (over: object = {}) => ({ orderId: randomUUID(), eventId: randomUUID(), payerAccountId: '', paper: true, seatIds: [randomUUID()], seatLabels: ['R구역 1열 1번'], gateZones: ['동문'], issueGeneration: 1, ...over });

describe('종이 표와 계정이 있어야 하는 일', () => {
  test('BX-T6 ⑤ 종이 표는 양도·돌려주기·기기 키 등록에서 없는 표이고, 부정 예매 잠금도 걸리지 않는다', async () => {
    const store = new MemoryTicketStore();
    const transfers = new MemoryTransferStore({ tickets: store });
    const order = paperOrder();
    const [ticket] = (await new TicketService({ store, clock, paperSigner: newPaperKeys().signer }).issue(order)).tickets;
    const { ticketId, eventId } = ticket!;
    const [account, friend] = [randomUUID(), randomUUID()];
    expect(await transfers.ticket(ticketId)).toBeUndefined();
    expect(
      await transfers.createOffer({ offerId: randomUUID(), ticketId, fromAccountId: account, toAccountId: friend, status: 'OFFERED', expiresAtMs: PAPER_NOW + 1_000, createdAtMs: PAPER_NOW }, PAPER_NOW),
    ).toEqual({ kind: 'REJECTED', reason: 'NOT_HOLDER' });
    expect(await transfers.returnToPayer({ ticketId, accountId: account, nowMs: PAPER_NOW, idempotencyKey: randomUUID() })).toEqual({ kind: 'REJECTED', reason: 'NOT_FOUND' });
    expect(await transfers.setTransferLock({ caseId: randomUUID(), version: 1, locked: true, eventId, accountIds: [account], expiresAtMs: PAPER_NOW + 1_000, nowMs: PAPER_NOW })).toEqual([]);
    expect(await transfers.lockActive(ticketId, PAPER_NOW)).toBe(false);
    const registered = await new MemoryDeviceKeyStore().register({ ticketId, accountId: account, keyId: new Uint8Array(8), publicKey: new Uint8Array(33), reason: 'ISSUE', nowMs: PAPER_NOW, reauthVerified: true });
    expect(registered).toEqual({ kind: 'NOT_FOUND' });
  });
});

describe('종이 표와 스캐너', () => {
  test('BX-T7 ⑥ 새 종이 표의 변경분은 목록에 넣을 값을 모두 싣고 계정 칸이 없다. 온라인 표는 상태만 알린다', async () => {
    const service = new TicketService({ store: new MemoryTicketStore(), clock, paperSigner: newPaperKeys().signer });
    const [paper] = (await service.issue(paperOrder())).tickets;
    expect(issuedScannerChangeOf(paper!)).toStrictEqual({
      kind: 'TICKET_ISSUED',
      payload: { v: 1, ticketId: paper!.ticketId, gateZone: '동문', seatLabel: 'R구역 1열 1번', status: 'ISSUED', version: 0, paper: true },
    });
    const [invitation] = (await service.issue(paperOrder({ invitation: true }))).tickets;
    expect(issuedScannerChangeOf(invitation!).payload).toMatchObject({ paper: true, invitation: true });
    const [online] = (await service.issue(paperOrder({ paper: false, payerAccountId: randomUUID() }))).tickets;
    expect(issuedScannerChangeOf(online!)).toStrictEqual({ kind: 'TICKET_STATUS', payload: { v: 1, ticketId: online!.ticketId, status: 'ISSUED', version: 0 } });
  });

  function gateWithPaperTicket() {
    const store = new MemoryScannerGateStore(new MemoryDeviceKeyStore());
    const [eventId, ticketId, sessionId] = [randomUUID(), randomUUID(), randomUUID()];
    store.seedTicket({ ticketId, eventId, seatId: randomUUID(), gateZone: '동문', status: 'ISSUED', paper: true });
    const { publicKeys } = newPaperKeys();
    const gate = new ScannerGate({ store, clock, paperKeys: publicKeys });
    let deviceSeq = 0;
    const upload = (deviceId: string, over: Partial<ScanEventInput> = {}) => {
      const scan: ScanEventInput = {
        id: randomUUID(),
        eventId,
        ticketId,
        scannerSessionId: sessionId,
        direction: 'IN',
        method: 'QR',
        result: 'PASS',
        gateZone: '동문',
        keyId: publicKeys[0]!.keyId,
        scannedAtDevice: new Date(PAPER_NOW + (deviceSeq += 1) * 1_000).toISOString(),
        knownSeq: 0,
        deviceSeq,
        ...over,
      };
      return gate.scans({ eventIdRaw: eventId, sessionEventId: eventId, deviceId, sessionId, body: [scan] }).then((r) => ({ flags: r.flags.map((f) => f.kind), saved: store.scans.get(scan.id) }));
    };
    return { gate, eventId, publicKeys, upload };
  }

  test('BX-T7 ⑦ 회차 목록은 종이 표 공개키를 싣고, 종이 표에는 기기 키가 없다', async () => {
    const { gate, eventId, publicKeys } = gateWithPaperTicket();
    const p = await gate.package(eventId, eventId);
    expect(p.paperKeys).toEqual(publicKeys);
    expect(p.tickets.map((t) => t.keys)).toEqual([[]]);
    expect((await new ScannerGate({ store: new MemoryScannerGateStore(), clock }).package(eventId, eventId)).paperKeys).toEqual([]);
  });

  test('RS-15 종이 표의 판정은 처음 저장할 때 한 번만 세고, 휴대폰 표와 다시 올린 기록은 세지 않으며, 모르는 값은 받지 않는다(ADR-0726)', async () => {
    const store = new MemoryScannerGateStore(new MemoryDeviceKeyStore());
    const [eventId, ticketId, sessionId] = [randomUUID(), randomUUID(), randomUUID()];
    store.seedTicket({ ticketId, eventId, seatId: randomUUID(), gateZone: '동문', status: 'ISSUED', paper: true });
    const counted: PaperScan[] = [];
    const gate = new ScannerGate({ store, clock, onPaperScanStored: (scan) => counted.push(scan) });
    const scan = (deviceSeq: number, over: object) => ({ id: randomUUID(), eventId, ticketId, scannerSessionId: sessionId, direction: 'IN', method: 'QR', result: 'PASS', gateZone: '동문', scannedAtDevice: new Date(PAPER_NOW + deviceSeq * 1_000).toISOString(), knownSeq: 0, deviceSeq, ...over });
    const upload = (body: object[]) => gate.scans({ eventIdRaw: eventId, sessionEventId: eventId, deviceId: 'd1', sessionId, body });

    const refused = scan(1, { result: 'REJECT', reason: 'KEY_UNKNOWN', paperTicket: 'UNLISTED' });
    await upload([refused, scan(2, { paperTicket: 'LISTED' }), scan(3, {})]);
    await upload([refused]);
    expect(counted).toEqual([
      { result: 'REJECT', reason: 'KEY_UNKNOWN', listing: 'UNLISTED' },
      { result: 'PASS', reason: undefined, listing: 'LISTED' },
    ]);
    await expect(upload([scan(4, { paperTicket: 'MAYBE' })])).rejects.toThrow();
    expect(counted).toHaveLength(2);
  });

  test('RS-T12 ① 회차 목록은 초대권에만 초대 표시를 싣는다', async () => {
    const store = new MemoryScannerGateStore(new MemoryDeviceKeyStore());
    const [eventId, paid, invited] = [randomUUID(), randomUUID(), randomUUID()];
    for (const ticketId of [paid, invited]) store.seedTicket({ ticketId, eventId, seatId: randomUUID(), gateZone: '동문', status: 'ISSUED', paper: true, ...(ticketId === invited ? { invitation: true } : {}) });
    const { tickets } = await new ScannerGate({ store, clock }).package(eventId, eventId);
    expect(Object.fromEntries(tickets.map((t) => [t.ticketId, 'invitation' in t ? t.invitation : 'none']))).toEqual({ [paid]: 'none', [invited]: true });
  });

  test('RS-T12 ② 초대권은 종이 표로만 발권하고, 같은 번호로 유료 표를 다시 발권하지 못한다', async () => {
    const service = new TicketService({ store: new MemoryTicketStore(), clock, paperSigner: newPaperKeys().signer });
    await expect(service.issue(paperOrder({ paper: false, payerAccountId: randomUUID(), invitation: true }))).rejects.toThrow('초대권은 종이 표로만');
    const order = paperOrder({ invitation: true });
    expect((await service.issue(order)).tickets[0]).toMatchObject({ paper: true, invitation: true });
    await expect(service.issue({ ...order, invitation: false })).rejects.toThrow('다른 내용');
  });

  test('BX-T7 ⑧ 끊긴 스캐너가 통과시킨 종이 표의 기록을 모르는 키로 되돌리지 않고 입장으로 센다', async () => {
    const { upload } = gateWithPaperTicket();
    const { flags, saved } = await upload('device-1');
    expect(saved).toMatchObject({ result: 'PASS', flag: 'NONE' });
    expect(flags).toEqual([]);
    expect((await upload('device-1', { keyId: 'short' })).saved).toMatchObject({ result: 'REJECT', reason: 'INVALID_QR' });
  });

  test('BX-T8 ③ 끊긴 스캐너 둘이 같은 종이 표를 통과시키면 기록이 모인 뒤 중복 입장으로 표시한다', async () => {
    const { upload } = gateWithPaperTicket();
    await upload('device-1');
    const { flags, saved } = await upload('device-2');
    expect(flags).toEqual(['DUPLICATE']);
    expect(saved).toMatchObject({ result: 'REJECT', reason: 'ALREADY_IN' });
  });
});

describe('종이 표 gRPC', () => {
  const TOKEN = 'paper-ticket-test-token';
  type Reply = { tickets: { ticket_id: string; paper_qr: string; ticket_key: string }[] };
  type Method = (req: object, md: grpc.Metadata, cb: (err: grpc.ServiceError | null, res: never) => void) => void;
  let servers: Awaited<ReturnType<typeof startGrpcServer>>[] = [];
  let withKey: { store: MemoryTicketStore; client: Record<'IssueTickets' | 'VoidTickets', Method> };
  let withoutKey: typeof withKey;

  async function serve(paperSigner: ReturnType<typeof newPaperKeys>['signer'] | undefined): Promise<typeof withKey> {
    const store = new MemoryTicketStore();
    const ticket = new TicketService({ store, clock, ...(paperSigner ? { paperSigner } : {}) });
    const server = await startGrpcServer({
      host: '127.0.0.1',
      port: 0,
      services: [{ definition: ticketPackage().TicketService.service, handlers: ticketServiceHandlers({ ticket, nowMs: () => PAPER_NOW }, () => undefined, { internalToken: TOKEN }) }],
    });
    servers.push(server);
    // type-escape: grpc-js가 proto 설명에서 만든 클라이언트에는 메서드 타입이 없다 BX-T6
    const client = new (ticketPackage().TicketService)(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure()) as unknown as typeof withKey.client;
    return { store, client };
  }
  beforeAll(async () => {
    withKey = await serve(newPaperKeys().signer);
    withoutKey = await serve(undefined);
  });
  afterAll(async () => {
    for (const s of servers) await s.close();
    servers = [];
  });

  const as = (caller: string): grpc.Metadata => {
    const md = new grpc.Metadata();
    md.set(INTERNAL_GRPC_TOKEN_HEADER, TOKEN);
    md.set(INTERNAL_GRPC_CALLER_HEADER, caller);
    return md;
  };
  const call = <T>(to: typeof withKey, method: 'IssueTickets' | 'VoidTickets', req: object, md = as('purchase-svc')): Promise<T> =>
    new Promise((resolve, reject) => to.client[method](req, md, (err, res) => (err ? reject(err) : resolve(res))));
  const request = (over: object = {}) => ({ order_id: randomUUID(), event_id: randomUUID(), seat_ids: [randomUUID()], gate_zones: ['동문'], issue_generation: 1, paper: true, ...over });

  test('BX-T6 ⑥ 매표소 발권은 QR을 싣고 월렛 키는 싣지 않으며, 다시 불러도 같은 표에 새로 서명한 QR을 준다', async () => {
    const req = request();
    const [first] = (await call<Reply>(withKey, 'IssueTickets', req)).tickets;
    const [again] = (await call<Reply>(withKey, 'IssueTickets', req)).tickets;
    expect(first!.paper_qr).toHaveLength(170);
    expect(first!.ticket_key).toBe('');
    expect(again!.ticket_id).toBe(first!.ticket_id);
    // 서명 앞 48바이트(base45 72자)는 같고 서명은 부를 때마다 새로 한다
    expect(again!.paper_qr.slice(0, 72)).toBe(first!.paper_qr.slice(0, 72));
    expect(again!.paper_qr).not.toBe(first!.paper_qr);
  });

  test('BX-T6 ⑦ [ASVS v5.0.0-8.2.1] 매표소 발권은 purchase-svc만 부르고, 결제자 계정을 실으면 거절하며, 표가 남지 않는다', async () => {
    const before = withKey.store.tickets.size;
    await expect(call(withKey, 'IssueTickets', request(), as('ops-svc'))).rejects.toMatchObject({ code: grpc.status.PERMISSION_DENIED });
    await expect(call(withKey, 'IssueTickets', request(), new grpc.Metadata())).rejects.toMatchObject({ code: grpc.status.PERMISSION_DENIED });
    await expect(call(withKey, 'IssueTickets', request({ payer_account_id: randomUUID() }))).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    // 종이 표가 아니면 결제자 계정이 있어야 한다
    await expect(call(withKey, 'IssueTickets', request({ paper: false }))).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    expect(withKey.store.tickets.size).toBe(before);
  });

  test('BX-T6 ⑧ 서명 키가 없으면 매표소 표만 FAILED_PRECONDITION이고 표를 남기지 않는다. 온라인 표는 그대로 발권한다', async () => {
    await expect(call(withoutKey, 'IssueTickets', request())).rejects.toMatchObject({ code: grpc.status.FAILED_PRECONDITION });
    expect(withoutKey.store.tickets.size).toBe(0);
    const online = await call<Reply>(withoutKey, 'IssueTickets', request({ paper: false, payer_account_id: randomUUID() }));
    expect(online.tickets.map((t) => t.paper_qr)).toEqual(['']);
  });

  test('BX-T8 ④ only_if_not_entered는 입장한 판매를 두고, 거짓이면 지금처럼 입장과 상관없이 무효로 하고 발권을 막는다', async () => {
    const req = request();
    const [ticket] = (await call<Reply>(withKey, 'IssueTickets', req)).tickets;
    withKey.store.recordEntry(ticket!.ticket_id);
    const target = { order_id: req.order_id, event_id: req.event_id, issue_generation: 1 };
    expect(await call(withKey, 'VoidTickets', { ...target, only_if_not_entered: true })).toEqual({ voided: 0, already_entered: 1 });
    expect(withKey.store.tickets.get(ticket!.ticket_id)?.status).toBe('ISSUED');
    expect(await call(withKey, 'VoidTickets', target)).toEqual({ voided: 1, already_entered: 1 });
    await expect(call(withKey, 'IssueTickets', { ...req, issue_generation: 2 })).rejects.toMatchObject({ code: grpc.status.FAILED_PRECONDITION });
  });
});
