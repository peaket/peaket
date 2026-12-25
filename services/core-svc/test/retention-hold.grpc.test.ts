// V-T32 보전 표시를 받는 쪽(docs/api/proto/peaket/core/v1/retention_hold.proto, ADR-0586, FR-044). 실제 gRPC 서버로 부른다.
import * as grpc from '@grpc/grpc-js';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER, retentionHoldHandlers, startGrpcServer } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { RETENTION_TARGET_KINDS } from '../src/retention-holds.js';
import { retentionHoldServiceDefinition } from '../src/modules/support/index.js';

const TOKEN = 'retention-hold-internal-token-0000';
const ID = '0194f065-0000-7000-8000-0000000000d1';
const calls: unknown[][] = [];
let fail = false;
let server: Awaited<ReturnType<typeof startGrpcServer>>;
let client: grpc.Client & Record<string, (req: object, md: grpc.Metadata, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => void>;

beforeAll(async () => {
  const answer = async (hold: 'DISPUTE' | 'INVESTIGATION' | null) => (fail ? Promise.reject(new Error('DB 멈춤 비밀값')) : { state: 'SEPARATED' as const, targetId: ID, hold });
  server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    internal: { token: TOKEN, services: ['peaket.core.v1.RetentionHoldService'] },
    services: [
      {
        definition: retentionHoldServiceDefinition(),
        handlers: retentionHoldHandlers(RETENTION_TARGET_KINDS, { find: (kind, ref) => (calls.push(['find', kind, ref]), answer(null)), set: (kind, id, hold) => (calls.push(['set', kind, id, hold]), answer(hold)) }, () => undefined),
      },
    ],
  });
  const Client = grpc.makeGenericClientConstructor(retentionHoldServiceDefinition(), 'RetentionHoldService');
  client = new Client(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure()) as unknown as typeof client;
});
afterAll(async () => {
  client?.close();
  await server?.close();
});
beforeEach(() => {
  calls.length = 0;
  fail = false;
});

const call = (method: string, req: object, o: { caller?: string; token?: string } = {}) =>
  new Promise<{ code: number; details?: string; value?: Record<string, unknown> }>((resolve) => {
    const md = new grpc.Metadata();
    md.set(INTERNAL_GRPC_CALLER_HEADER, o.caller ?? 'ops-svc');
    md.set(INTERNAL_GRPC_TOKEN_HEADER, o.token ?? TOKEN);
    client[method]!(req, md, (e, value) => resolve(e ? { code: e.code, details: e.details } : { code: 0, ...(value ? { value } : {}) }));
  });
const set = (over: object = {}, o = {}) => call('SetRetentionHold', { kind: 'RETENTION_TARGET_KIND_MERCH_ORDER', target_id: ID, hold: 'RETENTION_HOLD_REASON_DISPUTE', ...over }, o);

test('V-T32 보전 받는 쪽 ① 찾고 걸고 푼 상태를 답한다', async () => {
  expect((await call('GetRetentionTarget', { kind: 'RETENTION_TARGET_KIND_MERCH_ORDER', ref: 'A-1' })).value).toEqual({ state: 'RETENTION_TARGET_STATE_SEPARATED', target_id: ID, hold: 'RETENTION_HOLD_REASON_UNSPECIFIED' });
  expect((await set()).value).toEqual({ state: 'RETENTION_TARGET_STATE_SEPARATED', hold: 'RETENTION_HOLD_REASON_DISPUTE' });
  expect((await set({ hold: 'RETENTION_HOLD_REASON_UNSPECIFIED' })).code).toBe(0);
  expect(calls).toEqual([['find', 'MERCH_ORDER', 'A-1'], ['set', 'MERCH_ORDER', ID, 'DISPUTE'], ['set', 'MERCH_ORDER', ID, null]]);
});

test('V-T32 보전 받는 쪽 ② 모르는 사유를 풀기로 읽지 않고, 모르는 종류와 틀린 ID도 저장소에 닿지 않는다', async () => {
  for (const over of [{ hold: 9 }, { kind: 3 }, { kind: 0 }, { target_id: 'A-1' }]) expect((await set(over)).code, JSON.stringify(over)).toBe(grpc.status.INVALID_ARGUMENT);
  expect((await call('GetRetentionTarget', { kind: 'RETENTION_TARGET_KIND_MERCH_ORDER', ref: "x' or 1=1" })).code).toBe(grpc.status.INVALID_ARGUMENT);
  expect(calls).toEqual([]);
});

test('V-T32 보전 받는 쪽 ③ ops-svc가 아니거나 토큰이 틀리면 거절하고, 실패의 속글을 내보내지 않는다', async () => {
  expect((await set({}, { caller: 'identity-svc' })).code).toBe(grpc.status.PERMISSION_DENIED);
  expect((await set({}, { token: 'wrong-token-000000000000000000000' })).code).toBe(grpc.status.UNAUTHENTICATED);
  expect(calls).toEqual([]);
  fail = true;
  const down = await set();
  expect(down.code).toBe(grpc.status.UNAVAILABLE);
  expect(down.details).not.toContain('비밀값');
});
