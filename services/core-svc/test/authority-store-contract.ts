// core-svc 수사기관 자료 원천 AuthorityDataService의 짝 시험 묶음(C-T77 ②·④, docs/features/control-tower.md §9 '자료 추출·제출 승인',
// ADR-0430 결정 2~5, 계약 docs/api/proto/peaket/core/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-src-b.md §3·§4.2·§5, 감독 결정 T-2,
// 공통 규칙 docs/review/plans/F-03-8-src-a.md §3).
// 같은 묶음을 메모리 저장소(test/authority-data-grpc.test.ts)와 DB 저장소(test-int/authority-data.int.test.ts)에 돌려 둘이 같은 답을 내는지 본다.
// 파일 이름에 .test가 없어 혼자 돌지 않는다.
//
// 약속:
// - 저장소 포트의 메서드 이름은 계획 공개 표면에 없다. 그래서 저장소를 공개 유스케이스(AuthorityDataReads)와 처리기(authorityDataHandlers)에 끼워
//   실제 gRPC 포트로 부른다(계약 직렬화·oneof까지 함께 본다). 유스케이스·SQL은 가짜로 바꾸지 않는다(F-03-8-src-a의 같은 파일과 같은 꼴).
// - 기대 값은 정본·계획 규칙(기간 [from, to)는 작성 시각, 상태와 상관없이 그 계정의 후기 전부(T-2, 지운 후기도 계정 ID가 남아 있으면 남은 본문 그대로),
//   한쪽 기간, 키셋 (작성 시각, 후기 ID))에서 시험이 따로 적는다.
// - 씨앗 값(계정·후기·공연 ID)은 실행마다 겹치지 않게 만든다(같은 DB를 시험 여럿이 나눠 쓴다. 후기는 공연·계정마다 하나라 공연 ID를 늘 새로 만든다).
import * as grpc from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { startGrpcServer } from '../src/grpc-server.js';
import { type AuthorityDataLog, AuthorityDataReads, authorityDataHandlers, coreAuthorityPackage, type MemoryAuthorityPosts } from '../src/modules/authority-data/index.js';

export type AuthorityStore = ConstructorParameters<typeof AuthorityDataReads>[0];
export type CoreSeed = ConstructorParameters<typeof MemoryAuthorityPosts>[0];
export type SeedPost = CoreSeed[number];
export type MakeStore = (seed: CoreSeed) => Promise<AuthorityStore>;
export type Message = Record<string, unknown>;
export type Method = 'CountAuthorityRows' | 'ExtractAuthorityRows';

/** 계약의 호출자 머리 값·내부 토큰 머리 값(proto 머리 주석, docs/api/proto/README.md §2) */
export const CALLER_HEADER = 'x-peaket-internal-grpc-caller';
export const TOKEN_HEADER = 'x-peaket-internal-grpc-token';
export const POSTS = 'AUTHORITY_DATA_ITEM_POSTS';
/** PostRow의 칸(계약) */
export const POST_FIELDS = ['account_id', 'body', 'created_at', 'event_id', 'review_id', 'status'];

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** 시험 기준 시각(한국 시각 2026-12-05 12:00) */
export const BASE_MS = Date.parse('2026-12-05T03:00:00.000Z');

export const ts = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });
export const requestId = () => `dr-ct77-${randomUUID()}`;

export function post(o: Partial<SeedPost> & Pick<SeedPost, 'accountId'>): SeedPost {
  return {
    id: randomUUID(),
    eventId: randomUUID(),
    body: '배우들의 호흡이 좋았고 2막 합창이 특히 기억에 남는다.',
    status: 'VISIBLE',
    createdAt: new Date(BASE_MS),
    ...o,
  };
}

export function postRow(p: SeedPost): Message {
  return {
    post: {
      account_id: p.accountId,
      review_id: p.id,
      event_id: p.eventId,
      body: p.body,
      status: p.status,
      created_at: ts(p.createdAt.getTime()),
    },
    row: 'post',
  };
}

/** 키셋 차례(작성 시각, 후기 ID) */
export const byKey = (x: SeedPost, y: SeedPost) => x.createdAt.getTime() - y.createdAt.getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);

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
  const pkg = coreAuthorityPackage();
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
  describe(`C-T77 core 짝 시험(${name})`, () => {
    afterEach(closeAllServed);

    test('C-T77 ② core 게시물은 대상 계정이 쓴 후기 가운데 작성 시각이 기간 [from, to) 안인 것만(시작과 같은 시각은 들고 끝과 같은 시각은 빠짐) 상태와 상관없이 내고, 다른 계정·기간 밖은 0건이다', async () => {
      const A = randomUUID();
      const B = randomUUID();
      const C = randomUUID();
      const before = post({ accountId: A, createdAt: new Date(FROM - 1) });
      const atFrom = post({ accountId: A, createdAt: new Date(FROM), body: '첫 공연 관람 후기: 음향이 좋았다.' });
      const hidden = post({ accountId: B, createdAt: new Date(FROM + HOUR), status: 'HIDDEN', body: '숨김 처리된 후기 본문.' });
      // 지운 후기도 계정 ID가 남아 있으면 남은 본문 그대로 낸다(T-2, 정비가 비웠으면 빈 글)
      const deleted = post({ accountId: A, createdAt: new Date(FROM + 3 * HOUR + 7), status: 'DELETED', body: '' });
      const beforeTo = post({ accountId: B, createdAt: new Date(TO - 1), body: '마지막 날 관람.' });
      const atTo = post({ accountId: A, createdAt: new Date(TO) });
      const otherAccount = post({ accountId: C, createdAt: new Date(FROM + 2 * HOUR), body: '다른 계정의 후기.' });
      const store = await makeStore([atTo, otherAccount, beforeTo, before, deleted, hidden, atFrom]);
      const s = await serveAuthority(store);
      const ids = [A, B.toUpperCase(), A];

      const inRange = [atFrom, hidden, deleted, beforeTo];
      const req = { data_request_id: requestId(), account_ids: ids, item: POSTS, ...period(FROM, TO) };
      expect(await s.call('CountAuthorityRows', req)).toEqual({ row_count: 4 });
      expect(await s.call('ExtractAuthorityRows', { ...req, cursor: '' })).toEqual({ rows: inRange.map(postRow), next_cursor: '' });

      // 한쪽 기간·기간 없음·시작 = 끝(0행, 오류 아님)
      const countWith = async (p: Message) => (await s.call('CountAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: POSTS, ...p })).row_count;
      expect(await countWith(period(FROM))).toBe(5);
      expect(await countWith(period(undefined, TO))).toBe(5);
      expect(await countWith({})).toBe(6);
      expect(await countWith(period(FROM, FROM))).toBe(0);
      expect(await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: POSTS, ...period(FROM, FROM), cursor: '' })).toEqual({ rows: [], next_cursor: '' });
      const all = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: POSTS, cursor: '' });
      expect(all).toEqual({ rows: [before, atFrom, hidden, deleted, beforeTo, atTo].map(postRow), next_cursor: '' });

      // 다른 계정만 물으면 그 후기가 나온다(위에서 빠진 것이 '없어서'가 아님을 보이는 양성 짝)
      expect(await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [C], item: POSTS, cursor: '' })).toEqual({ rows: [postRow(otherAccount)], next_cursor: '' });
    });

    test('C-T77 ④ core 대상 후기 2,001개(같은 시각이 쪽 경계에 걸침)에서 셈 = 끝까지 넘긴 뽑기 행 수이고 쪽은 1,000·1,000·1, 마지막 커서는 빈 글, 겹침·빠짐이 없다', async () => {
      const A = randomUUID();
      const B = randomUUID();
      const statuses = ['VISIBLE', 'HIDDEN', 'DELETED'] as const;
      // 일곱 후기마다 같은 작성 시각(쪽 경계 1,000·2,000째 행이 같은 시각 묶음 안에 든다)
      const targets = Array.from({ length: 2_001 }, (_, i) =>
        post({
          accountId: i % 2 === 0 ? A : B,
          createdAt: new Date(FROM + Math.floor(i / 7) * 1_000),
          status: statuses[i % statuses.length]!,
          body: `후기 ${i}`,
        }),
      );
      const outside = Array.from({ length: 20 }, (_, i) => post({ accountId: i % 2 === 0 ? A : B, createdAt: new Date(FROM - (i + 1) * 1_000) }));
      const others = Array.from({ length: 30 }, (_, i) => post({ accountId: randomUUID(), createdAt: new Date(FROM + i * 1_000) }));
      const store = await makeStore([...others, ...targets, ...outside]);
      const s = await serveAuthority(store);
      const base = { account_ids: [A, B], item: POSTS, ...period(FROM, TO) };

      expect(await s.call('CountAuthorityRows', { data_request_id: requestId(), ...base })).toEqual({ row_count: 2_001 });
      const got = await extractAll(s, { data_request_id: requestId(), ...base });
      expect(got.pages.map((p) => p.rows.length)).toEqual([1_000, 1_000, 1]);
      expect(got.pages.map((p) => p.next_cursor === '')).toEqual([false, false, true]);
      const expected = [...targets].sort(byKey);
      expect(got.rows.map((r) => (r.post as { review_id: string }).review_id)).toEqual(expected.map((p) => p.id));
      expect(got.rows).toEqual(expected.map(postRow));

      // 커서를 범위가 다른 요청(계정 A만)에 써도 범위 조건이 함께 걸려 A의 기간 안 후기만, 첫 쪽 뒤 차례로 나온다
      const firstCursor = got.pages[0]!.next_cursor;
      const lastOfFirst = expected[999]!;
      const onlyA = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: POSTS, ...period(FROM, TO), cursor: firstCursor });
      const expectedA = expected.filter((p) => p.accountId === A && byKey(p, lastOfFirst) > 0).slice(0, 1_000);
      expect((onlyA.rows as Message[]).map((r) => (r.post as { review_id: string }).review_id)).toEqual(expectedA.map((p) => p.id));
    });
  });
}
