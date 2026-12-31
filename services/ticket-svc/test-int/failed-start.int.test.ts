// 업무 gRPC 포트를 다른 프로세스가 쥐고 있으면 ticket-svc가 연 것(DB·Valkey 연결, HTTP 포트, 정비 타이머)을 모두 닫고 끝나는지 본다
// (GAT-140, FIX-server-defects-2-2026-12-28). 끝나지 않으면 쿠버네티스가 다시 띄우지 못한 채 준비되지 않은 파드로 남는다.
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildService, failedStart, holdPort } from '../../../packages/platform/test-int/failed-start.js';
import { migrateTicket } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const SERVICE_DIR = fileURLToPath(new URL('..', import.meta.url));
let pg: PostgresContainer;
let valkey: ValkeyContainer;

beforeAll(async () => {
  buildService(SERVICE_DIR);
  [pg, valkey] = await Promise.all([startPostgres(), startValkey()]);
  await migrateTicket(pg.url);
}, 300_000);
afterAll(() => {
  pg?.stop();
  valkey?.stop();
});

test('GAT-140 업무 gRPC 포트를 열지 못하면 까닭을 던지고, 연 연결과 타이머를 모두 닫아 프로세스가 스스로 끝난다', async () => {
  const held = await holdPort();
  try {
    const result = await failedStart(SERVICE_DIR, {
      PEAKET_ENV: 'ci',
      PEAKET_DATABASE_URL: pg.url,
      PEAKET_TICKET_REDIS_URL: valkey.url,
      PORT: '0',
      PEAKET_MANAGEMENT_PORT: '0',
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: String(held.port),
      // 주소가 있어야 다른 서비스로 가는 연결과 그 정비 타이머까지 연다. 부르기 전에 끝나므로 아무도 듣지 않는 포트다
      PEAKET_IDENTITY_GRPC_URL: '127.0.0.1:1',
      PEAKET_CORE_HTTP_URL: 'http://127.0.0.1:1',
      PEAKET_OPS_HTTP_URL: 'http://127.0.0.1:1',
      PEAKET_INTERNAL_TOKEN: 'failed-start-internal-token',
    });
    expect(result).toEqual({ started: false, error: expect.stringMatching(/bind|EADDRINUSE|address/i), leftOpen: [] });
  } finally {
    await held.release();
  }
}, 180_000);
