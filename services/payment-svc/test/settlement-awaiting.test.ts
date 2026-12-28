// '정산 대기'의 원천(core-svc)이 답하지 못할 때와 판매자 정하기(계획 FEAT-partner-merch-money-2026-12-23 MV-04·MV-05, ADR-0525 결정 3, FR-062).
// 금액의 셈은 두 서비스를 이어 test-int/merch-settlement-chain.int.test.ts가 본다. 여기서는 실제 원천 클라이언트와 실제 HTTP 응답(계약 검사 포함)을 지난다.
// real-time: 원천 클라이언트가 실제 fetch와 실제 시간 한도를 쓴다(settlement-http-source.test.ts와 같은 꼴) FEAT-partner-merch-money-2026-12-23
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createServer, type RequestListener, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { HttpProductSettlementSource } from '../src/modules/settlement/index.js';
import { productItem, settlementFlow, type SettlementFlow } from './settlement-flow-support.js';

const NOW = Date.parse('2026-11-18T01:00:00.000Z');
const PERIOD = { periodStart: '2026-11-09', periodEnd: '2026-11-15' };
const SELLER = randomUUID();
const TOKEN = 'awaiting-test-token';
/** 목록이 와야 하는 시간의 위쪽 한계 3초(MV-05). 원천은 끝내 답하지 않는다 */
const LIST_LIMIT_MS = 3_000;

let server: Server;
let flow: SettlementFlow;
/** 정산서 계산 원천을 뺀 나머지 요청의 답. 시험마다 바꾼다 */
let answer: RequestListener;
let asked: { url: URL; token: string | undefined }[];

beforeEach(async () => {
  asked = [];
  answer = (_req, res) => res.writeHead(500).end();
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://core.test');
    if (url.pathname === '/internal/v1/shop/product-settlement-items') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [productItem({ promoterId: SELLER, grossAmount: 40_000, basisDate: '2026-11-10' })] }));
      return;
    }
    if (url.pathname === '/internal/v1/shop/product-settlement-return-fees') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ fees: [] }));
      return;
    }
    if (url.pathname === '/internal/v1/shop/product-settlement-marks') {
      res.writeHead(204).end();
      return;
    }
    asked.push({ url, token: req.headers['x-peaket-internal-token'] as string | undefined });
    answer(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('주소를 읽지 못했다');
  flow = await settlementFlow({ now: NOW, products: new HttpProductSettlementSource(`http://127.0.0.1:${address.port}`, TOKEN) });
  await flow.settlements.calculateProduct(PERIOD);
});
afterEach(async () => {
  await flow.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const list = async (query = '') => {
  const res = await flow.svc.http.inject({ method: 'GET', url: `/v1/partner/product-settlements${query}`, headers: flow.partnerHeaders(SELLER) });
  return { status: res.statusCode, body: JSON.parse(res.payload) as { items?: { grossAmount: number }[]; nextCursor?: string | null; awaitingSettlementAmount?: number | null } };
};
const LISTED = { status: 200, body: { items: [expect.objectContaining({ grossAmount: 40_000 })], nextCursor: null, awaitingSettlementAmount: null } };

describe('MV-05 원천을 읽지 못해도 정산서 목록은 오고 금액은 0이 아니라 null이다', () => {
  const json = (body: string): RequestListener => (_req, res) => void res.writeHead(200, { 'content-type': 'application/json' }).end(body);
  test.each<[string, string, RequestListener]>([
    ['①', '500', (_req, res) => void res.writeHead(500).end()],
    ['②', '403(내부 토큰이 다르다)', (_req, res) => void res.writeHead(403, { 'content-type': 'application/json' }).end('{}')],
    ['③', '연결이 끊김', (req) => void req.socket.destroy()],
    ['④', '모르는 꼴의 답', json('{}')],
    ['⑤', 'JSON이 아닌 답', json('<html>')],
  ])('[ASVS v5.0.0-16.5.2] MV-05 %s %s', async (_n, _what, how) => {
    answer = how;
    expect(await list()).toEqual(LISTED);
    expect(asked.length).toBeGreaterThan(0);
  });

  test(
    '[ASVS v5.0.0-16.5.2] MV-05 ⑥ 원천이 끝내 답하지 않아도 3초 안에 목록이 온다',
    async () => {
      answer = () => {};
      expect(await list()).toEqual(LISTED);
      expect(asked.length).toBeGreaterThan(0);
    },
    LIST_LIMIT_MS,
  );

  test('MV-05 ⑦ 원천 주소가 없는 조립도 0이라고 하지 않는다', async () => {
    const bare = await settlementFlow({ now: NOW });
    try {
      const res = await bare.svc.http.inject({ method: 'GET', url: '/v1/partner/product-settlements', headers: bare.partnerHeaders(SELLER) });
      expect([res.statusCode, JSON.parse(res.payload)]).toEqual([200, { items: [], nextCursor: null, awaitingSettlementAmount: null }]);
    } finally {
      await bare.close();
    }
  });
});

test('[ASVS v5.0.0-8.2.2] MV-04 ③ 원천에 묻는 판매자는 로그인의 판매자다. 요청에 남의 판매자를 실어도 바뀌지 않는다', async () => {
  const other = randomUUID();
  await list();
  const res = await list(`?promoterId=${other}`);
  expect([200, 400]).toContain(res.status);
  expect(asked.length).toBeGreaterThan(0);
  for (const { url, token } of asked) {
    expect(url.href).toContain(SELLER);
    expect(url.href).not.toContain(other);
    expect(token).toBe(TOKEN);
  }
});
