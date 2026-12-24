// F-04-15-graph-source 조립·한도 시험(동결 로컬, LCH-310, F04G ⑦⑨).
// 정본: docs/features/forensic-replay.md §6.7.1·§6.7.8, docs/security/authz-matrix.md §4.3 5,
// docs/security/asvs/forensic-replay.md 14.1.2·16.3.3, ADR-0171. 계획: docs/review/plans/F-04-15-graph-source.md §3.7·§3.8.
// [ASVS v5.0.0-14.1.2] 자격이 있을 때만 ClickHouse, [ASVS v5.0.0-16.3.3] IP 원문 하루 200개·실패 시 닫힘.
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  FraudGraphUnavailableError,
  MemoryIpRevealLimiter,
  RedisIpRevealLimiter,
  assembleFraudGraph,
} from '../src/modules/investigations/index.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const CASE = '0194b260-0000-7000-8000-000000000001';
const EVENT = '0194b260-0000-7000-8000-000000000101';
const ACC = '0194b260-0000-7000-8000-000000000201';
const SECRET = 'inv-reader-secret-9f8e7d';
const SCOPE = { caseId: CASE, eventId: EVENT, accountIds: [ACC] };
const DELAY_MS = 2_050;

const failureOf = async <T>(p: Promise<T>): Promise<unknown> => p.then(() => null, (e: unknown) => e);
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

type Mode = 'ok' | 'http500' | 'bad-json' | 'delay2050';
let server: ReturnType<typeof createServer> | undefined;
let chUrl = '';
let mode: Mode = 'ok';
const queries: Array<{ body: string; url: string; user: string; key: string }> = [];

const dataOf = (body: string): unknown[] =>
  body.includes('inv.inv_link')
    ? [{ kind: 'DEVICE', value: 'k1.abcdefghij', account_id: ACC, first_seen_at_ms: NOW - 2_000, last_seen_at_ms: NOW - 1_000, n: 1 }]
    : [{ account_id: ACC, ip: '::ffff:203.0.113.45', asn: 64500, source_request_id: 'req-wire-1', first_seen_at_ms: NOW - 2_000, last_seen_at_ms: NOW, n: 2 }];

const respondOk = (body: string, res: ServerResponse): void => {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ data: dataOf(body) }));
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      queries.push({
        body,
        url: String(req.url ?? '/'),
        user: String(req.headers['x-clickhouse-user'] ?? ''),
        key: String(req.headers['x-clickhouse-key'] ?? ''),
      });
      if (mode === 'http500') {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(`clickhouse-down-body ${SECRET} ${chUrl}`);
        return;
      }
      if (mode === 'bad-json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end('{"data": [not-json');
        return;
      }
      if (mode === 'delay2050') {
        const timer = setTimeout(() => {
          if (!res.destroyed) respondOk(body, res);
        }, DELAY_MS);
        res.on('close', () => clearTimeout(timer));
        return;
      }
      respondOk(body, res);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  chUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
});

describe('F-04-15-graph-source 조립', () => {
  test('F04G ⑨ [ASVS v5.0.0-14.1.2] local·ci는 자격이 없으면 메모리 빈 그래프이고 staging·prod·demo는 503으로 닫는다', async () => {
    for (const envName of ['local', 'ci']) {
      const wired = await assembleFraudGraph({ env: { PEAKET_ENV: envName }, now: () => NOW });
      expect(await wired.graph.graph(SCOPE)).toEqual({ nodes: [], edges: [], truncated: false });
      expect(await wired.graphLimiter.take({ accountId: ACC, points: 200, nowMs: NOW })).toEqual({ allowed: true });
    }
    for (const envName of ['staging', 'prod', 'demo']) {
      const wired = await assembleFraudGraph({ env: { PEAKET_ENV: envName }, now: () => NOW });
      const graphFailure = await failureOf(wired.graph.graph(SCOPE));
      expect(graphFailure, envName).toBeInstanceOf(FraudGraphUnavailableError);
      expect(graphFailure, envName).not.toBeInstanceOf(TypeError);
      const limiterFailure = await failureOf(wired.graphLimiter.take({ accountId: ACC, points: 1, nowMs: NOW }));
      expect(limiterFailure, `${envName} IP 원문`).toBeInstanceOf(FraudGraphUnavailableError);
      const warnings = wired.warnings.join(' ');
      expect(warnings, envName).toContain('clickhouse-url-missing');
      expect(warnings, envName).not.toContain('inv-reader-password-missing');
      expect(warnings, envName).toContain(envName);
    }
  });

  test('F04G ⑨ [ASVS v5.0.0-14.1.2] URL과 비밀번호가 둘 다 있어야 ClickHouse를 쓰고 하나만 있으면 어디서든 503이며 경고 이유가 다르다', async () => {
    // 비밀번호만 있으면 URL이 없다는 경고만 낸다
    const missingUrl = await assembleFraudGraph({ env: { PEAKET_ENV: 'local', PEAKET_INV_READER_PASSWORD: SECRET }, now: () => NOW });
    expect(await failureOf(missingUrl.graph.graph(SCOPE))).toBeInstanceOf(FraudGraphUnavailableError);
    expect(missingUrl.warnings.join(' ')).toContain('clickhouse-url-missing');
    expect(missingUrl.warnings.join(' ')).not.toContain('inv-reader-password-missing');
    expect(missingUrl.warnings.join(' ')).toContain('local');
    expect(missingUrl.warnings.join(' ')).not.toContain(SECRET);

    // URL만 있으면 비밀번호가 없다는 경고만 낸다
    const missingPassword = await assembleFraudGraph({ env: { PEAKET_ENV: 'local', PEAKET_CLICKHOUSE_URL: 'http://127.0.0.1:1' }, now: () => NOW });
    expect(await failureOf(missingPassword.graph.graph(SCOPE))).toBeInstanceOf(FraudGraphUnavailableError);
    expect(missingPassword.warnings.join(' ')).toContain('inv-reader-password-missing');
    expect(missingPassword.warnings.join(' ')).not.toContain('clickhouse-url-missing');
    expect(missingPassword.warnings.join(' ')).toContain('local');
    expect(missingPassword.warnings.join(' ')).not.toContain('127.0.0.1:1');

    // inv_reader 자격이 있으면 실제 ClickHouse 읽기 경로로 붙는다(FORMAT JSON·param_*·inv_reader 헤더)
    mode = 'ok';
    queries.length = 0;
    const wired = await assembleFraudGraph({
      env: { PEAKET_ENV: 'staging', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET },
      now: () => NOW,
    });
    const view = await wired.graph.graph(SCOPE);
    expect(view.nodes.find((n) => n.kind === 'ACCOUNT')).toMatchObject({ label: ACC, inCluster: true });
    expect(view.nodes.find((n) => n.kind === 'IP')?.label).toBe('203.0.113.0/24');
    expect(view.nodes.find((n) => n.kind === 'DEVICE')?.label).toBe('abcdefgh');
    expect(JSON.stringify(view)).not.toContain('203.0.113.45');
    expect(queries).toHaveLength(2);
    expect(queries.every((q) => q.user === 'inv_reader' && q.key === SECRET), 'inv_reader 자격으로 붙는다').toBe(true);
    expect(wired.warnings.join(' ')).not.toContain(SECRET);
    expect(wired.warnings.join(' ')).not.toContain(chUrl);

    // 질의는 계정 ID를 문자열로 붙이지 않고 {eventId:String}·{a0:String} 자리표시자와 param_*로 넘긴다
    const requestQuery = queries.find((q) => q.body.includes('inv.inv_request'))!;
    const linkQuery = queries.find((q) => q.body.includes('inv.inv_link'))!;
    for (const q of [requestQuery, linkQuery]) {
      const params = new URL(q.url, chUrl).searchParams;
      expect(q.body).toContain('FORMAT JSON');
      expect(q.body).toContain('{eventId:String}');
      expect(q.body).toContain('{a0:String}');
      expect(q.body).toContain('FINAL');
      expect(q.body).not.toContain(ACC);
      expect(q.body).not.toContain(EVENT);
      expect(params.get('param_eventId')).toBe(EVENT);
      expect(params.get('param_a0')).toBe(ACC);
    }
    expect(queries.some((q) => q.body.includes('ja4'))).toBe(false);
    // 대표 요청 ID는 min, 처음·마지막 시각은 min·max로 읽는다
    expect(requestQuery.body).toMatch(/min\s*\(\s*request_id\s*\)/);
    expect(requestQuery.body).toMatch(/min\s*\(\s*ts\s*\)/);
    expect(requestQuery.body).toMatch(/max\s*\(\s*ts\s*\)/);
    expect(linkQuery.body).toMatch(/min\s*\(\s*first_seen_at\s*\)/);
    expect(linkQuery.body).toMatch(/max\s*\(\s*last_seen_at\s*\)/);

    // PEAKET_INV_READER_USER를 주면 그 이름으로 붙는다
    queries.length = 0;
    const custom = await assembleFraudGraph({
      env: { PEAKET_ENV: 'staging', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET, PEAKET_INV_READER_USER: 'inv_graph_reader' },
      now: () => NOW,
    });
    await custom.graph.graph(SCOPE);
    expect(queries.every((q) => q.user === 'inv_graph_reader')).toBe(true);
  });

  test('F04G ⑨ [ASVS v5.0.0-14.1.2] ClickHouse 500·깨진 JSON·시간 초과는 FraudGraphUnavailableError로 닫고 URL·비밀번호·오류 원문을 내지 않는다 [ASVS v5.0.0-16.5.2]', async () => {
    const wired = await assembleFraudGraph({
      env: { PEAKET_ENV: 'staging', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET, PEAKET_INV_GRAPH_TIMEOUT_MS: '200' },
      now: () => NOW,
    });
    try {
      for (const m of ['http500', 'bad-json'] as const) {
        mode = m;
        const failure = await failureOf(wired.graph.graph(SCOPE));
        expect(failure, m).toBeInstanceOf(FraudGraphUnavailableError);
        const message = messageOf(failure);
        expect(message, m).not.toContain(SECRET);
        expect(message, m).not.toContain(chUrl);
        expect(message, m).not.toContain('clickhouse-down-body');
        expect(message, m).not.toContain('{not-json');
        expect(message, m).not.toContain('203.0.113.45');
      }
      // 시간 초과(상한 200ms)도 같은 닫힘이다
      mode = 'delay2050';
      const timeout = await failureOf(wired.graph.graph(SCOPE));
      expect(timeout).toBeInstanceOf(FraudGraphUnavailableError);
      expect(messageOf(timeout)).not.toContain(SECRET);
      expect(messageOf(timeout)).not.toContain(chUrl);
    } finally {
      mode = 'ok';
    }
  });

  test('F04G ⑨ [ASVS v5.0.0-14.1.2] 시간 초과 env는 기본 2,000ms이고 200~10,000 밖이면 경고를 남긴다', async () => {
    // 기본 2,000ms: 2,050ms 지연은 닫힌다
    const byDefault = await assembleFraudGraph({
      env: { PEAKET_ENV: 'staging', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET },
      now: () => NOW,
    });
    try {
      mode = 'delay2050';
      expect(await failureOf(byDefault.graph.graph(SCOPE))).toBeInstanceOf(FraudGraphUnavailableError);
      // env로 늘리면 같은 지연을 견딘다
      const longer = await assembleFraudGraph({
        env: { PEAKET_ENV: 'staging', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET, PEAKET_INV_GRAPH_TIMEOUT_MS: '2500' },
        now: () => NOW,
      });
      expect((await longer.graph.graph(SCOPE)).nodes.length).toBeGreaterThan(0);
      expect(longer.warnings.join(' ')).not.toContain('inv-graph-timeout-ms-invalid');
    } finally {
      mode = 'ok';
    }
    // 200·10,000은 받고 그 밖(199·10,001·숫자 아님)은 기본값으로 두고 경고한다
    for (const value of ['200', '10000']) {
      const wired = await assembleFraudGraph({
        env: { PEAKET_ENV: 'local', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET, PEAKET_INV_GRAPH_TIMEOUT_MS: value },
        now: () => NOW,
      });
      expect(wired.warnings.join(' '), value).not.toContain('inv-graph-timeout-ms-invalid');
    }
    for (const value of ['199', '10001', 'abc']) {
      const wired = await assembleFraudGraph({
        env: { PEAKET_ENV: 'local', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET, PEAKET_INV_GRAPH_TIMEOUT_MS: value },
        now: () => NOW,
      });
      expect(wired.warnings.join(' '), value).toContain('inv-graph-timeout-ms-invalid');
    }
  });

  test('F04G ⑦ [ASVS v5.0.0-16.3.3] 메모리 한도는 계정·UTC 하루 200개이고 정확히 200개까지 허용한다', async () => {
    const limiter = new MemoryIpRevealLimiter();
    const noon = Date.parse('2026-12-10T12:00:00.000Z');
    expect(await limiter.take({ accountId: 'acct-1', points: 200, nowMs: noon })).toEqual({ allowed: true });
    const denied = await limiter.take({ accountId: 'acct-1', points: 1, nowMs: noon });
    expect(denied.allowed).toBe(false);
    if (!denied.allowed) expect(denied.retryAfterSeconds).toBeGreaterThan(0);
    // 다른 계정은 따로 센다
    expect(await limiter.take({ accountId: 'acct-2', points: 200, nowMs: noon })).toEqual({ allowed: true });

    // 199개 뒤 2개는 거절하고, 거절은 세지 않아 다음 1개는 된다. 그다음 1개는 거절한다
    expect(await limiter.take({ accountId: 'acct-3', points: 199, nowMs: noon })).toEqual({ allowed: true });
    expect((await limiter.take({ accountId: 'acct-3', points: 2, nowMs: noon })).allowed).toBe(false);
    expect(await limiter.take({ accountId: 'acct-3', points: 1, nowMs: noon })).toEqual({ allowed: true });
    expect((await limiter.take({ accountId: 'acct-3', points: 1, nowMs: noon })).allowed).toBe(false);

    // UTC 자정 경계 ±1ms에서 날짜 키가 바뀐다
    expect(await limiter.take({ accountId: 'acct-4', points: 200, nowMs: Date.parse('2026-12-10T23:59:59.999Z') })).toEqual({ allowed: true });
    expect((await limiter.take({ accountId: 'acct-4', points: 1, nowMs: Date.parse('2026-12-10T23:59:59.999Z') })).allowed).toBe(false);
    expect(await limiter.take({ accountId: 'acct-4', points: 200, nowMs: Date.parse('2026-12-11T00:00:00.000Z') })).toEqual({ allowed: true });
  });

  test('F04G ⑦ [ASVS v5.0.0-16.3.3] Redis 한도는 계정·UTC 날짜 키 하나에 Lua 한 번으로 199/200/201 경계를 세고 TTL을 Retry-After로 돌려준다', async () => {
    const calls: Array<{ keys: string[]; args: string[]; deadlineMs?: number }> = [];
    // Lua 응답: [허용(1/0), 쓴 수, 남은 TTL ms]
    const replies: unknown[] = [
      [1, 199, 3_600_000],
      [1, 200, 3_600_000],
      [0, 200, 3_599_000],
      [1, 1, 86_400_000],
      [1, 1, 86_400_000],
    ];
    const redis = {
      async evalScript(_script: unknown, keys: string[], args: string[], o?: { deadlineMs?: number }) {
        calls.push({ keys, args, ...(o?.deadlineMs !== undefined ? { deadlineMs: o.deadlineMs } : {}) });
        return replies.shift();
      },
    };
    const limiter = new RedisIpRevealLimiter(redis);
    const noon = Date.parse('2026-12-10T12:00:00.000Z');
    expect(await limiter.take({ accountId: 'acct-1', points: 199, nowMs: noon })).toEqual({ allowed: true });
    expect(await limiter.take({ accountId: 'acct-1', points: 1, nowMs: noon })).toEqual({ allowed: true });
    expect(await limiter.take({ accountId: 'acct-1', points: 1, nowMs: noon })).toEqual({ allowed: false, retryAfterSeconds: 3_599 });
    // UTC 자정이 지나면 키와 만료 시각이 다음 날로 바뀐다
    expect(await limiter.take({ accountId: 'acct-1', points: 1, nowMs: Date.parse('2026-12-10T23:59:59.999Z') })).toEqual({ allowed: true });
    expect(await limiter.take({ accountId: 'acct-1', points: 1, nowMs: Date.parse('2026-12-11T00:00:00.000Z') })).toEqual({ allowed: true });

    expect(calls).toHaveLength(5);
    expect(calls.map((c) => c.keys[0])).toEqual([
      'ops:graph-ip-reveal:acct-1:2026-12-10',
      'ops:graph-ip-reveal:acct-1:2026-12-10',
      'ops:graph-ip-reveal:acct-1:2026-12-10',
      'ops:graph-ip-reveal:acct-1:2026-12-10',
      'ops:graph-ip-reveal:acct-1:2026-12-11',
    ]);
    expect(calls.map((c) => c.args[0])).toEqual(['200', '200', '200', '200', '200']);
    expect(calls.map((c) => c.args[1])).toEqual(['199', '1', '1', '1', '1']);
    // 만료는 다음 UTC 자정 + 1시간이다
    expect(calls.map((c) => Number(c.args[2]))).toEqual([
      Date.parse('2026-12-11T01:00:00.000Z'),
      Date.parse('2026-12-11T01:00:00.000Z'),
      Date.parse('2026-12-11T01:00:00.000Z'),
      Date.parse('2026-12-11T01:00:00.000Z'),
      Date.parse('2026-12-12T01:00:00.000Z'),
    ]);
    for (const call of calls) {
      expect(typeof call.deadlineMs).toBe('number');
      expect(call.deadlineMs!).toBeGreaterThan(0);
    }
  });

  test('F04G ⑦ [ASVS v5.0.0-16.3.3] Redis 한도가 오류면 원문을 열지 않고 실패하며 staging에서 Redis가 없으면 503으로 닫는다', async () => {
    const failing = new RedisIpRevealLimiter({
      async evalScript() {
        throw new Error('redis down');
      },
    });
    await expect(failing.take({ accountId: ACC, points: 1, nowMs: NOW })).rejects.toThrow('redis down');

    // local·ci라도 Redis가 있으면 Redis 한도를 쓴다(메모리로 몰래 넘어가지 않는다)
    const localWithRedis = await assembleFraudGraph({
      env: { PEAKET_ENV: 'local' },
      redis: {
        async evalScript() {
          throw new Error('redis down');
        },
      },
      now: () => NOW,
    });
    await expect(localWithRedis.graphLimiter.take({ accountId: ACC, points: 1, nowMs: NOW })).rejects.toThrow('redis down');

    // staging에서 ClickHouse 자격은 있어도 Redis가 없으면 IP 원문은 503이다
    const stagingNoRedis = await assembleFraudGraph({
      env: { PEAKET_ENV: 'staging', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET },
      now: () => NOW,
    });
    expect(await failureOf(stagingNoRedis.graphLimiter.take({ accountId: ACC, points: 1, nowMs: NOW }))).toBeInstanceOf(FraudGraphUnavailableError);
  });

  test('F04G ⑨ [ASVS v5.0.0-14.1.2] 조사 모듈과 시작 조립이 graph·graphLimiter를 잇고 만든 Redis를 재사용한다', () => {
    const module = readFileSync(new URL('../src/modules/investigations/investigations.module.ts', import.meta.url), 'utf8');
    expect(module).toMatch(/graphLimiter/);
    expect(module).toMatch(/deps\.graph\b/);
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/assembleFraudGraph\(/);
    expect(main).toMatch(/graph:\s*[A-Za-z_$][\w$]*\.graph\b/);
    expect(main).toMatch(/graphLimiter:\s*[A-Za-z_$][\w$]*\.graphLimiter\b/);
    expect(main).toMatch(/tenantRedis\s*\?\?\s*reauthRedis/);
    // 경고 문구에 URL·비밀번호를 문자열로 붙이지 않는다
    expect(main).not.toMatch(/logger\.warn\([^)]*PEAKET_INV_READER_PASSWORD/i);
    expect(main).not.toMatch(/logger\.warn\([^)]*PEAKET_CLICKHOUSE_URL,/i);
  });
});
