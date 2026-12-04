// payment-svc 수사기관 자료 원천 AuthorityDataService의 짝 시험 묶음(C-T77 ②·④, docs/features/control-tower.md §9 '자료 추출·제출 승인',
// ADR-0430 결정 2~5, 계약 docs/api/proto/peaket/payment/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-src-b.md §3·§4.1·§5, 감독 결정 T-1,
// 공통 규칙 docs/review/plans/F-03-8-src-a.md §3).
// 같은 묶음을 메모리 저장소(test/authority-data-grpc.test.ts)와 DB 저장소(test-int/authority-data.int.test.ts)에 돌려 둘이 같은 답을 내는지 본다.
// 파일 이름에 .test가 없어 혼자 돌지 않는다.
//
// 약속:
// - 저장소 포트의 메서드 이름은 계획 공개 표면에 없다. 그래서 저장소를 공개 유스케이스(AuthorityDataReads)와 처리기(authorityDataHandlers)에 끼워
//   실제 gRPC 포트로 부른다(계약 직렬화·oneof까지 함께 본다). 유스케이스·SQL은 가짜로 바꾸지 않는다(F-03-8-src-a의 같은 파일과 같은 꼴).
// - 기대 값은 정본·계획 규칙(주문 ID로 묻는다, 기간 [from, to)는 승인 시각에 걸고 승인 시각이 없는 결제는 기간을 준 요청에서 빠진다,
//   기간이 없으면 상태와 상관없이 전부, 결제 수단은 가상계좌 표시 → VIRTUAL_ACCOUNT·카드 등록 표시 → CARD·둘 다 없음 → UNKNOWN(T-1),
//   차례 키는 주문 ID 오름차순)에서 시험이 따로 적는다.
// - 주문 ID 상한(1,000 [가정])과 주문마다 결제 하나(payment_order_id_key)라 한 요청의 행은 1,000을 넘지 못해 뽑기는 늘 한 쪽이다.
//   그래서 ④ 수는 1,000행(한 쪽 꽉 참, 커서 빈 글)으로 본다(identity ④와 같은 해석, 계획 F-03-8-src-a '실패 확인' 4).
// - 씨앗 값(결제·주문 ID)은 실행마다 겹치지 않게 만든다(같은 DB를 시험 여럿이 나눠 쓴다).
import * as grpc from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { startGrpcServer } from '../src/grpc-server.js';
import { type AuthorityDataLog, AuthorityDataReads, authorityDataHandlers, type MemoryAuthorityPayments, paymentAuthorityPackage } from '../src/modules/authority-data/index.js';

export type AuthorityStore = ConstructorParameters<typeof AuthorityDataReads>[0];
export type PaymentSeed = ConstructorParameters<typeof MemoryAuthorityPayments>[0];
export type SeedPayment = PaymentSeed[number];
export type MakeStore = (seed: PaymentSeed) => Promise<AuthorityStore>;
export type Message = Record<string, unknown>;
export type Method = 'CountAuthorityRows' | 'ExtractAuthorityRows';

/** 계약의 호출자 머리 값·내부 토큰 머리 값(proto 머리 주석, docs/api/proto/README.md §2) */
export const CALLER_HEADER = 'x-peaket-internal-grpc-caller';
export const TOKEN_HEADER = 'x-peaket-internal-grpc-token';
export const BUYER_INFO = 'AUTHORITY_DATA_ITEM_BUYER_INFO';
/** PaymentMetaRow의 칸(계약) */
export const PAYMENT_META_FIELDS = ['amount', 'approved_at', 'method', 'order_id', 'status'];
/** 결제 수단 종류(감독 결정 T-1). 이 셋 밖의 값은 나오지 않는다 */
export const METHODS = ['CARD', 'UNKNOWN', 'VIRTUAL_ACCOUNT'];

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** 시험 기준 시각(한국 시각 2026-12-05 12:00) */
export const BASE_MS = Date.parse('2026-12-05T03:00:00.000Z');

export const ts = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });
export const requestId = () => `dr-ct77-${randomUUID()}`;

export function payment(o: Partial<SeedPayment> = {}): SeedPayment {
  return {
    id: randomUUID(),
    orderId: randomUUID(),
    amount: 55_000,
    status: 'APPROVED',
    approvedAt: new Date(BASE_MS),
    hasVirtualAccount: false,
    hasCardRef: true,
    ...o,
  };
}

/** T-1: 가상계좌 표시가 있으면 VIRTUAL_ACCOUNT, 카드 등록 표시가 있으면 CARD, 둘 다 없으면 UNKNOWN(시험 씨앗은 둘을 함께 켜지 않는다) */
export const methodOf = (p: SeedPayment): string => (p.hasVirtualAccount ? 'VIRTUAL_ACCOUNT' : p.hasCardRef ? 'CARD' : 'UNKNOWN');

/** 결제 메타 한 줄. 승인 시각이 없으면 칸을 비운다(계약 직렬화가 null로 돌려준다) */
export function paymentRow(p: SeedPayment): Message {
  return {
    payment_meta: {
      order_id: p.orderId,
      method: methodOf(p),
      amount: { krw: p.amount },
      status: p.status,
      approved_at: p.approvedAt ? ts(p.approvedAt.getTime()) : null,
    },
    row: 'payment_meta',
  };
}

/** 차례 키(주문 ID 오름차순, 소문자 UUID 글 차례 = PostgreSQL uuid 차례) */
export const byOrderId = (x: SeedPayment, y: SeedPayment) => (x.orderId < y.orderId ? -1 : x.orderId > y.orderId ? 1 : 0);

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
  const pkg = paymentAuthorityPackage();
  const handlers = authorityDataHandlers(
    { reads: new AuthorityDataReads(store) },
    { log: o.log ?? recordingLog().log, ...(o.token !== undefined ? { internalToken: o.token } : {}) },
  );
  const server = await startGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: pkg.AuthorityDataService.service, handlers }] });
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
  describe(`C-T77 payment 짝 시험(${name})`, () => {
    afterEach(closeAllServed);

    test('C-T77 ② payment 결제 메타는 받은 주문 ID의 결제 가운데 승인 시각이 기간 [from, to) 안인 것만(시작과 같은 시각은 들고 끝과 같은 시각은 빠짐) 내고, 다른 주문·기간 밖·승인 시각 없는 결제는 0건이며 결제 수단은 T-1 규칙의 세 값이다', async () => {
      const before = payment({ approvedAt: new Date(FROM - 1) });
      const atFrom = payment({ approvedAt: new Date(FROM), status: 'APPROVED', amount: 132_000, hasVirtualAccount: true, hasCardRef: false });
      const partial = payment({ approvedAt: new Date(FROM + HOUR), status: 'PARTIAL_CANCELED', amount: 77_000 });
      const noMethod = payment({ approvedAt: new Date(FROM + 3 * HOUR + 7), status: 'CANCELED', amount: 9_900, hasCardRef: false });
      const beforeTo = payment({ approvedAt: new Date(TO - 1), status: 'APPROVED', amount: 41_000 });
      const atTo = payment({ approvedAt: new Date(TO) });
      const awaiting = payment({ approvedAt: null, status: 'AWAITING_DEPOSIT', amount: 66_000, hasVirtualAccount: true, hasCardRef: false });
      const failed = payment({ approvedAt: null, status: 'FAILED', amount: 12_000 });
      const otherOrder = payment({ approvedAt: new Date(FROM + 2 * HOUR), amount: 88_000 });
      const store = await makeStore([atTo, otherOrder, beforeTo, awaiting, before, noMethod, failed, partial, atFrom]);
      const s = await serveAuthority(store);
      const targets = [before, atFrom, partial, noMethod, beforeTo, atTo, awaiting, failed];
      // 대문자 UUID·같은 ID 두 번도 받는다(소문자로 맞추고 하나로 친다, F-03-8-src-a S-5)
      const ids = [...targets.map((p) => p.orderId), atFrom.orderId.toUpperCase(), partial.orderId];

      const inRange = [atFrom, partial, noMethod, beforeTo].sort(byOrderId);
      const req = { data_request_id: requestId(), order_ids: ids, item: BUYER_INFO, ...period(FROM, TO) };
      expect(await s.call('CountAuthorityRows', req)).toEqual({ row_count: 4 });
      expect(await s.call('ExtractAuthorityRows', { ...req, cursor: '' })).toEqual({ rows: inRange.map(paymentRow), next_cursor: '' });

      // 한쪽 기간도 승인 시각에 걸고, 승인 시각이 없는 결제는 기간을 준 요청에서 빠진다. 기간이 없으면 상태와 상관없이 전부다. 시작 = 끝은 0행(오류 아님)
      const countWith = async (p: Message) => (await s.call('CountAuthorityRows', { data_request_id: requestId(), order_ids: ids, item: BUYER_INFO, ...p })).row_count;
      expect(await countWith(period(FROM))).toBe(5);
      expect(await countWith(period(undefined, TO))).toBe(5);
      expect(await countWith({})).toBe(8);
      expect(await countWith(period(FROM, FROM))).toBe(0);
      expect(await s.call('ExtractAuthorityRows', { data_request_id: requestId(), order_ids: ids, item: BUYER_INFO, ...period(FROM, FROM), cursor: '' })).toEqual({ rows: [], next_cursor: '' });
      const fromOnly = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), order_ids: ids, item: BUYER_INFO, ...period(FROM), cursor: '' });
      expect(fromOnly).toEqual({ rows: [atFrom, partial, noMethod, beforeTo, atTo].sort(byOrderId).map(paymentRow), next_cursor: '' });
      const all = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), order_ids: ids, item: BUYER_INFO, cursor: '' });
      expect(all).toEqual({ rows: [...targets].sort(byOrderId).map(paymentRow), next_cursor: '' });
      // 세 결제 수단이 모두 나오고 그 밖의 값은 없다
      const methods = (all.rows as { payment_meta: { method: string } }[]).map((r) => r.payment_meta.method);
      expect([...new Set(methods)].sort()).toEqual(METHODS);

      // 다른 주문만 물으면 그 결제가 나온다(위에서 빠진 것이 '없어서'가 아님을 보이는 양성 짝)
      expect(await s.call('ExtractAuthorityRows', { data_request_id: requestId(), order_ids: [otherOrder.orderId], item: BUYER_INFO, ...period(FROM, TO), cursor: '' })).toEqual({
        rows: [paymentRow(otherOrder)],
        next_cursor: '',
      });
    });

    test('C-T77 ④ payment 주문 ID 1,000개(상한)의 결제에서 셈 = 뽑기 행 수이고 한 쪽 1,000행·커서 빈 글, 겹침·빠짐이 없으며 기간을 주면 승인 시각 안 결제만 같은 수로 나온다', async () => {
      const statuses = ['APPROVED', 'PARTIAL_CANCELED', 'CANCELED', 'FAILED', 'ACCEPTED', 'UNKNOWN', 'AWAITING_DEPOSIT'] as const;
      const targets = Array.from({ length: 1_000 }, (_, i) =>
        payment({
          status: statuses[i % statuses.length]!,
          amount: 1_000 + i,
          // 승인 시각: 40개는 없음, 30개는 기간 앞, 나머지는 기간 안(같은 시각 묶음 포함)
          approvedAt: i % 25 === 0 ? null : i % 33 === 1 ? new Date(FROM - (i + 1) * 1_000) : new Date(FROM + Math.floor(i / 7) * 1_000),
          hasVirtualAccount: i % 3 === 0,
          hasCardRef: i % 3 === 1,
        }),
      );
      const others = Array.from({ length: 30 }, (_, i) => payment({ approvedAt: new Date(FROM + i * 1_000) }));
      const store = await makeStore([...others, ...targets]);
      const s = await serveAuthority(store);
      const ids = targets.map((p) => p.orderId);

      const base = { order_ids: ids, item: BUYER_INFO };
      expect(await s.call('CountAuthorityRows', { data_request_id: requestId(), ...base })).toEqual({ row_count: 1_000 });
      const got = await extractAll(s, { data_request_id: requestId(), ...base });
      expect(got.pages.map((p) => p.rows.length)).toEqual([1_000]);
      expect(got.pages[0]!.next_cursor).toBe('');
      const expected = [...targets].sort(byOrderId);
      expect(got.rows.map((r) => (r.payment_meta as { order_id: string }).order_id)).toEqual(expected.map((p) => p.orderId));
      expect(got.rows).toEqual(expected.map(paymentRow));

      const inWindow = expected.filter((p) => p.approvedAt !== null && p.approvedAt.getTime() >= FROM && p.approvedAt.getTime() < TO);
      expect(inWindow.length).toBeGreaterThan(900);
      expect(inWindow.length).toBeLessThan(1_000);
      const windowed = { ...base, ...period(FROM, TO) };
      expect(await s.call('CountAuthorityRows', { data_request_id: requestId(), ...windowed })).toEqual({ row_count: inWindow.length });
      const gotWindow = await extractAll(s, { data_request_id: requestId(), ...windowed });
      expect(gotWindow.pages.map((p) => p.next_cursor)).toEqual(['']);
      expect(gotWindow.rows).toEqual(inWindow.map(paymentRow));
    });
  });
}
