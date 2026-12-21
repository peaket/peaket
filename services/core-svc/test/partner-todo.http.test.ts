// F-07-12-todo core-svc 몫 시험: GET /v1/partner/todo-summary가 원천 셋(payment·identity·ticket)을 함께 불러 세 칸을 채우고,
// 원천 하나가 실패·지연·모르는 답이면 그 칸만 null로 두는지, 대상 회차 목록과 지표를 본다.
// 계획 docs/review/plans/F-07-12-todo.md §2 AC-01·AC-05·AC-06·AC-07·AC-09·AC-10, §5, §6. 결정 ADR-0506.
// 정본: openapi PartnerTodoSummary(정본 서비스가 답하지 않은 칸은 null), docs/design/d5 §6.2(SCR-062 할 일 카드).
// 시험 담당이 구현 전에 썼다(ADR-0372). 원천 포트 PartnerTodoSources, AppModule.register의 partnerTodoSources,
// 저장소 partnerTodoEventIds는 아직 없다. 계획 §6이 적은 자리(partner-home.http.test.ts)는 1,100줄이 넘고 서비스 하나를
// 모든 시험이 나눠 써서, 시험마다 새 서비스와 원천 대역이 필요한 이 묶음은 이 파일에 따로 둔다.
// - 진짜: core-svc HTTP 경로·PartnerHomeRead 집계·MemoryCatalogRepository(대상 회차 읽기)·지표.
// - 바꿔 끼운 것: 원천 포트 PartnerTodoSources(메모리 대역). 서비스 사이 경계라 mock-policy 허용 목록 안이고,
//   진짜 gRPC 어댑터와의 행동 짝은 test-int/partner-todo-sources.grpc.int.test.ts가 원천 세 서비스의 진짜 처리기로 본다.
// - 원천 상한 1초 [가정]은 setTimeout으로 잰다고 보고 가짜 시계(setTimeout·clearTimeout만)로 진행한다(TA-V04·V06).
// - 원천을 넘기지 않은 조립은 지금처럼 세 칸이 null이다(partner-home.http.test.ts PH-08, test-int partner-home S-T42 ⑤가 그대로 지킨다).
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, type Production } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet } from './support.js';

/** 계획 §5의 core-svc 포트 PartnerTodoSources와 같은 모양(구현이 catalog index에서 내보낸다). 실패는 거부된 Promise다 */
interface PartnerTodoSources {
  settlementDisputeSummary(promoterId: string): Promise<{ dueCount: number; earliestDueAt: Date | null }>;
  pendingStaffInvitationCount(promoterId: string): Promise<number>;
  openGateFlagCount(eventIds: readonly string[]): Promise<number>;
}

const NOW_MS = Date.parse('2026-12-21T03:00:00.000Z');
const DAY = 86_400_000;
const DUE_AT = new Date(NOW_MS + 2 * DAY + 123);

type Answer<T> = { value: T } | { error: Error } | { hang: true };

/** 원천 대역: 부른 인자를 모으고, 정한 답(값·실패·끝없이 기다림)을 낸다 */
class SourcesDouble implements PartnerTodoSources {
  readonly calls = { payment: [] as string[], identity: [] as string[], ticket: [] as string[][] };
  constructor(
    private readonly answers: {
      payment?: Answer<{ dueCount: number; earliestDueAt: Date | null }>;
      identity?: Answer<number>;
      ticket?: Answer<number>;
    } = {},
  ) {}
  #answer<T>(a: Answer<T> | undefined, fallback: T): Promise<T> {
    if (a === undefined) return Promise.resolve(fallback);
    if ('value' in a) return Promise.resolve(a.value);
    if ('error' in a) return Promise.reject(a.error);
    return new Promise<T>(() => {});
  }
  settlementDisputeSummary(promoterId: string) {
    this.calls.payment.push(promoterId);
    return this.#answer(this.answers.payment, { dueCount: 2, earliestDueAt: DUE_AT });
  }
  pendingStaffInvitationCount(promoterId: string) {
    this.calls.identity.push(promoterId);
    return this.#answer(this.answers.identity, 1);
  }
  openGateFlagCount(eventIds: readonly string[]) {
    this.calls.ticket.push([...eventIds]);
    return this.#answer(this.answers.ticket, 3);
  }
}

/** gRPC 오류처럼 code를 단 실패(UNAVAILABLE = 14) */
const grpcError = (code: number, message: string) => Object.assign(new Error(message), { code });

interface World {
  repo: MemoryCatalogRepository;
  tenant: string;
  other: string;
  /** 대상이어야 하는 이 테넌트 회차 */
  targetEvents: string[];
}

/** 공연 하나와 회차를 넣는다(partner-home.http.test.ts seedProduction과 같은 방식: 끝 시각은 details.event.endsAt) */
function seed(repo: MemoryCatalogRepository, tenant: string, saleReview: Production['saleReview'], events: { startsAt: number; endsAt: number }[]): string[] {
  const id = randomUUID();
  // type-escape: 시험용 행은 선택 칸을 느슨하게 넣는다(partner-home.http.test.ts와 같은 방식) F-07-12-todo
  repo.productions.set(id, { id, promoterId: tenant, placeId: null, title: `공연-${id.slice(0, 8)}`, genre: '콘서트', saleReview, saleApprovedAt: null, saleSubmittedAt: null, rejectionReason: null, createdAt: new Date('2026-10-01T00:00:00Z'), suspensionReasonCode: null } as unknown as Production);
  return events.map((e) => {
    const eventId = randomUUID();
    repo.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt: new Date(e.startsAt - 30 * DAY), startsAt: new Date(e.startsAt), status: 'SCHEDULED' });
    repo.details.set(eventId, { event: { endsAt: new Date(e.endsAt) } });
    return eventId;
  });
}

function world(): World {
  const repo = new MemoryCatalogRepository();
  const tenant = randomUUID();
  const other = randomUUID();
  const upcoming = seed(repo, tenant, 'APPROVED', [{ startsAt: NOW_MS + 10 * DAY, endsAt: NOW_MS + 10 * DAY + 2 * 3_600_000 }]);
  // 끝난 지 29일: 대상. 끝난 지 31일: 대상 아님(ADR-0506 결정 2, 30일 [가정])
  const recent = seed(repo, tenant, 'APPROVED', [
    { startsAt: NOW_MS - 29 * DAY - 2 * 3_600_000, endsAt: NOW_MS - 29 * DAY },
    { startsAt: NOW_MS - 31 * DAY - 2 * 3_600_000, endsAt: NOW_MS - 31 * DAY },
  ]);
  // 반려 공연 하나(rejectedSaleReviewCount 1). 회차는 앞으로 있어 대상이다
  const rejected = seed(repo, tenant, 'REJECTED', [{ startsAt: NOW_MS + 20 * DAY, endsAt: NOW_MS + 20 * DAY + 3_600_000 }]);
  // 다른 테넌트의 앞으로 있을 회차: 목록에 들면 안 된다
  seed(repo, other, 'APPROVED', [{ startsAt: NOW_MS + 5 * DAY, endsAt: NOW_MS + 5 * DAY + 3_600_000 }]);
  return { repo, tenant, other, targetEvents: [...upcoming, recent[0]!, ...rejected] };
}

const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>> | undefined;

async function start(repo: MemoryCatalogRepository, sources: PartnerTodoSources) {
  // 원천 포트는 구현 전이라 옵션 타입에 없다. 변수로 넘겨 남는 칸 검사를 피한다(구현 뒤에는 정식 옵션이다)
  const options = { memory: true as const, catalog: repo, partnerTodoSources: sources };
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register(options),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  return svc;
}

afterEach(async () => {
  vi.useRealTimers();
  await svc?.close();
  svc = undefined;
});

const todo = (s: NonNullable<typeof svc>, tenant: string, extra: { url?: string; headers?: Record<string, string> } = {}) =>
  s.http.inject({ method: 'GET', url: extra.url ?? '/v1/partner/todo-summary', headers: { ...identity.partner(tenant, 'partner_admin'), ...(extra.headers ?? {}) } });
const body = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

/** partner_todo_source_total{source,result}의 지금 값(없으면 0). 이름표 차례와 다른 이름표(service 등)에 매이지 않는다 */
async function sourceCount(s: NonNullable<typeof svc>, source: string, result: string): Promise<number> {
  const text = String((await s.management.inject({ method: 'GET', url: '/metrics' })).payload);
  let total = 0;
  for (const line of text.split('\n')) {
    const m = /^partner_todo_source_total\{([^}]*)\}\s+([0-9.e+]+)$/.exec(line.trim());
    if (!m) continue;
    const labels = Object.fromEntries([...m[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    if (labels.source === source && labels.result === result) total += Number(m[2]);
  }
  return total;
}
async function snapshot(s: NonNullable<typeof svc>) {
  const out: Record<string, number> = {};
  for (const source of ['payment', 'identity', 'ticket'])
    for (const result of ['ok', 'error', 'timeout', 'too_many_events']) out[`${source}.${result}`] = await sourceCount(s, source, result);
  return out;
}
const delta = (before: Record<string, number>, after: Record<string, number>) =>
  Object.fromEntries(Object.entries(after).flatMap(([k, v]) => (v - (before[k] ?? 0) !== 0 ? [[k, v - (before[k] ?? 0)]] : [])));

describe('F-07-12-todo core 할 일 카드 원천 집계', () => {
  test('F-07-12-todo AC-01 ⑦ AC-09 ① 원천 셋이 답하면 세 칸을 채우고 원천마다 ok를 한 번씩 센다', async () => {
    const w = world();
    const sources = new SourcesDouble();
    const s = await start(w.repo, sources);
    const before = await snapshot(s);
    const r = await todo(s, w.tenant);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(body(r)).toEqual({
      asOf: new Date(NOW_MS).toISOString(),
      rejectedSaleReviewCount: 1,
      settlementDisputeDueCount: 2,
      settlementDisputeEarliestDueAt: DUE_AT.toISOString(),
      openGateFlagCount: 3,
      pendingStaffInvitationCount: 1,
    });
    expect(delta(before, await snapshot(s))).toEqual({ 'payment.ok': 1, 'identity.ok': 1, 'ticket.ok': 1 });
  });

  test('F-07-12-todo AC-01 ⑧ 이의 기간 안 정산서가 0건이면 0과 null 기한이다(null 칸과 다르다)', async () => {
    const w = world();
    const s = await start(w.repo, new SourcesDouble({ payment: { value: { dueCount: 0, earliestDueAt: null } }, identity: { value: 0 }, ticket: { value: 0 } }));
    const b = body(await todo(s, w.tenant));
    expect(b).toMatchObject({ settlementDisputeDueCount: 0, settlementDisputeEarliestDueAt: null, openGateFlagCount: 0, pendingStaffInvitationCount: 0 });
  });

  test('F-07-12-todo AC-05 ① payment가 실패하면 정산 두 칸만 null이고 200, 나머지는 채운다. AC-09 ② payment error를 센다', async () => {
    const w = world();
    const s = await start(w.repo, new SourcesDouble({ payment: { error: grpcError(14, 'payment-svc UNAVAILABLE') } }));
    const before = await snapshot(s);
    const r = await todo(s, w.tenant);
    expect(r.statusCode).toBe(200);
    expect(body(r)).toEqual({
      asOf: new Date(NOW_MS).toISOString(),
      rejectedSaleReviewCount: 1,
      settlementDisputeDueCount: null,
      settlementDisputeEarliestDueAt: null,
      openGateFlagCount: 3,
      pendingStaffInvitationCount: 1,
    });
    expect(delta(before, await snapshot(s))).toEqual({ 'payment.error': 1, 'identity.ok': 1, 'ticket.ok': 1 });
  });

  test('F-07-12-todo AC-05 ② 셋 다 실패해도 200이고 rejectedSaleReviewCount는 채운다', async () => {
    const w = world();
    const s = await start(
      w.repo,
      new SourcesDouble({ payment: { error: grpcError(14, 'down') }, identity: { error: grpcError(13, 'internal') }, ticket: { error: new Error('connect ECONNREFUSED') } }),
    );
    const before = await snapshot(s);
    const r = await todo(s, w.tenant);
    expect(r.statusCode).toBe(200);
    expect(body(r)).toEqual({
      asOf: new Date(NOW_MS).toISOString(),
      rejectedSaleReviewCount: 1,
      settlementDisputeDueCount: null,
      settlementDisputeEarliestDueAt: null,
      openGateFlagCount: null,
      pendingStaffInvitationCount: null,
    });
    expect(delta(before, await snapshot(s))).toEqual({ 'payment.error': 1, 'identity.error': 1, 'ticket.error': 1 });
  });

  test('F-07-12-todo AC-05 ③ 모르는 답(음수·소수·숫자 아님·기한 없는 1건)은 그 칸만 null이고 error로 센다', async () => {
    const w = world();
    const s = await start(
      w.repo,
      new SourcesDouble({
        payment: { value: { dueCount: 1, earliestDueAt: null } },
        identity: { value: -1 },
        ticket: { value: 1.5 },
      }),
    );
    const before = await snapshot(s);
    const r = await todo(s, w.tenant);
    expect(r.statusCode).toBe(200);
    expect(body(r)).toMatchObject({ rejectedSaleReviewCount: 1, settlementDisputeDueCount: null, settlementDisputeEarliestDueAt: null, openGateFlagCount: null, pendingStaffInvitationCount: null });
    expect(delta(before, await snapshot(s))).toEqual({ 'payment.error': 1, 'identity.error': 1, 'ticket.error': 1 });

    // 숫자가 아닌 개수도 같다(gRPC 답을 옮긴 어댑터가 칸을 빠뜨린 경우)
    const w2 = world();
    await svc?.close();
    // type-escape: 어댑터가 숫자 아닌 값을 옮긴 경우를 흉내 낸다(포트 타입은 number라 일부러 어긴다) F-07-12-todo
    const stringCount = '3' as unknown as number;
    const s2 = await start(w2.repo, new SourcesDouble({ identity: { value: Number.NaN }, ticket: { value: stringCount } }));
    const b2 = body(await todo(s2, w2.tenant));
    expect(b2).toMatchObject({ settlementDisputeDueCount: 2, pendingStaffInvitationCount: null, openGateFlagCount: null });
  });

  test('F-07-12-todo AC-06 ① 세 원천을 함께 부르고, 답하지 않는 원천은 상한(1초 [가정]) 뒤 그 칸만 null이며 timeout으로 센다', async () => {
    const w = world();
    const sources = new SourcesDouble({ payment: { hang: true } });
    const s = await start(w.repo, sources);
    const before = await snapshot(s);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let done = false;
    const pending = todo(s, w.tenant).then((r) => {
      done = true;
      return r;
    });
    // 999ms: 아직 상한 전이다. 세 원천이 모두 불렸어야 한다(차례로 부르면 payment가 끝나지 않아 나머지 둘이 불리지 않는다)
    await vi.advanceTimersByTimeAsync(999);
    expect({ payment: sources.calls.payment.length, identity: sources.calls.identity.length, ticket: sources.calls.ticket.length }).toEqual({ payment: 1, identity: 1, ticket: 1 });
    expect(done).toBe(false);
    // 상한 + 여유(500ms [가정]) 안에 답한다
    await vi.advanceTimersByTimeAsync(501);
    vi.useRealTimers();
    expect(done).toBe(true);
    const r = await pending;
    expect(r.statusCode).toBe(200);
    expect(body(r)).toMatchObject({ rejectedSaleReviewCount: 1, settlementDisputeDueCount: null, settlementDisputeEarliestDueAt: null, openGateFlagCount: 3, pendingStaffInvitationCount: 1 });
    expect(delta(before, await snapshot(s))).toEqual({ 'payment.timeout': 1, 'identity.ok': 1, 'ticket.ok': 1 });
  });

  test('F-07-12-todo AC-07 ④ 원천에는 세션 테넌트만 넘긴다(쿼리·머리의 다른 테넌트는 무시한다)', async () => {
    const w = world();
    const sources = new SourcesDouble();
    const s = await start(w.repo, sources);
    const r = await todo(s, w.tenant, {
      url: `/v1/partner/todo-summary?tenantId=${w.other}&promoterId=${w.other}`,
      headers: { 'x-tenant-id': w.other, 'x-peaket-tenant-id': w.other, 'x-promoter-id': w.other },
    });
    // 이 경로는 쿼리 칸을 받지 않고 모르는 칸을 무시한다(지금 트리에서 200). 세션 테넌트로만 불러야 한다
    expect(r.statusCode).toBe(200);
    expect(sources.calls.payment).toEqual([w.tenant]);
    expect(sources.calls.identity).toEqual([w.tenant]);
    expect(sources.calls.ticket).toHaveLength(1);
    expect(new Set(sources.calls.ticket[0])).toEqual(new Set(w.targetEvents));
    // 쿼리 없이 머리만 넣어도 세션 테넌트다
    const sources2 = new SourcesDouble();
    await svc?.close();
    const s2 = await start(w.repo, sources2);
    const r2 = await todo(s2, w.tenant, { headers: { 'x-tenant-id': w.other, 'x-peaket-tenant-id': w.other } });
    expect(r2.statusCode).toBe(200);
    expect(sources2.calls.payment).toEqual([w.tenant]);
    expect(sources2.calls.identity).toEqual([w.tenant]);
    expect(sources2.calls.ticket).toHaveLength(1);
    expect(new Set(sources2.calls.ticket[0])).toEqual(new Set(w.targetEvents));
  });
});

describe('F-07-12-todo AC-10 이상 표시 대상 회차', () => {
  test('F-07-12-todo AC-10 ① 이 테넌트의 앞으로 있을 회차와 끝난 지 30일 안 회차만 넘긴다(31일 전·다른 테넌트 회차 제외)', async () => {
    const w = world();
    const sources = new SourcesDouble();
    const s = await start(w.repo, sources);
    expect((await todo(s, w.tenant)).statusCode).toBe(200);
    expect(sources.calls.ticket).toHaveLength(1);
    expect(sources.calls.ticket[0]!.length).toBe(w.targetEvents.length);
    expect(new Set(sources.calls.ticket[0])).toEqual(new Set(w.targetEvents));
  });

  test('F-07-12-todo AC-10 ② 대상 회차가 0개면 ticket을 부르지 않고 0이다(다른 두 원천은 부른다)', async () => {
    const repo = new MemoryCatalogRepository();
    const lonely = randomUUID();
    // 회차 없는 공연과 끝난 지 40일 된 회차만 있다
    seed(repo, lonely, 'DRAFT', []);
    seed(repo, lonely, 'APPROVED', [{ startsAt: NOW_MS - 40 * DAY - 3_600_000, endsAt: NOW_MS - 40 * DAY }]);
    const sources = new SourcesDouble();
    const s = await start(repo, sources);
    const before = await snapshot(s);
    const r = await todo(s, lonely);
    expect(r.statusCode).toBe(200);
    expect(body(r)).toMatchObject({ rejectedSaleReviewCount: 0, openGateFlagCount: 0, settlementDisputeDueCount: 2, pendingStaffInvitationCount: 1 });
    expect(sources.calls.ticket).toEqual([]);
    expect(sources.calls.payment).toEqual([lonely]);
    expect(sources.calls.identity).toEqual([lonely]);
    const d = delta(before, await snapshot(s));
    expect(d['ticket.ok'] ?? 0).toBe(0);
    expect(d['ticket.error'] ?? 0).toBe(0);
  });

  test('F-07-12-todo AC-10 ③ 대상 회차 500개는 한 번에 넘기고, 501개면 ticket을 부르지 않고 null이며 too_many_events로 센다', async () => {
    const repo = new MemoryCatalogRepository();
    const big = randomUUID();
    const bigger = randomUUID();
    const upcoming = (i: number) => ({ startsAt: NOW_MS + (i + 1) * 3_600_000, endsAt: NOW_MS + (i + 2) * 3_600_000 });
    const five00 = seed(repo, big, 'APPROVED', Array.from({ length: 500 }, (_, i) => upcoming(i)));
    seed(repo, bigger, 'APPROVED', Array.from({ length: 501 }, (_, i) => upcoming(i)));
    const sources = new SourcesDouble();
    const s = await start(repo, sources);

    const ok = await todo(s, big);
    expect(ok.statusCode).toBe(200);
    expect(body(ok).openGateFlagCount).toBe(3);
    expect(sources.calls.ticket).toHaveLength(1);
    expect(new Set(sources.calls.ticket[0])).toEqual(new Set(five00));

    const before = await snapshot(s);
    const over = await todo(s, bigger);
    expect(over.statusCode).toBe(200);
    expect(body(over)).toMatchObject({ openGateFlagCount: null, settlementDisputeDueCount: 2, pendingStaffInvitationCount: 1 });
    expect(sources.calls.ticket).toHaveLength(1);
    expect(delta(before, await snapshot(s))).toEqual({ 'ticket.too_many_events': 1, 'payment.ok': 1, 'identity.ok': 1 });
  });
});

describe('F-07-12-todo AC-10 메모리 저장소 대상 회차 읽기', () => {
  test('F-07-12-todo AC-10 ④ partnerTodoEventIds는 테넌트의 앞으로 있을 회차와 끝난 지 30일 안 회차 ID만 준다', async () => {
    const w = world();
    const read = (w.repo as MemoryCatalogRepository & { partnerTodoEventIds?: (tenantId: string, now: Date) => Promise<string[]> }).partnerTodoEventIds;
    if (typeof read !== 'function') throw new Error('MemoryCatalogRepository.partnerTodoEventIds가 없다');
    const ids = await read.call(w.repo, w.tenant, new Date(NOW_MS));
    expect(new Set(ids)).toEqual(new Set(w.targetEvents));
    expect(ids).toHaveLength(w.targetEvents.length);
    await expect(read.call(w.repo, randomUUID(), new Date(NOW_MS))).resolves.toEqual([]);
  });
});
