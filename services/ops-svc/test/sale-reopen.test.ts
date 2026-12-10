// core 재승인 뒤 판매 중지 표시 풀기(F-07-4, ADR-0123 결정 5).
// ops 내부 경로가 purchase → queue 내부 RESUME을 부르고, 실패는 던져 core가 경고·정비 재시도로 남기게 한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock, type ExternalRequest } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { HttpSaleReopen, SALE_REOPEN_REASON, saleReopenCommandId } from '../src/adapters/http-sale-reopen.js';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { COMMAND_STORE, MemoryCommandStore, type NewCommand, type SaleReopenPort } from '../src/modules/commands/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T01:00:00.000Z');

interface Call {
  provider: string;
  params?: ExternalRequest['params'];
  body: Record<string, unknown>;
}

function clients(options: { purchaseStatus?: number; queueStatus?: number } = {}, calls: Call[] = []) {
  const one = (provider: string, status: number) => ({
    request: async (r: ExternalRequest) => {
      const body = JSON.parse(typeof r.body === 'string' ? r.body : '{}') as Record<string, unknown>;
      calls.push({ provider, ...(r.params !== undefined ? { params: r.params } : {}), body });
      return new Response(JSON.stringify({ eventId: String(r.params?.eventId ?? ''), suspended: false, revision: 7 }), { status, headers: { 'content-type': 'application/json' } });
    },
  });
  return { purchase: one('purchase-svc', options.purchaseStatus ?? 200), queue: one('queue-svc', options.queueStatus ?? 200) };
}

describe('F-07-4 판매 중지 표시 풀기 어댑터', () => {
  test('회차마다 purchase → queue 순서로 RESUME을 보내고, purchase 판 번호를 queue에 넘긴다', async () => {
    const calls: Call[] = [];
    const c = clients({}, calls);
    const adapter = new HttpSaleReopen(c.purchase, c.queue, 'it-token');
    await adapter.reopen({ productionId: 'prod-1', eventIds: ['ev-1', 'ev-2'] });
    expect(calls.map((x) => `${x.provider}:${String(x.params?.eventId)}`)).toEqual(['purchase-svc:ev-1', 'queue-svc:ev-1', 'purchase-svc:ev-2', 'queue-svc:ev-2']);
    expect(calls[0]!.body).toMatchObject({ action: 'RESUME', reason: SALE_REOPEN_REASON });
    expect(calls[1]!.body).toMatchObject({ action: 'RESUME', reason: SALE_REOPEN_REASON, revision: 7, commandId: calls[0]!.body.commandId });
    // 같은 공연·회차는 다시 풀어도 같은 명령 ID라 purchase 저장소가 두 번째 쓰기를 하지 않는다(멱등)
    expect(calls[0]!.body.commandId).toBe(saleReopenCommandId('prod-1', 'ev-1'));
    const firstCommandIds = calls.map((c) => c.body.commandId);
    await adapter.reopen({ productionId: 'prod-1', eventIds: ['ev-1', 'ev-2'] });
    expect(calls.slice(4).map((c) => c.body.commandId)).toEqual(firstCommandIds);
  });

  test('purchase가 실패하면 queue를 부르지 않고 던진다', async () => {
    const calls: Call[] = [];
    const c = clients({ purchaseStatus: 503 }, calls);
    const adapter = new HttpSaleReopen(c.purchase, c.queue, 'it-token');
    await expect(adapter.reopen({ productionId: 'prod-1', eventIds: ['ev-1'] })).rejects.toThrow('purchase-svc sale reopen 503');
    expect(calls.map((x) => x.provider)).toEqual(['purchase-svc']);
  });

  test('queue가 실패하면 던져 core가 경고·정비 재시도로 남긴다', async () => {
    const calls: Call[] = [];
    const c = clients({ queueStatus: 500 }, calls);
    const adapter = new HttpSaleReopen(c.purchase, c.queue, 'it-token');
    await expect(adapter.reopen({ productionId: 'prod-1', eventIds: ['ev-1'] })).rejects.toThrow('queue-svc sale reopen 500');
    expect(calls.map((x) => x.provider)).toEqual(['purchase-svc', 'queue-svc']);
  });
});

class RecordingReopen implements SaleReopenPort {
  readonly calls: { productionId: string; eventIds: readonly string[] }[] = [];
  async reopen(q: { productionId: string; eventIds: readonly string[] }): Promise<void> {
    this.calls.push({ productionId: q.productionId, eventIds: [...q.eventIds] });
  }
}

const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterEach(async () => {
  for (const svc of opened.splice(0)) await svc.close();
});

async function harness(reopen?: SaleReopenPort) {
  const identity = new FakeIdentity();
  const audit = new MemoryAuditChain();
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: audit, ...(reopen ? { commandExtras: { saleReopen: reopen } } : {}) }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
  return svc;
}

const reopenRequest = (svc: Awaited<ReturnType<typeof harness>>, body: unknown) =>
  svc.http.inject({ method: 'POST', url: '/internal/v1/sale-suspensions/reopen', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });

describe('F-07-4 판매 중지 표시 풀기 내부 HTTP', () => {
  test('core가 보낸 회차를 purchase·queue 포트로 넘기고, 같은 회차를 다시 보내도 멱등이다', async () => {
    const reopen = new RecordingReopen();
    const svc = await harness(reopen);
    const productionId = randomUUID();
    const eventIds = [randomUUID(), randomUUID()];
    const first = await reopenRequest(svc, { productionId, eventIds });
    expect(first.statusCode, first.payload).toBe(200);
    expect(JSON.parse(first.payload)).toEqual({ reopened: 2 });
    const second = await reopenRequest(svc, { productionId, eventIds });
    expect(second.statusCode, second.payload).toBe(200);
    expect(reopen.calls).toEqual([
      { productionId, eventIds },
      { productionId, eventIds },
    ]);
  });

  test('모르는 칸·모양이 틀린 본문은 400이고 포트를 부르지 않는다', async () => {
    const reopen = new RecordingReopen();
    const svc = await harness(reopen);
    const bad = await reopenRequest(svc, { productionId: randomUUID(), eventIds: [], extra: true });
    expect(bad.statusCode).toBe(400);
    expect(reopen.calls).toEqual([]);
  });

  test('포트를 잇지 않은 조립은 503이다(core는 경고·정비 재시도로 남긴다)', async () => {
    const svc = await harness();
    const r = await reopenRequest(svc, { productionId: randomUUID(), eventIds: [randomUUID()] });
    expect(r.statusCode).toBe(503);
  });
});

// 재개 표시 풀기 거절(ADR-0412, F-07-4 계획 '잔여 2026-12-03 ②'). 정비가 승인 상태를 읽은 뒤 새 판매 중지가 집행되면(purchase·queue를 막은 뒤
// core를 내리기 전) 풀기가 그 새 표시를 풀 수 있었다(ADR-0401 남는 위험). 판매 중지 화면은 공연의 취소 아닌 회차마다 SALE_STOP을 만든다
function memoryStore(svc: Awaited<ReturnType<typeof harness>>): MemoryCommandStore {
  const found: unknown = svc.app.get(COMMAND_STORE);
  if (!(found instanceof MemoryCommandStore)) throw new Error('메모리 조립의 명령 저장소가 아니다');
  return found;
}

/** 판매 중지·재개·규모 명령 한 줄. TWO면 승인 대기, ONE이면 승인됨(실행 전)이다 */
async function saleCommand(store: MemoryCommandStore, type: 'SALE_STOP' | 'SALE_RESUME' | 'SCALE_CHANGE', eventId: string, approvalMode: 'ONE' | 'TWO'): Promise<string> {
  const commandId = randomUUID();
  const input: NewCommand = {
    commandId,
    type,
    reason: '시험용 판매 중지·재개',
    params: type === 'SCALE_CHANGE' ? { eventId, scale: 'MEDIUM', reason: '규모 올리기' } : { eventId, reasonCode: 'FRAUD_SUSPECTED' },
    requestedBy: randomUUID(),
    requestedRole: 'operator',
    eventId,
    nowMs: NOW,
    approvalMode,
  };
  await store.insert(input);
  return commandId;
}

const CONFLICT = { type: 'https://peaket.example/problems/sale-suspension-conflict', status: 409, title: '판매 승인 상태와 맞지 않습니다' };

describe('LCH-090 재개 표시 풀기 거절(F-07-4 잔여 ②, ADR-0412)', () => {
  test('R-T23 ④ ⑨ 재개 표시 풀기는 보낸 회차에 판매 중지가 승인 대기·실행 중이면 409 sale-suspension-conflict로 거절하고 purchase·queue를 부르지 않는다', async () => {
    const reopen = new RecordingReopen();
    const svc = await harness(reopen);
    const store = memoryStore(svc);
    const productionId = randomUUID();
    const open = randomUUID();
    const cases: [string, string, (eventId: string) => Promise<string>][] = [
      ['승인 대기', 'PENDING_APPROVAL', (eventId) => saleCommand(store, 'SALE_STOP', eventId, 'TWO')],
      ['승인됨·실행 전', 'APPROVED', (eventId) => saleCommand(store, 'SALE_STOP', eventId, 'ONE')],
      ['실행 중', 'DISPATCHED', async (eventId) => (await store.markDispatched(await saleCommand(store, 'SALE_STOP', eventId, 'ONE'), NOW)).commandId],
    ];
    for (const [label, state, prepare] of cases) {
      const stopped = randomUUID();
      const commandId = await prepare(stopped);
      expect((await store.find(commandId))?.state, label).toBe(state);
      // 막힌 회차가 목록 뒤에 있어도 앞 회차까지 풀지 않는다(한 번에 거절)
      const r = await reopenRequest(svc, { productionId, eventIds: [open, stopped] });
      expect(r.statusCode, label).toBe(409);
      expect(JSON.parse(r.payload), label).toMatchObject(CONFLICT);
    }
    expect(reopen.calls).toEqual([]);
  });

  test('R-T23 ④ ⑩ 끝났거나 반려·실패한 판매 중지, 목록 밖 회차의 판매 중지, 승인 대기 판매 재개는 재개 표시 풀기를 막지 않는다', async () => {
    const reopen = new RecordingReopen();
    const svc = await harness(reopen);
    const store = memoryStore(svc);
    const productionId = randomUUID();
    const succeeded = randomUUID();
    const failed = randomUUID();
    const rejected = randomUUID();
    const resumePending = randomUUID();
    const scalePending = randomUUID();
    const done = await saleCommand(store, 'SALE_STOP', succeeded, 'ONE');
    await store.markDispatched(done, NOW);
    await store.markSucceeded(done, { suspended: true }, NOW);
    const broken = await saleCommand(store, 'SALE_STOP', failed, 'ONE');
    await store.markDispatched(broken, NOW);
    await store.markDispatchFailed(broken, 'purchase-svc sale suspension 503', NOW);
    const refused = await saleCommand(store, 'SALE_STOP', rejected, 'TWO');
    expect(await store.reject(refused, randomUUID(), 'commander', '근거 부족', NOW)).toMatchObject({ status: 'APPLIED' });
    await saleCommand(store, 'SALE_RESUME', resumePending, 'TWO');
    await saleCommand(store, 'SCALE_CHANGE', scalePending, 'TWO');
    // 목록 밖 회차의 승인 대기 판매 중지
    await saleCommand(store, 'SALE_STOP', randomUUID(), 'TWO');
    expect((await store.find(done))?.state).toBe('SUCCEEDED');
    expect((await store.find(broken))?.state).toBe('FAILED');
    expect((await store.find(refused))?.state).toBe('REJECTED');

    const eventIds = [succeeded, failed, rejected, resumePending, scalePending];
    const r = await reopenRequest(svc, { productionId, eventIds });
    expect(r.statusCode, r.payload).toBe(200);
    expect(JSON.parse(r.payload)).toEqual({ reopened: 5 });
    expect(reopen.calls).toEqual([{ productionId, eventIds }]);
  });
});
