// purchase-svc 수사기관 자료 원천 AuthorityDataService의 짝 시험 묶음(C-T77 ②·④, docs/features/control-tower.md §9 '자료 추출·제출 승인',
// ADR-0430 결정 2~5, 계약 docs/api/proto/peaket/purchase/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-src-a.md §3·§4.2·§6.2).
// 같은 묶음을 메모리 저장소(test/authority-data-grpc.test.ts)와 DB 저장소(test-int/authority-data.int.test.ts)에 돌려 둘이 같은 답을 내는지 본다.
// 파일 이름에 .test가 없어 혼자 돌지 않는다.
//
// 약속:
// - 저장소 포트의 메서드 이름은 계획 §5 공개 표면에 없다. 그래서 저장소를 공개 유스케이스(AuthorityDataReads)와 처리기(authorityDataHandlers)에 끼워
//   실제 gRPC 포트로 부른다(계약 직렬화·oneof까지 함께 본다). 유스케이스·SQL은 가짜로 바꾸지 않는다.
// - 기대 값은 정본·계획 규칙(기간 [from, to) 주문 시각, S-4 ⓐ 모든 상태·ⓑ 이름이나 전화가 있는 주문만·ⓓ 한쪽 기간, 키셋 (주문 시각, 주문 ID),
//   예매번호는 공백·'-'를 뗀 글로 잇고 주문 UUID로는 잇지 않음)에서 시험이 따로 적는다.
// - 씨앗 값(계정·주문 ID·예매번호)은 실행마다 겹치지 않게 만든다(같은 DB를 시험 여럿이 나눠 쓴다).
import * as grpc from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { startPurchaseGrpcServer } from '../src/grpc-server.js';
import { type AuthorityDataLog, AuthorityDataReads, authorityDataHandlers, type MemoryAuthorityOrders, purchaseAuthorityPackage } from '../src/modules/authority-data/index.js';

export type AuthorityStore = ConstructorParameters<typeof AuthorityDataReads>[0];
export type PurchaseSeed = ConstructorParameters<typeof MemoryAuthorityOrders>[0];
export type SeedOrder = PurchaseSeed[number];
export type MakeStore = (seed: PurchaseSeed) => Promise<AuthorityStore>;
export type Message = Record<string, unknown>;
export type Method = 'ResolveAuthoritySubjects' | 'CountAuthorityRows' | 'ExtractAuthorityRows';

/** 계약의 호출자 머리 값·내부 토큰 머리 값(proto 머리 주석, docs/api/proto/README.md §2) */
export const CALLER_HEADER = 'x-peaket-internal-grpc-caller';
export const TOKEN_HEADER = 'x-peaket-internal-grpc-token';
export const BOOKINGS = 'AUTHORITY_DATA_ITEM_BOOKINGS';
export const BUYER_INFO = 'AUTHORITY_DATA_ITEM_BUYER_INFO';
export const KIND = {
  ACCOUNT_ID: 'AUTHORITY_SUBJECT_KIND_ACCOUNT_ID',
  ORDER_NUMBER: 'AUTHORITY_SUBJECT_KIND_ORDER_NUMBER',
  PHONE: 'AUTHORITY_SUBJECT_KIND_PHONE',
  EMAIL: 'AUTHORITY_SUBJECT_KIND_EMAIL',
} as const;
/** BookingRow·BuyerRow의 칸(계약) */
export const BOOKING_FIELDS = ['account_id', 'amount', 'booking_no', 'event_id', 'order_id', 'ordered_at', 'status'];
export const BUYER_FIELDS = ['account_id', 'booking_no', 'buyer_name', 'buyer_phone', 'order_id', 'retained'];

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** 시험 기준 시각(한국 시각 2026-12-05 12:00) */
export const BASE_MS = Date.parse('2026-12-05T03:00:00.000Z');

export const ts = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });

let serial = 0;
/** 실행 안에서 겹치지 않는 예매번호(날짜 8자리 + 일련 5자리, 일련은 00000이 아니다 — purchase_order_booking_no_check) */
export function uniqueBookingNo(): string {
  serial += 1;
  return `${20261205 + Math.floor(serial / 90_000)}${String(10_000 + (serial % 90_000)).padStart(5, '0')}`;
}
export const requestId = () => `dr-ct77-${randomUUID()}`;
const EVENT_ID = randomUUID();

export function order(o: Partial<SeedOrder> & Pick<SeedOrder, 'accountId'>): SeedOrder {
  return {
    id: randomUUID(),
    bookingNo: null,
    eventId: EVENT_ID,
    status: 'CONFIRMED',
    amount: 55_000,
    createdAt: new Date(BASE_MS),
    buyerName: '김예매',
    buyerPhone: '010-1111-2222',
    ...o,
  };
}

export function bookingRow(o: SeedOrder): Message {
  return {
    booking: {
      account_id: o.accountId,
      order_id: o.id,
      booking_no: o.bookingNo ?? '',
      event_id: o.eventId,
      status: o.status,
      amount: { krw: o.amount },
      ordered_at: ts(o.createdAt.getTime()),
    },
    row: 'booking',
  };
}

export function buyerRow(o: SeedOrder): Message {
  return {
    buyer: {
      account_id: o.accountId,
      order_id: o.id,
      booking_no: o.bookingNo ?? '',
      buyer_name: o.buyerName ?? '',
      buyer_phone: o.buyerPhone ?? '',
      retained: false,
    },
    row: 'buyer',
  };
}

/** 키셋 차례(주문 시각, 주문 ID) */
export const byKey = (x: SeedOrder, y: SeedOrder) => x.createdAt.getTime() - y.createdAt.getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);

export function meta(o: { caller?: string; token?: string } = { caller: 'ops-svc' }): grpc.Metadata {
  const m = new grpc.Metadata();
  if (o.caller !== undefined) m.set(CALLER_HEADER, o.caller);
  if (o.token !== undefined) m.set(TOKEN_HEADER, o.token);
  return m;
}

/** 받아 적는 로그(처리기 로그 포트와 같은 꼴) */
export interface LogEntry {
  level: 'info' | 'warn' | 'error';
  obj: Record<string, unknown>;
  msg: string;
}
export function recordingLog(): { log: AuthorityDataLog; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const log = {
    info: (obj: Record<string, unknown>, msg: string) => void entries.push({ level: 'info', obj, msg }),
    warn: (obj: Record<string, unknown>, msg: string) => void entries.push({ level: 'warn', obj, msg }),
    error: (obj: Record<string, unknown>, msg: string) => void entries.push({ level: 'error', obj, msg }),
  } satisfies AuthorityDataLog;
  return { log, entries };
}

/** 로그를 글로 펼친다. 오류 객체는 JSON.stringify로 {}가 되므로 이름·글·쌓임·원인·pg 칸까지 펼쳐 숨은 값도 보이게 한다 */
export function dumpLogs(entries: readonly LogEntry[]): string {
  return JSON.stringify(entries, (_k, v: unknown) => {
    if (v instanceof Error) return { ...v, name: v.name, message: v.message, stack: v.stack, cause: v.cause };
    return v;
  });
}

/**
 * 저장소를 감싸 메서드 호출을 적는다. fail을 주면 모든 메서드가 그 오류로 거부한다(저장소 오류 흉내).
 * 메서드 이름에 기대지 않고 '불렸는가'만 본다(부르는 쪽 확인·입력 검사가 저장소보다 먼저인지).
 */
export function watchStore<T extends object>(inner: T, fail?: Error): { store: T; calls: string[] } {
  const calls: string[] = [];
  const store = new Proxy(inner, {
    get(target, prop, receiver) {
      const v: unknown = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function' || prop === 'constructor') return v;
      const fn = v as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        calls.push(String(prop));
        if (fail) return Promise.reject(fail);
        return fn.apply(target, args);
      };
    },
  });
  return { store, calls };
}

const closers: (() => Promise<void>)[] = [];
export async function closeAllServed(): Promise<void> {
  await Promise.all(closers.splice(0).map((c) => c()));
}

export interface Served {
  call(method: Method, req: Message, metadata?: grpc.Metadata): Promise<Message>;
}

/** 처리기를 실제 gRPC 포트에 올리고 계약 설명자로 부르는 클라이언트를 돌려준다 */
export async function serveAuthority(store: AuthorityStore, o: { token?: string; log?: AuthorityDataLog } = {}): Promise<Served> {
  const pkg = purchaseAuthorityPackage();
  const handlers = authorityDataHandlers(
    { reads: new AuthorityDataReads(store) },
    { log: o.log ?? recordingLog().log, ...(o.token !== undefined ? { internalToken: o.token } : {}) },
  );
  const server = await startPurchaseGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: pkg.AuthorityDataService.service, handlers }] });
  const client = new pkg.AuthorityDataService(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure());
  closers.push(async () => {
    client.close();
    await server.close();
  });
  return {
    call: (method, req, metadata = meta()) =>
      new Promise<Message>((resolve, reject) => {
        const def = pkg.AuthorityDataService.service[method]!;
        client.makeUnaryRequest<Message, Message>(def.path, def.requestSerialize, def.responseDeserialize, req, metadata, { deadline: Date.now() + 10_000 }, (e, v) =>
          e ? reject(e) : resolve(v!),
        );
      }),
  };
}

export async function failureOf(p: Promise<unknown>): Promise<{ code: string; details: string }> {
  try {
    await p;
  } catch (e) {
    const err = e as grpc.ServiceError;
    return { code: grpc.status[err.code] ?? String(err.code), details: err.details };
  }
  return { code: 'OK', details: '' };
}

/** 잇기 응답을 subject_index 차례로 펴서 견준다(못 찾은 대상자도 빈 목록으로 자리가 있다, proto ResolvedAuthoritySubject) */
export function resolvedByIndex(res: Message): { subject_index: number; account_ids: string[] }[] {
  const subjects = res.subjects as { subject_index: number; account_ids: string[] }[];
  return [...subjects].sort((x, y) => x.subject_index - y.subject_index);
}

/** 끝까지 넘긴 뽑기: 쪽마다 행 수·커서를 함께 돌려준다 */
export async function extractAll(s: Served, req: Message): Promise<{ pages: { rows: Message[]; next_cursor: string }[]; rows: Message[] }> {
  const pages: { rows: Message[]; next_cursor: string }[] = [];
  let cursor = '';
  for (let i = 0; i < 10; i += 1) {
    const page = (await s.call('ExtractAuthorityRows', { ...req, cursor })) as { rows: Message[]; next_cursor: string };
    pages.push(page);
    if (page.next_cursor === '') break;
    cursor = page.next_cursor;
  }
  return { pages, rows: pages.flatMap((p) => p.rows) };
}

const FROM = BASE_MS + 10 * DAY;
const TO = BASE_MS + 12 * DAY;
const period = (from?: number, to?: number) => ({ ...(from !== undefined ? { period_from: ts(from) } : {}), ...(to !== undefined ? { period_to: ts(to) } : {}) });

export function describeAuthorityStoreContract(name: string, makeStore: MakeStore): void {
  describe(`C-T77 purchase 짝 시험(${name})`, () => {
    afterEach(closeAllServed);

    test('C-T77 ② purchase 예매 내역·예매자 칸은 대상 계정·기간 [from, to) 안 주문만(시작과 같은 시각은 들고 끝과 같은 시각은 빠짐) 내고 다른 계정·기간 밖은 0건이며 행은 그 항목 칸 하나만 채운다', async () => {
      const A = randomUUID();
      const B = randomUUID();
      const C = randomUUID();
      const before = order({ accountId: A, createdAt: new Date(FROM - 1), bookingNo: uniqueBookingNo() });
      const atFrom = order({ accountId: A, createdAt: new Date(FROM), bookingNo: uniqueBookingNo(), status: 'CONFIRMED', amount: 132_000, buyerName: '김가나', buyerPhone: '010-2345-6789' });
      const noBuyer = order({ accountId: B, createdAt: new Date(FROM + HOUR), status: 'EXPIRED', amount: 0, buyerName: null, buyerPhone: null });
      const phoneOnly = order({ accountId: A, createdAt: new Date(FROM + 3 * HOUR + 7), status: 'FAILED', bookingNo: uniqueBookingNo(), buyerName: null, buyerPhone: '01033334444' });
      const beforeTo = order({ accountId: B, createdAt: new Date(TO - 1), status: 'REFUNDED', amount: 77_000, buyerName: '박다라', buyerPhone: null });
      const atTo = order({ accountId: A, createdAt: new Date(TO), bookingNo: uniqueBookingNo() });
      const otherAccount = order({ accountId: C, createdAt: new Date(FROM + 2 * HOUR), buyerName: '다른계정' });
      const store = await makeStore([atTo, otherAccount, beforeTo, before, phoneOnly, noBuyer, atFrom]);
      const s = await serveAuthority(store);
      const ids = [A, B.toUpperCase(), A];

      const inRange = [atFrom, noBuyer, phoneOnly, beforeTo];
      const bookingsReq = { data_request_id: requestId(), account_ids: ids, item: BOOKINGS, ...period(FROM, TO) };
      expect(await s.call('CountAuthorityRows', bookingsReq)).toEqual({ row_count: 4 });
      expect(await s.call('ExtractAuthorityRows', { ...bookingsReq, cursor: '' })).toEqual({ rows: inRange.map(bookingRow), next_cursor: '' });

      // 예매자 칸: 이름·전화가 다 빈 주문은 내지 않는다(S-4 ⓑ). 행은 buyer 칸 하나뿐이다
      const buyerReq = { data_request_id: requestId(), account_ids: ids, item: BUYER_INFO, ...period(FROM, TO) };
      expect(await s.call('CountAuthorityRows', buyerReq)).toEqual({ row_count: 3 });
      expect(await s.call('ExtractAuthorityRows', { ...buyerReq, cursor: '' })).toEqual({ rows: [atFrom, phoneOnly, beforeTo].map(buyerRow), next_cursor: '' });

      // 한쪽 기간(S-4 ⓓ)·기간 없음·시작 = 끝(0행, 오류 아님)
      const countWith = async (p: Message) => (await s.call('CountAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: BOOKINGS, ...p })).row_count;
      expect(await countWith(period(FROM))).toBe(5);
      expect(await countWith(period(undefined, TO))).toBe(5);
      expect(await countWith({})).toBe(6);
      expect(await countWith(period(FROM, FROM))).toBe(0);
      expect(await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: BOOKINGS, ...period(FROM, FROM), cursor: '' })).toEqual({ rows: [], next_cursor: '' });
      const all = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: BOOKINGS, cursor: '' });
      expect(all).toEqual({ rows: [before, atFrom, noBuyer, phoneOnly, beforeTo, atTo].map(bookingRow), next_cursor: '' });

      // 다른 계정만 물으면 그 주문이 나온다(위에서 빠진 것이 '없어서'가 아님을 보이는 양성 짝)
      expect(await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [C], item: BUYER_INFO, cursor: '' })).toEqual({ rows: [buyerRow(otherAccount)], next_cursor: '' });
    });

    test('C-T77 ④ purchase 대상 행 2,001개(같은 시각이 쪽 경계에 걸침)에서 셈 = 끝까지 넘긴 뽑기 행 수이고 쪽은 1,000·1,000·1, 마지막 커서는 빈 글, 겹침·빠짐이 없다', async () => {
      const A = randomUUID();
      const B = randomUUID();
      const statuses = ['CONFIRMED', 'FAILED', 'EXPIRED', 'CREATED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'COMPENSATED'] as const;
      // 일곱 주문마다 같은 주문 시각(쪽 경계 1,000·2,000째 행이 같은 시각 묶음 안에 든다)
      const targets = Array.from({ length: 2_001 }, (_, i) =>
        order({
          accountId: i % 2 === 0 ? A : B,
          createdAt: new Date(FROM + Math.floor(i / 7) * 1_000),
          status: statuses[i % statuses.length]!,
          bookingNo: i % 2 === 0 ? uniqueBookingNo() : null,
          ...(i % 3 === 0 ? { buyerName: null, buyerPhone: null } : {}),
        }),
      );
      const outside = Array.from({ length: 20 }, (_, i) => order({ accountId: i % 2 === 0 ? A : B, createdAt: new Date(FROM - (i + 1) * 1_000) }));
      const others = Array.from({ length: 30 }, (_, i) => order({ accountId: randomUUID(), createdAt: new Date(FROM + i * 1_000) }));
      const store = await makeStore([...others, ...targets, ...outside]);
      const s = await serveAuthority(store);
      const base = { account_ids: [A, B], item: BOOKINGS, ...period(FROM, TO) };

      expect(await s.call('CountAuthorityRows', { data_request_id: requestId(), ...base })).toEqual({ row_count: 2_001 });
      const got = await extractAll(s, { data_request_id: requestId(), ...base });
      expect(got.pages.map((p) => p.rows.length)).toEqual([1_000, 1_000, 1]);
      expect(got.pages.map((p) => p.next_cursor === '')).toEqual([false, false, true]);
      const expected = [...targets].sort(byKey);
      expect(got.rows.map((r) => (r.booking as { order_id: string }).order_id)).toEqual(expected.map((o) => o.id));
      expect(got.rows).toEqual(expected.map(bookingRow));

      // 예매자 칸도 셈 = 뽑기(이름·전화가 다 빈 667개 빼고 1,334개, 두 쪽)
      const buyers = targets.filter((_, i) => i % 3 !== 0).sort(byKey);
      const buyerBase = { ...base, item: BUYER_INFO };
      expect(await s.call('CountAuthorityRows', { data_request_id: requestId(), ...buyerBase })).toEqual({ row_count: 1_334 });
      const gotBuyers = await extractAll(s, { data_request_id: requestId(), ...buyerBase });
      expect(gotBuyers.pages.map((p) => p.rows.length)).toEqual([1_000, 334]);
      expect(gotBuyers.rows).toEqual(buyers.map(buyerRow));

      // 커서를 범위가 다른 요청(계정 A만)에 써도 범위 조건이 함께 걸려 A의 기간 안 주문만, 첫 쪽 뒤 차례로 나온다
      const firstCursor = got.pages[0]!.next_cursor;
      const lastOfFirst = expected[999]!;
      const onlyA = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: BOOKINGS, ...period(FROM, TO), cursor: firstCursor });
      const expectedA = expected.filter((o) => o.accountId === A && byKey(o, lastOfFirst) > 0).slice(0, 1_000);
      expect((onlyA.rows as Message[]).map((r) => (r.booking as { order_id: string }).order_id)).toEqual(expectedA.map((o) => o.id));
    });

    test('C-T77 ② purchase 잇기: 예매번호(하이픈·공백 섞임 포함)는 그 주문의 계정 하나로 잇고, 남의 주문 예매자 전화·주문 UUID·없는 번호는 못 찾는다', async () => {
      const A = randomUUID();
      const B = randomUUID();
      const no = uniqueBookingNo();
      const mine = order({ accountId: A, bookingNo: no, buyerPhone: '010-5555-6666' });
      const theirs = order({ accountId: B, bookingNo: uniqueBookingNo(), buyerName: '남', buyerPhone: '01077778888' });
      const store = await makeStore([mine, theirs]);
      const s = await serveAuthority(store);

      const res = await s.call('ResolveAuthoritySubjects', {
        data_request_id: requestId(),
        subjects: [
          { kind: KIND.ORDER_NUMBER, value: no },
          { kind: KIND.ORDER_NUMBER, value: `${no.slice(0, 8)}-${no.slice(8)}` },
          { kind: KIND.ORDER_NUMBER, value: ` ${no.slice(0, 4)} ${no.slice(4)} ` },
          { kind: KIND.ORDER_NUMBER, value: '01077778888' },
          { kind: KIND.ORDER_NUMBER, value: theirs.id },
          { kind: KIND.ORDER_NUMBER, value: `29991231${no.slice(8)}` },
          { kind: KIND.ORDER_NUMBER, value: theirs.bookingNo! },
        ],
      });
      expect(resolvedByIndex(res)).toEqual([
        { subject_index: 0, account_ids: [A] },
        { subject_index: 1, account_ids: [A] },
        { subject_index: 2, account_ids: [A] },
        { subject_index: 3, account_ids: [] },
        { subject_index: 4, account_ids: [] },
        { subject_index: 5, account_ids: [] },
        { subject_index: 6, account_ids: [B] },
      ]);
    });
  });
}
