// F-05-11-merge ticket-svc 계정 병합 확인 gRPC(CheckAccountMerge) — 실제 grpc-js 포트 + 메모리 읽기 짝 + 가짜 시계(Docker 없음).
// 시험 담당(claude-ticket-merge-test)이 구현 전에 썼다(ADR-0372, A등급 ADR-0381). 계획 docs/review/plans/F-05-11-merge.md §3·§4·§5 T1~T5.
// 정본: 계약 docs/api/proto/peaket/ticket/v1/ticket.proto AccountMergeCheckService(사유 두 값·ref_id 뜻), docs/features/identity.md 108·129~131행,
// docs/planning/03-policies-glossary.md POL-034, ADR-0051 결정 10(입장 중 소유권·키 동결), docs/features/transfer-refund.md 153행
// (동결의 끝: entry_close.closed_at, 모르면 공연 시작 + 50시간 [가정]), ADR-0148 결정 4(모르면 막는 쪽).
// - 업무 로직(도메인·유스케이스·받는 층)은 진짜를 돌린다. 바꾸는 것은 저장소 포트(MemoryAccountMergeReads, 계약 시험 T6·T7로 짝)와 시계뿐이다.
// - 호출 수 세기·장애 주입은 포트를 implements한 감싸기다(진짜 메모리 짝을 그대로 부른다).
// - 단언은 응답 목록 전체(순서·개수·칸 셋)를 toEqual로 본다. 50시간·상한 100은 정본·계획 값을 숫자로 적었다(코드 상수를 가져오지 않는다).
import * as grpc from '@grpc/grpc-js';
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { startGrpcServer } from '../src/grpc-server.js';
import { MemoryAccountMergeReads } from '../src/modules/ticket/adapters/memory-account-merge-reads.js';
import { AccountMergeCheck } from '../src/modules/ticket/application/account-merge-check.js';
import type { AccountMergeReads, MergeEntryCandidate } from '../src/modules/ticket/domain/account-merge.js';
import type { TicketStatus } from '../src/modules/ticket/domain/ticket.js';
import { accountMergeCheckHandlers } from '../src/modules/ticket/inbound/account-merge-check.grpc.js';
import { ABSORBED_HAS_TICKETS, callCheckAccountMerge, mergeClientConstructor, mergeServiceDefinition, TICKET_IN_ENTRY_WINDOW } from './account-merge-grpc.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** 정본 transfer-refund 153행·offline-gate 123행: 입장 마감을 모르면 공연 시작 + 50시간 [가정] */
const FALLBACK_MS = 50 * HOUR;
/** 공연 시작(정본 예와 다른 값) */
const STARTS = Date.parse('2026-12-19T19:37:00+09:00');
/** 입장 창과 먼 때(공연 7일 전) */
const BEFORE = STARTS - 7 * 24 * HOUR;
const ALL_STATUSES: readonly TicketStatus[] = ['ISSUED', 'ACTIVE', 'TRANSFER_PENDING', 'CANCEL_REQUESTED', 'REFUNDED', 'FLAGGED', 'VOIDED'];

const PRIMARY = '0190f3a1-7c2e-7a00-8000-00000005b101';
const ABSORBED = '0190f3a1-7c2e-7a00-8000-00000005b102';
const THIRD = '0190f3a1-7c2e-7a00-8000-00000005b103';

/** 읽기 포트 호출 수를 세는 감싸기(진짜 메모리 짝을 그대로 부른다) */
class CountingReads implements AccountMergeReads {
  calls = 0;
  constructor(private readonly inner: AccountMergeReads) {}
  absorbedTicketIds(i: { readonly accountId: string; readonly limit: number }): Promise<readonly string[]> {
    this.calls++;
    return this.inner.absorbedTicketIds(i);
  }
  entryCandidates(i: { readonly accountIds: readonly string[]; readonly nowMs: number }): Promise<readonly MergeEntryCandidate[]> {
    this.calls++;
    return this.inner.entryCandidates(i);
  }
}

/** 한쪽 읽기만 던지는 장애 주입 감싸기. 던지는 글에 계정 ID를 넣어 드라이버 오류(매개변수 값)를 흉내 낸다 */
class FailingReads implements AccountMergeReads {
  constructor(
    private readonly inner: AccountMergeReads,
    private readonly failOn: 'absorbedTicketIds' | 'entryCandidates',
    readonly error: Error,
  ) {}
  absorbedTicketIds(i: { readonly accountId: string; readonly limit: number }): Promise<readonly string[]> {
    return this.failOn === 'absorbedTicketIds' ? Promise.reject(this.error) : this.inner.absorbedTicketIds(i);
  }
  entryCandidates(i: { readonly accountIds: readonly string[]; readonly nowMs: number }): Promise<readonly MergeEntryCandidate[]> {
    return this.failOn === 'entryCandidates' ? Promise.reject(this.error) : this.inner.entryCandidates(i);
  }
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

/** 실제 gRPC 포트에 처리기를 올린다. reads를 주지 않으면 memory 짝을 그대로 쓴다 */
async function serve(o: { nowMs: number; memory?: MemoryAccountMergeReads; wrap?: (m: MemoryAccountMergeReads) => AccountMergeReads }) {
  const memory = o.memory ?? new MemoryAccountMergeReads();
  const reads = o.wrap ? o.wrap(memory) : memory;
  const errors: [string, unknown][] = [];
  const check = new AccountMergeCheck({ reads, clock: fakeClock({ now: o.nowMs }) });
  const handlers = accountMergeCheckHandlers({ check: (i) => check.check(i) }, (method, err) => errors.push([method, err]));
  const server = await startGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: mergeServiceDefinition(), handlers }] });
  const Ctor = mergeClientConstructor();
  const client = new Ctor(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure());
  closers.push(async () => {
    client.close();
    await server.close();
  });
  const call = (primary: unknown, absorbed: unknown) => {
    const req: Record<string, unknown> = {};
    if (primary !== undefined) req.primary_account_id = primary;
    if (absorbed !== undefined) req.absorbed_account_id = absorbed;
    return callCheckAccountMerge(client, req);
  };
  return { memory, reads, errors, call };
}

/** 표 하나를 심는다. 기본은 보유자·결제자 같음, 공연 시작 STARTS, ACTIVE */
function put(m: MemoryAccountMergeReads, t: { accountId: string; payerAccountId?: string; eventId?: string; status?: TicketStatus; eventStartsAtMs?: number | null; entryOpensAtMs?: number | null; ticketId?: string }): string {
  const ticketId = t.ticketId ?? randomUUID();
  m.putTicket({
    ticketId,
    accountId: t.accountId,
    payerAccountId: t.payerAccountId ?? t.accountId,
    eventId: t.eventId ?? randomUUID(),
    status: t.status ?? 'ACTIVE',
    ...(t.eventStartsAtMs === null ? {} : { eventStartsAtMs: t.eventStartsAtMs ?? STARTS }),
    ...(t.entryOpensAtMs === undefined || t.entryOpensAtMs === null ? {} : { entryOpensAtMs: t.entryOpensAtMs }),
  });
  return ticketId;
}

const absorbedBlock = (ticketId: string, accountId: string = ABSORBED) => ({ reason: ABSORBED_HAS_TICKETS, account_id: accountId, ref_id: ticketId });
const windowBlock = (accountId: string, eventId: string) => ({ reason: TICKET_IN_ENTRY_WINDOW, account_id: accountId, ref_id: eventId });
const ok = (blocks: unknown[]) => ({ code: 'OK', value: { blocks } });

describe('F-05-11-merge T1 흡수 계정 불변식(ABSORBED_HAS_TICKETS) [I-T31]', () => {
  test.each(ALL_STATUSES)('F-05-11-merge T1-① I-T31 흡수 계정이 보유한 %s 표는 상태와 상관없이 그 티켓 ID로 막는다', async (status) => {
    const s = await serve({ nowMs: BEFORE });
    const ticketId = put(s.memory, { accountId: ABSORBED, payerAccountId: THIRD, status });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([absorbedBlock(ticketId)]));
  });

  test('F-05-11-merge T1-② I-T31 결제자만 흡수 계정인 표(보유자는 제3 계정)도 막는다(감독 결정 D-1 (가))', async () => {
    const s = await serve({ nowMs: BEFORE });
    const ticketId = put(s.memory, { accountId: THIRD, payerAccountId: ABSORBED });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([absorbedBlock(ticketId)]));
  });

  test('F-05-11-merge T1-③ I-T31 보유자·결제자 모두 흡수 계정인 표는 블록 하나다', async () => {
    const s = await serve({ nowMs: BEFORE });
    const ticketId = put(s.memory, { accountId: ABSORBED, payerAccountId: ABSORBED });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([absorbedBlock(ticketId)]));
  });

  test('F-05-11-merge T1-④ I-T31 대표 계정·제3 계정의 표는 이 사유로 막지 않는다', async () => {
    const s = await serve({ nowMs: BEFORE });
    put(s.memory, { accountId: PRIMARY });
    put(s.memory, { accountId: PRIMARY, payerAccountId: THIRD });
    put(s.memory, { accountId: THIRD, payerAccountId: PRIMARY });
    put(s.memory, { accountId: THIRD });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([]));
  });

  test('F-05-11-merge T1-⑤ I-T31 흡수 계정 표가 101장이면 티켓 ID 오름차순 앞 100개만 준다', async () => {
    const s = await serve({ nowMs: BEFORE });
    const ids: string[] = [];
    for (let n = 0; n < 101; n++) ids.push(put(s.memory, { accountId: ABSORBED, payerAccountId: n % 2 === 0 ? ABSORBED : THIRD }));
    const sorted = [...ids].sort();
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toEqual(ok(sorted.slice(0, 100).map((id) => absorbedBlock(id))));
    // 101번째(가장 큰 ID)는 빠진다
    expect(JSON.stringify(r)).not.toContain(sorted[100]!);
  });

  test('F-05-11-merge T1-⑤ I-T31 상한은 사유마다다: 흡수 계정 표 정확히 100장과 대표 계정 입장 창 회차 하나면 블록 101개가 모두 온다', async () => {
    const s = await serve({ nowMs: STARTS + HOUR });
    const ids: string[] = [];
    // 흡수 계정 표는 7일 뒤 공연(입장 창 밖)이라 ABSORBED_HAS_TICKETS만 낸다
    for (let n = 0; n < 100; n++) ids.push(put(s.memory, { accountId: ABSORBED, payerAccountId: THIRD, eventStartsAtMs: STARTS + 7 * 24 * HOUR }));
    const live = randomUUID();
    put(s.memory, { accountId: PRIMARY, eventId: live });
    // 두 사유 합계로 100에서 자르면 마지막 입장 창 블록이 빠진다(계획 §3 5, M15)
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([...[...ids].sort().map((id) => absorbedBlock(id)), windowBlock(PRIMARY, live)]));
  });

  test('F-05-11-merge T1-⑤ I-T31 상한은 사유마다다: 대표 계정 입장 창 회차가 101개면 회차 ID 오름차순 앞 100개만 준다', async () => {
    const s = await serve({ nowMs: STARTS + HOUR });
    const events: string[] = [];
    for (let n = 0; n < 101; n++) {
      const eventId = randomUUID();
      events.push(eventId);
      put(s.memory, { accountId: PRIMARY, eventId });
    }
    const sorted = [...events].sort();
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toEqual(ok(sorted.slice(0, 100).map((e) => windowBlock(PRIMARY, e))));
    expect(JSON.stringify(r)).not.toContain(sorted[100]!);
  });
});

describe('F-05-11-merge T2 입장 창 경계(TICKET_IN_ENTRY_WINDOW) [I-T31]', () => {
  const EVENT = '0190f3a1-7c2e-7a00-8000-00000005be01';
  /** 대표 계정이 보유한 표 하나(마감 행은 closeAtMs가 있을 때만) */
  async function probe(nowMs: number, o: { closeAtMs?: number; status?: TicketStatus; startsAtMs?: number | null; entryOpensAtMs?: number | null } = {}) {
    const s = await serve({ nowMs });
    put(s.memory, { accountId: PRIMARY, eventId: EVENT, status: o.status ?? 'ACTIVE', eventStartsAtMs: o.startsAtMs === undefined ? STARTS : o.startsAtMs, entryOpensAtMs: o.entryOpensAtMs === undefined ? STARTS : o.entryOpensAtMs });
    if (o.closeAtMs !== undefined) s.memory.putEntryClose(EVENT, o.closeAtMs);
    return s.call(PRIMARY, ABSORBED);
  }
  const blocked = ok([windowBlock(PRIMARY, EVENT)]);

  test('F-05-11-merge T2-① I-T31 마감 행 없음: 입장 시작(이 시험은 공연 시작과 같은 때) 1ms 전에는 막지 않는다', async () => {
    expect(await probe(STARTS - 1)).toEqual(ok([]));
  });
  test('F-05-11-merge T2-② I-T31 마감 행 없음: 입장 시작 정각부터 그 회차로 막는다', async () => {
    expect(await probe(STARTS)).toEqual(blocked);
  });
  test('F-05-11-merge T2-③ I-T31 마감 행 없음: 시작 + 50시간 1ms 전까지 막는다', async () => {
    expect(await probe(STARTS + FALLBACK_MS - 1)).toEqual(blocked);
  });
  test('F-05-11-merge T2-④ I-T31 마감 행 없음: 시작 + 50시간 정각에는 막지 않는다', async () => {
    expect(await probe(STARTS + FALLBACK_MS)).toEqual(ok([]));
  });

  const CLOSE = STARTS + 3 * HOUR + 17 * MINUTE;
  test('F-05-11-merge T2-⑤ I-T31 마감 행(시작 + 3시간 17분)이 있으면 마감 1ms 전까지 막는다', async () => {
    expect(await probe(CLOSE - 1, { closeAtMs: CLOSE })).toEqual(blocked);
  });
  test('F-05-11-merge T2-⑥ I-T31 마감 행이 있으면 마감 정각에는 막지 않는다(50시간 대체값을 쓰지 않는다)', async () => {
    expect(await probe(CLOSE, { closeAtMs: CLOSE })).toEqual(ok([]));
  });
  test('F-05-11-merge T2-⑦ I-T31 마감(시작 + 61시간)이 50시간보다 늦으면 시작 + 55시간에도 막는다(대체값에서 끊지 않는다)', async () => {
    expect(await probe(STARTS + 55 * HOUR, { closeAtMs: STARTS + 61 * HOUR })).toEqual(blocked);
  });
  test('F-05-11-merge T2-⑧ I-T31 공연 시작과 입장 시작을 모두 모르는 표는 막는다(ADR-0541)', async () => {
    expect(await probe(STARTS - 100 * HOUR, { startsAtMs: null, entryOpensAtMs: null })).toEqual(blocked);
  });
  test('F-05-11-merge T2-⑩ I-T31 문이 공연 시작보다 먼저 열리면 그때부터 막고, 입장 시작을 모르면 공연 시작 24시간 전부터 막는다(ADR-0541)', async () => {
    expect(await probe(STARTS - HOUR - 1, { entryOpensAtMs: STARTS - HOUR })).toEqual(ok([]));
    expect(await probe(STARTS - HOUR, { entryOpensAtMs: STARTS - HOUR })).toEqual(blocked);
    expect(await probe(STARTS - 24 * HOUR - 1, { entryOpensAtMs: null })).toEqual(ok([]));
    expect(await probe(STARTS - 24 * HOUR, { entryOpensAtMs: null })).toEqual(blocked);
  });
  test.each(['ISSUED', 'ACTIVE', 'TRANSFER_PENDING', 'CANCEL_REQUESTED', 'FLAGGED'] as const)('F-05-11-merge T2-⑨ I-T31 입장 창 안 %s 표는 막는다', async (status) => {
    expect(await probe(STARTS + HOUR, { status })).toEqual(blocked);
  });
  test.each(['REFUNDED', 'VOIDED'] as const)('F-05-11-merge T2-⑨ I-T31 입장 창 안이어도 끝난 %s 표는 막지 않는다', async (status) => {
    expect(await probe(STARTS + HOUR, { status })).toEqual(ok([]));
  });
});

describe('F-05-11-merge T3 묶기·순서 [I-T31]', () => {
  const NOW = STARTS + HOUR;
  const E1 = '0190f3a1-7c2e-7a00-8000-00000005be01';
  const E2 = '0190f3a1-7c2e-7a00-8000-00000005be0a';
  const E3 = '0190f3a1-7c2e-7a00-8000-00000005be0b';

  test('F-05-11-merge T3-① I-T31 같은 회차 표 3장은 블록 하나다', async () => {
    const s = await serve({ nowMs: NOW });
    for (let n = 0; n < 3; n++) put(s.memory, { accountId: PRIMARY, eventId: E2 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([windowBlock(PRIMARY, E2)]));
  });

  test('F-05-11-merge T3-① I-T31 두 계정이 같은 회차를 들면 계정마다 블록 하나씩이다', async () => {
    const s = await serve({ nowMs: NOW });
    const t = put(s.memory, { accountId: ABSORBED, eventId: E2 });
    put(s.memory, { accountId: PRIMARY, eventId: E2 });
    put(s.memory, { accountId: PRIMARY, eventId: E2 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([absorbedBlock(t), windowBlock(PRIMARY, E2), windowBlock(ABSORBED, E2)]));
  });

  test('F-05-11-merge T3-② I-T31 대표 계정 블록(회차 ID 오름차순)이 흡수 계정 블록보다 먼저다', async () => {
    const s = await serve({ nowMs: NOW });
    // 계정 ID 순과 '대표 먼저'가 갈리게, 이 시험만 흡수 계정 ID가 글자 순으로 대표 계정보다 앞서게 골랐다(계정 ID로 줄 세우면 틀린다)
    const primaryBig = '0190f3a1-7c2e-7a00-8000-00000005b1ff';
    const absorbedSmall = '0190f3a1-7c2e-7a00-8000-00000005b100';
    // 심는 차례를 답의 차례와 다르게 두고, 흡수 계정의 회차 ID(E1)가 가장 작게 골랐다(회차 ID만으로 줄 세우면 틀린다)
    put(s.memory, { accountId: primaryBig, eventId: E3 });
    const t = put(s.memory, { accountId: absorbedSmall, eventId: E1 });
    put(s.memory, { accountId: primaryBig, eventId: E2 });
    expect(await s.call(primaryBig, absorbedSmall)).toEqual(
      ok([absorbedBlock(t, absorbedSmall), windowBlock(primaryBig, E2), windowBlock(primaryBig, E3), windowBlock(absorbedSmall, E1)]),
    );
  });

  test('F-05-11-merge T3-③ I-T31 결제자만 대표 계정인 입장 창 표(보유자는 제3 계정)는 막지 않는다', async () => {
    const s = await serve({ nowMs: NOW });
    put(s.memory, { accountId: THIRD, payerAccountId: PRIMARY, eventId: E2 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([]));
  });

  test('F-05-11-merge T3-④ I-T31 흡수 계정 표가 입장 창 안이면 ABSORBED_HAS_TICKETS 다음 TICKET_IN_ENTRY_WINDOW, 둘 다 흡수 계정이다', async () => {
    const s = await serve({ nowMs: NOW });
    const t = put(s.memory, { accountId: ABSORBED, eventId: E2 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual({
      code: 'OK',
      value: {
        blocks: [
          { reason: 'MERGE_BLOCK_REASON_ABSORBED_HAS_TICKETS', account_id: ABSORBED, ref_id: t },
          { reason: 'MERGE_BLOCK_REASON_TICKET_IN_ENTRY_WINDOW', account_id: ABSORBED, ref_id: E2 },
        ],
      },
    });
  });

  test('F-05-11-merge T3-④ I-T31 흡수 계정이 든 입장 창 안 REFUNDED 표는 ABSORBED_HAS_TICKETS만 내고 TICKET_IN_ENTRY_WINDOW는 내지 않는다', async () => {
    const s = await serve({ nowMs: NOW });
    const t = put(s.memory, { accountId: ABSORBED, eventId: E2, status: 'REFUNDED' });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([absorbedBlock(t)]));
  });

  test('F-05-11-merge T3-⑤ I-T31 막을 것이 없으면 빈 목록이다', async () => {
    const s = await serve({ nowMs: NOW });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual({ code: 'OK', value: { blocks: [] } });
  });
});

describe('F-05-11-merge T4 입력 [I-T31]', () => {
  const bad: readonly [string, unknown, unknown][] = [
    ['대표 빈 값', '', ABSORBED],
    ['대표 공백만', '   ', ABSORBED],
    ['대표 칸 없음', undefined, ABSORBED],
    ['대표 UUID 아님', 'not-a-uuid', ABSORBED],
    ['대표 UUID 뒤 글자 붙음', `${PRIMARY}0`, ABSORBED],
    ['흡수 빈 값', PRIMARY, ''],
    ['흡수 칸 없음', PRIMARY, undefined],
    ['흡수 UUID 아님', PRIMARY, '0190f3a1-7c2e-7a00-8000-zzzzzzzzzzzz'],
  ];

  test.each(bad)('F-05-11-merge T4-① I-T31 %s는 INVALID_ARGUMENT이고 읽기 포트를 부르지 않는다(③)', async (_name, primary, absorbed) => {
    let counting: CountingReads | undefined;
    const s = await serve({ nowMs: BEFORE, wrap: (m) => (counting = new CountingReads(m)) });
    put(s.memory, { accountId: ABSORBED });
    expect(await s.call(primary, absorbed)).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(counting!.calls).toBe(0);
  });

  test.each([
    ['같은 값', PRIMARY, PRIMARY],
    ['대소문자만 다름', PRIMARY, PRIMARY.toUpperCase()],
    ['공백만 다름', PRIMARY, ` ${PRIMARY}\t`],
  ])('F-05-11-merge T4-② I-T31 두 계정이 같으면(%s) INVALID_ARGUMENT이고 읽기 포트를 부르지 않는다(③)', async (_name, primary, absorbed) => {
    let counting: CountingReads | undefined;
    const s = await serve({ nowMs: BEFORE, wrap: (m) => (counting = new CountingReads(m)) });
    put(s.memory, { accountId: PRIMARY });
    expect(await s.call(primary, absorbed)).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(counting!.calls).toBe(0);
  });

  test('F-05-11-merge T4-③ I-T31 올바른 입력이면 읽기 포트를 부른다(호출 수 세기 감싸기가 실제로 센다)', async () => {
    let counting: CountingReads | undefined;
    const s = await serve({ nowMs: BEFORE, wrap: (m) => (counting = new CountingReads(m)) });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(ok([]));
    expect(counting!.calls).toBeGreaterThan(0);
  });

  test('F-05-11-merge T4-④ I-T31 대문자·앞뒤 공백 UUID도 받아 소문자로 부른 것과 같은 답을 준다', async () => {
    const s = await serve({ nowMs: STARTS + HOUR });
    const t = put(s.memory, { accountId: ABSORBED, payerAccountId: THIRD, eventStartsAtMs: BEFORE });
    const E = '0190f3a1-7c2e-7a00-8000-00000005be0c';
    put(s.memory, { accountId: PRIMARY, eventId: E });
    const expected = ok([absorbedBlock(t), windowBlock(PRIMARY, E)]);
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(expected);
    expect(await s.call(` ${PRIMARY.toUpperCase()}\t`, `  ${ABSORBED.toUpperCase()} `)).toEqual(expected);
  });
});

describe('F-05-11-merge T5 실패는 막는 쪽 [I-T31]', () => {
  test.each(['absorbedTicketIds', 'entryCandidates'] as const)('F-05-11-merge T5-① I-T31 %s 읽기가 실패하면 INTERNAL이고 OK·빈 목록으로 답하지 않는다', async (failOn) => {
    const error = new Error(`connection terminated: params ${PRIMARY},${ABSORBED}`);
    const s = await serve({ nowMs: STARTS + HOUR, wrap: (m) => new FailingReads(m, failOn, error) });
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toMatchObject({ code: 'INTERNAL' });
    expect(r.code).not.toBe('OK');
  });

  test.each(['absorbedTicketIds', 'entryCandidates'] as const)('F-05-11-merge T5-② I-T31 %s 실패 응답 details에 두 계정 ID가 없고 onError는 CheckAccountMerge로 한 번 불린다', async (failOn) => {
    const error = new Error(`connection terminated: params ${PRIMARY},${ABSORBED}`);
    const s = await serve({ nowMs: STARTS + HOUR, wrap: (m) => new FailingReads(m, failOn, error) });
    const r = await s.call(PRIMARY.toUpperCase(), ABSORBED.toUpperCase());
    expect(r.code).toBe('INTERNAL');
    // 응답(details 포함)에 두 계정 ID가 소문자로도 대문자로도 없다
    const text = JSON.stringify(r).toLowerCase();
    for (const id of [PRIMARY, ABSORBED]) expect(text).not.toContain(id);
    expect(s.errors).toEqual([['CheckAccountMerge', error]]);
  });
});
