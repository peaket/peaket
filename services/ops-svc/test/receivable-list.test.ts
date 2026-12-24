// F07C ④·⑤ ops 미수금 목록 HTTP·payment 어댑터 시험(F-07-15-cursor, GAT-130, J-T32, settlement §7·§9, guidelines §3).
// ④는 실제 Fastify 경로(`GET /v1/ops/receivables`)로 limit·cursor·status 전달, nextCursor 응답, 400 경계를 본다.
// ⑤는 HttpPayoutPaymentClient를 fetch 경계에서만 바꿔 쿼리 직렬화와 nextCursor 모양 닫힘(503)을 본다.
// 구현 전에는 ops가 cursor·status를 안 넘기고 nextCursor:null을 주며, 어댑터는 배열만 읽어 실패한다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { HttpPayoutPaymentClient, type PayoutPaymentClient } from '../src/modules/payouts/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-09T06:00:00.000Z');
const BASE = 'http://payment-svc:8080';
const TOKEN = 'internal-token';

const RECEIVABLE = {
  receivableId: '0194f065-0000-7000-8000-000000000001',
  promoterId: '0194f065-0000-7000-8000-0000000000f1',
  pg: 'TOSS',
  cause: 'REFUND_AFTER_PAYOUT',
  amount: 100_000,
  remaining: 100_000,
  status: 'OPEN',
  createdAt: '2026-12-01T03:00:00.000Z',
};

type SeenCall = { limit: number; cursor?: string | undefined; status?: readonly string[] | undefined };

/** ④용 payment 대역. 새 계약은 { items, nextCursor } 페이지다(계획 §3.3) */
class FakePayments implements PayoutPaymentClient {
  readonly calls: SeenCall[] = [];
  page: { items: Record<string, unknown>[]; nextCursor: string | null } = { items: [RECEIVABLE], nextCursor: 'c2' };

  async createBatch(): Promise<never> {
    throw new Error('F07C ④는 지급 묶음을 만들지 않는다');
  }
  async listBatches() {
    return [];
  }
  async getBatchDetail() {
    return { batch: { batchId: '', pg: 'TOSS' as const, pgStore: 'STANDARD' as const, payoutDate: '', totalAmount: 0, statementCount: 0, status: '' }, statements: [], payouts: [], holds: [], kycNotices: [] };
  }
  async approveBatch(): Promise<never> {
    throw new Error('F07C ④는 승인하지 않는다');
  }
  async executeBatch(): Promise<never> {
    throw new Error('F07C ④는 실행하지 않는다');
  }
  async releaseBatch() {
    throw new Error('F07C ④는 풀지 않는다');
  }
  async recordPortoneExecution(): Promise<never> {
    throw new Error('F07C ④는 포트원 실행을 기록하지 않는다');
  }
  async listStatements() {
    return [];
  }
  async listReceivables(filter: SeenCall) {
    this.calls.push({ ...filter });
    return this.page;
  }
  async listCircuits() {
    return { items: [{ pg: 'TOSS' as const, state: 'closed' as const }] };
  }
  async collectGuarantee() {
    throw new Error('F07C ④는 보증을 충당하지 않는다');
  }
}

const identity = new FakeIdentity();
const audit = new MemoryAuditChain();
const payments = new FakePayments();
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-receivable-list',
    module: AppModule.register({ memory: true, auditChain: audit, payouts: { payments } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 120_000);

afterAll(async () => {
  await svc?.close();
});

beforeEach(() => {
  payments.calls.length = 0;
  payments.page = { items: [RECEIVABLE], nextCursor: 'c2' };
});

const get = (role: 'viewer' | 'operator' | 'commander' | 'cs_agent', query = '') =>
  svc.http.inject({ method: 'GET', url: `/v1/ops/receivables${query}`, headers: identity.ops(role) });

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

describe('F07C ④ ops 미수금 목록 HTTP', () => {
  test('F07C ④ viewer·operator·commander는 limit·cursor·status를 payment에 그대로 넘기고 nextCursor를 돌려준다', async () => {
    for (const role of ['viewer', 'operator', 'commander'] as const) {
      payments.calls.length = 0;
      const r = await get(role, '?limit=2&cursor=c1&status=OPEN,BILLED');
      expect(r.statusCode, role).toBe(200);
      expect(r.headers['cache-control'], role).toBe('no-store');
      expect(payments.calls, role).toEqual([{ limit: 2, cursor: 'c1', status: ['OPEN', 'BILLED'] }]);
      expect(json(r), role).toEqual({ items: [RECEIVABLE], nextCursor: 'c2' });
    }

    // 쉼표 중복은 줄인다(계획 §3.2).
    payments.calls.length = 0;
    expect((await get('viewer', '?limit=2&status=OPEN,BILLED,OPEN')).statusCode).toBe(200);
    expect(payments.calls.at(-1)?.status).toEqual(['OPEN', 'BILLED']);

    // 상태를 생략하면 전체다(payment에 status를 보내지 않는다).
    payments.calls.length = 0;
    expect((await get('viewer', '?limit=2')).statusCode).toBe(200);
    expect(payments.calls.at(-1)).toEqual({ limit: 2 });
  });

  test('J-T27 CS 역할(cs_agent·cs_lead)은 정산서·미수금·지급 묶음 목록과 묶음 상세를 읽지 못하고 payment를 부르지 않는다 [ASVS v5.0.0-8.2.1]', async () => {
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      for (const path of ['settlements', 'receivables', 'payout-batches', 'payout-batches/0194c000-0000-7000-8000-00000000b001']) {
        const res = await svc.http.inject({ method: 'GET', url: `/v1/ops/${path}`, headers: identity.ops(role) });
        expect({ role, path, code: res.statusCode }).toEqual({ role, path, code: 403 });
      }
    }
    expect(payments.calls).toEqual([]);
  });

  test('J-T27 [ASVS v5.0.0-15.3.7] 정산서·미수금·지급 묶음 목록은 같은 조건을 두 번 보내면 400 invalid-query이고 payment를 부르지 않는다', async () => {
    const calls = payments.calls.length;
    for (const path of ['settlements?pg=TOSS&pg=PORTONE', 'settlements?status=HELD&status=PAID', 'settlements?limit=1&limit=2', 'receivables?status=OPEN&status=BILLED', 'receivables?cursor=a&cursor=b', 'payout-batches?payoutDate=2026-12-01&payoutDate=2026-12-02', 'payout-batches?status=PAID&status=PAID']) {
      const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/${path}`, headers: identity.ops('operator') });
      expect(r.statusCode, path).toBe(400);
      expect(JSON.parse(r.payload).type, path).toMatch(/\/invalid-query$/);
    }
    expect(payments.calls).toHaveLength(calls);
  });

  test('F07C ④ limit·status·cursor 경계는 payment를 부르지 않고 400 invalid-query다', async () => {
    for (const query of ['?limit=0', '?limit=101', '?limit=2.5', '?limit=abc', '?status=CLOSED', '?status=OPEN,CLOSED', '?status=', '?cursor=']) {
      payments.calls.length = 0;
      const r = await get('viewer', query);
      expect(r.statusCode, query).toBe(400);
      expect(json(r).type, query).toContain('invalid-query');
      expect(payments.calls.length, `${query}가 payment를 불렀다`).toBe(0);
    }
  });
});

type Seen = { url: string; method: string; token: string | null };

/** fetch 경계만 바꾼다. 요청은 실제 Request로 다시 읽어 어댑터가 보낸 그대로를 남긴다 */
const stubFetch = (reply: () => Response): Seen[] => {
  const seen: Seen[] = [];
  vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const req = new Request(input, init);
    seen.push({ url: req.url, method: req.method, token: req.headers.get('x-peaket-internal-token') });
    return reply();
  });
  return seen;
};

const jsonResponse = (status: number, body: unknown, type = 'application/json'): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });

describe('F07P ④ ops 미수금 목록의 파트너 이름 통과', () => {
  // ops는 payment 페이지를 모양 검사 없이 넘긴다(계획 §3.3). 그래서 이름은 이미 지나가고,
  // 이 시험은 구현이 이름을 지우거나 null을 다른 값으로 바꾸지 않는지 고정하는 회귀 시험이다.
  test('F07P ④ payment가 준 promoterName을 그대로 싣고 null도 지우지 않으며 no-store다', async () => {
    const named = { ...RECEIVABLE, receivableId: '0194f065-0000-7000-8000-000000000002', promoterName: '피켓 공연' };
    const unnamed = { ...RECEIVABLE, receivableId: '0194f065-0000-7000-8000-000000000003', promoterName: null };
    const page = { items: [named, unnamed], nextCursor: 'c2' };

    for (const role of ['viewer', 'operator', 'commander'] as const) {
      payments.calls.length = 0;
      payments.page = page;
      const r = await get(role, '?limit=2');
      expect(r.statusCode, role).toBe(200);
      expect(r.headers['cache-control'], role).toBe('no-store');
      expect(json(r), role).toEqual(page);
      expect(payments.calls, role).toEqual([{ limit: 2 }]);
    }
  });
});

describe('F07C ⑤ ops payment 어댑터', () => {
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  test('F07C ⑤ 어댑터는 limit·cursor·status를 내부 쿼리에 싣고 { items, nextCursor }를 그대로 돌려준다', async () => {
    const page = { items: [RECEIVABLE], nextCursor: 'c2' };
    const seen = stubFetch(() => jsonResponse(200, page));
    const client = new HttpPayoutPaymentClient(BASE, TOKEN);

    const out = await client.listReceivables({ limit: 2, cursor: 'c1', status: ['OPEN', 'BILLED'] });

    expect(out).toEqual(page);
    expect(seen).toHaveLength(1);
    const url = new URL(seen[0]!.url);
    expect(url.pathname).toBe('/internal/v1/settlements/receivables');
    expect(url.searchParams.get('limit')).toBe('2');
    expect(url.searchParams.get('cursor')).toBe('c1');
    expect(url.searchParams.get('status')).toBe('OPEN,BILLED');
    expect(seen[0]!.method).toBe('GET');
    expect(seen[0]!.token).toBe(TOKEN);
  });

  test('F07C ⑤ nextCursor가 빈 문자열·숫자·없음이거나 items가 배열이 아니면 503 payout-dependency-unavailable이다', async () => {
    const broken = [
      { items: [], nextCursor: '' },
      { items: [], nextCursor: 7 },
      { items: [] },
      { items: 'not-an-array', nextCursor: null },
      { items: [], nextCursor: undefined },
    ];
    for (const body of broken) {
      stubFetch(() => jsonResponse(200, body));
      const client = new HttpPayoutPaymentClient(BASE, TOKEN);
      await expect(client.listReceivables({ limit: 2 }), JSON.stringify(body)).rejects.toMatchObject({
        status: 503,
        type: expect.stringMatching(/\/payout-dependency-unavailable$/),
      });
    }
  });

  test('F07C ⑤ payment 400은 그 상태·종류 그대로 전하고 5xx는 503으로 닫는다', async () => {
    stubFetch(() =>
      jsonResponse(400, { type: 'https://peaket.example/problems/invalid-query', status: 400, title: '미수금 목록 조건이 맞지 않습니다' }, 'application/problem+json'),
    );
    const client = new HttpPayoutPaymentClient(BASE, TOKEN);
    await expect(client.listReceivables({ limit: 2, cursor: 'broken' })).rejects.toMatchObject({
      status: 400,
      type: expect.stringMatching(/\/invalid-query$/),
    });

    stubFetch(() => jsonResponse(500, { type: 'https://peaket.example/problems/internal-error', status: 500, title: '일시적인 오류입니다' }, 'application/problem+json'));
    // HttpPayoutPaymentClient는 만들 때 fetch를 잡으므로 대역을 바꾼 뒤 새로 만든다.
    const after500 = new HttpPayoutPaymentClient(BASE, TOKEN);
    await expect(after500.listReceivables({ limit: 2 })).rejects.toMatchObject({
      status: 503,
      type: expect.stringMatching(/\/payout-dependency-unavailable$/),
    });
  });
});

describe('FIXPT ④ ops payment 어댑터 응답 모양 오류의 정본 title·detail', () => {
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  test('FIXPT ④ 깨진 페이지는 503 payout-dependency-unavailable이고 정본 title과 응답 모양 detail을 싣는다', async () => {
    stubFetch(() => jsonResponse(200, { items: [], nextCursor: '' }));
    const client = new HttpPayoutPaymentClient(BASE, TOKEN);

    const error: unknown = await client.listReceivables({ limit: 2 }).then(
      () => {
        throw new Error('깨진 페이지를 성공으로 돌려줬다');
      },
      (e: unknown) => e,
    );

    expect(error).toMatchObject({
      status: 503,
      type: expect.stringMatching(/\/payout-dependency-unavailable$/),
      title: '지급 서비스에 연결하지 못했습니다',
      detail: '미수금 목록 응답 모양이 맞지 않습니다',
    });
  });
});
