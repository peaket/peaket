// F-04-15-graph-source 조립·한도 시험(동결 로컬, LCH-310, F04G ⑦⑨).
// 정본: docs/features/forensic-replay.md §6.7.1·§6.7.8, docs/security/authz-matrix.md §4.3 5,
// docs/security/asvs/forensic-replay.md 14.1.2·16.3.3, ADR-0171. 계획: docs/review/plans/F-04-15-graph-source.md §3.7·§3.8.
// [ASVS v5.0.0-14.1.2] 자격이 있을 때만 ClickHouse, [ASVS v5.0.0-16.3.3] IP 원문 하루 200개·실패 시 닫힘.
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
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

const failureOf = async <T>(p: Promise<T>): Promise<unknown> => p.then(() => null, (e: unknown) => e);
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

let server: ReturnType<typeof createServer> | undefined;
let chUrl = '';
const queries: Array<{ body: string; user: string; key: string }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      queries.push({ body, user: String(req.headers['x-clickhouse-user'] ?? ''), key: String(req.headers['x-clickhouse-key'] ?? '') });
      const data = body.includes('inv.inv_link')
        ? [{ kind: 'DEVICE', value: 'k1.abcdefghij', account_id: ACC, first_seen_at_ms: NOW - 2_000, last_seen_at_ms: NOW - 1_000, n: 1 }]
        : [{ account_id: ACC, ip: '::ffff:203.0.113.45', asn: 64500, source_request_id: 'req-wire-1', first_seen_at_ms: NOW - 2_000, last_seen_at_ms: NOW, n: 2 }];
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ data }));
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
      expect(warnings, envName).toContain(envName);
    }
  });

  test('F04G ⑨ [ASVS v5.0.0-14.1.2] URL과 비밀번호가 둘 다 있어야 ClickHouse를 쓰고 하나만 있으면 어디서든 503이며 경고에 값이 없다', async () => {
    for (const env of [
      { PEAKET_ENV: 'local', PEAKET_CLICKHOUSE_URL: 'http://127.0.0.1:1' },
      { PEAKET_ENV: 'local', PEAKET_INV_READER_PASSWORD: SECRET },
    ]) {
      const wired = await assembleFraudGraph({ env, now: () => NOW });
      expect(await failureOf(wired.graph.graph(SCOPE))).toBeInstanceOf(FraudGraphUnavailableError);
      const warnings = wired.warnings.join(' ');
      expect(warnings).toMatch(/clickhouse-url-missing|inv-reader-password-missing/);
      expect(warnings).not.toContain(SECRET);
      expect(warnings).not.toContain('127.0.0.1:1');
    }

    // inv_reader 자격이 있으면 실제 ClickHouse 읽기 경로로 붙는다(FORMAT JSON·param_*·inv_reader 헤더)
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
    expect(queries.every((q) => q.body.includes('FORMAT JSON'))).toBe(true);
    expect(queries.some((q) => q.body.includes('inv.inv_request'))).toBe(true);
    expect(queries.some((q) => q.body.includes('inv.inv_link'))).toBe(true);
    expect(queries.some((q) => q.body.includes('ja4'))).toBe(false);
    expect(wired.warnings.join(' ')).not.toContain(SECRET);
    expect(wired.warnings.join(' ')).not.toContain(chUrl);

    // PEAKET_INV_READER_USER를 주면 그 이름으로 붙는다
    queries.length = 0;
    const custom = await assembleFraudGraph({
      env: { PEAKET_ENV: 'staging', PEAKET_CLICKHOUSE_URL: chUrl, PEAKET_INV_READER_PASSWORD: SECRET, PEAKET_INV_READER_USER: 'inv_graph_reader' },
      now: () => NOW,
    });
    await custom.graph.graph(SCOPE);
    expect(queries.every((q) => q.user === 'inv_graph_reader')).toBe(true);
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
