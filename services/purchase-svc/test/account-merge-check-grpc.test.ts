// F-05-11-merge-purchase purchase-svc 계정 병합 확인 gRPC(CheckAccountMerge) — 실제 grpc-js 포트 + 메모리 읽기 짝 + 메모리 세션 저장소 + 가짜 시계(Docker 없음).
// 시험 담당(claude-purchase-merge-test)이 구현 전에 썼다(ADR-0372, A등급 ADR-0381). 계획 docs/review/plans/F-05-11-merge-purchase.md §3·§4·§5 T1~T7.
// 정본: 계약 docs/api/proto/peaket/purchase/v1/account.proto 11~51행(사유 세 값·ref_id 뜻·absorbed_orders 뜻), docs/features/identity.md 107~108·129~134행,
// docs/planning/03-policies-glossary.md POL-034·POL-009, docs/features/seat-hold.md §5 '시간 연장 정책'(1회에 한해 3분), ADR-0148 결정 4(모르면 막는 쪽).
// 감독 결정 D-1 (가)(원장 + 세션 키 확인, PRIORITY 뺌, 창 2시간 [가정]), D-3 (가)(결제 대기 여섯), D-4 (가)('내 주문' 기준, 흡수 계정의 계정 묶음).
// - 업무 로직(도메인·유스케이스·받는 층)은 진짜를 돌린다. 바꾸는 것은 저장소 포트(MemoryAccountMergeReads, 계약 시험 T8·T9로 짝),
//   세션 저장소(inventory MemoryPurchaseSessionStore, Redis 짝은 test/purchase-session-cases.ts 계약), 계정 묶음 포트(MergedAccounts 짝 가짜)와 시계뿐이다.
// - 호출 수 세기·장애 주입은 포트를 implements한 감싸기다(진짜 메모리 짝을 그대로 부른다).
// - 단언은 응답 전체(블록 목록의 순서·개수·칸 셋과 absorbed_orders)를 toEqual로 본다. 연장 3분은 정본 값, 창 2시간·상한 100은 계획 §3 [가정] 값을 숫자로 적었다(코드 상수를 가져오지 않는다).
// - '대표 먼저'를 계정 ID 글자 순과 가르려고 T1-⑧·T3-③·T5-①은 흡수 계정 ID가 글자 순으로 앞서는 짝(PRIMARY_BIG·ABSORBED_SMALL)을 쓴다(ticket 묶음 RV-02).
import * as grpc from '@grpc/grpc-js';
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { startPurchaseGrpcServer } from '../src/grpc-server.js';
import { MemoryAccountMergeReads } from '../src/modules/booking/adapters/memory-account-merge-reads.js';
import { AccountMergeCheck } from '../src/modules/booking/application/account-merge-check.js';
import type { AccountMergeReads, MergeHeldHold, MergePendingOrder, MergeSessionCandidate, MergeSessionReads, MergeSessionState } from '../src/modules/booking/domain/account-merge.js';
import type { OrderStatus } from '../src/modules/booking/domain/order.js';
import type { MergedAccounts } from '../src/modules/booking/domain/ports.js';
import { accountMergeCheckHandlers } from '../src/modules/booking/inbound/account-merge-check.grpc.js';
import { MemoryPurchaseSessionStore } from '../src/modules/inventory/index.js';
import { block, callCheckAccountMerge, mergeClientConstructor, mergeServiceDefinition, okResponse, PAYMENT_PENDING_ORDER, PURCHASE_SESSION, SEAT_HOLD } from './account-merge-grpc.js';
import { clientKeyOf } from './session-fixtures.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 정본 seat-hold.md §5 '시간 연장 정책': 1회에 한해 3분 연장(POL-012) */
const EXTENSION_MS = 3 * MINUTE;
/** 계획 §3 1: 원장 창 2시간 [가정](감독 결정 D-1) */
const WINDOW_MS = 2 * HOUR;
/** 지금(정본 예와 다른 값) */
const T = Date.parse('2026-12-19T19:43:00+09:00');
/** 세션 저장소에 세션을 여는 때(지금보다 앞. 부르기 직전에 세션 저장소 시계를 지금으로 옮긴다) */
const OPEN_LEAD_MS = 30 * MINUTE;
/** 살아 있는 홀드의 원장 만료(지금 + 4분) */
const ALIVE = T + 4 * MINUTE;
/** 원장에 잡힌 때(창 안) */
const HELD_AT = T - 5 * MINUTE;

const PRIMARY = '0190f3a1-7c2e-7a00-8000-00000006c101';
const ABSORBED = '0190f3a1-7c2e-7a00-8000-00000006c102';
const THIRD = '0190f3a1-7c2e-7a00-8000-00000006c103';
/** 흡수 계정에 앞서 합쳐진 계정(T4-④) */
const X_INTO_ABSORBED = '0190f3a1-7c2e-7a00-8000-00000006c104';
/** 대표 계정에 앞서 합쳐진 계정(T4-③) */
const Y_INTO_PRIMARY = '0190f3a1-7c2e-7a00-8000-00000006c105';
/** '대표 먼저'를 계정 ID 순과 가르는 짝: 흡수 계정 ID가 글자 순으로 앞선다 */
const PRIMARY_BIG = '0190f3a1-7c2e-7a00-8000-00000006c1ff';
const ABSORBED_SMALL = '0190f3a1-7c2e-7a00-8000-00000006c100';

const E1 = '0190f3a1-7c2e-7a00-8000-00000006ce01';
const E2 = '0190f3a1-7c2e-7a00-8000-00000006ce0a';
const E3 = '0190f3a1-7c2e-7a00-8000-00000006ce0b';

/** 결제 대기 여섯(감독 결정 D-3 (가), payment §3 상태 가운데 결제 승인이 끝나지 않은 것과 입금 대기) */
const PENDING: readonly OrderStatus[] = ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'UNKNOWN', 'AWAITING_DEPOSIT'];
/** 나머지 일곱(docs/data.md purchase_order.status 열셋 가운데) */
const NOT_PENDING: readonly OrderStatus[] = ['APPROVED', 'CONFIRMED', 'FAILED', 'EXPIRED', 'COMPENSATED', 'PARTIALLY_REFUNDED', 'REFUNDED'];

const CLIENT_KEY = clientKeyOf().text;

/** 계정 묶음 포트의 짝 가짜(MergedAccounts 계약: 최종 대표 + 그 대표에 흡수된 계정 오름차순, 이력이 없으면 [그 계정]. 실제는 DrizzleMergedAccounts, test-int/merged-account.int.test.ts) */
class MemoryMergedAccounts implements MergedAccounts {
  readonly #representativeOf = new Map<string, string>();
  merge(absorbed: string, representative: string): void {
    this.#representativeOf.set(absorbed, representative);
  }
  async accountIdsOf(accountId: string): Promise<readonly string[]> {
    let rep = accountId;
    for (let n = 0; n < 10 && this.#representativeOf.has(rep); n++) rep = this.#representativeOf.get(rep)!;
    const absorbed = [...this.#representativeOf].filter(([, r]) => r === rep).map(([a]) => a);
    return [rep, ...absorbed.sort()];
  }
}

type ReadsMethod = keyof AccountMergeReads;

/** 읽기 포트 호출 수를 세는 감싸기(진짜 메모리 짝을 그대로 부른다) */
class CountingReads implements AccountMergeReads {
  calls = 0;
  constructor(private readonly inner: AccountMergeReads) {}
  heldHolds(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeHeldHold[]> {
    this.calls++;
    return this.inner.heldHolds(i);
  }
  sessionCandidates(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeSessionCandidate[]> {
    this.calls++;
    return this.inner.sessionCandidates(i);
  }
  pendingOrders(i: { readonly accountId: string; readonly limit: number }): Promise<readonly MergePendingOrder[]> {
    this.calls++;
    return this.inner.pendingOrders(i);
  }
  visibleOrderCount(i: { readonly accountIds: readonly string[] }): Promise<number> {
    this.calls++;
    return this.inner.visibleOrderCount(i);
  }
}

/** 읽기 하나만 던지는 장애 주입 감싸기. 던지는 글에 계정 ID를 넣어 드라이버 오류(매개변수 값)를 흉내 낸다 */
class FailingReads implements AccountMergeReads {
  constructor(
    private readonly inner: AccountMergeReads,
    private readonly failOn: ReadsMethod,
    private readonly error: Error,
  ) {}
  heldHolds(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeHeldHold[]> {
    return this.failOn === 'heldHolds' ? Promise.reject(this.error) : this.inner.heldHolds(i);
  }
  sessionCandidates(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeSessionCandidate[]> {
    return this.failOn === 'sessionCandidates' ? Promise.reject(this.error) : this.inner.sessionCandidates(i);
  }
  pendingOrders(i: { readonly accountId: string; readonly limit: number }): Promise<readonly MergePendingOrder[]> {
    return this.failOn === 'pendingOrders' ? Promise.reject(this.error) : this.inner.pendingOrders(i);
  }
  visibleOrderCount(i: { readonly accountIds: readonly string[] }): Promise<number> {
    return this.failOn === 'visibleOrderCount' ? Promise.reject(this.error) : this.inner.visibleOrderCount(i);
  }
}

/** 세션 읽기 호출 수를 세거나(fail 없음) 던지는(fail 있음) 감싸기 */
class WrappedSessions implements MergeSessionReads {
  calls = 0;
  constructor(
    private readonly inner: MergeSessionReads,
    private readonly fail?: Error,
  ) {}
  read(sessionId: string): Promise<MergeSessionState | undefined> {
    this.calls++;
    return this.fail ? Promise.reject(this.fail) : this.inner.read(sessionId);
  }
}

/** 계정 묶음 읽기 호출 수를 세거나 던지는 감싸기 */
class WrappedAccounts implements MergedAccounts {
  calls = 0;
  constructor(
    private readonly inner: MergedAccounts,
    private readonly fail?: Error,
  ) {}
  accountIdsOf(accountId: string): Promise<readonly string[]> {
    this.calls++;
    return this.fail ? Promise.reject(this.fail) : this.inner.accountIdsOf(accountId);
  }
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

interface HoldSeed {
  accountId: string;
  eventId: string;
  status?: 'HELD' | 'RELEASED' | 'EXPIRED';
  kind?: 'FAN' | 'PRIORITY';
  heldAtMs?: number | null;
  expiresAtMs?: number;
  sessionId?: string;
}

/** 실제 gRPC 포트에 처리기를 올린다. 감싸기를 주지 않으면 메모리 짝을 그대로 쓴다 */
async function serve(
  o: {
    wrapReads?: (m: AccountMergeReads) => AccountMergeReads;
    wrapSessions?: (s: MergeSessionReads) => MergeSessionReads;
    wrapAccounts?: (a: MergedAccounts) => MergedAccounts;
  } = {},
) {
  const memory = new MemoryAccountMergeReads();
  const sessionClock = fakeClock({ now: T - OPEN_LEAD_MS });
  const sessionStore = new MemoryPurchaseSessionStore(sessionClock);
  const merged = new MemoryMergedAccounts();
  const errors: [string, unknown][] = [];
  const check = new AccountMergeCheck({
    reads: o.wrapReads ? o.wrapReads(memory) : memory,
    sessions: o.wrapSessions ? o.wrapSessions(sessionStore) : sessionStore,
    accounts: o.wrapAccounts ? o.wrapAccounts(merged) : merged,
    clock: fakeClock({ now: T }),
    holdExtensionMs: EXTENSION_MS,
  });
  const handlers = accountMergeCheckHandlers({ check: (i) => check.check(i) }, (method, err) => errors.push([method, err]));
  // real-time: 받는 층의 입력 검사·상태 코드·직렬화를 실제 grpc-js 경계로 본다(본보기 ticket-svc test/account-merge-check-grpc.test.ts, withdrawal-participant.grpc.test.ts). 루프백 빈 포트만 쓴다 F-05-11-merge-purchase
  const server = await startPurchaseGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: mergeServiceDefinition(), handlers }] });
  const Ctor = mergeClientConstructor();
  const client = new Ctor(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure());
  closers.push(async () => {
    client.close();
    await server.close();
  });

  const hold = (h: HoldSeed): void =>
    memory.putHold({
      accountId: h.accountId,
      eventId: h.eventId,
      status: h.status ?? 'HELD',
      kind: h.kind ?? 'FAN',
      heldAtMs: h.heldAtMs === undefined ? HELD_AT : h.heldAtMs,
      expiresAtMs: h.expiresAtMs ?? ALIVE,
      ...(h.sessionId !== undefined ? { sessionId: h.sessionId } : {}),
    });
  const order = (accountId: string, status: OrderStatus, orderId: string = randomUUID()): string => {
    memory.putOrder({ orderId, accountId, status });
    return orderId;
  };
  /** 세션 저장소에 구매 세션을 연다(최대 체류 = maxStayUntilMs) */
  const openSession = async (s: { jti: string; accountId: string; eventId: string; maxStayUntilMs: number }): Promise<void> => {
    const r = await sessionStore.open({
      jti: s.jti,
      accountId: s.accountId,
      loginSessionId: `login-${s.jti.slice(0, 8)}`,
      eventId: s.eventId,
      journeyId: randomUUID(),
      clientKey: CLIENT_KEY,
      expiresAtMs: s.maxStayUntilMs,
      firstUseDeadlineMs: sessionClock.now() + 5 * MINUTE,
      reissueUntilMs: s.maxStayUntilMs,
    });
    expect(r, '시험 준비: 세션을 열었다').toEqual({ kind: 'CREATED', startedAtMs: sessionClock.now() });
  };
  const call = (primary: unknown, absorbed: unknown) => {
    // 세션 저장소 시계를 지금(T)으로 옮긴다(유스케이스 시계와 같은 때)
    if (sessionClock.now() < T) sessionClock.advance(T - sessionClock.now());
    const req: Record<string, unknown> = {};
    if (primary !== undefined) req.primary_account_id = primary;
    if (absorbed !== undefined) req.absorbed_account_id = absorbed;
    return callCheckAccountMerge(client, req);
  };
  return { memory, merged, errors, hold, order, openSession, call };
}

describe('F-05-11-merge-purchase T1 좌석 홀드(SEAT_HOLD) [I-T31]', () => {
  test('F-05-11-merge-purchase T1-① I-T31 원장 만료가 지금 + 1ms인 대표 계정 HELD·FAN 행이면 그 회차로 막는다', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1, expiresAtMs: T + 1 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E1)], 0));
  });

  test('F-05-11-merge-purchase T1-② I-T31 원장 만료가 지금 − 3분 + 1ms면(1회 연장했으면 아직 살아 있다) 막는다', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1, expiresAtMs: T - EXTENSION_MS + 1 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E1)], 0));
  });

  test('F-05-11-merge-purchase T1-③ I-T31 원장 만료 + 연장 3분이 지금에 닿으면(만료 = 지금 − 3분) 좌석 홀드로 세지 않는다', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1, expiresAtMs: T - EXTENSION_MS });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test.each(['RELEASED', 'EXPIRED'] as const)('F-05-11-merge-purchase T1-④ I-T31 %s 행은 원장 만료가 1시간 뒤여도 막지 않는다', async (status) => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1, status, expiresAtMs: T + HOUR });
    s.hold({ accountId: ABSORBED, eventId: E2, status, expiresAtMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test('F-05-11-merge-purchase T1-⑤ I-T31 PRIORITY(우선 구매 보류) HELD 행은 원장 만료가 1시간 뒤여도 막지 않는다(감독 결정 D-1)', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1, kind: 'PRIORITY', expiresAtMs: T + HOUR });
    s.hold({ accountId: ABSORBED, eventId: E2, kind: 'PRIORITY', expiresAtMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test('F-05-11-merge-purchase T1-⑥ I-T31 같은 회차 좌석 셋·홀드 둘(만료가 다름)은 가장 늦은 만료로 판정해 블록 하나다(이른 것은 경계 밖, 늦은 것은 안)', async () => {
    const s = await serve();
    // 이른 홀드(좌석 둘, 만료 + 3분 = 지금)는 홀로면 세지 않는다. 늦은 홀드(좌석 하나)가 1ms 늦어 산다. 늦은 행을 가운데 심는다
    s.hold({ accountId: PRIMARY, eventId: E1, expiresAtMs: T - EXTENSION_MS });
    s.hold({ accountId: PRIMARY, eventId: E1, expiresAtMs: T - EXTENSION_MS + 1 });
    s.hold({ accountId: PRIMARY, eventId: E1, expiresAtMs: T - EXTENSION_MS });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E1)], 0));
  });

  test('F-05-11-merge-purchase T1-⑥ I-T31 같은 회차 살아 있는 행 셋도 블록 하나다', async () => {
    const s = await serve();
    for (let n = 0; n < 3; n++) s.hold({ accountId: PRIMARY, eventId: E2, expiresAtMs: ALIVE + n });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E2)], 0));
  });

  test('F-05-11-merge-purchase T1-⑦ I-T31 두 회차면 회차 ID 오름차순으로 둘이다', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E3 });
    s.hold({ accountId: PRIMARY, eventId: E1 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E1), block(SEAT_HOLD, PRIMARY, E3)], 0));
  });

  test('F-05-11-merge-purchase T1-⑧ I-T31 두 계정이 같은 회차를 잡았으면 계정마다 블록 하나, 대표 계정 먼저다(흡수 계정 ID가 글자 순으로 앞선다)', async () => {
    const s = await serve();
    s.hold({ accountId: ABSORBED_SMALL, eventId: E1 });
    s.hold({ accountId: PRIMARY_BIG, eventId: E1 });
    expect(await s.call(PRIMARY_BIG, ABSORBED_SMALL)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY_BIG, E1), block(SEAT_HOLD, ABSORBED_SMALL, E1)], 0));
  });

  // 시험 리뷰 RV-02: 원장 창 경계를 SEAT_HOLD 조회에서도 본다(유스케이스가 heldHolds에 넘기는 since = 지금 − 2시간, 계획 §3 1·M3)
  test('F-05-11-merge-purchase T1-⑨ I-T31 원장에 잡힌 때 = 지금 − 2시간인 HELD·FAN 행은 만료가 지금 + 4분이어도 창 밖이라 막지 않는다', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1, heldAtMs: T - WINDOW_MS, expiresAtMs: ALIVE });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test('F-05-11-merge-purchase T1-⑨ I-T31 원장에 잡힌 때 = 지금 − 2시간 + 1ms인 HELD·FAN 행은 창 안이라 그 회차로 막는다', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1, heldAtMs: T - WINDOW_MS + 1, expiresAtMs: ALIVE });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E1)], 0));
  });
});

describe('F-05-11-merge-purchase T2 구매 세션(PURCHASE_SESSION) [I-T31]', () => {
  const S = 'f05-11-purchase-session-s1';
  /** 대표 계정이 좌석을 놓은(RELEASED) FAN 행 하나, 세션 S */
  const released = (s: Awaited<ReturnType<typeof serve>>, o: Partial<HoldSeed> = {}) =>
    s.hold({ accountId: PRIMARY, eventId: E1, status: 'RELEASED', expiresAtMs: T - 10 * MINUTE, sessionId: S, ...o });

  test('F-05-11-merge-purchase T2-① I-T31 좌석을 놓은 행의 세션 S가 살아 있으면(계정 같음, 최대 체류 = 지금 + 1ms) 그 회차로 막는다', async () => {
    const s = await serve();
    released(s);
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T + 1 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(PURCHASE_SESSION, PRIMARY, E1)], 0));
  });

  test('F-05-11-merge-purchase T2-② I-T31 세션 키가 남아 있어도 최대 체류 = 지금이면 막지 않는다', async () => {
    const s = await serve();
    released(s);
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test('F-05-11-merge-purchase T2-③ I-T31 세션 S가 세션 저장소에 없으면(끝남·만료) 막지 않는다', async () => {
    const s = await serve();
    released(s);
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test('F-05-11-merge-purchase T2-④ I-T31 세션 S의 계정이 행의 계정과 다르면 막지 않는다', async () => {
    const s = await serve();
    released(s);
    await s.openSession({ jti: S, accountId: THIRD, eventId: E1, maxStayUntilMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test('F-05-11-merge-purchase T2-⑤ I-T31 세션 ID 없는 FAN 행과 PRIORITY 행은 후보가 아니라 세션 저장소를 부르지 않는다', async () => {
    let sessions: WrappedSessions | undefined;
    const s = await serve({ wrapSessions: (x) => (sessions = new WrappedSessions(x)) });
    s.hold({ accountId: PRIMARY, eventId: E1, status: 'RELEASED', expiresAtMs: T - 10 * MINUTE });
    s.hold({ accountId: PRIMARY, eventId: E2, status: 'RELEASED', kind: 'PRIORITY', expiresAtMs: T - 10 * MINUTE, sessionId: S });
    s.hold({ accountId: PRIMARY, eventId: E3, status: 'HELD', kind: 'PRIORITY', expiresAtMs: T + HOUR, sessionId: S });
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E2, maxStayUntilMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
    expect(sessions!.calls).toBe(0);
  });

  test('F-05-11-merge-purchase T2-⑥ I-T31 같은 회차에 살아 있는 세션 둘이면 블록 하나다', async () => {
    const s = await serve();
    const S2 = 'f05-11-purchase-session-s2';
    released(s);
    released(s, { sessionId: S2 });
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T + HOUR });
    await s.openSession({ jti: S2, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(PURCHASE_SESSION, PRIMARY, E1)], 0));
  });

  test('F-05-11-merge-purchase T2-⑦ I-T31 HELD 행이면서 세션도 살아 있으면 SEAT_HOLD와 PURCHASE_SESSION 둘 다 낸다', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1, status: 'HELD', expiresAtMs: ALIVE, sessionId: S });
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E1), block(PURCHASE_SESSION, PRIMARY, E1)], 0));
  });

  test('F-05-11-merge-purchase T2-⑧ I-T31 원장에 잡힌 때 = 지금 − 2시간인 행은 후보가 아니다(세션 읽기 0회)', async () => {
    let sessions: WrappedSessions | undefined;
    const s = await serve({ wrapSessions: (x) => (sessions = new WrappedSessions(x)) });
    released(s, { heldAtMs: T - WINDOW_MS });
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
    expect(sessions!.calls).toBe(0);
  });

  test('F-05-11-merge-purchase T2-⑧ I-T31 원장에 잡힌 때 = 지금 − 2시간 + 1ms인 행은 후보다(세션 읽기 1회, 막는다)', async () => {
    let sessions: WrappedSessions | undefined;
    const s = await serve({ wrapSessions: (x) => (sessions = new WrappedSessions(x)) });
    released(s, { heldAtMs: T - WINDOW_MS + 1 });
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(PURCHASE_SESSION, PRIMARY, E1)], 0));
    expect(sessions!.calls).toBe(1);
  });
});

describe('F-05-11-merge-purchase T3 결제 대기 주문(PAYMENT_PENDING_ORDER) [I-T31]', () => {
  test.each(PENDING)('F-05-11-merge-purchase T3-① I-T31 대표 계정의 %s 주문은 그 주문 ID로 막는다(감독 결정 D-3 (가))', async (status) => {
    const s = await serve();
    const o = s.order(PRIMARY, status);
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(PAYMENT_PENDING_ORDER, PRIMARY, o)], 0));
  });

  test.each(NOT_PENDING)('F-05-11-merge-purchase T3-② I-T31 대표 계정의 %s 주문은 막지 않는다', async (status) => {
    const s = await serve();
    s.order(PRIMARY, status);
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test('F-05-11-merge-purchase T3-③ I-T31 대표 둘·흡수 하나면 대표(주문 ID 오름차순) 다음 흡수다(흡수 계정 ID와 그 주문 ID가 글자 순으로 앞선다)', async () => {
    const s = await serve();
    const p2 = s.order(PRIMARY_BIG, 'ACCEPTED', '0190f3a1-7c2e-7a00-8000-00000006d0c2');
    const a1 = s.order(ABSORBED_SMALL, 'CREATED', '0190f3a1-7c2e-7a00-8000-00000006d0a1');
    const p1 = s.order(PRIMARY_BIG, 'UNKNOWN', '0190f3a1-7c2e-7a00-8000-00000006d0b1');
    // 흡수 계정의 CREATED 주문은 '내 주문'에 보이는 주문이라 absorbed_orders 1이다
    expect(await s.call(PRIMARY_BIG, ABSORBED_SMALL)).toEqual(
      okResponse([block(PAYMENT_PENDING_ORDER, PRIMARY_BIG, p1), block(PAYMENT_PENDING_ORDER, PRIMARY_BIG, p2), block(PAYMENT_PENDING_ORDER, ABSORBED_SMALL, a1)], 1),
    );
  });

  test('F-05-11-merge-purchase T3-④ I-T31 제3 계정의 결제 대기 주문은 막지 않는다', async () => {
    const s = await serve();
    for (const status of PENDING) s.order(THIRD, status);
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });
});

describe('F-05-11-merge-purchase T4 흡수 계정 주문 수(absorbed_orders) [I-T31]', () => {
  test('F-05-11-merge-purchase T4-① I-T31 흡수 계정의 CONFIRMED·REFUNDED·CREATED 하나씩이면 3이다(결제 대기도 센다)', async () => {
    const s = await serve();
    s.order(ABSORBED, 'CONFIRMED');
    s.order(ABSORBED, 'REFUNDED');
    const created = s.order(ABSORBED, 'CREATED');
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(PAYMENT_PENDING_ORDER, ABSORBED, created)], 3));
  });

  test('F-05-11-merge-purchase T4-② I-T31 흡수 계정의 EXPIRED 주문은 세지 않는다', async () => {
    const s = await serve();
    s.order(ABSORBED, 'EXPIRED');
    s.order(ABSORBED, 'EXPIRED');
    s.order(ABSORBED, 'FAILED');
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 1));
  });

  test('F-05-11-merge-purchase T4-③ I-T31 대표 계정과 대표 계정에 앞서 합쳐진 계정의 주문은 세지 않는다', async () => {
    const s = await serve();
    s.merged.merge(Y_INTO_PRIMARY, PRIMARY);
    s.order(PRIMARY, 'CONFIRMED');
    s.order(PRIMARY, 'REFUNDED');
    s.order(Y_INTO_PRIMARY, 'CONFIRMED');
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 0));
  });

  test('F-05-11-merge-purchase T4-④ I-T31 흡수 계정에 앞서 합쳐진 계정 X의 주문도 센다(흡수 계정의 계정 묶음, 감독 결정 D-4 (가))', async () => {
    const s = await serve();
    s.merged.merge(X_INTO_ABSORBED, ABSORBED);
    s.order(X_INTO_ABSORBED, 'CONFIRMED');
    s.order(X_INTO_ABSORBED, 'PARTIALLY_REFUNDED');
    s.order(ABSORBED, 'REFUNDED');
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 3));
  });

  test('F-05-11-merge-purchase T4-④ I-T31 흡수 계정에 앞서 합쳐진 계정 X의 결제 대기 주문은 수에는 들지만 블록은 내지 않는다(두 계정 ID만 본다, 계획 §3 4 [가정])', async () => {
    const s = await serve();
    s.merged.merge(X_INTO_ABSORBED, ABSORBED);
    s.order(X_INTO_ABSORBED, 'CREATED');
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 1));
  });

  test('F-05-11-merge-purchase T4-⑤ I-T31 아무것도 없으면 absorbed_orders: 0이고 칸이 있다', async () => {
    const s = await serve();
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toEqual({ code: 'OK', value: { blocks: [], absorbed_orders: 0 } });
    // 기본값 채움으로 칸이 있다(identity toCheckResult는 칸이 없거나 숫자가 아니면 0으로 읽지만, 계약 응답에는 늘 싣는다)
    expect(JSON.stringify(r)).toContain('"absorbed_orders":0');
  });
});

describe('F-05-11-merge-purchase T5 순서·상한·글자 [I-T31]', () => {
  test('F-05-11-merge-purchase T5-① I-T31 세 사유가 다 있으면 SEAT_HOLD → PURCHASE_SESSION → PAYMENT_PENDING_ORDER, 사유 안에서는 대표 먼저(흡수 계정 ID가 글자 순으로 앞선다)', async () => {
    const s = await serve();
    const S = 'f05-11-purchase-session-t5';
    // 심는 차례를 답의 차례와 다르게 둔다
    const oa = s.order(ABSORBED_SMALL, 'AWAITING_DEPOSIT', '0190f3a1-7c2e-7a00-8000-00000006d0a1');
    const op = s.order(PRIMARY_BIG, 'RESERVED', '0190f3a1-7c2e-7a00-8000-00000006d0b1');
    s.hold({ accountId: ABSORBED_SMALL, eventId: E1, status: 'RELEASED', expiresAtMs: T - 10 * MINUTE, sessionId: S });
    await s.openSession({ jti: S, accountId: ABSORBED_SMALL, eventId: E1, maxStayUntilMs: T + HOUR });
    s.hold({ accountId: ABSORBED_SMALL, eventId: E1 });
    s.hold({ accountId: PRIMARY_BIG, eventId: E3 });
    expect(await s.call(PRIMARY_BIG, ABSORBED_SMALL)).toEqual(
      okResponse(
        [block(SEAT_HOLD, PRIMARY_BIG, E3), block(SEAT_HOLD, ABSORBED_SMALL, E1), block(PURCHASE_SESSION, ABSORBED_SMALL, E1), block(PAYMENT_PENDING_ORDER, PRIMARY_BIG, op), block(PAYMENT_PENDING_ORDER, ABSORBED_SMALL, oa)],
        1,
      ),
    );
  });

  test('F-05-11-merge-purchase T5-② I-T31 상한은 사유마다다: 결제 대기 주문 정확히 100과 좌석 홀드 하나면 블록 101개가 모두 온다', async () => {
    const s = await serve();
    const orders: string[] = [];
    for (let n = 0; n < 100; n++) orders.push(s.order(PRIMARY, PENDING[n % PENDING.length]!));
    s.hold({ accountId: PRIMARY, eventId: E2 });
    // 사유 합계로 100에서 자르면 마지막 결제 대기 블록이 빠진다(계획 M11)
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E2), ...[...orders].sort().map((o) => block(PAYMENT_PENDING_ORDER, PRIMARY, o))], 0));
  });

  test('F-05-11-merge-purchase T5-③ I-T31 대표 계정 결제 대기 주문이 101이면 주문 ID 오름차순 앞 100개만 준다', async () => {
    const s = await serve();
    const orders: string[] = [];
    for (let n = 0; n < 101; n++) orders.push(s.order(PRIMARY, PENDING[n % PENDING.length]!));
    const sorted = [...orders].sort();
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toEqual(okResponse(sorted.slice(0, 100).map((o) => block(PAYMENT_PENDING_ORDER, PRIMARY, o)), 0));
    expect(JSON.stringify(r)).not.toContain(sorted[100]!);
  });

  // 시험 리뷰 RV-01: 상한 100은 두 계정 합계다(계획 §3 6 '사유마다 100개, 넘으면 §3 5 순서의 앞 100개'). 계정마다 100으로 자르면 아래 둘이 실패한다
  test('F-05-11-merge-purchase T5-③ I-T31 결제 대기 주문이 대표 60·흡수 60이면 블록은 두 계정 합쳐 정확히 100개(대표 60 다음 흡수 앞 40)이고 absorbed_orders는 상한과 무관한 60이다', async () => {
    const s = await serve();
    const primaryOrders: string[] = [];
    const absorbedOrders: string[] = [];
    // 두 계정 주문을 번갈아 심는다(심는 차례가 답의 차례와 다르게)
    for (let n = 0; n < 60; n++) {
      absorbedOrders.push(s.order(ABSORBED, PENDING[n % PENDING.length]!));
      primaryOrders.push(s.order(PRIMARY, PENDING[(n + 3) % PENDING.length]!));
    }
    const absorbedSorted = [...absorbedOrders].sort();
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toEqual(
      okResponse(
        [...[...primaryOrders].sort().map((o) => block(PAYMENT_PENDING_ORDER, PRIMARY, o)), ...absorbedSorted.slice(0, 40).map((o) => block(PAYMENT_PENDING_ORDER, ABSORBED, o))],
        60,
      ),
    );
    // 흡수 계정의 뒤 20(주문 ID 오름차순 41~60번째)은 없다
    for (const o of absorbedSorted.slice(40)) expect(JSON.stringify(r)).not.toContain(o);
  });

  test('F-05-11-merge-purchase T5-③ I-T31 좌석 홀드 회차가 대표 100·흡수 1이면 블록은 대표 100개뿐이고 흡수 계정 블록이 잘린다', async () => {
    const s = await serve();
    const events: string[] = [];
    for (let n = 0; n < 100; n++) {
      const eventId = randomUUID();
      events.push(eventId);
      s.hold({ accountId: PRIMARY, eventId });
    }
    const absorbedEvent = randomUUID();
    s.hold({ accountId: ABSORBED, eventId: absorbedEvent });
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toEqual(okResponse([...events].sort().map((e) => block(SEAT_HOLD, PRIMARY, e)), 0));
    expect(JSON.stringify(r)).not.toContain(absorbedEvent);
  });

  test('F-05-11-merge-purchase T5-③ I-T31 대표 계정 좌석 홀드 회차가 101이면 회차 ID 오름차순 앞 100개만 준다', async () => {
    const s = await serve();
    const events: string[] = [];
    for (let n = 0; n < 101; n++) {
      const eventId = randomUUID();
      events.push(eventId);
      s.hold({ accountId: PRIMARY, eventId });
    }
    const sorted = [...events].sort();
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toEqual(okResponse(sorted.slice(0, 100).map((e) => block(SEAT_HOLD, PRIMARY, e)), 0));
    expect(JSON.stringify(r)).not.toContain(sorted[100]!);
  });

  test('F-05-11-merge-purchase T5-④ I-T31 사유 글자는 계약 enum 이름 그대로이고, 아무것도 없으면 { blocks: [], absorbed_orders: 0 }이다', async () => {
    const s = await serve();
    const S = 'f05-11-purchase-session-t5-4';
    const o = s.order(PRIMARY, 'CREATED');
    s.hold({ accountId: PRIMARY, eventId: E1, sessionId: S });
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T + HOUR });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual({
      code: 'OK',
      value: {
        blocks: [
          { reason: 'MERGE_BLOCK_REASON_SEAT_HOLD', account_id: PRIMARY, ref_id: E1 },
          { reason: 'MERGE_BLOCK_REASON_PURCHASE_SESSION', account_id: PRIMARY, ref_id: E1 },
          { reason: 'MERGE_BLOCK_REASON_PAYMENT_PENDING_ORDER', account_id: PRIMARY, ref_id: o },
        ],
        absorbed_orders: 0,
      },
    });
    const empty = await serve();
    expect(await empty.call(PRIMARY, ABSORBED)).toEqual({ code: 'OK', value: { blocks: [], absorbed_orders: 0 } });
  });
});

describe('F-05-11-merge-purchase T6 입력 [I-T31]', () => {
  /** 세 포트 호출 수를 함께 센다 */
  async function counted() {
    let reads: CountingReads | undefined;
    let sessions: WrappedSessions | undefined;
    let accounts: WrappedAccounts | undefined;
    const s = await serve({
      wrapReads: (m) => (reads = new CountingReads(m)),
      wrapSessions: (x) => (sessions = new WrappedSessions(x)),
      wrapAccounts: (a) => (accounts = new WrappedAccounts(a)),
    });
    // 올바른 입력이면 세 포트가 모두 불리도록 세션 후보 하나와 주문을 심는다
    const S = 'f05-11-purchase-session-t6';
    s.hold({ accountId: PRIMARY, eventId: E1, status: 'RELEASED', expiresAtMs: T - 10 * MINUTE, sessionId: S });
    s.order(ABSORBED, 'CONFIRMED');
    return { s, counts: () => ({ reads: reads!.calls, sessions: sessions!.calls, accounts: accounts!.calls }) };
  }

  const bad: readonly [string, unknown, unknown][] = [
    ['대표 빈 값', '', ABSORBED],
    ['대표 공백만', '   ', ABSORBED],
    ['대표 칸 없음', undefined, ABSORBED],
    ['대표 UUID 아님', 'not-a-uuid', ABSORBED],
    ['대표 UUID 뒤 글자 붙음', `${PRIMARY}0`, ABSORBED],
    ['흡수 빈 값', PRIMARY, ''],
    ['흡수 공백만', PRIMARY, ' \t '],
    ['흡수 칸 없음', PRIMARY, undefined],
    ['흡수 UUID 아님', PRIMARY, '0190f3a1-7c2e-7a00-8000-zzzzzzzzzzzz'],
  ];

  test.each(bad)('F-05-11-merge-purchase T6-① I-T31 %s는 INVALID_ARGUMENT이고 읽기 포트·세션 저장소·계정 묶음을 부르지 않는다(③)', async (_name, primary, absorbed) => {
    const { s, counts } = await counted();
    expect(await s.call(primary, absorbed)).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(counts()).toEqual({ reads: 0, sessions: 0, accounts: 0 });
  });

  test.each([
    ['같은 값', PRIMARY, PRIMARY],
    ['대소문자만 다름', PRIMARY, PRIMARY.toUpperCase()],
    ['공백만 다름', PRIMARY, ` ${PRIMARY}\t`],
  ])('F-05-11-merge-purchase T6-② I-T31 두 계정이 같으면(%s) INVALID_ARGUMENT이고 읽기 포트·세션 저장소·계정 묶음을 부르지 않는다(③)', async (_name, primary, absorbed) => {
    const { s, counts } = await counted();
    expect(await s.call(primary, absorbed)).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(counts()).toEqual({ reads: 0, sessions: 0, accounts: 0 });
  });

  test('F-05-11-merge-purchase T6-③ I-T31 올바른 입력이면 세 포트를 부른다(호출 수 세기 감싸기가 실제로 센다)', async () => {
    const { s, counts } = await counted();
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([], 1));
    const c = counts();
    expect(c.reads).toBeGreaterThan(0);
    expect(c.sessions).toBe(1);
    expect(c.accounts).toBeGreaterThan(0);
  });

  test('F-05-11-merge-purchase T6-④ I-T31 대문자·앞뒤 공백 UUID도 받아 소문자로 부른 것과 같은 답을 준다', async () => {
    const s = await serve();
    s.hold({ accountId: PRIMARY, eventId: E1 });
    const o = s.order(ABSORBED, 'ACCEPTED');
    const expected = okResponse([block(SEAT_HOLD, PRIMARY, E1), block(PAYMENT_PENDING_ORDER, ABSORBED, o)], 1);
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(expected);
    expect(await s.call(` ${PRIMARY.toUpperCase()}\t`, `  ${ABSORBED.toUpperCase()} `)).toEqual(expected);
  });
});

describe('F-05-11-merge-purchase T7 실패는 막는 쪽 [I-T31]', () => {
  const S = 'f05-11-purchase-session-t7';
  /** 세 사유와 주문 수가 모두 나올 상태(실패가 없으면 OK와 블록 셋) */
  async function seedAll(s: Awaited<ReturnType<typeof serve>>): Promise<string> {
    s.hold({ accountId: PRIMARY, eventId: E1, sessionId: S });
    const o = s.order(PRIMARY, 'CREATED');
    s.order(ABSORBED, 'CONFIRMED');
    await s.openSession({ jti: S, accountId: PRIMARY, eventId: E1, maxStayUntilMs: T + HOUR });
    return o;
  }
  const errorWithIds = () => new Error(`connection terminated: params ${PRIMARY},${ABSORBED}`);
  type Failure = 'heldHolds' | 'sessionCandidates' | 'pendingOrders' | 'visibleOrderCount' | 'sessions.read' | 'accounts.accountIdsOf';
  const FAILURES: readonly Failure[] = ['heldHolds', 'sessionCandidates', 'pendingOrders', 'visibleOrderCount', 'sessions.read', 'accounts.accountIdsOf'];
  async function failing(failOn: Failure, error: Error) {
    return serve({
      ...(failOn === 'sessions.read'
        ? { wrapSessions: (x: MergeSessionReads) => new WrappedSessions(x, error) }
        : failOn === 'accounts.accountIdsOf'
          ? { wrapAccounts: (a: MergedAccounts) => new WrappedAccounts(a, error) }
          : { wrapReads: (m: AccountMergeReads) => new FailingReads(m, failOn, error) }),
    });
  }

  test('F-05-11-merge-purchase T7-① I-T31 실패를 넣지 않은 같은 상태는 OK와 세 사유다(아래 실패 시험의 기준)', async () => {
    const s = await serve();
    const o = await seedAll(s);
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E1), block(PURCHASE_SESSION, PRIMARY, E1), block(PAYMENT_PENDING_ORDER, PRIMARY, o)], 1));
  });

  test.each(FAILURES)('F-05-11-merge-purchase T7-① I-T31 %s가 던지면 INTERNAL이고 OK·빈 목록으로 답하지 않는다', async (failOn) => {
    const s = await failing(failOn, errorWithIds());
    await seedAll(s);
    const r = await s.call(PRIMARY, ABSORBED);
    expect(r).toMatchObject({ code: 'INTERNAL' });
    expect(r.code).not.toBe('OK');
  });

  test.each(FAILURES)('F-05-11-merge-purchase T7-② I-T31 %s 실패 응답 details에 두 계정 ID가 없고 onError는 CheckAccountMerge로 한 번 불린다', async (failOn) => {
    const error = errorWithIds();
    const s = await failing(failOn, error);
    await seedAll(s);
    const r = await s.call(PRIMARY.toUpperCase(), ABSORBED.toUpperCase());
    expect(r.code).toBe('INTERNAL');
    // 응답(details 포함)에 두 계정 ID가 소문자로도 대문자로도 없다
    const text = JSON.stringify(r).toLowerCase();
    for (const id of [PRIMARY, ABSORBED]) expect(text).not.toContain(id);
    expect(s.errors).toEqual([['CheckAccountMerge', error]]);
  });

  test('F-05-11-merge-purchase T7-③ I-T31 세션 후보가 없으면 세션 저장소가 던지게 해 두어도 부르지 않아 OK다', async () => {
    let sessions: WrappedSessions | undefined;
    const s = await serve({ wrapSessions: (x) => (sessions = new WrappedSessions(x, errorWithIds())) });
    s.hold({ accountId: PRIMARY, eventId: E1 });
    expect(await s.call(PRIMARY, ABSORBED)).toEqual(okResponse([block(SEAT_HOLD, PRIMARY, E1)], 0));
    expect(sessions!.calls).toBe(0);
  });
});
