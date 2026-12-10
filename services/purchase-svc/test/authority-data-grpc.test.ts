// purchase-svc 수사기관 자료 원천 AuthorityDataService 처리기 단위 시험(C-T77 ①~④, docs/features/control-tower.md §9·§14 C-T77,
// ADR-0430 결정 4·5, 계약 docs/api/proto/peaket/purchase/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-src-a.md §3·§6.1, 감독 결정 S-2·S-5).
// 메모리 저장소로 처리기를 실제 gRPC 포트에 올려 부른다. 짝 시험 묶음(②·④·잇기)은 같은 묶음을 DB 저장소로 test-int에서 돈다.
//
// 약속:
// - '저장소를 부르지 않는다'는 메모리 저장소를 감싸 메서드 호출을 적는 감시(watchStore)로 본다. 유스케이스·처리기는 진짜다.
// - 로그는 받아 적는 로그 포트로 본다. 오류 객체도 펼쳐서(dumpLogs) 숨은 값까지 찾는다.
// - 기대 코드·상한은 정본(C-T77, proto 머리 주석)과 계획 [가정](S-5: 요청 ID 1~64자, 계정 ID 500, 대상자 100)에서 적는다.
// - 시작 파일(start.ts) 조립(W17)은 Valkey·좌석맵·키가 필요한 무거운 시작이라 이 묶음에서 보지 않고 -stage에 넘긴다(계획 §6.3·§10 1).
// real-time: 계약 직렬화(oneof·enum 번호)와 호출자 머리 값을 그대로 보려고 루프백 gRPC 포트(빈 포트 0)를 연다(core-svc account-merge-check-grpc.test.ts와 같은 꼴) F-03-8-src-a
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { MemoryAuthorityOrders } from '../src/modules/authority-data/index.js';
import {
  BASE_MS,
  BOOKING_FIELDS,
  BOOKINGS,
  BUYER_FIELDS,
  BUYER_INFO,
  closeAllServed,
  DAY,
  describeAuthorityStoreContract,
  dumpLogs,
  failureOf,
  KIND,
  type Message,
  meta,
  type Method,
  order,
  recordingLog,
  requestId,
  serveAuthority,
  ts,
  uniqueBookingNo,
  watchStore,
} from './authority-store-contract.js';

const TOKEN = 'ct77-internal-grpc-token';

describeAuthorityStoreContract('메모리 저장소', async (seed) => new MemoryAuthorityOrders(seed));

afterEach(closeAllServed);

/** 세 메서드의 바른 요청(대상 계정·예매번호 하나) */
function validRequests(accountId: string, bookingNo: string): [Method, Message][] {
  return [
    ['ResolveAuthoritySubjects', { data_request_id: requestId(), subjects: [{ kind: KIND.ORDER_NUMBER, value: bookingNo }] }],
    ['CountAuthorityRows', { data_request_id: requestId(), account_ids: [accountId], item: BOOKINGS }],
    ['ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [accountId], item: BUYER_INFO, cursor: '' }],
  ];
}

describe('C-T77 purchase AuthorityDataService 처리기', () => {
  test('C-T77 ① purchase 토큰을 준 조립: ops-svc+맞는 토큰만 세 메서드가 답하고, 호출자 없음·core-svc·맞는 토큰+다른 호출자·틀린 토큰·토큰 없음은 PERMISSION_DENIED이며 저장소를 부르지 않는다', async () => {
    const A = randomUUID();
    const o = order({ accountId: A, bookingNo: uniqueBookingNo() });
    const ok = await serveAuthority(new MemoryAuthorityOrders([o]), { token: TOKEN });
    const [resolveReq, countReq, extractReq] = validRequests(A, o.bookingNo!);
    const opsMd = () => meta({ caller: 'ops-svc', token: TOKEN });
    expect((await ok.call(resolveReq[0], resolveReq[1], opsMd())).subjects).toEqual([{ subject_index: 0, account_ids: [A] }]);
    expect(await ok.call(countReq[0], countReq[1], opsMd())).toEqual({ row_count: 1 });
    expect(((await ok.call(extractReq[0], extractReq[1], opsMd())).rows as unknown[]).length).toBe(1);

    const watched = watchStore(new MemoryAuthorityOrders([o]));
    const s = await serveAuthority(watched.store, { token: TOKEN });
    const denied = [
      ['호출자 없음+토큰', meta({ token: TOKEN })],
      ['core-svc+토큰', meta({ caller: 'core-svc', token: TOKEN })],
      ['빈 호출자+토큰', meta({ caller: '', token: TOKEN })],
      ['ops-svc+틀린 토큰', meta({ caller: 'ops-svc', token: `${TOKEN}-x` })],
      ['ops-svc+토큰 없음', meta({ caller: 'ops-svc' })],
      ['머리 값 모두 없음', meta({})],
    ] as const;
    const details = new Set<string>();
    for (const [method, req] of validRequests(A, o.bookingNo!)) {
      for (const [label, md] of denied) {
        const f = await failureOf(s.call(method, req, md));
        expect({ method, label, code: f.code }).toEqual({ method, label, code: 'PERMISSION_DENIED' });
        details.add(f.details);
      }
    }
    expect(watched.calls).toEqual([]);
    // 어느 쪽이 틀렸는지 알리지 않는다(계획 §3.2: 오류 글은 하나)
    expect(details.size).toBe(1);
  });

  test('C-T77 ① purchase 토큰을 주지 않은 조립(local·ci)에서도 호출자 없음·core-svc는 PERMISSION_DENIED이고 저장소를 부르지 않으며 ops-svc는 답한다', async () => {
    const A = randomUUID();
    const o = order({ accountId: A, bookingNo: uniqueBookingNo() });
    const watched = watchStore(new MemoryAuthorityOrders([o]));
    const s = await serveAuthority(watched.store);
    for (const [method, req] of validRequests(A, o.bookingNo!)) {
      for (const [label, md] of [
        ['호출자 없음', meta({})],
        ['core-svc', meta({ caller: 'core-svc' })],
        ['payment-svc', meta({ caller: 'payment-svc' })],
      ] as const) {
        expect({ method, label, code: (await failureOf(s.call(method, req, md))).code }).toEqual({ method, label, code: 'PERMISSION_DENIED' });
      }
    }
    expect(watched.calls).toEqual([]);

    const [, countReq] = validRequests(A, o.bookingNo!);
    expect(await s.call(countReq[0], countReq[1], meta({ caller: 'ops-svc' }))).toEqual({ row_count: 1 });
    expect(watched.calls.length).toBeGreaterThan(0);
  });

  test('C-T77 ③ purchase 맡지 않는 항목·대상자 종류, 시작 > 끝, 빈·상한 넘은 목록, UUID 아닌 계정 ID, 빈·65자 요청 ID, 풀 수 없는 커서는 INVALID_ARGUMENT이고 저장소를 부르지 않는다', async () => {
    const A = randomUUID();
    const o = order({ accountId: A, bookingNo: uniqueBookingNo() });
    const watched = watchStore(new MemoryAuthorityOrders([o]));
    const s = await serveAuthority(watched.store);
    const count = (x: Message): [Method, Message] => ['CountAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: BOOKINGS, ...x }];
    const extract = (x: Message): [Method, Message] => ['ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: BUYER_INFO, cursor: '', ...x }];
    const resolve = (x: Message): [Method, Message] => ['ResolveAuthoritySubjects', { data_request_id: requestId(), subjects: [{ kind: KIND.ORDER_NUMBER, value: o.bookingNo }], ...x }];
    const ids501 = Array.from({ length: 501 }, () => randomUUID());
    const subjects101 = Array.from({ length: 101 }, () => ({ kind: KIND.ORDER_NUMBER, value: uniqueBookingNo() }));
    const badCursor = Buffer.from(JSON.stringify({ x: 1 })).toString('base64url');
    const reversed = { period_from: ts(BASE_MS + DAY), period_to: ts(BASE_MS) };

    const cases: [string, [Method, Message]][] = [
      ['셈 항목 SUBSCRIBER_INFO(5, 이 파일에 없는 번호)', count({ item: 5 })],
      ['셈 항목 POSTS(4)', count({ item: 4 })],
      ['셈 항목 UNSPECIFIED', count({ item: 'AUTHORITY_DATA_ITEM_UNSPECIFIED' })],
      ['뽑기 항목 SUBSCRIBER_INFO(5)', extract({ item: 5 })],
      ['뽑기 항목 POSTS(4)', extract({ item: 4 })],
      ['뽑기 항목 UNSPECIFIED', extract({ item: 'AUTHORITY_DATA_ITEM_UNSPECIFIED' })],
      ['셈 시작 > 끝', count(reversed)],
      ['뽑기 시작 > 끝', extract(reversed)],
      ['셈 빈 account_ids', count({ account_ids: [] })],
      ['뽑기 빈 account_ids', extract({ account_ids: [] })],
      ['셈 UUID 아닌 계정 ID', count({ account_ids: [A, 'not-a-uuid'] })],
      ['뽑기 UUID 아닌 계정 ID', extract({ account_ids: ['12345'] })],
      ['셈 계정 ID 501개', count({ account_ids: ids501 })],
      ['뽑기 계정 ID 501개', extract({ account_ids: ids501 })],
      ['셈 빈 요청 ID', count({ data_request_id: '' })],
      ['셈 공백뿐인 요청 ID', count({ data_request_id: '   ' })],
      ['뽑기 65자 요청 ID', extract({ data_request_id: 'r'.repeat(65) })],
      ['뽑기 풀 수 없는 커서', extract({ cursor: 'not a cursor!' })],
      ['뽑기 모양이 틀린 커서', extract({ cursor: badCursor })],
      ['잇기 PHONE(identity 몫)', resolve({ subjects: [{ kind: KIND.PHONE, value: '01012345678' }] })],
      ['잇기 ACCOUNT_ID(identity 몫)', resolve({ subjects: [{ kind: KIND.ACCOUNT_ID, value: A }] })],
      ['잇기 UNSPECIFIED', resolve({ subjects: [{ kind: 'AUTHORITY_SUBJECT_KIND_UNSPECIFIED', value: o.bookingNo }] })],
      ['잇기 ORDER_NUMBER 사이에 EMAIL 하나', resolve({ subjects: [{ kind: KIND.ORDER_NUMBER, value: o.bookingNo }, { kind: KIND.EMAIL, value: 'a@example.com' }] })],
      ['잇기 빈 대상자', resolve({ subjects: [] })],
      ['잇기 대상자 101개', resolve({ subjects: subjects101 })],
      ['잇기 빈 요청 ID', resolve({ data_request_id: '' })],
      ['잇기 65자 요청 ID', resolve({ data_request_id: 'r'.repeat(65) })],
    ];
    for (const [label, [method, req]] of cases) {
      expect({ label, code: (await failureOf(s.call(method, req))).code }).toEqual({ label, code: 'INVALID_ARGUMENT' });
    }
    expect(watched.calls).toEqual([]);

    // 경계 양성 짝: 계정 ID 500개·대상자 100개·64자 요청 ID는 답한다
    const ids500 = [A, ...Array.from({ length: 499 }, () => randomUUID())];
    expect(await s.call('CountAuthorityRows', { data_request_id: 'r'.repeat(64), account_ids: ids500, item: BOOKINGS })).toEqual({ row_count: 1 });
    expect(((await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids500, item: BUYER_INFO, cursor: '' })).rows as unknown[]).length).toBe(1);
    const subjects100 = [{ kind: KIND.ORDER_NUMBER, value: o.bookingNo }, ...subjects101.slice(0, 99)];
    const resolved = await s.call('ResolveAuthoritySubjects', { data_request_id: 'r'.repeat(64), subjects: subjects100 });
    expect((resolved.subjects as unknown[]).length).toBe(100);
  });

  test('C-T77 ④ purchase 금지 칸: 다른 계정 주문의 예매자 이름·전화(카나리아)는 응답 어디에도 없고 행의 칸 이름은 계약 칸과 같다', async () => {
    const A = randomUUID();
    const canary = { buyerName: 'CANARY-다른계정예매자', buyerPhone: '010-0000-CANARY' };
    const mine = order({ accountId: A, bookingNo: uniqueBookingNo(), buyerName: '대상예매자', buyerPhone: '010-4444-5555', createdAt: new Date(BASE_MS) });
    const other = order({ accountId: randomUUID(), bookingNo: uniqueBookingNo(), createdAt: new Date(BASE_MS), ...canary });
    const s = await serveAuthority(new MemoryAuthorityOrders([mine, other]));

    for (const [item, field, fields] of [
      [BOOKINGS, 'booking', BOOKING_FIELDS],
      [BUYER_INFO, 'buyer', BUYER_FIELDS],
    ] as const) {
      const page = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item, cursor: '' });
      const rows = page.rows as Record<string, unknown>[];
      expect(rows.length).toBe(1);
      expect(Object.keys(rows[0]!).sort()).toEqual([field, 'row'].sort());
      expect(Object.keys(rows[0]![field] as object).sort()).toEqual(fields);
      const body = JSON.stringify(page);
      expect(body).toContain(mine.id);
      for (const v of [...Object.values(canary), other.id, other.bookingNo!, other.accountId]) expect(body).not.toContain(v);
    }
  });

  test('C-T77 ④ purchase 로그: 성공이면 요청 ID와 건수만 남고 예매번호·계정 ID·예매자 이름·전화는 어느 줄에도 없으며, 저장소가 예매자 전화가 든 오류로 던지면 INTERNAL이고 오류 줄에도 그 글이 없다', async () => {
    const A = randomUUID();
    const o = order({ accountId: A, bookingNo: uniqueBookingNo(), buyerName: '로그예매자', buyerPhone: '010-8888-9999' });
    const { log, entries } = recordingLog();
    const s = await serveAuthority(new MemoryAuthorityOrders([o]), { log });

    const r1 = requestId();
    const r2 = requestId();
    const r3 = requestId();
    expect((await s.call('ResolveAuthoritySubjects', { data_request_id: r1, subjects: [{ kind: KIND.ORDER_NUMBER, value: o.bookingNo }] })).subjects).toHaveLength(1);
    expect(await s.call('CountAuthorityRows', { data_request_id: r2, account_ids: [A], item: BUYER_INFO })).toEqual({ row_count: 1 });
    expect((await s.call('ExtractAuthorityRows', { data_request_id: r3, account_ids: [A], item: BUYER_INFO, cursor: '' })).rows).toHaveLength(1);

    expect(entries).toContainEqual(expect.objectContaining({ level: 'info', obj: expect.objectContaining({ dataRequestId: r1, subjectCount: 1 }) }));
    expect(entries).toContainEqual(expect.objectContaining({ level: 'info', obj: expect.objectContaining({ dataRequestId: r2, rowCount: 1 }) }));
    expect(entries).toContainEqual(expect.objectContaining({ level: 'info', obj: expect.objectContaining({ dataRequestId: r3, rowCount: 1 }) }));
    const okText = dumpLogs(entries);
    for (const v of [o.bookingNo!, A, o.id, '로그예매자', '010-8888-9999']) expect(okText).not.toContain(v);

    // 저장소 오류: 빈 목록·0이 아니라 INTERNAL이고 오류 줄에 값이 없다
    const boom = Object.assign(new Error(`connection reset while reading buyer_phone 010-8888-9999 booking ${o.bookingNo}`), { code: 'ECONNRESET', detail: `buyer_phone=010-8888-9999` });
    const failing = recordingLog();
    const broken = await serveAuthority(watchStore(new MemoryAuthorityOrders([o]), boom).store, { log: failing.log });
    const e1 = requestId();
    const e2 = requestId();
    const e3 = requestId();
    expect((await failureOf(broken.call('ResolveAuthoritySubjects', { data_request_id: e1, subjects: [{ kind: KIND.ORDER_NUMBER, value: o.bookingNo }] }))).code).toBe('INTERNAL');
    expect((await failureOf(broken.call('CountAuthorityRows', { data_request_id: e2, account_ids: [A], item: BOOKINGS }))).code).toBe('INTERNAL');
    expect((await failureOf(broken.call('ExtractAuthorityRows', { data_request_id: e3, account_ids: [A], item: BUYER_INFO, cursor: '' }))).code).toBe('INTERNAL');
    for (const id of [e1, e2, e3]) {
      expect(failing.entries).toContainEqual(expect.objectContaining({ level: 'error', obj: expect.objectContaining({ dataRequestId: id }) }));
    }
    const errText = dumpLogs(failing.entries);
    for (const v of ['010-8888-9999', o.bookingNo!, A, 'connection reset while reading']) expect(errText).not.toContain(v);
  });
});
