// core 재승인 뒤 판매 중지 표시 풀기(F-07-4, ADR-0123 결정 5).
// ops 내부 경로가 purchase → queue 내부 RESUME을 부르고, 실패는 던져 core가 경고·정비 재시도로 남기게 한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock, type ExternalRequest } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { HttpSaleReopen, SALE_REOPEN_REASON, saleReopenCommandId } from '../src/adapters/http-sale-reopen.js';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import type { SaleReopenPort } from '../src/modules/commands/index.js';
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
