// 매표소 단말기 상점(ONSITE)의 정산(ADR-0648, docs/features/box-office.md §6.2·§11 BX-T11, docs/features/settlement.md §3~§5).
// 정산 유스케이스와 토스 지급대행 전송은 실제 것이고, 결제사는 대역 서버다.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import type { PgLedgerSource } from '../src/modules/settlement/domain/ports.js';
import { tossPayoutConfigured } from '../src/modules/settlement/domain/payout-adapters.js';
import { statementSheets } from '../src/modules/settlement/domain/statement-file.js';
import type { PgStore, StatementRecord } from '../src/modules/settlement/domain/settlement.js';
import { fakeClock } from '@peaket/platform';
import { MemoryReauthVerifier, MemorySettlementPaymentSource, MemorySettlementStore, Settlements, type DueEventSettlementSource } from '../src/modules/settlement/index.js';
import { fact } from './settlement-flow-support.js';
import { noApprovals, noSaleSuspensions } from './settlement-support.js';
import { kst, tossHarness, type TossHarness } from './support/toss-harness.js';

const NOW = kst('2026-12-03T10:00:00.000');
let toss: TossHarness | undefined;
afterEach(async () => {
  await toss?.close();
  toss = undefined;
});

/** 정산서 계산만 보는 조립(HTTP 없음). 수수료율은 어느 상점이나 10%다 */
function calculation(events?: DueEventSettlementSource) {
  const store = new MemorySettlementStore();
  const payments = new MemorySettlementPaymentSource();
  const settlements = new Settlements({ store, payments, approvals: noApprovals, saleSuspensions: noSaleSuspensions, eventCommission: { rateBp: async () => 1_000 }, gateways: [], reauth: new MemoryReauthVerifier(), clock: fakeClock({ now: NOW }), ...(events ? { events } : {}) });
  return { store, payments, settlements };
}

describe('정산서', () => {
  test('BX-T11 ⑤ 현장 결제가 섞인 회차는 상점마다 정산서가 따로 나오고, 저마다 결제 원장의 합과 같다', async () => {
    const promoterId = randomUUID();
    const eventId = randomUUID();
    const f = calculation({ listDue: async () => [{ promoterId, eventId, endsAt: '2026-12-02T12:00:00.000Z' }] });
    f.payments.set(eventId, 'TOSS', [fact({ amount: 1_000_000 }), fact({ amount: 500_000, cancelledAmount: 500_000, status: 'CANCELED' })], 'STANDARD');
    f.payments.set(eventId, 'TOSS', [fact({ amount: 88_000 }), fact({ amount: 44_000, cancelledAmount: 39_600, status: 'PARTIAL_CANCELED' }), fact({ amount: 88_000, cancelledAmount: 88_000, status: 'CANCELED' })], 'ONSITE');
    expect((await f.settlements.calculateDueEvents('2026-12-02')).calculated).toBe(2);
    const statements = [...f.store.statements.values()].map(({ pg, pgStore, eventId: event, grossAmount, refundAmount }) => ({ pg, pgStore, event, grossAmount, refundAmount }));
    expect(statements).toEqual([
      { pg: 'TOSS', pgStore: 'STANDARD', event: eventId, grossAmount: 1_500_000, refundAmount: 500_000 },
      { pg: 'TOSS', pgStore: 'ONSITE', event: eventId, grossAmount: 220_000, refundAmount: 127_600 },
    ]);
    const [online, onsite] = [...f.store.statements.values()] as [StatementRecord, StatementRecord];
    // 같은 계약 요율 10%: (대금 − 환급)의 10%가 수수료고 그 10%가 부가세다
    expect([online.commissionAmount, online.commissionVat, online.payoutAmount]).toEqual([100_000, 10_000, 890_000]);
    expect([onsite.commissionAmount, onsite.commissionVat, onsite.payoutAmount]).toEqual([9_240, 924, 82_236]);
    expect(f.store.outbox.map((m) => m.value.pgStore)).toEqual(['STANDARD', 'ONSITE']);
  });

  test("BX-T11 ⑥ 정산서 파일의 '결제 상점' 칸은 '현장 단말기'다", async () => {
    const eventId = randomUUID();
    const f = calculation();
    f.payments.set(eventId, 'TOSS', [fact()], 'ONSITE');
    await f.settlements.calculateEvent({ promoterId: randomUUID(), eventId, pg: 'TOSS', pgStore: 'ONSITE' });
    const [sheet] = statementSheets([...f.store.statements.values()], []);
    expect(sheet!.rows.map((row) => row[sheet!.header.indexOf('결제 상점')])).toEqual(['현장 단말기']);
  });
});

const registration = (promoterId: string) => ({
  promoterId,
  businessType: 'CORPORATE' as const,
  company: { name: '주식회사 피켓엔터', representativeName: '김대표', businessRegistrationNumber: '1234567890', email: 'settle@peaket.example', phone: '0212345678' },
  account: { bankCode: '004', accountNumber: '110123456789', holderName: '주식회사 피켓엔터' },
});

class CountingLedger implements PgLedgerSource {
  readonly stores: PgStore[] = [];
  async ledger(input: { pgStore: PgStore }) {
    this.stores.push(input.pgStore);
    return { approvedAmount: 100_000, refundedAmount: 0, paidOutAmount: 0, payoutCountByMonth: {}, firstPaymentAt: null };
  }
}

describe('지급대행', () => {
  test('BX-T11 ⑦ 현장 상점의 지급대행 키가 없으면 셀러를 등록하지 않고, 있으면 셋을 등록한다', async () => {
    const without = (toss = await tossHarness({ now: NOW, noBalance: true }));
    expect((await without.settlements.registerTossSellers(registration(randomUUID()))).sellers.map((s) => s.pgStore)).toEqual(['STANDARD', 'ESCROW']);
    await without.close();
    const withOnsite = (toss = await tossHarness({ now: NOW, noBalance: true, payoutStores: ['STANDARD', 'ESCROW', 'ONSITE'] }));
    const promoterId = randomUUID();
    expect((await withOnsite.settlements.registerTossSellers(registration(promoterId))).sellers.map((s) => s.pgStore)).toEqual(['STANDARD', 'ESCROW', 'ONSITE']);
    expect((await withOnsite.settlements.getPayoutRegistration(promoterId)).tossSellers.map((s) => s.pgStore)).toEqual(['STANDARD', 'ESCROW', 'ONSITE']);
  });

  test('BX-T11 ⑧ 키가 없는 상점의 잔액 대사는 건너뛴다: 대사 행도 CS 건도 만들지 않는다', async () => {
    const ledger = new CountingLedger();
    const x = (toss = await tossHarness({ now: NOW, ledger }));
    expect(await x.settlements.reconcileTossBalance({ pgStore: 'ONSITE', kind: 'MONTHLY', periodMonth: '2026-11-01' })).toBeUndefined();
    expect(ledger.stores).toEqual([]);
    expect(x.store.pgBalanceReconciliations).toEqual([]);
    expect(x.cases()).toEqual([]);
  });

  test('BX-T11 ⑨ 키가 있으면 현장 상점의 지급 묶음을 따로 만들고 잔액도 따로 견준다', async () => {
    const x = (toss = await tossHarness({ now: NOW, ledger: new CountingLedger(), payoutStores: ['STANDARD', 'ESCROW', 'ONSITE'] }));
    const promoterId = randomUUID();
    await x.partner(promoterId, { STANDARD: 'APPROVED', ONSITE: 'APPROVED' });
    await x.confirmed({ promoterId, amount: 70_000, payoutDate: '2026-12-07', pgStore: 'ONSITE' });
    await x.confirmed({ promoterId, amount: 900_000, payoutDate: '2026-12-07' });
    expect(await x.settlements.runTossBatchPreparation('2026-12-07')).toEqual({ prepared: 2, failedStores: [] });
    expect([...x.store.batches.values()].map((b) => [b.pgStore, b.totalAmount])).toEqual([['STANDARD', 900_000], ['ONSITE', 70_000]]);
    expect(await x.settlements.reconcileTossBalance({ pgStore: 'ONSITE', kind: 'MONTHLY', periodMonth: '2026-11-01' })).toMatchObject({ pgStore: 'ONSITE', approvedAmount: 100_000 });
  });

  test('BX-T11 ⑩ 현장 상점의 지급대행 설정도 반만 있으면 시작하지 않는다', () => {
    expect(() => tossPayoutConfigured({ PEAKET_PG_TOSS_PAYOUT_SECRET_KEY_ONSITE: 'x' })).toThrow(/PEAKET_PG_TOSS_PAYOUT_SECURITY_KEYS_ONSITE/);
    expect(Object.keys(tossPayoutConfigured({ PEAKET_PG_TOSS_PAYOUT_SECRET_KEY_ONSITE: 'x', PEAKET_PG_TOSS_PAYOUT_SECURITY_KEYS_ONSITE: 'a'.repeat(64) })!.stores)).toEqual(['ONSITE']);
  });
});

describe('마이그레이션', () => {
  const sql = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

  test.each(['payment', 'payout_batch', 'pg_balance_reconciliation', 'settlement_statement', 'toss_seller'])('BX-T11 ⑪ %s가 ONSITE를 받고, 옛 줄은 다른 마이그레이션이 검증한다', (table) => {
    expect(sql('0070_onsite_pg_store.sql')).toMatch(new RegExp(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_pg_store_check" CHECK \\("${table}"\\."pg_store" in \\('STANDARD', 'ESCROW', 'ONSITE'\\)\\) NOT VALID`, 'i'));
    expect(sql('0071_onsite_pg_store_validate.sql')).toContain(`ALTER TABLE "${table}" VALIDATE CONSTRAINT "${table}_pg_store_check"`);
  });
});
