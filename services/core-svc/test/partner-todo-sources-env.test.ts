// F-07-12-todo-addr 단위 시험: 할 일 카드 원천 주소(환경 값)가 빠졌을 때 partnerTodoSourcesFromEnv가 무엇을 조립하는지 본다.
// 계획 docs/review/plans/F-07-12-todo-addr.md §2 AD-02(거부)·AD-04, §3. 결정 ADR-0506 결정 3(원천 하나가 실패하면 그 칸만 null).
// 시험 담당이 구현 전에 썼다(ADR-0372). 주소가 있는 원천을 실제로 부르는 경우(AD-01·AD-02 값·AD-03·AD-05)는 포트를 열어야 해서
// test-int/partner-todo-sources-env.int.test.ts에 있다(TA-V08). 여기서는 주소 있는 원천을 부르지 않으므로 연결이 생기지 않는다(gRPC 채널은 첫 호출 때 잇는다).
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, type PartnerTodoSources, partnerTodoSourcesFromEnv, type Production } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet } from './support.js';

/** 계획 §3의 반환 모양. 구현 전 타입(missing이 없을 수 있음)도 담기게 missing을 느슨하게 받고, 늘 배열인지는 단언으로 본다 */
interface Assembled {
  sources?: PartnerTodoSources & { close(): void };
  missing?: readonly string[];
}
type Source = 'payment' | 'identity' | 'ticket';

const ENV_OF = { payment: 'PEAKET_PAYMENT_GRPC_ADDR', identity: 'PEAKET_IDENTITY_GRPC_URL', ticket: 'PEAKET_TICKET_GRPC_URL' } as const;
const ALL: readonly Source[] = ['payment', 'identity', 'ticket'];
/** 부르지 않는 주소(이름 풀이도 하지 않는다) */
const FULL = { [ENV_OF.payment]: 'payment.invalid:50051', [ENV_OF.identity]: 'identity.invalid:50051', [ENV_OF.ticket]: 'ticket.invalid:50052' };
const NOW_MS = Date.parse('2026-12-21T03:00:00.000Z');

const call: Record<Source, (s: PartnerTodoSources) => Promise<unknown>> = {
  payment: (s) => s.settlementDisputeSummary(randomUUID()),
  identity: (s) => s.pendingStaffInvitationCount(randomUUID()),
  ticket: (s) => s.openGateFlagCount([randomUUID()]),
};

const opened: { close(): void }[] = [];
function assemble(env: Record<string, string | undefined>): Assembled {
  const r: Assembled = partnerTodoSourcesFromEnv(env, 'service');
  if (r.sources) opened.push(r.sources);
  return r;
}
function sourcesOf(r: Assembled): PartnerTodoSources {
  if (!r.sources) throw new Error(`원천이 조립되지 않았다(missing: ${JSON.stringify(r.missing)})`);
  return r.sources;
}

let svc: Awaited<ReturnType<typeof createService>> | undefined;
afterEach(async () => {
  await svc?.close();
  svc = undefined;
  for (const s of opened.splice(0)) s.close();
});

describe('F-07-12-todo-addr 원천 주소가 빠진 조립', () => {
  test.each<{ no: string; absent: Source[] }>([
    { no: '①', absent: ['payment'] },
    { no: '②', absent: ['identity'] },
    { no: '③', absent: ['ticket'] },
    { no: '④', absent: ['payment', 'identity'] },
    { no: '⑤', absent: ['payment', 'ticket'] },
    { no: '⑥', absent: ['identity', 'ticket'] },
  ])('F-07-12-todo-addr AD-02 $no 주소 없는 원천($absent)은 이름이 missing에 남고 그 메서드는 네트워크 없이 UNAVAILABLE로 거부한다', async ({ absent }) => {
    const r = assemble({ ...FULL, ...Object.fromEntries(absent.map((s) => [ENV_OF[s], undefined])) });
    expect([...(r.missing ?? [])].sort()).toEqual(absent.map((s) => ENV_OF[s]).sort());
    const sources = sourcesOf(r);
    for (const s of absent) {
      // 입출력(연결·이름 풀이)을 기다리면 setImmediate가 먼저 끝난다. 거부가 그보다 앞서야 네트워크를 거치지 않은 것이다
      const outcome = await Promise.race([
        call[s](sources).then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        ),
        new Promise<'입출력을 기다림'>((resolve) => setImmediate(() => resolve('입출력을 기다림'))),
      ]);
      expect(outcome, s).toEqual({ error: expect.any(Error) });
      expect(outcome, s).toMatchObject({ error: { code: grpc.status.UNAVAILABLE } });
    }
  });

  test('F-07-12-todo-addr AD-02 ⑦ 빈 문자열 주소는 없는 것으로 본다(이름은 missing에, 메서드는 UNAVAILABLE)', async () => {
    const r = assemble({ ...FULL, [ENV_OF.ticket]: '' });
    expect(r.missing).toEqual(['PEAKET_TICKET_GRPC_URL']);
    await expect(call.ticket(sourcesOf(r))).rejects.toMatchObject({ code: grpc.status.UNAVAILABLE });
  });

  test('F-07-12-todo-addr AD-02 ⑧ 모양이 틀린 주소는 다른 주소가 빠져 있어도 조립할 때 던진다(계획 §3)', () => {
    expect(() => assemble({ ...FULL, [ENV_OF.payment]: 'payment-svc-grpc' })).toThrow(/PEAKET_PAYMENT_GRPC_ADDR/);
    expect(() => assemble({ ...FULL, [ENV_OF.payment]: 'payment-svc-grpc', [ENV_OF.ticket]: undefined })).toThrow(/PEAKET_PAYMENT_GRPC_ADDR/);
  });

  test.each([
    { no: '①', name: '값이 없음', env: {} },
    { no: '②', name: '빈 문자열', env: { [ENV_OF.payment]: '', [ENV_OF.identity]: '', [ENV_OF.ticket]: '' } },
  ])('F-07-12-todo-addr AD-04 $no 셋 다 없으면($name) sources가 없고 missing은 이름 셋이다', ({ env }) => {
    const r = assemble(env);
    expect(r.sources).toBeUndefined();
    expect([...(r.missing ?? [])].sort()).toEqual(ALL.map((s) => ENV_OF[s]).sort());
  });

  test('F-07-12-todo-addr AD-04 ③ 셋 다 없는 조립의 할 일 카드는 200·세 칸 null이고 원천 지표를 남기지 않는다', async () => {
    const repo = new MemoryCatalogRepository();
    const tenant = randomUUID();
    const id = randomUUID();
    // type-escape: 시험용 행은 선택 칸을 느슨하게 넣는다(partner-todo.http.test.ts seed와 같은 방식) F-07-12-todo-addr
    repo.productions.set(id, { id, promoterId: tenant, placeId: null, title: '공연', genre: '콘서트', saleReview: 'REJECTED', saleApprovedAt: null, saleSubmittedAt: null, rejectionReason: null, createdAt: new Date('2026-10-01T00:00:00Z'), suspensionReasonCode: null } as unknown as Production);
    const { sources } = assemble({});
    const identity = new FakeIdentity();
    svc = await createService({
      name: 'core-svc',
      module: AppModule.register({ memory: true, catalog: repo, ...(sources ? { partnerTodoSources: sources } : {}) }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: NOW_MS }),
      logDestination: quiet(),
      adminAuthz: identity,
    });
    const r = await svc.http.inject({ method: 'GET', url: '/v1/partner/todo-summary', headers: identity.partner(tenant, 'partner_admin') });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.payload)).toEqual({
      asOf: new Date(NOW_MS).toISOString(),
      rejectedSaleReviewCount: 1,
      settlementDisputeDueCount: null,
      settlementDisputeEarliestDueAt: null,
      openGateFlagCount: null,
      pendingStaffInvitationCount: null,
    });
    const metrics = String((await svc.management.inject({ method: 'GET', url: '/metrics' })).payload);
    // 지표 화면 자체는 읽혔는지 먼저 보고, 그 안에 원천 지표의 표본이 없는지 본다
    expect(metrics).toContain('# TYPE ');
    expect(metrics.split('\n').filter((l) => l.startsWith('partner_todo_source_total{'))).toEqual([]);
  });
});
