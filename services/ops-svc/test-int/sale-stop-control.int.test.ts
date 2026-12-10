// BAT-465 R-584 판매 중지·재개 집행의 실제 PostgreSQL 18 통합 시험.
// 2인 승인, purchase-svc → queue-svc 차례(중지)·반대 차례(재개), 실패·재시도, 실행 전후 감사 체크포인트,
// 공개 앵커(Ed25519)까지 HTTP로 본다. purchase/queue는 같은 계약을 흉내 내는 HTTP 서버다.
// 재승인 뒤 판매 중지 표시 풀기가 승인 대기·실행 중 판매 중지를 만나면 거절하는 판정(ADR-0412)도 같은 서버로 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDatabase, createExternalHttpClient, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { HttpCommandExecutor } from '../src/adapters/http-command-executor.js';
import { HttpSaleReopen } from '../src/adapters/http-sale-reopen.js';
import { AppModule } from '../src/app.module.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { adminAccountsForCommands, reauthFor } from './reauth.js';

const NOW = Date.parse('2026-11-15T03:00:00.000Z');
const identity = new FakeIdentity();
let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;
let purchaseServer: Server;
let queueServer: Server;
let purchaseFail = false;
const purchaseCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
const queueCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
/** 두 가짜 서버에 닿은 차례(중지 purchase→queue, 재개 queue→purchase 확인) */
const callOrder: string[] = [];

const bodyOf = (raw: string): Record<string, unknown> => (raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
const post = (url: string, headers: Record<string, string>, body: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...reauthFor(url, headers), 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const get = (url: string, headers: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers });

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-sale-stop-it' });
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();

  purchaseServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      purchaseCalls.push({ url: req.url ?? '', body: bodyOf(raw) });
      callOrder.push('purchase');
      res.statusCode = purchaseFail ? 503 : 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ eventId: String(bodyOf(raw).eventId ?? ''), suspended: bodyOf(raw).action === 'SUSPEND', revision: 5 }));
    });
  });
  queueServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      queueCalls.push({ url: req.url ?? '', body: bodyOf(raw) });
      callOrder.push('queue');
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end('{}');
    });
  });
  await Promise.all([new Promise<void>((r) => purchaseServer.listen(0, '127.0.0.1', r)), new Promise<void>((r) => queueServer.listen(0, '127.0.0.1', r))]);
  const purchasePort = (purchaseServer.address() as AddressInfo).port;
  const queuePort = (queueServer.address() as AddressInfo).port;
  const purchaseClient = createExternalHttpClient({ provider: 'purchase-svc', baseUrl: `http://127.0.0.1:${purchasePort}`, timeoutCapMs: 5_000 });
  const queueClient = createExternalHttpClient({ provider: 'queue-svc', baseUrl: `http://127.0.0.1:${queuePort}`, timeoutCapMs: 5_000 });
  const executor = new HttpCommandExecutor({ purchase: purchaseClient, queue: queueClient });
  svc = await createService({
    name: 'ops-svc',
    // 재승인 뒤 판매 중지 표시 풀기(F-07-4)도 같은 purchase·queue 흉내 서버로 보낸다(ADR-0412 거절 시험)
    module: AppModule.register({ database: db, executor, nowMs: NOW, adminAccounts: adminAccountsForCommands, commandExtras: { saleReopen: new HttpSaleReopen(purchaseClient, queueClient) } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  await new Promise<void>((r) => purchaseServer?.close(() => r()));
  await new Promise<void>((r) => queueServer?.close(() => r()));
  container?.stop();
});

describe('BAT-465 판매 중지·재개 집행 실제 DB', () => {
  test('R584_중지는_2인_승인_뒤_purchase_then_queue로_집행된다', async () => {
    purchaseCalls.length = 0;
    queueCalls.length = 0;
    callOrder.length = 0;
    const requester = identity.ops('commander');
    const commander = identity.ops('commander');
    const operator = identity.ops('operator');
    const eventId = randomUUID();
    expect((await post('/v1/ops/commands', operator, { type: 'SALE_STOP', reason: '판매자 신원 확인', params: { eventId, reasonCode: 'SELLER_IDENTITY' } })).statusCode).toBe(201);
    const created = await post('/v1/ops/commands', requester, { type: 'SALE_STOP', reason: '판매자 신원 확인', params: { eventId, reasonCode: 'SELLER_IDENTITY' } });
    expect(created.statusCode).toBe(201);
    const command = JSON.parse(created.payload) as { commandId: string; state: string; approvalExpiresAt: string | null };
    expect(command).toMatchObject({ state: 'PENDING_APPROVAL' });
    expect(command.approvalExpiresAt).toBeTruthy();
    expect(purchaseCalls).toHaveLength(0);
    expect((await post(`/v1/ops/commands/${command.commandId}/approvals`, operator, {})).statusCode).toBe(403);

    const approved = await post(`/v1/ops/commands/${command.commandId}/approvals`, commander, {});
    expect(approved.statusCode).toBe(200);
    expect(JSON.parse(approved.payload)).toMatchObject({ state: 'SUCCEEDED', attempts: 1 });
    expect(purchaseCalls.map((c) => c.url)).toEqual([`/internal/v1/event-sales/${eventId}/suspensions`]);
    expect(purchaseCalls[0]!.body).toMatchObject({ action: 'SUSPEND', commandId: command.commandId, reason: '판매자 신원 확인', suspensionRef: command.commandId });
    expect(queueCalls).toHaveLength(1);
    expect(queueCalls[0]!.body).toMatchObject({ action: 'SUSPEND', commandId: command.commandId, revision: 5 });
    expect(callOrder).toEqual(['purchase', 'queue']);
  });

  test('R584_재개는_queue_then_purchase_차례다', async () => {
    purchaseCalls.length = 0;
    queueCalls.length = 0;
    callOrder.length = 0;
    const requester = identity.ops('commander');
    const commander = identity.ops('commander');
    const eventId = randomUUID();
    const created = await post('/v1/ops/commands', requester, { type: 'SALE_RESUME', reason: '확인 끝', params: { eventId } });
    const { commandId } = JSON.parse(created.payload) as { commandId: string };
    const approved = await post(`/v1/ops/commands/${commandId}/approvals`, commander, {});
    expect(JSON.parse(approved.payload)).toMatchObject({ state: 'SUCCEEDED' });
    // 재개는 대기열을 먼저 열고 판매를 연다: 호출 차례로 확인한다
    expect(queueCalls).toHaveLength(1);
    expect(purchaseCalls).toHaveLength(1);
    expect(callOrder).toEqual(['queue', 'purchase']);
    expect(queueCalls[0]!.body).toMatchObject({ action: 'RESUME' });
    expect(purchaseCalls[0]!.body).toMatchObject({ action: 'RESUME' });
  });

  test('R584_대상이_실패하면_FAILED이고_재시도가_SUCCEEDED다', async () => {
    const requester = identity.ops('commander');
    const commander = identity.ops('commander');
    const created = await post('/v1/ops/commands', requester, { type: 'SALE_STOP', reason: '법적 요청', params: { eventId: randomUUID(), reasonCode: 'LEGAL_REQUEST' } });
    const { commandId } = JSON.parse(created.payload) as { commandId: string };
    purchaseFail = true;
    const failed = await post(`/v1/ops/commands/${commandId}/approvals`, commander, {});
    expect(JSON.parse(failed.payload)).toMatchObject({ state: 'FAILED', attempts: 1 });
    expect(JSON.parse(failed.payload).lastError).toContain('purchase-svc sale suspension 503');
    purchaseFail = false;
    const retried = await post(`/v1/ops/commands/${commandId}/retries`, commander, {});
    expect(JSON.parse(retried.payload)).toMatchObject({ state: 'SUCCEEDED', attempts: 2 });
  });

  test('R584_실행_전후_감사_체크포인트와_공개_앵커가_남는다(ADR-0348: 실행 체크포인트는 내부, 수동은 공개 사슬·서명 전)', async () => {
    const commander = identity.ops('commander');
    const created = await post('/v1/ops/audit-checkpoints', commander, { reason: '판매 중지 집행 뒤' });
    expect(created.statusCode).toBe(201);
    const cp = JSON.parse(created.payload) as { checkpointId: string; kind: string; no: number; signature?: string | null; keyId?: string | null; checkpointHash: string; signatureAlg: string; legacy: boolean };
    // API 프로세스는 서명 키가 없다: 수동 체크포인트는 다음 게시 작업 실행 전까지 서명 칸이 비어 있다(ADR-0348 결정 1)
    // 명령 실행 앞뒤 체크포인트(EXECUTION)는 번호가 없어 공개 사슬 첫 번호는 이 수동 체크포인트다(결정 3)
    expect(cp).toMatchObject({ kind: 'MANUAL', no: 1, signatureAlg: 'ECDSA_P256_SHA256', legacy: false });
    expect(cp.signature ?? null).toBeNull();
    expect(cp.keyId ?? null).toBeNull();
    const anchor = await get(`/v1/ops/audit-anchors/${cp.checkpointId}`, {});
    expect(anchor.statusCode).toBe(200);
    expect(JSON.parse(anchor.payload)).toMatchObject({ algorithm: 'ECDSA_P256_SHA256', signature: null, keyId: null, publicKey: '', checkpointHash: cp.checkpointHash });
    const verification = await get(`/v1/ops/audit-anchors/${cp.checkpointId}/verification`, {});
    expect(JSON.parse(verification.payload)).toMatchObject({ valid: true, rootValid: true, prevValid: true, signed: false, no: 1, kind: 'MANUAL' });

    const { rows } = await admin.query<{ kind: string; n: string; numbered: string }>(
      'select kind, count(*)::text as n, count(no)::text as numbered from audit_checkpoint group by kind order by kind',
    );
    const byKind = Object.fromEntries(rows.map((r) => [r.kind, { n: Number(r.n), numbered: Number(r.numbered) }]));
    expect(byKind.EXECUTION!.n).toBeGreaterThanOrEqual(2);
    expect(byKind.EXECUTION!.numbered).toBe(0);
    expect(byKind.MANUAL).toEqual({ n: 1, numbered: 1 });
  });
});

// 재개 표시 풀기 거절(ADR-0412, F-07-4 계획 '잔여 2026-12-03 ②'): ops_command를 읽는 실제 DB 판정과, 거절 때 purchase·queue에 닿지 않음을 본다
describe('LCH-090 재개 표시 풀기 거절 실제 DB', () => {
  test('R-T23 ④ ⑨ 실제 DB에서도 승인 대기·실행 중 판매 중지가 있는 회차의 재개 표시 풀기는 409이고 purchase·queue에 닿지 않으며, 끝난 판매 중지는 막지 않는다', async () => {
    const requester = identity.ops('commander');
    const productionId = randomUUID();
    const stopped = randomUUID();
    const open = randomUUID();
    const created = await post('/v1/ops/commands', requester, { type: 'SALE_STOP', reason: '사기 의심', params: { eventId: stopped, reasonCode: 'FRAUD_SUSPECTED' } });
    expect(created.statusCode, created.payload).toBe(201);
    const stop = JSON.parse(created.payload) as { commandId: string; state: string };
    expect(stop.state).toBe('PENDING_APPROVAL');
    // 목록 안 회차의 승인 대기 판매 재개와 목록 밖 회차의 승인 대기 판매 중지는 막지 않는다
    expect((await post('/v1/ops/commands', requester, { type: 'SALE_RESUME', reason: '확인 끝', params: { eventId: open } })).statusCode).toBe(201);
    expect((await post('/v1/ops/commands', requester, { type: 'SALE_STOP', reason: '다른 공연', params: { eventId: randomUUID(), reasonCode: 'OTHER' } })).statusCode).toBe(201);
    const reopen = () =>
      svc.http.inject({ method: 'POST', url: '/internal/v1/sale-suspensions/reopen', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ productionId, eventIds: [open, stopped] }) });

    // 승인 뒤 실행은 같은 요청 안에서 끝나 HTTP로는 APPROVED·DISPATCHED에 머물게 할 수 없다. 그 명령의 상태 칸만 DB에서 바꿔 판정을 본다
    for (const state of ['PENDING_APPROVAL', 'APPROVED', 'DISPATCHED']) {
      await admin.query('update ops_command set state = $2 where id = $1', [stop.commandId, state]);
      purchaseCalls.length = 0;
      queueCalls.length = 0;
      const r = await reopen();
      expect(r.statusCode, state).toBe(409);
      expect(JSON.parse(r.payload), state).toMatchObject({ type: 'https://peaket.example/problems/sale-suspension-conflict', status: 409, title: '판매 승인 상태와 맞지 않습니다' });
      expect([purchaseCalls, queueCalls], state).toEqual([[], []]);
    }
    for (const state of ['SUCCEEDED', 'FAILED', 'REJECTED']) {
      await admin.query('update ops_command set state = $2 where id = $1', [stop.commandId, state]);
      purchaseCalls.length = 0;
      queueCalls.length = 0;
      const r = await reopen();
      expect(r.statusCode, `${state} ${r.payload}`).toBe(200);
      expect(JSON.parse(r.payload)).toEqual({ reopened: 2 });
      expect(purchaseCalls.map((c) => [c.url, c.body.action]), state).toEqual([
        [`/internal/v1/event-sales/${open}/suspensions`, 'RESUME'],
        [`/internal/v1/event-sales/${stopped}/suspensions`, 'RESUME'],
      ]);
      expect(queueCalls.map((c) => [c.url, c.body.action]), state).toEqual([
        [`/internal/v1/event-sales/${open}/suspensions`, 'RESUME'],
        [`/internal/v1/event-sales/${stopped}/suspensions`, 'RESUME'],
      ]);
    }
  });
});
