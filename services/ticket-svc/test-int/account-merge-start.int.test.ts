// F-05-11-merge 실제 서버 연결 시험: 시작 파일 start()로 ticket-svc를 띄우고(실제 PostgreSQL 18, 내부 gRPC 토큰 설정) 그 업무 gRPC 포트의
// AccountMergeCheckService.CheckAccountMerge를 identity-svc와 같은 방법(플랫폼 createGrpcClient, 내부 토큰만, caller 머리 없음)으로 부른다.
// 2026-12-04 F-06-1 kind 2차 창에서 identity가 ticket의 UNIMPLEMENTED로 병합 제안을 못 만든 결함을 시작 파일 경계에서 잡는다.
// 계획 docs/review/plans/F-05-11-merge.md §3·§4·§5 T8, 감독 결정 D-2(internal.services에 넣어 토큰만 본다).
// 정본: 계약 ticket.proto AccountMergeCheckService, identity.md 129~131행, ADR-0148 결정 4(모르면 막는 쪽), ADR-0051 결정 10.
// - start()는 실제 시계(systemClock)를 쓰므로 표의 공연 시작은 실제 지금에서 잰다. 경계값(−1ms·정각·50시간)은 단위 시험 T2가 가짜 시계로 본다.
// - 실행마다 계정·회차·티켓 ID를 새로 만든다(TA-V09). 장애 주입(④)은 entry_close 표 이름을 바꿨다 되돌리고, 되돌림까지 단언한다.
import * as grpc from '@grpc/grpc-js';
import { createDatabase, createGrpcClient, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { type AddressInfo, createServer as createNetServer } from 'node:net';
import { Writable } from 'node:stream';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { start, type StartedService } from '../src/start.js';
import { ABSORBED_HAS_TICKETS, callCheckAccountMerge, mergeClientConstructor, type MergeOutcome, TICKET_IN_ENTRY_WINDOW } from '../test/account-merge-grpc.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TOKEN = 'f0511-merge-internal-grpc-token';

let pg: PostgresContainer;
let database: Database;
let svc: StartedService;
const logs: string[] = [];
const clients: grpc.Client[] = [];

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-merge-start-int', max: 2 });
  svc = await start({
    env: {
      PEAKET_ENV: 'ci',
      PEAKET_DATABASE_URL: pg.url,
      PEAKET_INTERNAL_GRPC_TOKEN: TOKEN,
      PORT: String(await freePort()),
      PEAKET_MANAGEMENT_PORT: String(await freePort()),
      PEAKET_GRPC_PORT: '0',
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 11).toString('base64'),
      PEAKET_LOG_LEVEL: 'info',
      PEAKET_LOG_SAMPLE_ONE_IN: '1',
    },
    logDestination: new Writable({
      write: (chunk: Buffer | string, _enc, cb) => {
        logs.push(String(chunk));
        cb();
      },
    }),
  });
}, 180_000);

afterEach(() => {
  vi.unstubAllEnvs();
  for (const c of clients.splice(0)) c.close();
});

afterAll(async () => {
  await svc?.close().catch(() => {});
  await database?.close().catch(() => {});
  pg?.stop();
});

/** identity-svc grpc-merge-checkers.ts와 같은 방법: createGrpcClient + 내부 토큰(없으면 머리 없음), caller 없음 */
function identityLikeClient(internalToken: string | undefined): grpc.Client {
  // createGrpcClient는 토큰을 안 주면 process.env.PEAKET_INTERNAL_GRPC_TOKEN을 읽는다. '토큰 없음'을 확실히 하려고 비운다
  vi.stubEnv('PEAKET_INTERNAL_GRPC_TOKEN', '');
  const client = createGrpcClient(mergeClientConstructor(), {
    host: '127.0.0.1',
    port: svc.ports.grpcPort,
    profile: 'service',
    dependency: 'ticket-svc',
    // 기한 자체는 이 시험의 판정이 아니다(identity의 1초 [가정]은 identity 시험 몫). 무거운 CI에서 첫 연결이 흔들리지 않게 넉넉히 둔다
    timeoutCapMs: 5_000,
    ...(internalToken !== undefined ? { internalToken } : {}),
  });
  clients.push(client);
  return client;
}

async function putTicket(t: { accountId: string; payerAccountId?: string; eventId: string; startsAtMs: number; status?: string }): Promise<string> {
  const ticketId = randomUUID();
  await database.pool.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, event_starts_at, created_at)
     values ($1, $2, $3, $4, $5, $6, '동문', $7, 1, 'qr', 'hash', $8, now())`,
    [ticketId, t.accountId, t.payerAccountId ?? t.accountId, randomUUID(), t.eventId, randomUUID(), t.status ?? 'ACTIVE', new Date(t.startsAtMs)],
  );
  return ticketId;
}

/** 대표 계정은 입장 중(1시간 전 시작, 마감 행 없음) 회차 표, 흡수 계정은 7일 뒤 공연 표를 가진 한 쌍 */
async function blockedPair(): Promise<{ primary: string; absorbed: string; absorbedTicket: string; liveEvent: string }> {
  const primary = randomUUID();
  const absorbed = randomUUID();
  const liveEvent = randomUUID();
  // real-time: start()는 systemClock을 쓴다. 입장 창 안·밖을 실제 지금에서 1시간·7일로 넉넉히 떨어뜨렸다(경계는 단위 시험 T2) F-05-11-merge
  const now = Date.now();
  await putTicket({ accountId: primary, eventId: liveEvent, startsAtMs: now - HOUR });
  const absorbedTicket = await putTicket({ accountId: absorbed, eventId: randomUUID(), startsAtMs: now + 7 * DAY });
  return { primary, absorbed, absorbedTicket, liveEvent };
}

describe('F-05-11-merge 실제 ticket-svc(start) CheckAccountMerge [I-T31]', () => {
  test('F-05-11-merge T8-① I-T31 identity와 같은 클라이언트(토큰만, caller 없음)로 부르면 심은 표대로 두 사유가 그 순서로 온다', async () => {
    const p = await blockedPair();
    const r = await callCheckAccountMerge(identityLikeClient(TOKEN), { primary_account_id: p.primary, absorbed_account_id: p.absorbed });
    expect(r).toEqual({
      code: 'OK',
      value: {
        blocks: [
          { reason: ABSORBED_HAS_TICKETS, account_id: p.absorbed, ref_id: p.absorbedTicket },
          { reason: TICKET_IN_ENTRY_WINDOW, account_id: p.primary, ref_id: p.liveEvent },
        ],
      },
    });
  });

  test.each([
    ['토큰 없음', undefined],
    ['틀린 토큰', 'f0511-merge-wrong-token'],
  ])('F-05-11-merge T8-② I-T31 %s이면 UNAUTHENTICATED다(서버 가로채기가 내부 토큰을 본다)', async (_name, token) => {
    const p = await blockedPair();
    const r = await callCheckAccountMerge(identityLikeClient(token), { primary_account_id: p.primary, absorbed_account_id: p.absorbed });
    expect(r).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  test('F-05-11-merge T8-③ I-T31 흡수 계정 표가 없고 입장 중 회차도 없으면 빈 목록이다', async () => {
    const primary = randomUUID();
    // real-time: start()는 systemClock을 쓴다. 7일 뒤 공연은 입장 창 밖이다 F-05-11-merge
    await putTicket({ accountId: primary, eventId: randomUUID(), startsAtMs: Date.now() + 7 * DAY });
    const r = await callCheckAccountMerge(identityLikeClient(TOKEN), { primary_account_id: primary, absorbed_account_id: randomUUID() });
    expect(r).toEqual({ code: 'OK', value: { blocks: [] } });
  });

  test('F-05-11-merge T8-④ I-T31 질의가 깨지면 INTERNAL이고 처리 실패 로그 한 줄에도 전체 로그에도 두 계정 ID가 없으며, 되돌리면 다시 OK다', async () => {
    const p = await blockedPair();
    const client = identityLikeClient(TOKEN);
    const request = { primary_account_id: p.primary, absorbed_account_id: p.absorbed };
    const before = logs.length;
    await database.pool.query('alter table entry_close rename to entry_close_t8');
    let broken: MergeOutcome | undefined;
    try {
      broken = await callCheckAccountMerge(client, request);
    } finally {
      await database.pool.query('alter table entry_close_t8 rename to entry_close');
    }
    expect(broken).toMatchObject({ code: 'INTERNAL' });
    // 응답(details 포함)에도 계정 ID를 싣지 않는다
    expect(JSON.stringify(broken)).not.toContain(p.primary);
    expect(JSON.stringify(broken)).not.toContain(p.absorbed);
    const failureLines = logs.slice(before).filter((l) => l.includes('AccountMergeCheckService 처리 실패'));
    expect(failureLines).toHaveLength(1);
    expect(failureLines[0]).not.toContain(p.primary);
    expect(failureLines[0]).not.toContain(p.absorbed);
    const all = logs.join('');
    expect(all).not.toContain(p.primary);
    expect(all).not.toContain(p.absorbed);

    // 되돌림: 같은 호출이 다시 OK이고 두 사유가 온다
    expect(await callCheckAccountMerge(client, request)).toEqual({
      code: 'OK',
      value: {
        blocks: [
          { reason: ABSORBED_HAS_TICKETS, account_id: p.absorbed, ref_id: p.absorbedTicket },
          { reason: TICKET_IN_ENTRY_WINDOW, account_id: p.primary, ref_id: p.liveEvent },
        ],
      },
    });
  });
});
