// payment-svc 수사기관 자료 원천 AuthorityDataService 처리기 단위 시험(C-T77 ①~④, docs/features/control-tower.md §9·§14 C-T77,
// ADR-0430 결정 4·5, 계약 docs/api/proto/peaket/payment/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-src-b.md §3·§4.1·§5,
// 공통 규칙 docs/review/plans/F-03-8-src-a.md §3(감독 결정 S-2·S-5), 감독 결정 T-1).
// 메모리 저장소로 처리기를 실제 gRPC 포트에 올려 부른다. 짝 시험 묶음(②·④)은 같은 묶음을 DB 저장소로 test-int에서 돈다.
//
// 약속:
// - '저장소를 부르지 않는다'는 메모리 저장소를 감싸 메서드 호출을 적는 감시(watchStore)로 본다. 유스케이스·처리기는 진짜다.
// - 로그는 받아 적는 로그 포트로 본다. 오류 객체도 펼쳐서(dumpLogs) 숨은 값까지 찾는다.
// - 기대 코드·상한은 정본(C-T77, proto 머리 주석)과 계획 [가정](요청 ID 1~64자, 주문 ID 1,000)에서 적는다.
// - 시작 파일(start.ts) 조립은 결제사·KMS·Kafka가 필요한 무거운 시작이고 다른 갈래가 고치는 파일이라 이 묶음에서 보지 않고 -stage에 넘긴다(계획 §5 조립 줄·§9 3).
// real-time: 계약 직렬화(oneof·enum 번호)와 호출자 머리 값을 그대로 보려고 루프백 gRPC 포트(빈 포트 0)를 연다(core-svc account-merge-check-grpc.test.ts와 같은 꼴) F-03-8-src-b
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { MemoryAuthorityPayments } from '../src/modules/authority-data/index.js';
import {
  BASE_MS,
  BUYER_INFO,
  closeAllServed,
  DAY,
  describeAuthorityStoreContract,
  dumpLogs,
  failureOf,
  type Message,
  meta,
  METHODS,
  type Method,
  PAYMENT_META_FIELDS,
  payment,
  recordingLog,
  requestId,
  serveAuthority,
  ts,
  watchStore,
} from './authority-store-contract.js';

const TOKEN = 'ct77-internal-grpc-token';

describeAuthorityStoreContract('메모리 저장소', async (seed) => new MemoryAuthorityPayments(seed));

afterEach(closeAllServed);

/** 두 메서드의 바른 요청(대상 주문 하나) */
function validRequests(orderId: string): [Method, Message][] {
  return [
    ['CountAuthorityRows', { data_request_id: requestId(), order_ids: [orderId], item: BUYER_INFO }],
    ['ExtractAuthorityRows', { data_request_id: requestId(), order_ids: [orderId], item: BUYER_INFO, cursor: '' }],
  ];
}

describe('C-T77 payment AuthorityDataService 처리기', () => {
  test('C-T77 ① payment 토큰을 준 조립: ops-svc+맞는 토큰만 두 메서드가 답하고, 호출자 없음·core-svc·빈 호출자·틀린 토큰·토큰 없음·머리 값 없음은 PERMISSION_DENIED이며 저장소를 부르지 않는다', async () => {
    const p = payment();
    const ok = await serveAuthority(new MemoryAuthorityPayments([p]), { token: TOKEN });
    const [countReq, extractReq] = validRequests(p.orderId);
    const opsMd = () => meta({ caller: 'ops-svc', token: TOKEN });
    expect(await ok.call(countReq[0], countReq[1], opsMd())).toEqual({ row_count: 1 });
    expect(((await ok.call(extractReq[0], extractReq[1], opsMd())).rows as unknown[]).length).toBe(1);

    const watched = watchStore(new MemoryAuthorityPayments([p]));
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
    for (const [method, req] of validRequests(p.orderId)) {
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

  test('C-T77 ① payment 토큰을 주지 않은 조립(local·ci)에서도 호출자 없음·core-svc·purchase-svc는 PERMISSION_DENIED이고 저장소를 부르지 않으며 ops-svc는 답한다', async () => {
    const p = payment();
    const watched = watchStore(new MemoryAuthorityPayments([p]));
    const s = await serveAuthority(watched.store);
    for (const [method, req] of validRequests(p.orderId)) {
      for (const [label, md] of [
        ['호출자 없음', meta({})],
        ['core-svc', meta({ caller: 'core-svc' })],
        ['purchase-svc', meta({ caller: 'purchase-svc' })],
      ] as const) {
        expect({ method, label, code: (await failureOf(s.call(method, req, md))).code }).toEqual({ method, label, code: 'PERMISSION_DENIED' });
      }
    }
    expect(watched.calls).toEqual([]);

    const [countReq] = validRequests(p.orderId);
    expect(await s.call(countReq[0], countReq[1], meta({ caller: 'ops-svc' }))).toEqual({ row_count: 1 });
    expect(watched.calls.length).toBeGreaterThan(0);
  });

  test('C-T77 ③ payment 맡지 않는 항목, 시작 > 끝, 빈·상한 넘은 주문 ID 목록, UUID 아닌 주문 ID, 빈·65자 요청 ID, 풀 수 없는 커서는 INVALID_ARGUMENT이고 저장소를 부르지 않는다', async () => {
    const p = payment();
    const watched = watchStore(new MemoryAuthorityPayments([p]));
    const s = await serveAuthority(watched.store);
    const count = (x: Message): [Method, Message] => ['CountAuthorityRows', { data_request_id: requestId(), order_ids: [p.orderId], item: BUYER_INFO, ...x }];
    const extract = (x: Message): [Method, Message] => ['ExtractAuthorityRows', { data_request_id: requestId(), order_ids: [p.orderId], item: BUYER_INFO, cursor: '', ...x }];
    const ids1001 = Array.from({ length: 1_001 }, () => randomUUID());
    const badCursor = Buffer.from(JSON.stringify({ x: 1 })).toString('base64url');
    const reversed = { period_from: ts(BASE_MS + DAY), period_to: ts(BASE_MS) };

    const cases: [string, [Method, Message]][] = [
      ['셈 항목 BOOKINGS(1, 이 파일에 없는 번호)', count({ item: 1 })],
      ['셈 항목 POSTS(4)', count({ item: 4 })],
      ['셈 항목 SUBSCRIBER_INFO(5)', count({ item: 5 })],
      ['셈 항목 UNSPECIFIED', count({ item: 'AUTHORITY_DATA_ITEM_UNSPECIFIED' })],
      ['뽑기 항목 BOOKINGS(1)', extract({ item: 1 })],
      ['뽑기 항목 POSTS(4)', extract({ item: 4 })],
      ['뽑기 항목 UNSPECIFIED', extract({ item: 'AUTHORITY_DATA_ITEM_UNSPECIFIED' })],
      ['셈 시작 > 끝', count(reversed)],
      ['뽑기 시작 > 끝', extract(reversed)],
      ['셈 빈 order_ids', count({ order_ids: [] })],
      ['뽑기 빈 order_ids', extract({ order_ids: [] })],
      ['셈 UUID 아닌 주문 ID', count({ order_ids: [p.orderId, 'not-a-uuid'] })],
      ['뽑기 UUID 아닌 주문 ID(예매번호 꼴)', extract({ order_ids: ['2026120510001'] })],
      ['셈 주문 ID 1,001개', count({ order_ids: ids1001 })],
      ['뽑기 주문 ID 1,001개', extract({ order_ids: ids1001 })],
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

    // 경계 양성 짝: 주문 ID 1,000개·64자 요청 ID는 답한다
    const ids1000 = [p.orderId, ...ids1001.slice(0, 999)];
    expect(await s.call('CountAuthorityRows', { data_request_id: 'r'.repeat(64), order_ids: ids1000, item: BUYER_INFO })).toEqual({ row_count: 1 });
    expect(((await s.call('ExtractAuthorityRows', { data_request_id: requestId(), order_ids: ids1000, item: BUYER_INFO, cursor: '' })).rows as unknown[]).length).toBe(1);
  });

  test('C-T77 ④ payment 금지 칸: 행은 payment_meta 칸 하나이고 그 칸 이름은 계약 칸과 같으며 결제 수단은 세 값뿐, 묻지 않은 주문의 결제는 응답 어디에도 없다', async () => {
    const card = payment({ hasCardRef: true });
    const va = payment({ hasVirtualAccount: true, hasCardRef: false, status: 'AWAITING_DEPOSIT', approvedAt: null });
    const other = payment({ amount: 987_654 });
    const s = await serveAuthority(new MemoryAuthorityPayments([card, va, other]));

    const page = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), order_ids: [card.orderId, va.orderId], item: BUYER_INFO, cursor: '' });
    const rows = page.rows as Record<string, Record<string, unknown>>[];
    expect(rows.length).toBe(2);
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(['payment_meta', 'row']);
      expect(Object.keys(r.payment_meta!).sort()).toEqual(PAYMENT_META_FIELDS);
      expect(METHODS).toContain(r.payment_meta!.method);
    }
    const body = JSON.stringify(page);
    expect(body).toContain(card.orderId);
    expect(body).toContain(va.orderId);
    // 결제 행 ID는 계약 칸이 아니다(주문 ID로만 가리킨다)
    for (const v of [card.id, va.id, other.id, other.orderId, '987654']) expect(body).not.toContain(v);
  });

  test('C-T77 ④ payment 로그: 성공이면 요청 ID와 건수만 남고 주문 ID·결제 ID는 어느 줄에도 없으며, 저장소가 가상계좌 번호가 든 오류로 던지면 INTERNAL이고 오류 줄에도 그 글이 없다', async () => {
    const p = payment({ hasVirtualAccount: true, hasCardRef: false });
    const { log, entries } = recordingLog();
    const s = await serveAuthority(new MemoryAuthorityPayments([p]), { log });

    const r1 = requestId();
    const r2 = requestId();
    expect(await s.call('CountAuthorityRows', { data_request_id: r1, order_ids: [p.orderId], item: BUYER_INFO })).toEqual({ row_count: 1 });
    expect((await s.call('ExtractAuthorityRows', { data_request_id: r2, order_ids: [p.orderId], item: BUYER_INFO, cursor: '' })).rows).toHaveLength(1);

    expect(entries).toContainEqual(expect.objectContaining({ level: 'info', obj: expect.objectContaining({ dataRequestId: r1, rowCount: 1 }) }));
    expect(entries).toContainEqual(expect.objectContaining({ level: 'info', obj: expect.objectContaining({ dataRequestId: r2, rowCount: 1 }) }));
    const okText = dumpLogs(entries);
    for (const v of [p.orderId, p.id]) expect(okText).not.toContain(v);

    // 저장소 오류: 빈 목록·0이 아니라 INTERNAL이고 오류 줄에 값이 없다
    const boom = Object.assign(new Error(`connection reset while reading virtual_account_no 110-123-456789 order ${p.orderId}`), {
      code: 'ECONNRESET',
      detail: `virtual_account_no=110-123-456789`,
    });
    const failing = recordingLog();
    const broken = await serveAuthority(watchStore(new MemoryAuthorityPayments([p]), boom).store, { log: failing.log });
    const e1 = requestId();
    const e2 = requestId();
    expect((await failureOf(broken.call('CountAuthorityRows', { data_request_id: e1, order_ids: [p.orderId], item: BUYER_INFO }))).code).toBe('INTERNAL');
    expect((await failureOf(broken.call('ExtractAuthorityRows', { data_request_id: e2, order_ids: [p.orderId], item: BUYER_INFO, cursor: '' }))).code).toBe('INTERNAL');
    for (const id of [e1, e2]) {
      expect(failing.entries).toContainEqual(expect.objectContaining({ level: 'error', obj: expect.objectContaining({ dataRequestId: id }) }));
    }
    const errText = dumpLogs(failing.entries);
    for (const v of ['110-123-456789', p.orderId, 'connection reset while reading']) expect(errText).not.toContain(v);
  });
});
