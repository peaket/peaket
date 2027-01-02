// F-06-3 IR-02 J-T44 ⑩: 포트원 일괄 지급 ID는 적을 수 있을 때만 적고, 못 적으면 흔적을 남긴다(시험 담당, 2026-12-14). 계획 §2.10·§4.4c U-40~U-44·U-46·U-48.
// 정본: docs/features/settlement.md §5.3 '실행 기록을 적지 못할 때'·§13 J-T44 ⑩, docs/data.md §5, ADR-0452 결정 11.
// 이 요청은 '콘솔에서 이미 돈이 나갔다'는 말이다. 그래서 성공으로 답했는데 적히지 않는 것과 조용한 거절을 모두 잡는다.
// 진짜는 Settlements와 메모리 저장소이고, 포트원 플랫폼만 대역 서버다(U-43 ⓑ). 실제 PostgreSQL에서의 겹침은 settlement-release-race.int.test.ts L-10~L-12가 본다.
import { randomUUID } from 'node:crypto';
import { PROBLEM_TYPES, type ProblemType } from '@peaket/platform/named-problem';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { ManualPortonePayoutGateway, type PayoutBatchRecord, type PayoutSubmitResult, UnavailableTossPayoutGateway } from '../src/modules/settlement/index.js';
import { PortonePlatformFake } from './support/portone-platform-fake.js';
import { batch, harness, kyc, manualGateways, PORTONE_SECRET, portonePartner, statement, type Harness } from './support/settlement-portone-harness.js';

/** 지급일 2026-12-02(수)의 전 영업일 15:00 KST(묶음을 실행하는 때) */
const NOW = Date.parse('2026-12-01T06:00:00.000Z');
const PAYOUT_DATE = '2026-12-02';
const AMOUNT = 12_193_000;

let h: Harness;
beforeEach(() => {
  h = harness({ now: NOW, gateways: manualGateways() });
});

const stored = async (o: Partial<PayoutBatchRecord> = {}, on: Harness = h): Promise<PayoutBatchRecord> => {
  const b = batch({ pg: 'PORTONE', payoutDate: PAYOUT_DATE, totalAmount: AMOUNT, statementCount: 1, at: new Date(NOW - 86_400_000), ...o });
  await on.store.insertPayoutBatch(b);
  return b;
};
/** 저장소에서 다시 읽은 묶음의 사본 */
const reread = async (batchId: string, on: Harness = h) => structuredClone(await on.store.findPayoutBatch(batchId));
const traces = (on: Harness = h) => ({ cases: [...on.store.caseRequests.values()], alerts: [...on.store.alertRequests.values()] });
const NO_TRACE = { cases: [], alerts: [] };
const record = (batchId: string, bulkPayoutId: string) => h.settlements.recordPortoneExecution(batchId, bulkPayoutId);

/** settlement §5.3: 안내 글(detail)은 다시 지급하지 말라는 것과 볼 곳을 함께 말한다. 제목은 오류 이름마다 하나다(ADR-0723) */
const refusal = (slug: ProblemType) =>
  expect.objectContaining({ status: 409, slug, title: PROBLEM_TYPES[slug].title, detail: expect.stringMatching(/^(?=.*다시 지급하지)(?=.*CS 처리함).*$/) });
/** 대상은 두 ID를 이은 값이다. 묶음 ID만이면 ops에서 이미 열린 잔액 차이 건에 묻힌다(ops-svc test/cs-case-portone-refused.test.ts U-47) */
const targetOf = (batchId: string, bulkPayoutId: string) => `${batchId}:${bulkPayoutId}`;
const caseOf = (batchId: string, bulkPayoutId: string, mentions: readonly string[]) =>
  expect.objectContaining({
    eventKey: `portone-execution-refused:${batchId}:${bulkPayoutId}`,
    kind: 'PORTONE_LEDGER_MISMATCH',
    sourceId: targetOf(batchId, bulkPayoutId),
    requestedAt: null,
    detail: expect.stringMatching(new RegExp(`^${[batchId, bulkPayoutId, ...mentions, '다음 포트원 묶음을 승인하지 않는다'].map((m) => `(?=.*${m})`).join('')}`)),
  });
const alertOf = (batchId: string, bulkPayoutId: string) =>
  expect.objectContaining({
    eventKey: `portone-execution-refused:${batchId}:${bulkPayoutId}`,
    kind: 'settlement_portone_withdrawal_unmatched',
    severity: 'SEV2',
    sourceId: targetOf(batchId, bulkPayoutId),
    requestedAt: null,
  });

describe('F-06-3 IR-02 ⑩ 적을 수 없으면 거절하고 흔적을 남긴다', () => {
  test.each(['없음', 'PREPARED', 'PENDING_APPROVAL', 'EXPIRED', 'COMPLETED', 'PARTIAL_FAILED'] as const)(
    'F-06-3 IR-02 J-T44 ⑩ U-40 묶음 상태가 %s이면 409이고 CS 건과 SEV2가 되풀이해도 하나씩이다 [ASVS v5.0.0-16.5.3]',
    async (status) => {
      const batchId = status === '없음' ? randomUUID() : (await stored({ status })).batchId;
      const before = await reread(batchId);
      const because = status === '없음' ? '묶음 없음' : status;

      await expect(record(batchId, 'bulk-1')).rejects.toEqual(refusal('payout-batch-not-approved'));
      expect(await reread(batchId)).toEqual(before);
      const first = { cases: [caseOf(batchId, 'bulk-1', [because])], alerts: [alertOf(batchId, 'bulk-1')] };
      expect(traces()).toEqual(first);

      h.clock.advance(60_000);
      await expect(record(batchId, 'bulk-1')).rejects.toEqual(refusal('payout-batch-not-approved'));
      expect(traces()).toEqual(first);

      await expect(record(batchId, 'bulk-2')).rejects.toEqual(refusal('payout-batch-not-approved'));
      expect(traces()).toEqual({ cases: [...first.cases, caseOf(batchId, 'bulk-2', [because])], alerts: [...first.alerts, alertOf(batchId, 'bulk-2')] });
      expect(await reread(batchId)).toEqual(before);
      // settlement §11: 출금 대사의 수에는 더하지 않는다
      expect((await h.registry.getSingleMetric('settlement_portone_withdrawal_unmatched_total')!.get()).values.map((v) => v.value)).toEqual([0]);
    },
  );

  test('F-06-3 IR-02 J-T44 ⑩ U-40 흔적을 쓰지 못하면 409로 끝내지 않아 다시 부르게 하고, 다시 부르면 하나씩 남는다 [ASVS v5.0.0-16.5.3]', async () => {
    const batchId = randomUUID();
    vi.spyOn(h.store, 'writePayoutChanges').mockRejectedValueOnce(new Error('DB에 쓰지 못했다(시험 주입)'));
    const lost: unknown = await record(batchId, 'bulk-1').catch((e: unknown) => e);
    expect(lost).toBeInstanceOf(Error);
    expect(lost).not.toEqual(expect.objectContaining({ status: 409 }));
    expect(traces()).toEqual(NO_TRACE);

    await expect(record(batchId, 'bulk-1')).rejects.toEqual(refusal('payout-batch-not-approved'));
    expect(traces()).toEqual({ cases: [caseOf(batchId, 'bulk-1', ['묶음 없음'])], alerts: [alertOf(batchId, 'bulk-1')] });
  });

  test('F-06-3 IR-02 J-T44 ⑩ U-42 이미 적힌 일괄 지급 ID를 다른 ID로 덮지 않고 두 ID를 적은 건과 SEV2를 남긴다 [ASVS v5.0.0-2.3.4]', async () => {
    const { batchId } = await stored({ status: 'SUBMITTED', portoneBulkPayoutId: 'bulk-first' });
    const before = await reread(batchId);
    h.clock.advance(60_000);

    for (let i = 0; i < 2; i += 1) {
      await expect(record(batchId, 'bulk-second')).rejects.toEqual(refusal('settlement-state-conflict'));
      expect(await reread(batchId)).toEqual(before);
      expect(traces()).toEqual({ cases: [caseOf(batchId, 'bulk-second', ['bulk-first'])], alerts: [alertOf(batchId, 'bulk-second')] });
    }
  });

  test.each(['COMPLETED', 'PARTIAL_FAILED'] as const)('F-06-3 IR-02 J-T44 ⑩ U-46 다른 일괄 지급 ID가 적힌 채 %s 상태로 끝난 묶음은 상태가 아니라 다른 ID로 답한다 [ASVS v5.0.0-2.3.4]', async (status) => {
    const { batchId } = await stored({ status, portoneBulkPayoutId: 'bulk-first' });
    const before = await reread(batchId);
    h.clock.advance(60_000);

    for (let i = 0; i < 2; i += 1) {
      await expect(record(batchId, 'bulk-second')).rejects.toEqual(refusal('settlement-state-conflict'));
      expect(await reread(batchId)).toEqual(before);
      expect(traces()).toEqual({ cases: [caseOf(batchId, 'bulk-second', ['bulk-first'])], alerts: [alertOf(batchId, 'bulk-second')] });
    }
  });
});

describe('F-06-3 IR-02 ⑩ 거절 건은 ops가 받는 길이다', () => {
  test('F-06-3 IR-02 J-T44 ⑩ U-48 가장 긴 일괄 지급 ID로 거절해도 ops의 상한을 넘지 않고 ID를 자르지 않는다', async () => {
    const batchId = randomUUID();
    // 끝 글자만 다른 100자 ID 둘. 키에서 자르면 하나로 겹친다
    const ids = ['a', 'b'].map((last) => `${'x'.repeat(99)}${last}`);
    for (const id of ids) await expect(record(batchId, id)).rejects.toEqual(refusal('payout-batch-not-approved'));

    const { cases, alerts } = traces();
    expect(cases).toEqual(ids.map((id) => caseOf(batchId, id, ['묶음 없음'])));
    expect(alerts).toEqual(ids.map((id) => alertOf(batchId, id)));
    // ops는 사건 키 200자, 본문 글 2,000자까지 받는다(services/ops-svc cs-case.ts EVENT_KEY_MAX·CASE_DETAIL_MAX). 넘으면 건이 영영 열리지 않는다
    for (const c of [...cases, ...alerts]) expect(c.eventKey.length).toBe(163);
    for (const c of cases) expect([...(c.detail ?? '')].length).toBeLessThanOrEqual(2_000);
  });
});

describe('F-06-3 IR-02 ⑩ 적을 수 있으면 한 번만 적는다', () => {
  test.each(['APPROVED', 'SUBMITTED'] as const)('F-06-3 IR-02 J-T44 ⑩ U-41 %s 묶음에 처음 적으면 SUBMITTED가 되고, 되풀이는 처음 답이며 건과 경보가 없다', async (status) => {
    const { batchId } = await stored({ status });
    const first = await record(batchId, '  bulk-1 ');
    expect(first).toMatchObject({ batchId, status: 'SUBMITTED', portoneBulkPayoutId: 'bulk-1' });
    const after = await reread(batchId);
    expect(after).toMatchObject({ status: 'SUBMITTED', portoneBulkPayoutId: 'bulk-1' });

    h.clock.advance(60_000);
    expect(await record(batchId, 'bulk-1')).toEqual(first);
    expect(await reread(batchId)).toEqual(after);
    expect(traces()).toEqual(NO_TRACE);
  });

  test.each(['SUBMITTED', 'COMPLETED', 'PARTIAL_FAILED'] as const)('F-06-3 IR-02 J-T44 ⑩ U-41 %s 묶음에 같은 일괄 지급 ID를 되풀이하면 200이고 묶음이 한 칸도 바뀌지 않는다', async (status) => {
    const { batchId } = await stored({ status, portoneBulkPayoutId: 'bulk-1' });
    const before = await reread(batchId);
    h.clock.advance(60_000);
    for (const id of ['bulk-1', '  bulk-1\n']) {
      expect(await record(batchId, id)).toMatchObject({ batchId, status, portoneBulkPayoutId: 'bulk-1' });
      expect(await reread(batchId)).toEqual(before);
    }
    expect(traces()).toEqual(NO_TRACE);
  });

  test('F-06-3 IR-02 J-T44 ⑩ U-41 같은 일괄 지급 ID의 요청 둘이 겹쳐 하나가 묵은 묶음을 읽었어도 둘 다 200이다', async () => {
    const approved = await stored({ status: 'APPROVED' });
    const first = await record(approved.batchId, 'bulk-1');
    const after = await reread(approved.batchId);
    h.clock.advance(60_000);
    vi.spyOn(h.store, 'findPayoutBatch').mockResolvedValueOnce(approved);
    expect(await record(approved.batchId, 'bulk-1')).toEqual(first);
    expect(await reread(approved.batchId)).toEqual(after);
    expect(traces()).toEqual(NO_TRACE);
  });

  test('F-06-3 IR-02 J-T44 ⑩ U-44 일괄 지급 ID가 비었거나 100자를 넘으면 400이고 건을 남기지 않는다', async () => {
    const { batchId } = await stored({ status: 'APPROVED' });
    const before = await reread(batchId);
    for (const [id, bulk] of [[batchId, ''], [batchId, ' \t '], [batchId, 'x'.repeat(101)], [randomUUID(), ' ']] as const) {
      await expect(record(id, bulk)).rejects.toMatchObject({ status: 400, slug: 'invalid-query' });
    }
    expect(await reread(batchId)).toEqual(before);
    // 앞뒤 빈칸을 뗀 길이로 잰다
    expect(await record(batchId, ` ${'x'.repeat(100)} `)).toMatchObject({ status: 'SUBMITTED', portoneBulkPayoutId: 'x'.repeat(100) });
    expect(traces()).toEqual(NO_TRACE);
  });

  test('F-06-3 IR-02 J-T44 ⑩ U-44 토스 묶음이면 409 payout-batch-not-portone이고 건을 남기지 않는다', async () => {
    const { batchId } = await stored({ status: 'APPROVED', pg: 'TOSS' });
    const before = await reread(batchId);
    await expect(record(batchId, 'bulk-1')).rejects.toMatchObject({ status: 409, slug: 'payout-batch-not-portone' });
    expect(await reread(batchId)).toEqual(before);
    expect(traces()).toEqual(NO_TRACE);
  });
});

describe('F-06-3 IR-02 ⑩ 실행하는 도중에 적힌 일괄 지급 ID가 지워지지 않는다', () => {
  const fake = new PortonePlatformFake(PORTONE_SECRET);
  beforeAll(() => fake.start());
  afterAll(() => fake.close());
  beforeEach(() => fake.reset());

  /** 진짜 수기 어댑터인데 답하기 전에 다른 요청이 끼어든다 */
  class InterruptedPortone extends ManualPortonePayoutGateway {
    during: () => Promise<unknown> = async () => undefined;
    override async submit(): Promise<PayoutSubmitResult> {
      await this.during();
      return super.submit();
    }
  }
  /** 승인된 포트원 묶음과 묶인 CONFIRMED 정산서 하나 */
  const approved = async (on: Harness) => {
    const promoterId = randomUUID();
    const at = new Date(NOW - 30 * 86_400_000);
    on.store.kycs.set(promoterId, kyc(promoterId, at));
    on.store.accounts.set(promoterId, { promoterId, bankCode: '88', accountLast4: '8901', version: 2, changedAt: at, holdUntil: at, holderVerified: true, agencySyncPending: false });
    portonePartner(on.store, promoterId, at);
    const b = await stored({ status: 'APPROVED' }, on);
    await on.store.saveStatement(statement({ promoterId, pg: 'PORTONE', payoutDate: PAYOUT_DATE, payoutAmount: AMOUNT, payoutBatchId: b.batchId, at }));
    return b;
  };
  const submitted = { status: 'SUBMITTED', portoneBulkPayoutId: 'bulk-mid' };

  test('F-06-3 IR-02 J-T44 ⑩ U-43 ⓐ 수기 어댑터의 submit 도중에 적힌 ID는 실행이 끝나도 남고 답에도 있다 [ASVS v5.0.0-2.3.4]', async () => {
    const gateway = new InterruptedPortone();
    h = harness({ now: NOW, gateways: [gateway, new UnavailableTossPayoutGateway()] });
    const { batchId } = await approved(h);
    gateway.during = () => record(batchId, 'bulk-mid');

    expect(await h.settlements.executeBatch(batchId)).toMatchObject({ batchId, ...submitted });
    expect(await reread(batchId)).toMatchObject(submitted);
    expect(traces()).toEqual(NO_TRACE);
  });

  test('F-06-3 IR-02 J-T44 ⑩ U-43 ⓑ 플랫폼의 수기 정산건을 만드는 도중에 적힌 ID는 실행이 끝나도 남고 답에도 있다 [ASVS v5.0.0-2.3.4]', async () => {
    h = harness({ now: NOW, portone: fake });
    const { batchId } = await approved(h);
    const transport = h.deps.portone!;
    const create = transport.createManualTransfer.bind(transport);
    vi.spyOn(transport, 'createManualTransfer').mockImplementation(async (i) => {
      const out = await create(i);
      await record(batchId, 'bulk-mid');
      return out;
    });

    expect(await h.settlements.executeBatch(batchId)).toMatchObject({ batchId, ...submitted });
    expect(await reread(batchId)).toMatchObject(submitted);
    expect(await h.store.listPayouts(batchId)).toHaveLength(1);
  });

  test('F-06-3 IR-02 J-T44 ⑩ U-43 ⓒ submit 도중에 끝난(COMPLETED) 묶음을 SUBMITTED로 되돌리지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const gateway = new InterruptedPortone();
    h = harness({ now: NOW, gateways: [gateway, new UnavailableTossPayoutGateway()] });
    const { batchId } = await approved(h);
    gateway.during = async () => {
      await record(batchId, 'bulk-mid');
      expect(await h.store.writePayoutChanges({ batch: { batchId, expectStatus: ['SUBMITTED'], set: { status: 'COMPLETED', updatedAt: new Date(NOW) } } })).toMatchObject({ ok: true });
    };

    const done = { status: 'COMPLETED', portoneBulkPayoutId: 'bulk-mid' };
    expect(await h.settlements.executeBatch(batchId)).toMatchObject({ batchId, ...done });
    expect(await reread(batchId)).toMatchObject(done);
  });

  test('F-06-3-ir02-impl IR-01 플랫폼 실행 도중 끝난(PARTIAL_FAILED) 묶음을 SUBMITTED로 되돌리지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    h = harness({ now: NOW, portone: fake });
    const { batchId } = await approved(h);
    const transport = h.deps.portone!;
    const create = transport.createManualTransfer.bind(transport);
    vi.spyOn(transport, 'createManualTransfer').mockImplementation(async (i) => {
      const out = await create(i);
      expect(await h.store.writePayoutChanges({ batch: { batchId, expectStatus: ['APPROVED', 'SUBMITTED'], set: { status: 'PARTIAL_FAILED', updatedAt: new Date(NOW) } } })).toMatchObject({ ok: true });
      return out;
    });

    const partial = { status: 'PARTIAL_FAILED' };
    expect(await h.settlements.executeBatch(batchId)).toMatchObject({ batchId, ...partial });
    expect(await reread(batchId)).toMatchObject(partial);
  });
});
