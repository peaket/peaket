// 큰 판매 오픈 때 지급 묶음 미루기(settlement §5.1 '온세일 때 미루기', ADR-0069 결정 10, ADR-0673)와 긁을 때 읽는 정산 지표.
// 창 판정은 진짜 packages/onsale-window, 일정 원천만 대역이다. 창은 오픈 10분 전부터 60분 뒤까지다.
import { PlatformMetrics } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { OnsalePayoutWindow } from '../src/modules/settlement/index.js';
import { PromSettlementSignals } from '../src/modules/settlement/adapters/prom-settlement-signals.js';
import { PortonePlatformFake } from './support/portone-platform-fake.js';
import { batch, harness, kyc, PORTONE_SECRET, portonePartner, statement } from './support/settlement-portone-harness.js';
import { kst, tossHarness, type TossHarness } from './support/toss-harness.js';

const MIN = 60_000;
const NOW = kst('2026-12-04T14:00:00.000');
const PAYOUT_DATE = '2026-12-07';

class Opens {
  list: { eventId: string; opensAtMs: number; scale: 'LARGE' | 'MEDIUM' | 'SMALL' | null }[] = [];
  isDown = false;
  failures = 0;
  readonly window = new OnsalePayoutWindow({ opens: async () => (this.isDown ? Promise.reject(new Error('down')) : this.list) }, () => (this.failures += 1));
  at(opensAtMs: number, scale: 'LARGE' | 'MEDIUM' | 'SMALL' | null = 'LARGE') {
    this.list = [{ eventId: randomUUID(), opensAtMs, scale }];
  }
}

let toss: TossHarness | undefined;
afterEach(async () => {
  await toss?.close();
  toss = undefined;
});

async function approved(opens: Opens, now = NOW) {
  const x = (toss = await tossHarness({ now, payoutOnsale: opens.window }));
  const promoterId = randomUUID();
  await x.partner(promoterId);
  const s = await x.confirmed({ promoterId, amount: 1_000_000, payoutDate: PAYOUT_DATE });
  return { x, s, batchId: await x.approvedBatch({ payoutDate: PAYOUT_DATE }) };
}

describe('J-T38 ADR-0673 온세일 때 지급 미루기(토스)', () => {
  test.each(['LARGE', 'MEDIUM'] as const)('J-T38 ADR-0673 %s 온세일 창 안이면 결제사를 부르지 않고 창 끝을 다음 전송 시각으로 남기며, 그때 전송 일꾼이 보낸다', async (scale) => {
    const opens = new Opens();
    opens.at(NOW, scale);
    const { x, s, batchId } = await approved(opens);
    const windowEnd = NOW + 60 * MIN;
    expect(await x.settlements.executeBatch(batchId)).toMatchObject({ status: 'APPROVED', nextSubmitAt: new Date(windowEnd).toISOString() });
    expect(x.payoutsOf(s.statementId)).toEqual([]);

    x.at(windowEnd - 1);
    await x.settlements.submitDueBatches();
    expect(x.payoutPosts()).toEqual([]);
    x.at(windowEnd);
    await x.settlements.submitDueBatches();
    expect(x.payoutPosts()).toHaveLength(1);
    expect(x.store.batches.get(batchId)).toMatchObject({ status: 'SUBMITTED', nextSubmitAt: null });
  });

  test.each([
    ['소형 온세일', (o: Opens) => o.at(NOW, 'SMALL')],
    ['창이 막 끝난 때', (o: Opens) => o.at(NOW - 60 * MIN)],
    ['일정이 없을 때', () => undefined],
  ])('J-T38 ADR-0673 %s에는 바로 보낸다', async (_name, prepare) => {
    const opens = new Opens();
    prepare(opens);
    const { x, batchId } = await approved(opens);
    expect((await x.settlements.executeBatch(batchId)).status).toBe('SUBMITTED');
  });

  test('J-T38 ADR-0673 미룬 끝에 또 온세일이 열려 있으면 다시 미룬다', async () => {
    const opens = new Opens();
    opens.at(NOW);
    const { x, batchId } = await approved(opens);
    await x.settlements.executeBatch(batchId);
    x.at(NOW + 60 * MIN);
    opens.at(NOW + 65 * MIN);
    await x.settlements.submitDueBatches();
    expect(x.payoutPosts()).toEqual([]);
    expect(x.store.batches.get(batchId)?.nextSubmitAt).toEqual(new Date(NOW + 125 * MIN));
  });

  test('J-T38 ADR-0673 창 끝이 자동 전송 마감(22:00) 이후면 지급일을 지키려고 미루지 않는다', async () => {
    const opens = new Opens();
    const at2110 = kst('2026-12-04T21:10:00.000');
    opens.at(at2110);
    const { x, batchId } = await approved(opens, at2110);
    expect((await x.settlements.executeBatch(batchId)).status).toBe('SUBMITTED');
  });

  test('J-T38 ADR-0673 이미 보내기 시작한 묶음은 창 안에서도 이어 보낸다', async () => {
    const opens = new Opens();
    const { x, batchId } = await approved(opens);
    x.fake.inject({ method: 'POST', path: /^\/v2\/payouts$/, when: () => true }, 'NO_RESPONSE');
    await x.settlements.executeBatch(batchId);
    const sent = x.payoutPosts().length;
    opens.at(NOW + MIN);
    x.at(NOW + MIN);
    await x.settlements.submitDueBatches();
    expect(x.payoutPosts().length).toBe(sent + 1);
  });

  test('J-T38 ADR-0673 일정을 읽지 못하면 마지막으로 읽은 일정으로 판정하고 그 수를 센다', async () => {
    const opens = new Opens();
    opens.at(NOW);
    expect(await opens.window.endsAt(new Date(NOW))).toEqual(new Date(NOW + 60 * MIN));
    opens.isDown = true;
    expect(await opens.window.endsAt(new Date(NOW + MIN))).toEqual(new Date(NOW + 60 * MIN));
    expect(opens.failures).toBe(1);
    // 한 번도 읽지 못했으면 지급을 막지 않는다
    const never = new Opens();
    never.isDown = true;
    expect(await never.window.endsAt(new Date(NOW))).toBeUndefined();
  });
});

describe('J-T41 ADR-0673 온세일 때 지급 미루기(포트원)', () => {
  const fake = new PortonePlatformFake(PORTONE_SECRET);
  beforeAll(() => fake.start());
  afterAll(() => fake.close());

  test('J-T41 ADR-0673 미룬 포트원 묶음도 창이 끝나면 전송 일꾼이 수기 정산건을 만든다', async () => {
    fake.reset();
    const opens = new Opens();
    opens.at(NOW);
    const h = harness({ now: NOW, portone: fake, payoutOnsale: opens.window });
    const P = randomUUID();
    const at = new Date(NOW - 86_400_000);
    h.store.kycs.set(P, kyc(P, at));
    h.store.accounts.set(P, { promoterId: P, bankCode: '88', accountLast4: '8901', version: 1, changedAt: at, holdUntil: at, holderVerified: true, agencySyncPending: false });
    const partnerId = portonePartner(h.store, P, at);
    fake.partners.set(partnerId, { id: partnerId, name: '주식회사 피켓엔터', account: { bank: 'SHINHAN', number: '11012345678901', holder: '주식회사 피켓엔터' }, defaultContractId: 'contract', scheduled: null });
    const b = batch({ pg: 'PORTONE', payoutDate: PAYOUT_DATE, totalAmount: 500_000, statementCount: 1, status: 'APPROVED', pgBalanceKrw: 500_000, pgBalanceSource: 'OPERATOR_CONSOLE', at });
    await h.store.insertPayoutBatch(b);
    await h.store.saveStatement(statement({ promoterId: P, pg: 'PORTONE', payoutDate: PAYOUT_DATE, payoutAmount: 500_000, payoutBatchId: b.batchId, at }));

    expect((await h.settlements.executeBatch(b.batchId)).status).toBe('APPROVED');
    expect(fake.calls('POST /platform/transfers/manual')).toEqual([]);
    h.clock.advance(60 * MIN);
    await h.settlements.submitDueBatches();
    expect(fake.calls('POST /platform/transfers/manual')).toHaveLength(1);
    expect((await h.store.findPayoutBatch(b.batchId))?.status).toBe('SUBMITTED');
  });
});

describe('J-T40 ADR-0673 긁을 때 원장에서 읽는 정산 지표', () => {
  test('J-T40 ADR-0673 수정 대기 수와 열린 미수금은 긁을 때마다 새로 읽고, 읽지 못하면 직전 값을 둔다', async () => {
    let answer: () => Promise<{ agencySyncPending: number; receivableOpenKrw: number }> = async () => ({ agencySyncPending: 2, receivableOpenKrw: 1_250_000 });
    let reads = 0;
    let errors = 0;
    const { registry } = new PlatformMetrics('payment-svc');
    new PromSettlementSignals({ read: () => ((reads += 1), answer()), onError: () => (errors += 1) }).register(registry);
    const first = await registry.metrics();
    expect(first).toMatch(/^settlement_payout_agency_sync_pending 2$/m);
    expect(first).toMatch(/^settlement_receivable_open_krw 1250000$/m);
    expect(reads).toBe(1);
    // 다른 파드가 풀었어도 이 파드의 값이 내려간다
    answer = async () => ({ agencySyncPending: 0, receivableOpenKrw: 0 });
    expect(await registry.metrics()).toMatch(/^settlement_payout_agency_sync_pending 0$/m);
    answer = () => Promise.reject(new Error('db down'));
    expect(await registry.metrics()).toMatch(/^settlement_payout_agency_sync_pending 0$/m);
    expect(errors).toBe(1);
  });
});
