// F-06-3 IR-02 U-27·U-28: ops → payment 두 목록의 조건이 실제 요청에 실린다(시험 담당, 2026-12-14). 계획 §4.2.
// 정본: docs/features/settlement.md §5.1 '만료 응답 유실'(목록 요청은 상태 필터를 실제로 싣는다)·§13 J-T44 ①.
// 서버가 받은 URL로만 단언한다. 어댑터가 공용 클라이언트에 넘긴 params·query 객체를 보면 조건이 경로 값으로 새는 잘못을 그대로 굳힌다.
// real-time: 실제로 나간 요청 줄을 보려고 로컬 HTTP 서버를 띄운다 F-06-3 IR-02
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { HttpPayoutPaymentClient } from '../src/modules/payouts/index.js';

const TOKEN = 'ir02-internal-token';
const seen: { method: string | undefined; path: string; query: [string, string][]; token: unknown }[] = [];
let server: Server;
let client: HttpPayoutPaymentClient;

beforeEach(async () => {
  seen.length = 0;
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://payment');
    seen.push({ method: req.method, path: url.pathname, query: [...url.searchParams].sort(([a], [b]) => a.localeCompare(b)), token: req.headers['x-peaket-internal-token'] });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items: [] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  client = new HttpPayoutPaymentClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, TOKEN);
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const request = (path: string, query: [string, string][]) => ({ method: 'GET', path, query, token: TOKEN });

describe('F-06-3 IR-02 ops가 payment에 보내는 목록 요청', () => {
  test('F-06-3 IR-02 J-T44 ① U-27 지급 묶음 목록은 조건 다섯을 쿼리로 싣고, 주지 않은 조건은 싣지 않는다', async () => {
    const path = '/internal/v1/settlements/payout-batches';
    await client.listBatches({ payoutDate: '2026-12-01', pg: 'PORTONE', pgStore: 'ESCROW', status: ['PREPARED', 'PENDING_APPROVAL'], limit: 37 });
    await client.listBatches({ payoutDate: undefined, limit: 50 });

    expect(seen).toEqual([
      request(path, [
        ['limit', '37'],
        ['payoutDate', '2026-12-01'],
        ['pg', 'PORTONE'],
        ['pgStore', 'ESCROW'],
        ['status', 'PREPARED,PENDING_APPROVAL'],
      ]),
      request(path, [['limit', '50']]),
    ]);
  });

  test('F-06-3 IR-02 J-T44 ① U-28 정산서 목록은 조건 여섯을 쿼리로 싣고, 주지 않은 조건은 싣지 않는다', async () => {
    const path = '/internal/v1/settlements/statements';
    await client.listStatements({ kind: 'PRODUCT', status: 'HELD', pg: 'TOSS', pgStore: 'STANDARD', payoutDate: '2026-12-01', limit: 41 });
    await client.listStatements({ kind: undefined, limit: 50 });

    expect(seen).toEqual([
      request(path, [
        ['kind', 'PRODUCT'],
        ['limit', '41'],
        ['payoutDate', '2026-12-01'],
        ['pg', 'TOSS'],
        ['pgStore', 'STANDARD'],
        ['status', 'HELD'],
      ]),
      request(path, [['limit', '50']]),
    ]);
  });
});
