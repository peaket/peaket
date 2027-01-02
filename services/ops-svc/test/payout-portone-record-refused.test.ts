// F-06-3 IR-02 J-T44 ⑩ U-45: payment가 포트원 실행 기록을 거절하면 ops는 실행 감사를 남기지 않고 안내 글을 그대로 전한다(시험 담당, 2026-12-14). 계획 §4.4c.
// 정본: docs/features/settlement.md §5.3 '실행 기록을 적지 못할 때'·§5.4(실행 감사), ADR-0452 결정 11. 지금 코드도 통과하는 회귀 시험이다.
// 진짜는 PayoutApprovals·HttpPayoutPaymentClient·감사 사슬이다.
// real-time: payment의 409 본문을 실제 HTTP로 받으려고 로컬 서버를 띄운다 F-06-3 IR-02
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { fakeClock, PROBLEM_TYPES } from '@peaket/platform';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { HttpPayoutPaymentClient, MemoryPayoutApprovalStore, PayoutApprovals } from '../src/modules/payouts/index.js';

const NOW = Date.parse('2026-12-01T06:00:00.000Z');
const OPERATOR = randomUUID();
const GUIDE = '실행을 기록하지 못했습니다. 콘솔에서 이미 지급했다면 다시 지급하지 말고 CS 처리함의 포트원 원장 불일치 건을 확인해 주세요';

let server: Server;
let answer: { status: number; type: string; body: unknown };
const seen: { path: string | undefined; body: string }[] = [];
let audit: MemoryAuditChain;
let app: PayoutApprovals;

beforeEach(async () => {
  seen.length = 0;
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ path: req.url, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(answer.status, { 'content-type': answer.type }).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  audit = new MemoryAuditChain();
  app = new PayoutApprovals({
    store: new MemoryPayoutApprovalStore(audit),
    payments: new HttpPayoutPaymentClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'ir02-internal-token'),
    reauth: { verify: async () => ({ accountId: OPERATOR, factors: ['passkey'] }) },
    clock: fakeClock({ now: NOW }),
    audit,
  });
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('F-06-3 IR-02 ⑩ ops의 포트원 실행 기록', () => {
  test.each(['payout-batch-not-approved', 'settlement-state-conflict'] as const)('F-06-3 IR-02 J-T44 ⑩ U-45 payment가 409 %s로 거절하면 종류와 안내 글을 그대로 전하고 실행 감사를 남기지 않는다 [ASVS v5.0.0-16.5.3]', async (slug) => {
    const batchId = randomUUID();
    answer = { status: 409, type: 'application/problem+json', body: { type: `https://peaket.example/problems/${slug}`, status: 409, title: PROBLEM_TYPES[slug].title, detail: GUIDE } };

    await expect(app.recordPortoneExecution(batchId, 'bulk-1', OPERATOR)).rejects.toMatchObject({ status: 409, slug, title: PROBLEM_TYPES[slug].title, detail: GUIDE });
    expect(seen).toEqual([{ path: `/internal/v1/settlements/payout-batches/${batchId}/portone-execution`, body: JSON.stringify({ bulkPayoutId: 'bulk-1' }) }]);
    expect(audit.entries).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ⑩ U-45·IR-04 payment가 받은 기록은 빈칸을 뗀 일괄 지급 ID로 실행 감사 하나를 남긴다', async () => {
    const batch = { batchId: randomUUID(), pg: 'PORTONE', pgStore: 'STANDARD', payoutDate: '2026-12-02', totalAmount: 12_193_000, statementCount: 1, status: 'SUBMITTED', portoneBulkPayoutId: 'bulk-1' };
    answer = { status: 200, type: 'application/json', body: batch };

    expect(await app.recordPortoneExecution(batch.batchId, '  bulk-1 ', OPERATOR)).toEqual(batch);
    expect(seen).toEqual([{ path: `/internal/v1/settlements/payout-batches/${batch.batchId}/portone-execution`, body: JSON.stringify({ bulkPayoutId: '  bulk-1 ' }) }]);
    expect(audit.entries).toEqual([
      expect.objectContaining({ recordType: 'PAYOUT_PORTONE_EXECUTION', recordId: batch.batchId, payload: expect.objectContaining({ bulkPayoutId: 'bulk-1', amount: 12_193_000, actorRef: OPERATOR }) }),
    ]);
  });
});
