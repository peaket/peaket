// 정산서 내려받기(openapi createPartnerEventSettlementExport·createPartnerSettlementExport, FR-027·062, ADR-0537).
// 정본: docs/features/settlement.md §9, docs/api/guidelines.md §9 'CSV·XLSX 내려받기'. PostgreSQL의 미수금 모으기는 test-int/settlement.int.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import type { EventLabelSource } from '../src/modules/settlement/domain/ports.js';
import type { ReceivableRecord } from '../src/modules/settlement/domain/settlement.js';
import { CountingProducts, fact, productItem, settlementFlow, type SettlementFlow } from './settlement-flow-support.js';

const NOW = Date.parse('2026-11-18T01:00:00.000Z');

let f: SettlementFlow;
afterEach(async () => {
  await f?.close();
});

async function eventStatement(eventLabels?: EventLabelSource) {
  f = await settlementFlow({ now: NOW, ...(eventLabels ? { eventLabels } : {}) });
  const [promoterId, eventId] = [randomUUID(), randomUUID()];
  f.payments.set(eventId, 'TOSS', [fact()]);
  const { statementId } = await f.settlements.calculateEvent({ promoterId, eventId, pg: 'TOSS', pgStore: 'STANDARD' });
  return { promoterId, eventId, statementId };
}

const download = (tenant: string, path: string, format: string, role: 'partner_admin' | 'partner_member' = 'partner_admin') =>
  f.svc.http.inject({ method: 'POST', url: `/v1/partner/${path}`, headers: f.partnerHeaders(tenant, role), payload: JSON.stringify({ format }) });

/** CSV의 표들. 표마다 줄이 { 머리 글: 값 }이다(따옴표 안에 쉼표가 없는 자료만 쓴다) */
const tablesOf = (csv: string): Record<string, string>[][] =>
  csv
    .replace('\uFEFF', '')
    .trimEnd()
    .split('\r\n\r\n')
    .map((table) => {
      const [header, ...rows] = table.split('\r\n').map((line) => line.split(',').map((c) => c.replace(/^"|"$/g, '')));
      return rows.map((cells) => Object.fromEntries(cells.map((c, i) => [header![i]!, c])));
    });

const receivable = (o: Partial<ReceivableRecord> & { promoterId: string }): ReceivableRecord => ({
  receivableId: randomUUID(),
  pg: null,
  cause: 'COMPENSATION_ADVANCE',
  eventId: null,
  amount: 10_000,
  remaining: 0,
  status: 'OFFSET',
  createdAt: new Date(NOW),
  updatedAt: new Date(NOW),
  ...o,
});

describe('J-T26 정산서 내려받기', () => {
  test('[ASVS v5.0.0-3.2.1] J-T26 ⑦ 회차 정산서 CSV는 정산서에 저장된 금액을 그대로 싣는다. 실무자도 받고, 기록이 남는다', async () => {
    const s = await eventStatement();
    // 다시 셈하면 나올 수 없는 값으로 바꿔, 저장된 값을 옮겼는지 본다
    const stored = (await f.store.findStatementById(s.statementId))!;
    await f.store.saveStatement({ ...stored, grossAmount: 777_001, refundAmount: 11, commissionAmount: 22, commissionVat: 33, offsetAmount: 44, adjustmentAmount: -55, payoutAmount: -66 });
    const res = await download(s.promoterId, `events/${s.eventId}/settlement-exports`, 'CSV', 'partner_member');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('회차정산서_2026-11-18.csv')}`);
    expect(res.headers['cache-control']).toBe('no-store');
    const [statements, ...others] = tablesOf(res.payload);
    expect(others).toEqual([]);
    expect(statements).toHaveLength(1);
    expect(statements![0]).toMatchObject({
      '정산서 번호': s.statementId,
      공연: '확인하지 못함',
      '판매 대금(원)': '777001',
      '환급(원)': '11',
      '중개수수료(원)': '22',
      '수수료 부가세(원)': '33',
      '미수금 상계(원)': '44',
      '수기 조정(원)': '-55',
      '반품 배송비(원)': '0',
      '지급액(원)': '-66',
      상태: '통지됨',
    });
    expect(f.lines.filter((l) => l.event === 'settlement_exported')).toEqual([expect.objectContaining({ partnerId: s.promoterId, statementIds: [s.statementId], format: 'CSV' })]);
  });

  test('[ASVS v5.0.0-8.2.2] J-T26 ⑧ AZ-T2 남의 회차와 정산서는 없는 것과 같은 404이고 보안 로그만 다르다', async () => {
    const s = await eventStatement();
    const stranger = randomUUID();
    const answers = await Promise.all(
      [`events/${s.eventId}/settlement-exports`, `events/${randomUUID()}/settlement-exports`, `settlements/${s.statementId}/exports`, `settlements/${randomUUID()}/exports`, 'settlements/not-an-id/exports'].map(async (path) => {
        const res = await download(stranger, path, 'CSV');
        const { type, title, status } = JSON.parse(res.payload) as Record<string, unknown>;
        return { code: res.statusCode, type, title, status };
      }),
    );
    expect(answers).toEqual(Array(5).fill({ code: 404, type: 'https://peaket.example/problems/not-found', title: '찾을 수 없습니다', status: 404 }));
    expect(f.lines.filter((l) => l.event === 'settlement_authz_denied').map((l) => [l.partnerId, l.action, l.eventId ?? l.statementId])).toEqual(
      expect.arrayContaining([
        [stranger, 'export', s.eventId],
        [stranger, 'export', s.statementId],
      ]),
    );
    expect(f.lines.filter((l) => l.event === 'settlement_authz_denied')).toHaveLength(2);
    expect(f.lines.filter((l) => l.event === 'settlement_exported')).toEqual([]);
  });

  test('[ASVS v5.0.0-1.1.2] [ASVS v5.0.0-1.2.10] J-T26 ⑨ 수식으로 읽힐 공연 이름은 작은따옴표로 막고 따옴표를 두 번 쓴다', async () => {
    const s = await eventStatement({ labelOf: async () => ({ title: '=HYPERLINK("http://evil")', startsAt: new Date('2026-11-17T10:00:00.000Z') }) });
    const csv = (await download(s.promoterId, `events/${s.eventId}/settlement-exports`, 'CSV')).payload;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")","2026-11-17 19:00"`);
    const xlsx = (await download(s.promoterId, `events/${s.eventId}/settlement-exports`, 'XLSX')).rawPayload.toString('utf8');
    expect(xlsx).toContain(`'=HYPERLINK(&quot;http://evil&quot;)</t>`);
  });

  test('J-T26 ⑩ 공연 이름을 읽지 못해도 금액은 받는다', async () => {
    const s = await eventStatement({ labelOf: () => Promise.reject(new Error('core-svc가 답하지 않는다')) });
    const res = await download(s.promoterId, `events/${s.eventId}/settlement-exports`, 'CSV');
    expect(res.statusCode).toBe(200);
    expect(tablesOf(res.payload)[0]![0]).toMatchObject({ 공연: '확인하지 못함', '정산서 번호': s.statementId });
  });

  test('J-T26 ⑪ 미수금 내역은 까닭마다 건수와 합계만 싣는다. 배상을 받은 사람마다 줄을 내지 않는다', async () => {
    const s = await eventStatement();
    const paid = [1, 2, 3].map((n) => receivable({ promoterId: s.promoterId, eventId: s.eventId, sourceRef: `compensation:${n}` }));
    const billed = receivable({ promoterId: s.promoterId, eventId: s.eventId, cause: 'CHARGEBACK', status: 'BILLED', amount: 9_000, remaining: 7_000 });
    const elsewhere = receivable({ promoterId: s.promoterId, eventId: randomUUID(), cause: 'CHARGEBACK', status: 'BILLED', remaining: 5_000 });
    for (const r of [...paid, billed, elsewhere]) await f.store.insertReceivable(r);
    for (const r of paid) await f.store.insertReceivableMove({ receivableId: r.receivableId, statementId: s.statementId, amount: 10_000, kind: 'OFFSET', movedAt: new Date(NOW) });
    const res = await download(s.promoterId, `events/${s.eventId}/settlement-exports`, 'CSV');
    expect(tablesOf(res.payload)[1]).toEqual([
      { '정산서 번호': s.statementId, 구분: '상계', 까닭: '미리 지급한 배상금', 건수: '3', '금액(원)': '30000' },
      { '정산서 번호': '회차 전체', 구분: '청구(남은 금액)', 까닭: '카드 이의제기', 건수: '1', '금액(원)': '7000' },
    ]);
    expect(res.payload).not.toContain('compensation:');
  });

  test('J-T26 ⑫ 상품 정산서는 하나씩 받고 기간이 실린다', async () => {
    const products = new CountingProducts();
    f = await settlementFlow({ now: NOW, products });
    const promoterId = randomUUID();
    products.rows = [productItem({ promoterId, basisDate: '2026-11-10' })];
    const { items } = await f.settlements.calculateProduct({ periodStart: '2026-11-09', periodEnd: '2026-11-15' });
    const { statementId } = items[0]!;
    const csv = await download(promoterId, `settlements/${statementId}/exports`, 'CSV');
    expect(tablesOf(csv.payload)[0]).toEqual([expect.objectContaining({ '정산서 번호': statementId, '기간 시작': '2026-11-09', '기간 끝': '2026-11-15', '판매 대금(원)': '40000' })]);
    const pdf = await download(promoterId, `settlements/${statementId}/exports`, 'PDF');
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.payload.startsWith('%PDF-1.4')).toBe(true);
    expect((await download(promoterId, `settlements/${statementId}/exports`, 'DOCX')).statusCode).toBe(400);
  });
});
