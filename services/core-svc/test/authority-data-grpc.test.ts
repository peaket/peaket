// core-svc 수사기관 자료 원천 AuthorityDataService 처리기 단위 시험(C-T77 ①~④, docs/features/control-tower.md §9·§14 C-T77,
// ADR-0430 결정 4·5, 계약 docs/api/proto/peaket/core/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-src-b.md §3·§4.2·§5,
// 공통 규칙 docs/review/plans/F-03-8-src-a.md §3(감독 결정 S-2·S-5), 감독 결정 T-2·T-3).
// 메모리 저장소로 처리기를 실제 gRPC 포트에 올려 부른다. 짝 시험 묶음(②·④)은 같은 묶음을 DB 저장소로 test-int에서 돈다.
// 업무 gRPC 목록·토큰 가로채기 목록·시작 파일 조립은 test/core-grpc-services.test.ts가 본다.
//
// 약속:
// - '저장소를 부르지 않는다'는 메모리 저장소를 감싸 메서드 호출을 적는 감시(watchStore)로 본다. 유스케이스·처리기는 진짜다.
// - 로그는 받아 적는 로그 포트로 본다. 오류 객체도 펼쳐서(dumpLogs) 숨은 값까지 찾는다.
// - 기대 코드·상한은 정본(C-T77, proto 머리 주석)과 계획 [가정](요청 ID 1~64자, 계정 ID 500)에서 적는다.
// real-time: 계약 직렬화(oneof·enum 번호)와 호출자 머리 값을 그대로 보려고 루프백 gRPC 포트(빈 포트 0)를 연다(core-svc account-merge-check-grpc.test.ts와 같은 꼴) F-03-8-src-b
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { MemoryAuthorityPosts } from '../src/modules/authority-data/index.js';
import {
  BASE_MS,
  closeAllServed,
  DAY,
  describeAuthorityStoreContract,
  dumpLogs,
  failureOf,
  type Message,
  meta,
  type Method,
  POST_FIELDS,
  POSTS,
  post,
  recordingLog,
  requestId,
  serveAuthority,
  ts,
  watchStore,
} from './authority-store-contract.js';

const TOKEN = 'ct77-internal-token';

describeAuthorityStoreContract('메모리 저장소', async (seed) => new MemoryAuthorityPosts(seed));

afterEach(closeAllServed);

/** 두 메서드의 바른 요청(대상 계정 하나) */
function validRequests(accountId: string): [Method, Message][] {
  return [
    ['CountAuthorityRows', { data_request_id: requestId(), account_ids: [accountId], item: POSTS }],
    ['ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [accountId], item: POSTS, cursor: '' }],
  ];
}

describe('C-T77 core AuthorityDataService 처리기', () => {
  test('C-T77 ① core 토큰을 준 조립: ops-svc+맞는 토큰만 두 메서드가 답하고, 호출자 없음·identity-svc·빈 호출자·틀린 토큰·토큰 없음·머리 값 없음은 PERMISSION_DENIED이며 저장소를 부르지 않는다', async () => {
    const A = randomUUID();
    const p = post({ accountId: A });
    const ok = await serveAuthority(new MemoryAuthorityPosts([p]), { token: TOKEN });
    const [countReq, extractReq] = validRequests(A);
    const opsMd = () => meta({ caller: 'ops-svc', token: TOKEN });
    expect(await ok.call(countReq[0], countReq[1], opsMd())).toEqual({ row_count: 1 });
    expect(((await ok.call(extractReq[0], extractReq[1], opsMd())).rows as unknown[]).length).toBe(1);

    const watched = watchStore(new MemoryAuthorityPosts([p]));
    const s = await serveAuthority(watched.store, { token: TOKEN });
    const denied = [
      ['호출자 없음+토큰', meta({ token: TOKEN })],
      ['identity-svc+토큰', meta({ caller: 'identity-svc', token: TOKEN })],
      ['빈 호출자+토큰', meta({ caller: '', token: TOKEN })],
      ['ops-svc+틀린 토큰', meta({ caller: 'ops-svc', token: `${TOKEN}-x` })],
      ['ops-svc+토큰 없음', meta({ caller: 'ops-svc' })],
      ['머리 값 모두 없음', meta({})],
    ] as const;
    const details = new Set<string>();
    for (const [method, req] of validRequests(A)) {
      for (const [label, md] of denied) {
        const f = await failureOf(s.call(method, req, md));
        expect({ method, label, code: f.code }).toEqual({ method, label, code: 'PERMISSION_DENIED' });
        details.add(f.details);
      }
    }
    expect(watched.calls).toEqual([]);
    // 어느 쪽이 틀렸는지 알리지 않는다(F-03-8-src-a §3.2: 오류 글은 하나)
    expect(details.size).toBe(1);
  });

  test('C-T77 ① core 토큰을 주지 않은 조립(local·ci)에서도 호출자 없음·identity-svc·partner 호출자는 PERMISSION_DENIED이고 저장소를 부르지 않으며 ops-svc는 답한다', async () => {
    const A = randomUUID();
    const watched = watchStore(new MemoryAuthorityPosts([post({ accountId: A })]));
    const s = await serveAuthority(watched.store);
    for (const [method, req] of validRequests(A)) {
      for (const [label, md] of [
        ['호출자 없음', meta({})],
        ['identity-svc', meta({ caller: 'identity-svc' })],
        ['gw-partner', meta({ caller: 'gw-partner' })],
      ] as const) {
        expect({ method, label, code: (await failureOf(s.call(method, req, md))).code }).toEqual({ method, label, code: 'PERMISSION_DENIED' });
      }
    }
    expect(watched.calls).toEqual([]);

    const [countReq] = validRequests(A);
    expect(await s.call(countReq[0], countReq[1], meta({ caller: 'ops-svc' }))).toEqual({ row_count: 1 });
    expect(watched.calls.length).toBeGreaterThan(0);
  });

  test('C-T77 ③ core 맡지 않는 항목, 시작 > 끝, 빈·상한 넘은 계정 ID 목록, UUID 아닌 계정 ID, 빈·65자 요청 ID, 풀 수 없는 커서는 INVALID_ARGUMENT이고 저장소를 부르지 않는다', async () => {
    const A = randomUUID();
    const watched = watchStore(new MemoryAuthorityPosts([post({ accountId: A })]));
    const s = await serveAuthority(watched.store);
    const count = (x: Message): [Method, Message] => ['CountAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: POSTS, ...x }];
    const extract = (x: Message): [Method, Message] => ['ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: POSTS, cursor: '', ...x }];
    const ids501 = Array.from({ length: 501 }, () => randomUUID());
    const badCursor = Buffer.from(JSON.stringify({ x: 1 })).toString('base64url');
    const reversed = { period_from: ts(BASE_MS + DAY), period_to: ts(BASE_MS) };

    const cases: [string, [Method, Message]][] = [
      ['셈 항목 SUBSCRIBER_INFO(5, 이 파일에 없는 번호)', count({ item: 5 })],
      ['셈 항목 BUYER_INFO(2)', count({ item: 2 })],
      ['셈 항목 BOOKINGS(1)', count({ item: 1 })],
      ['셈 항목 UNSPECIFIED', count({ item: 'AUTHORITY_DATA_ITEM_UNSPECIFIED' })],
      ['뽑기 항목 SUBSCRIBER_INFO(5)', extract({ item: 5 })],
      ['뽑기 항목 BUYER_INFO(2)', extract({ item: 2 })],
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
    ];
    for (const [label, [method, req]] of cases) {
      expect({ label, code: (await failureOf(s.call(method, req))).code }).toEqual({ label, code: 'INVALID_ARGUMENT' });
    }
    expect(watched.calls).toEqual([]);

    // 경계 양성 짝: 계정 ID 500개·64자 요청 ID는 답한다
    const ids500 = [A, ...ids501.slice(0, 499)];
    expect(await s.call('CountAuthorityRows', { data_request_id: 'r'.repeat(64), account_ids: ids500, item: POSTS })).toEqual({ row_count: 1 });
    expect(((await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: ids500, item: POSTS, cursor: '' })).rows as unknown[]).length).toBe(1);
  });

  test('C-T77 ④ core 금지 칸: 행은 post 칸 하나이고 그 칸 이름은 계약 칸과 같으며, 다른 계정 후기의 본문(카나리아)은 응답 어디에도 없다', async () => {
    const A = randomUUID();
    const mine = post({ accountId: A, body: '대상자 후기 본문', createdAt: new Date(BASE_MS) });
    const other = post({ accountId: randomUUID(), body: 'CANARY-다른계정후기', createdAt: new Date(BASE_MS) });
    const s = await serveAuthority(new MemoryAuthorityPosts([mine, other]));

    const page = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: POSTS, cursor: '' });
    const rows = page.rows as Record<string, unknown>[];
    expect(rows.length).toBe(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(['post', 'row']);
    expect(Object.keys(rows[0]!.post as object).sort()).toEqual(POST_FIELDS);
    const body = JSON.stringify(page);
    expect(body).toContain(mine.id);
    expect(body).toContain('대상자 후기 본문');
    for (const v of ['CANARY', other.id, other.accountId, other.eventId]) expect(body).not.toContain(v);
  });

  test('C-T77 ④ core 로그: 성공이면 요청 ID와 건수만 남고 계정 ID·후기 ID·후기 본문은 어느 줄에도 없으며, 저장소가 본문이 든 오류로 던지면 INTERNAL이고 오류 줄에도 그 글이 없다', async () => {
    const A = randomUUID();
    const p = post({ accountId: A, body: '로그에-남으면-안-되는-후기-본문' });
    const { log, entries } = recordingLog();
    const s = await serveAuthority(new MemoryAuthorityPosts([p]), { log });

    const r1 = requestId();
    const r2 = requestId();
    expect(await s.call('CountAuthorityRows', { data_request_id: r1, account_ids: [A], item: POSTS })).toEqual({ row_count: 1 });
    expect((await s.call('ExtractAuthorityRows', { data_request_id: r2, account_ids: [A], item: POSTS, cursor: '' })).rows).toHaveLength(1);

    expect(entries).toContainEqual(expect.objectContaining({ level: 'info', obj: expect.objectContaining({ dataRequestId: r1, rowCount: 1 }) }));
    expect(entries).toContainEqual(expect.objectContaining({ level: 'info', obj: expect.objectContaining({ dataRequestId: r2, rowCount: 1 }) }));
    const okText = dumpLogs(entries);
    for (const v of [A, p.id, p.eventId, '로그에-남으면-안-되는-후기-본문']) expect(okText).not.toContain(v);

    // 저장소 오류: 빈 목록·0이 아니라 INTERNAL이고 오류 줄에 값이 없다
    const boom = Object.assign(new Error(`connection reset while reading body 로그에-남으면-안-되는-후기-본문 account ${A}`), { code: 'ECONNRESET', detail: `body=로그에-남으면-안-되는-후기-본문` });
    const failing = recordingLog();
    const broken = await serveAuthority(watchStore(new MemoryAuthorityPosts([p]), boom).store, { log: failing.log });
    const e1 = requestId();
    const e2 = requestId();
    expect((await failureOf(broken.call('CountAuthorityRows', { data_request_id: e1, account_ids: [A], item: POSTS }))).code).toBe('INTERNAL');
    expect((await failureOf(broken.call('ExtractAuthorityRows', { data_request_id: e2, account_ids: [A], item: POSTS, cursor: '' }))).code).toBe('INTERNAL');
    for (const id of [e1, e2]) {
      expect(failing.entries).toContainEqual(expect.objectContaining({ level: 'error', obj: expect.objectContaining({ dataRequestId: id }) }));
    }
    const errText = dumpLogs(failing.entries);
    for (const v of ['로그에-남으면-안-되는-후기-본문', A, 'connection reset while reading']) expect(errText).not.toContain(v);
  });
});
