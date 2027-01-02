// DB 설정의 단위 시험(컨테이너 없이). 실제 PostgreSQL 시험은 test-int/database.int.test.ts다.
import 'reflect-metadata';
import net from 'node:net';
import { Controller, Get, Module } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ProblemError, Readiness, Roles, type Database, createDatabase, createService, fakeClock, startPoolWarming } from '../src/index.js';
import { collector } from './fixture.js';

describe('DB 설정', () => {
  test('FND070_새연결을맺는데핫패스대기한도를넘겨도_기다리지않고429_server_busy다 [ASVS v5.0.0-13.1.2]', async () => {
    // BSL-040 v0 시험에서 찾음: 풀에 쉬는 연결이 없어 새 연결을 맺는 동안 한도(핫패스 100ms)를 넘기면 pg-pool이
    // 'Connection terminated due to connection timeout'을 내는데, 풀 대기 초과('timeout exceeded when trying to connect')만 429로 바꿔 500이 났다
    const held: net.Socket[] = [];
    const server = net.createServer((sock) => void held.push(sock)); // 받기만 하고 답하지 않는 PostgreSQL 자리
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
    const { port } = server.address() as net.AddressInfo;
    const d = createDatabase({ url: `postgres://nobody:x@127.0.0.1:${port}/none`, profile: 'hot' });
    try {
      const t0 = performance.now();
      const err = await d.transaction(async () => 1).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ProblemError);
      const problem = err as ProblemError;
      expect({ slug: problem.slug, status: problem.status, retry: problem.retryAfterSeconds }).toEqual({ slug: 'server-busy', status: 429, retry: 1 });
      expect(performance.now() - t0).toBeLessThan(2_000);
    } finally {
      await d.close();
      for (const sock of held) sock.destroy();
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });

  test('BAT034_핫패스_연결_대기_한도를_설정으로_늘리면_429까지_기다린다', async () => {
    // BAT-034: purchase-svc가 100ms 대신 250ms를 넘길 수 있어야 한다. 받기만 하고 답하지 않는 PostgreSQL 자리에서
    // 연결 시도가 250ms까지 기다린 뒤 429 server-busy로 끝나는지 본다(기본 100ms와 구분되는 시간).
    const held: net.Socket[] = [];
    const server = net.createServer((sock) => void held.push(sock));
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
    const { port } = server.address() as net.AddressInfo;
    const d = createDatabase({ url: `postgres://nobody:x@127.0.0.1:${port}/none`, profile: 'hot', connectionTimeoutMillis: 250 });
    try {
      const t0 = performance.now();
      const err = await d.transaction(async () => 1).then(
        () => undefined,
        (e: unknown) => e,
      );
      const elapsed = performance.now() - t0;
      expect(err).toBeInstanceOf(ProblemError);
      expect((err as ProblemError).status).toBe(429);
      expect(elapsed).toBeGreaterThanOrEqual(200);
      expect(elapsed).toBeLessThan(2_000);
    } finally {
      await d.close();
      for (const sock of held) sock.destroy();
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });

  test('BAT034_연결_대기_한도가_양의_정수가_아니면_시작하지_않는다', () => {
    for (const v of [0, -1, 1.5, Number.NaN]) {
      expect(() => createDatabase({ url: 'postgres://nobody:x@127.0.0.1:1/none', profile: 'hot', connectionTimeoutMillis: v })).toThrow(RangeError);
    }
  });

  // 빌려 간 연결이 문장을 기다리지 않는 사이에 끊기면 pg가 연결의 'error' 사건을 낸다. 받는 곳이 없으면 프로세스가 죽는다
  test('NFR-011 빌려간연결이_쉬는사이에끊겨도_처리되지않은오류가없고_그연결은풀에서빠진다', async () => {
    const sockets: net.Socket[] = [];
    // 인증 없이 바로 받아 주는 가장 작은 PostgreSQL 흉내: 시작 글에 AuthenticationOk와 ReadyForQuery로 답한다
    const server = net.createServer((socket) => {
      sockets.push(socket);
      socket.on('error', () => {});
      socket.once('data', () => socket.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49])));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const d = createDatabase({ url: `postgres://u:p@127.0.0.1:${(server.address() as net.AddressInfo).port}/x`, max: 1 });
    try {
      const client = await d.pool.connect();
      expect(client.listenerCount('error')).toBeGreaterThan(0);
      const ended = new Promise<void>((r) => client.once('end', () => r()));
      sockets[0]!.destroy();
      await ended;
      client.release();
      expect(d.pool.totalCount).toBe(0);
      const again = await d.pool.connect();
      expect(sockets).toHaveLength(2);
      // 다시 빌려도 듣는 곳이 쌓이지 않는다
      const listeners = again.listenerCount('error');
      again.release();
      const third = await d.pool.connect();
      expect(third).toBe(again);
      expect(third.listenerCount('error')).toBe(listeners);
      third.release();
    } finally {
      for (const s of sockets) s.destroy();
      await d.close().catch(() => {});
      await new Promise((r) => server.close(r));
    }
  });

  test('FND070_트랜잭션선택지가틀리면_던지지않고_거절된Promise를돌려준다', async () => {
    // 코드 리뷰 2026-11-01: 바로 던져 .catch()로 이은 호출이 오류를 못 잡았다
    const d = createDatabase({ url: 'postgres://nobody:x@127.0.0.1:1/none' });
    try {
      let p: Promise<unknown> | undefined;
      expect(() => {
        p = d.transaction(async () => 1, { statementTimeoutMs: 0 });
      }).not.toThrow();
      await expect(p).rejects.toBeInstanceOf(RangeError);
      await expect(d.transaction(async () => 1, { tenantId: '' })).rejects.toBeInstanceOf(RangeError);
    } finally {
      await d.close();
    }
  });

  test('FND070_쿼리글에_치환패턴이있어도_매개변수값이로그에다시들어가지않는다 [ASVS v5.0.0-16.2.5]', async () => {
    // 코드 리뷰 2026-11-01: String.replace의 '$&'가 원래 메시지(params 포함)를 스택에 되살렸다
    @Controller('v1/q')
    @Roles(['public'])
    class Q {
      @Get('fail')
      fail() {
        throw new DrizzleQueryError("select '$&' || $1", ['secret-param@example.com'], Object.assign(new Error('boom'), { code: '22P02' }));
      }
    }
    @Module({ controllers: [Q] })
    class M {}
    const logs = collector();
    const svc = await createService({ name: 'q-svc', module: M, env: { PEAKET_ENV: 'ci', PEAKET_DEBUG_ERRORS: 'true', PEAKET_LOG_SAMPLE_ONE_IN: '1' }, clock: fakeClock(), logDestination: logs.stream });
    try {
      const r = await svc.http.inject({ method: 'GET', url: '/v1/q/fail' });
      expect(r.statusCode).toBe(500);
      expect(r.payload).not.toContain('secret-param');
      expect(logs.raw.join('')).not.toContain('secret-param');
      const line = logs.lines.find((l) => l.msg === 'request')!;
      expect((line.err as Record<string, string>).message).toBe("Failed query: select '$&' || $1 (22P02)");
    } finally {
      await svc.close();
    }
  });
});

describe('풀 데우기(ADR-0725)', () => {
  afterEach(() => void vi.useRealTimers());

  /** node-postgres 풀 자리. 연결 수만 세고, isDown이면 새 연결을 맺지 못한다 */
  function poolStand(max = 10) {
    const pool = {
      options: { max },
      totalCount: 0,
      idleCount: 0,
      isDown: false,
      connect: async () => {
        if (pool.idleCount > 0) pool.idleCount -= 1;
        else if (pool.isDown) throw new Error('ECONNREFUSED');
        else pool.totalCount += 1;
        return { release: () => void (pool.idleCount += 1) };
      },
    };
    return { pool, database: { pool } as unknown as Pick<Database, 'pool'> };
  }

  test('ADR0725_다 채우기 전에는 준비 상태가 아니고, DB가 돌아오면 1초 안에 채워 준비된다. 이어진 실패는 한 번만 알린다', async () => {
    vi.useFakeTimers();
    const { pool, database } = poolStand();
    pool.isDown = true;
    const readiness = new Readiness();
    const errors: unknown[] = [];
    const warming = startPoolWarming({ database, count: 4, readiness: { readiness, task: 'hot-db-pool' }, onError: (e) => errors.push(e) });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(readiness.pending()).toEqual(['hot-db-pool']);
    expect(errors).toHaveLength(1);

    pool.isDown = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect([readiness.isReady(), pool.totalCount, pool.idleCount]).toEqual([true, 4, 4]);
    warming.stop();
  });

  test('ADR0725_연결이 줄면 다음 주기에 채우고, 그동안 DB가 끊겨도 준비 상태를 내리지 않으며, 멈춘 뒤에는 채우지 않는다', async () => {
    vi.useFakeTimers();
    const { pool, database } = poolStand();
    const readiness = new Readiness();
    const errors: unknown[] = [];
    const warming = startPoolWarming({ database, count: 4, readiness: { readiness, task: 'hot-db-pool' }, onError: (e) => errors.push(e) });
    await vi.advanceTimersByTimeAsync(0);
    Object.assign(pool, { totalCount: 1, idleCount: 1, isDown: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect([readiness.isReady(), errors.length]).toEqual([true, 1]);
    pool.isDown = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect([pool.totalCount, pool.idleCount]).toEqual([4, 4]);

    warming.stop();
    Object.assign(pool, { totalCount: 0, idleCount: 0 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(pool.totalCount).toBe(0);
  });

  test('ADR0725_요청이 연결을 쓰고 있어도 정한 수만 채우고 풀의 상한을 넘기지 않는다', async () => {
    vi.useFakeTimers();
    const { pool, database } = poolStand(3);
    Object.assign(pool, { totalCount: 2, idleCount: 0 });
    const warming = startPoolWarming({ database, count: 4, onError: (e) => expect.unreachable(String(e)) });
    await vi.advanceTimersByTimeAsync(0);
    expect([pool.totalCount, pool.idleCount]).toEqual([3, 1]);
    warming.stop();
  });
});
