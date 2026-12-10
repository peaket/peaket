// identity-svc 수사기관 자료 원천 AuthorityDataService의 짝 시험 묶음(C-T77 ②·④, docs/features/control-tower.md §9 '자료 추출·제출 승인',
// ADR-0430 결정 2~5, 계약 docs/api/proto/peaket/identity/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-src-a.md §3·§4.1·§6.2).
// 같은 묶음을 메모리 저장소(test/authority-data-grpc.test.ts)와 DB 저장소(test-int/authority-data.int.test.ts)에 돌려 둘이 같은 답을 내는지 본다.
// 파일 이름에 .test가 없어 혼자 돌지 않는다.
//
// 약속:
// - 저장소 포트의 메서드 이름은 계획 §5 공개 표면에 없다. 그래서 저장소를 공개 유스케이스(AuthorityDataReads)와 처리기(authorityDataHandlers)에 끼워
//   실제 gRPC 포트로 부른다(계약 직렬화·oneof까지 함께 본다). 유스케이스·SQL은 가짜로 바꾸지 않는다.
// - 기대 값은 정본·계획 규칙(S-4 ⓒ 상태 무관 한 줄, 기간을 보지 않음, 병합 묶음 D-10 ③, S-5 중복은 하나·UUID 아님은 못 찾음)에서 시험이 따로 적는다.
// - 씨앗 값(계정 ID·전화·이메일)은 실행마다 겹치지 않게 만든다(같은 DB를 시험 여럿이 나눠 쓴다).
import * as grpc from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { startGrpcServer } from '../src/grpc-server.js';
import { type AuthorityDataLog, AuthorityDataReads, authorityDataHandlers, identityAuthorityPackage, type MemoryAuthorityAccounts } from '../src/modules/authority-data/index.js';

export type AuthorityStore = ConstructorParameters<typeof AuthorityDataReads>[0];
export type IdentitySeed = ConstructorParameters<typeof MemoryAuthorityAccounts>[0];
export type SeedAccount = IdentitySeed['accounts'][number];
export type MakeStore = (seed: IdentitySeed) => Promise<AuthorityStore>;
export type Message = Record<string, unknown>;
export type Method = 'ResolveAuthoritySubjects' | 'CountAuthorityRows' | 'ExtractAuthorityRows';

/** 계약의 호출자 머리 값·내부 토큰 머리 값(proto 머리 주석, docs/api/proto/README.md §2) */
export const CALLER_HEADER = 'x-peaket-internal-grpc-caller';
export const TOKEN_HEADER = 'x-peaket-internal-grpc-token';
export const SUBSCRIBER_INFO = 'AUTHORITY_DATA_ITEM_SUBSCRIBER_INFO';
export const KIND = {
  ACCOUNT_ID: 'AUTHORITY_SUBJECT_KIND_ACCOUNT_ID',
  ORDER_NUMBER: 'AUTHORITY_SUBJECT_KIND_ORDER_NUMBER',
  PHONE: 'AUTHORITY_SUBJECT_KIND_PHONE',
  EMAIL: 'AUTHORITY_SUBJECT_KIND_EMAIL',
} as const;
/** SubscriberInfoRow의 칸(계약) */
export const SUBSCRIBER_FIELDS = ['account_id', 'email', 'joined_at', 'phone', 'saved_booker_name'];

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** 시험 기준 시각(한국 시각 2026-12-05 12:00) */
export const BASE_MS = Date.parse('2026-12-05T03:00:00.000Z');

export const ts = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });

let serial = 0;
/** 실행 안에서 겹치지 않는 휴대전화 숫자(끝자리는 늘 0이라 끝자리만 1로 바꾼 번호는 다른 씨앗과 겹치지 않는다) */
export function uniquePhoneDigits(): string {
  serial += 1;
  return `010${String(30_000_000 + serial * 10).padStart(8, '0')}`;
}
export const dashed = (digits: string) => `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
export const requestId = () => `dr-ct77-${randomUUID()}`;

export function account(o: Partial<SeedAccount> = {}): SeedAccount {
  return {
    id: randomUUID(),
    email: null,
    phone: null,
    savedBookerName: null,
    createdAt: new Date(BASE_MS),
    status: 'ACTIVE',
    mergedIntoAccountId: null,
    ...o,
  };
}

export function subscriberRow(a: SeedAccount): Message {
  return {
    subscriber_info: {
      account_id: a.id,
      phone: a.phone ?? '',
      email: a.email ?? '',
      joined_at: ts(a.createdAt.getTime()),
      saved_booker_name: a.savedBookerName ?? '',
    },
    row: 'subscriber_info',
  };
}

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
  const pkg = identityAuthorityPackage();
  const handlers = authorityDataHandlers(
    { reads: new AuthorityDataReads(store) },
    { log: o.log ?? recordingLog().log, ...(o.token !== undefined ? { internalToken: o.token } : {}) },
  );
  const server = await startGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: pkg.AuthorityDataService.service, handlers }] });
  closers.push(() => server.close());
  return connectAuthority(`127.0.0.1:${server.port}`);
}

/** 이미 떠 있는 포트(시작 파일 조립 시험)의 AuthorityDataService를 계약 설명자로 부른다. 닫기는 closeAllServed가 한다 */
export function connectAuthority(address: string): Served {
  const pkg = identityAuthorityPackage();
  const client = new pkg.AuthorityDataService(address, grpc.credentials.createInsecure());
  closers.unshift(async () => client.close());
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

const sortedIds = (ids: string[]) => [...ids].sort();

/** 잇기 응답을 subject_index 차례로 펴서 견준다(못 찾은 대상자도 빈 목록으로 자리가 있다, proto ResolvedAuthoritySubject) */
export function resolvedByIndex(res: Message): { subject_index: number; account_ids: string[] }[] {
  const subjects = res.subjects as { subject_index: number; account_ids: string[] }[];
  return [...subjects].sort((x, y) => x.subject_index - y.subject_index);
}

export function describeAuthorityStoreContract(name: string, makeStore: MakeStore): void {
  describe(`C-T77 identity 짝 시험(${name})`, () => {
    afterEach(closeAllServed);

    test('C-T77 ② identity 통신이용자정보는 요청 계정 가운데 행이 있는 계정마다 한 줄(상태 무관, 중복·대문자는 하나)이고 다른 계정·병합 대표는 나오지 않으며 기간을 줘도 같다', async () => {
      const a = account({ phone: dashed(uniquePhoneDigits()), email: `ct77-a-${randomUUID()}@example.com`, savedBookerName: '김가나', createdAt: new Date(BASE_MS - 30 * DAY) });
      const primary = account({ phone: dashed(uniquePhoneDigits()), email: `ct77-p-${randomUUID()}@example.com`, savedBookerName: '대표', createdAt: new Date(BASE_MS - 20 * DAY) });
      const merged = account({ status: 'MERGED', mergedIntoAccountId: primary.id, phone: uniquePhoneDigits(), email: `ct77-m-${randomUUID()}@example.com`, createdAt: new Date(BASE_MS - 10 * DAY + 123) });
      const deleted = account({ status: 'DELETED', createdAt: new Date(BASE_MS - 5 * DAY) });
      const pending = account({ status: 'WITHDRAWAL_PENDING', phone: uniquePhoneDigits(), savedBookerName: '탈퇴대기', createdAt: new Date(BASE_MS - DAY) });
      const other = account({ phone: dashed(uniquePhoneDigits()), email: `ct77-o-${randomUUID()}@example.com`, savedBookerName: '다른사람' });
      const store = await makeStore({ accounts: [a, primary, merged, deleted, pending, other], merges: [{ primaryAccountId: primary.id, mergedAccountId: merged.id }] });
      const s = await serveAuthority(store);

      const missing = randomUUID();
      const ids = [a.id.toUpperCase(), merged.id, deleted.id, pending.id, a.id, missing];
      const expected = [a, merged, deleted, pending].sort((x, y) => (x.id < y.id ? -1 : 1)).map(subscriberRow);

      expect(await s.call('CountAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: SUBSCRIBER_INFO })).toEqual({ row_count: 4 });
      const page = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: SUBSCRIBER_INFO, cursor: '' });
      expect(page).toEqual({ rows: expected, next_cursor: '' });

      // 통신이용자정보는 기간을 보지 않는다(control-tower §9 ⓑ): 어느 계정의 가입 시각도 들지 않는 기간을 줘도 같은 줄이다
      const period = { period_from: ts(BASE_MS + 100 * DAY), period_to: ts(BASE_MS + 101 * DAY) };
      expect(await s.call('CountAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: SUBSCRIBER_INFO, ...period })).toEqual({ row_count: 4 });
      expect(await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: SUBSCRIBER_INFO, cursor: '', ...period })).toEqual({ rows: expected, next_cursor: '' });

      // 다른 계정만 물으면 그 계정 한 줄이다(위에서 빠진 것이 '없어서'가 아님을 보이는 양성 짝)
      expect(await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [other.id], item: SUBSCRIBER_INFO, cursor: '' })).toEqual({ rows: [subscriberRow(other)], next_cursor: '' });
    });

    test('C-T77 ④ identity 계정 ID 500개를 물으면 셈 = 뽑은 행 수이고 한 쪽(1,000행 이하)에 id 차례로 겹침·빠짐 없이 나오며 마지막 커서는 빈 글이다', async () => {
      const targets = Array.from({ length: 500 }, (_, i) => account({ phone: i % 2 === 0 ? uniquePhoneDigits() : null, createdAt: new Date(BASE_MS + i * 1000) }));
      const others = Array.from({ length: 5 }, () => account({ phone: uniquePhoneDigits() }));
      const store = await makeStore({ accounts: [...others, ...targets], merges: [] });
      const s = await serveAuthority(store);
      const ids = targets.map((t) => t.id);

      expect(await s.call('CountAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: SUBSCRIBER_INFO })).toEqual({ row_count: 500 });
      const page = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids, item: SUBSCRIBER_INFO, cursor: '' });
      const rows = page.rows as { subscriber_info: { account_id: string } }[];
      expect(page.next_cursor).toBe('');
      expect(rows.length).toBe(500);
      const got = rows.map((r) => r.subscriber_info.account_id);
      expect(got).toEqual(sortedIds(ids));
      expect(new Set(got).size).toBe(500);
    });

    test('C-T77 ② identity 잇기: 전화(형식만 다름)·이메일(대소문자·공백만 다름)은 상태와 상관없이 그 계정으로 잇고, 한 자리 다른 번호·다른 이메일·숫자 없는 전화는 못 찾는다', async () => {
      const digits = uniquePhoneDigits();
      const nearMiss = `${digits.slice(0, -1)}1`;
      const local = `ct77.Fan+${randomUUID().slice(0, 8)}`;
      const byPhone = account({ status: 'WITHDRAWAL_PENDING', phone: dashed(digits), email: `${local.toLowerCase()}@example.com` });
      const neighbor = account({ phone: nearMiss, email: `${local.toLowerCase()}@example.co` });
      const noPhone = account({ phone: null, email: null });
      const store = await makeStore({ accounts: [byPhone, neighbor, noPhone], merges: [] });
      const s = await serveAuthority(store);

      const res = await s.call('ResolveAuthoritySubjects', {
        data_request_id: requestId(),
        subjects: [
          { kind: KIND.PHONE, value: digits },
          { kind: KIND.PHONE, value: `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7)}` },
          { kind: KIND.EMAIL, value: `  ${local.toUpperCase()}@EXAMPLE.com ` },
          { kind: KIND.PHONE, value: `${digits.slice(0, -1)}2` },
          { kind: KIND.EMAIL, value: `${local}@example.org` },
          { kind: KIND.PHONE, value: '---' },
          { kind: KIND.PHONE, value: nearMiss },
        ],
      });
      expect(resolvedByIndex(res)).toEqual([
        { subject_index: 0, account_ids: [byPhone.id] },
        { subject_index: 1, account_ids: [byPhone.id] },
        { subject_index: 2, account_ids: [byPhone.id] },
        { subject_index: 3, account_ids: [] },
        { subject_index: 4, account_ids: [] },
        { subject_index: 5, account_ids: [] },
        { subject_index: 6, account_ids: [neighbor.id] },
      ]);
    });

    test('C-T77 ② identity 잇기: 흡수 계정을 찾으면 대표·같은 대표의 다른 흡수 계정이, 대표를 찾으면 흡수 계정들이 함께 오고 ACCOUNT_ID는 계정 행이 없어도 그 값이 온다', async () => {
      const primary = account({ phone: uniquePhoneDigits() });
      const m1 = account({ status: 'MERGED', mergedIntoAccountId: primary.id, phone: dashed(uniquePhoneDigits()) });
      const m2 = account({ status: 'MERGED', mergedIntoAccountId: primary.id, email: `ct77-m2-${randomUUID()}@example.com` });
      const stranger = account({ phone: uniquePhoneDigits() });
      const store = await makeStore({
        accounts: [primary, m1, m2, stranger],
        merges: [
          { primaryAccountId: primary.id, mergedAccountId: m1.id },
          { primaryAccountId: primary.id, mergedAccountId: m2.id },
        ],
      });
      const s = await serveAuthority(store);
      const family = sortedIds([primary.id, m1.id, m2.id]);
      const ghost = randomUUID();

      const res = await s.call('ResolveAuthoritySubjects', {
        data_request_id: requestId(),
        subjects: [
          { kind: KIND.ACCOUNT_ID, value: m1.id },
          { kind: KIND.ACCOUNT_ID, value: primary.id },
          { kind: KIND.EMAIL, value: m2.email! },
          { kind: KIND.PHONE, value: m1.phone!.replaceAll('-', '') },
          { kind: KIND.ACCOUNT_ID, value: ghost },
          { kind: KIND.ACCOUNT_ID, value: stranger.id },
          { kind: KIND.ACCOUNT_ID, value: 'not-a-uuid' },
        ],
      });
      expect(resolvedByIndex(res)).toEqual([
        { subject_index: 0, account_ids: family },
        { subject_index: 1, account_ids: family },
        { subject_index: 2, account_ids: family },
        { subject_index: 3, account_ids: family },
        { subject_index: 4, account_ids: [ghost] },
        { subject_index: 5, account_ids: [stranger.id] },
        { subject_index: 6, account_ids: [] },
      ]);
    });
  });
}
