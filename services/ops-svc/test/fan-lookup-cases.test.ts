// F-06-5 팬 조회 문의 원천: 계정이 여럿이면 core 내부 HTTP를 순차로 부르지 않고 동시에 부른다.
// 실제 HttpCoreFanInquiries가 가짜 core HTTP 서버와 말하고, 실제 DrizzleOpsFanCases가 그 결과를 DB 질의에 넘긴다.
import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createExternalHttpClient } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { DrizzleOpsFanCases, HttpCoreFanInquiries } from '../src/modules/fan-lookup/index.js';

const A = '0194f065-0000-7000-8000-0000000000aa';
const B = '0194f065-0000-7000-8000-0000000000bb';
const C = '0194f065-0000-7000-8000-0000000000cc';
const NOW = Date.parse('2026-12-02T05:00:00.000Z');

let server: Server;
let baseUrl: string;
let calls: string[] = [];
let active = 0;
let maxActive = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    const accountId = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname.split('/').at(-2) ?? '');
    calls.push(accountId);
    active += 1;
    maxActive = Math.max(maxActive, active);
    // 세 요청이 겹치는지 보려고 응답을 조금 늦춘다. 순차 호출이면 active가 1을 넘지 않는다.
    setTimeout(() => {
      active -= 1;
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          items: [{ inquiryId: `inquiry-${accountId.slice(-1)}`, category: 'ACCOUNT', status: 'OPEN', caseId: null, createdAt: '2026-12-01T00:00:00.000Z' }],
        }),
      );
    }, 30);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('F-06-5 계정 세 개의 문의를 세 번 동시에 부르고, 넘긴 계정 순서를 지킨다', async () => {
  calls = [];
  active = 0;
  maxActive = 0;
  const queryParams: unknown[][] = [];
  const database = {
    pool: {
      query: async (_sql: string, params: unknown[]) => {
        queryParams.push(params);
        return { rows: [] };
      },
    },
  };
  const inquiries = new HttpCoreFanInquiries(createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: 1_000 }), 'internal-token');
  const cases = new DrizzleOpsFanCases({ database: database as never, inquiries, now: () => NOW });

  const page = await cases.page([A, B, C], { accountId: A, role: 'operator' }, { after: null, limit: 20 });

  expect(calls).toHaveLength(3);
  expect(new Set(calls)).toEqual(new Set([A, B, C]));
  // 순차 호출이면 1이다. 셋이 겹쳐야 병렬이다.
  expect(maxActive).toBe(3);
  // Promise.all이 입력 순서를 지켜 DB에도 A, B, C 순서로 넘긴다.
  expect(queryParams[0]![0]).toEqual(['inquiry-a', 'inquiry-b', 'inquiry-c']);
  expect(queryParams[0]![1]).toEqual([A, B, C]);
  expect(page.items).toEqual([]);
});
