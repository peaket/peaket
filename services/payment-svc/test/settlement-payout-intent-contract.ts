// 지급 건을 적고 닫는 저장소 메서드의 공용 계약 사례(FIX-payout-cancel-race J-T46, 시험 담당, 2026-12-14). 계획 §2.1·§2.2·§2.3 '잡기'·§2.4 끝.
// 메모리 저장소(settlement-payout-intent.test.ts)와 실제 PostgreSQL 저장소(test-int/settlement-cancel-race.int.test.ts)가 같은 사례를 돈다(mock-policy '행동 짝').
// 정본: docs/data.md §5 '지급 건을 적는 실행이 같은 정산서의 회차 취소와 겹침'·'답을 모르는 포트원 정산건', ADR-0466 결정 1·2·4.
// 겹침(잠금 차례)은 통합 시험이 본다. 여기서는 한 요청씩 했을 때의 답과 남는 행만 본다. 사례마다 빈 저장소로 시작한다.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { PayoutBatchRecord, PayoutRecord, PayoutStatus, SettlementStore, StatementRecord } from '../src/modules/settlement/index.js';
import type { PayoutWrite, PayoutWriteResult, StatementTransition } from '../src/modules/settlement/domain/ports.js';
import { boundBatch, NOW, releaseBatchRecord, releasePayout } from './settlement-release-contract.js';

/** 계획 §2.1~§2.4가 정한 새 모양. 구현이 포트에 같은 모양을 더한다 */
type PlannedTransition = Omit<StatementTransition, 'expect'> & { expect?: StatementTransition['expect'] & { noLivePayout?: true } };
type PlannedUpdate = NonNullable<PayoutWrite['payoutUpdates']>[number] & { expect?: { unsent?: true; updatedAt?: Date } };
export interface PlannedPayoutStore {
  startPayouts(input: {
    batchId: string;
    expectTotal: number;
    /** 토스: 실행이 죽으면 전송 일꾼이 이어 보낼 시각(계획 §2.8의 2) */
    nextSubmitAt?: Date;
    payouts: readonly PayoutRecord[];
    statements: readonly { statementId: string; payoutAmount: number }[];
  }): Promise<{ ok: true; payouts: readonly PayoutRecord[] } | { ok: false; reason: 'BATCH' | 'STATEMENT' }>;
  writePayoutChanges(w: Omit<PayoutWrite, 'payoutUpdates' | 'transitions'> & { payoutUpdates?: readonly PlannedUpdate[]; transitions?: readonly PlannedTransition[] }): Promise<PayoutWriteResult>;
  releasePayoutBatch(batchId: string, closed?: readonly { payoutId: string; updatedAt: Date }[]): Promise<boolean>;
}

/** 새 메서드가 없으면 시험이 여기서 까닭을 말하며 실패한다 */
export const planned = <S extends SettlementStore>(store: S): S & PlannedPayoutStore => {
  expect(Reflect.get(store, 'startPayouts'), '저장소에 지급 건을 적는 길(startPayouts)이 없다').toBeTypeOf('function');
  return store as S & PlannedPayoutStore;
};

export interface IntentCase {
  readonly name: string;
  /** auditsOf = 그 지급 건의 재요청 감사 수. 포트에 읽는 길이 없어 저장소마다 시험이 준다 */
  run(store: SettlementStore, auditsOf: (payoutId: string) => Promise<number>): Promise<void>;
}

const LIVE: readonly PayoutStatus[] = ['REQUESTED', 'IN_PROGRESS', 'COMPLETED'];
const CLOSED: readonly PayoutStatus[] = ['FAILED', 'CANCELED'];
const LATER = new Date(NOW.getTime() + 60_000);

const approved = (store: SettlementStore, over: Parameters<typeof boundBatch>[1] = { status: 'APPROVED', approvalId: randomUUID() }) => boundBatch(store, { pg: 'TOSS', ...over });
const intent = (batch: PayoutBatchRecord, ss: readonly StatementRecord[]) => ({
  batchId: batch.batchId,
  expectTotal: batch.totalAmount,
  payouts: ss.map((s) => releasePayout(batch, s)),
  statements: ss.map((s) => ({ statementId: s.statementId, payoutAmount: s.payoutAmount })),
});
const payoutsOf = async (store: SettlementStore, batchId: string) => (await store.listPayouts(batchId)).map((p) => p.payoutId).sort();
const held = (s: StatementRecord, over: Partial<PlannedTransition> = {}): PlannedTransition => ({ statementId: s.statementId, from: [s.status], to: 'HELD', set: { holdReason: 'RECALCULATION' }, expect: { noLivePayout: true }, updatedAt: LATER, audits: [], events: [], ...over });

export const intentCases: readonly IntentCase[] = [
  {
    name: '승인된 묶음의 확정 정산서마다 지급 건을 적고 정산서는 CONFIRMED로 둔다',
    run: async (store) => {
      const { batch, statements } = await approved(store);
      const input = intent(batch, statements);
      const out = await planned(store).startPayouts(input);
      expect(out).toEqual({ ok: true, payouts: expect.arrayContaining(input.payouts.map((p) => expect.objectContaining({ payoutId: p.payoutId, statementId: p.statementId, status: 'REQUESTED', pgPayoutId: null }))) });
      expect(await payoutsOf(store, batch.batchId)).toEqual(input.payouts.map((p) => p.payoutId).sort());
      for (const s of statements) expect(await store.findStatementById(s.statementId)).toMatchObject({ status: 'CONFIRMED', payoutBatchId: batch.batchId });
    },
  },
  ...(
    [
      ['승인 대기인 묶음', { status: 'PENDING_APPROVAL', approvalId: randomUUID() }, 0],
      ['이미 실행한 묶음', { status: 'SUBMITTED', approvalId: randomUUID() }, 0],
      ['만료한 묶음', { status: 'EXPIRED', approvalId: randomUUID() }, 0],
      ['승인 ID가 빈 묶음', { status: 'APPROVED' }, 0],
      ['합계가 읽은 값과 1원 다른 묶음', { status: 'APPROVED', approvalId: randomUUID() }, 1],
    ] as const
  ).map(([name, over, diff]) => ({
    name: `${name}에는 아무것도 적지 않고 BATCH로 답한다`,
    run: async (store: SettlementStore) => {
      const { batch, statements } = await approved(store, over);
      const input = intent(batch, statements);
      expect(await planned(store).startPayouts({ ...input, expectTotal: input.expectTotal + diff })).toEqual({ ok: false, reason: 'BATCH' });
      expect(await store.listPayouts(batch.batchId)).toEqual([]);
    },
  })),
  {
    name: '사라진 묶음이면 BATCH로 답한다',
    run: async (store) => {
      const { batch, statements } = await approved(store);
      expect(await store.releasePayoutBatch(batch.batchId)).toBe(true);
      expect(await planned(store).startPayouts(intent(batch, statements))).toEqual({ ok: false, reason: 'BATCH' });
    },
  },
  ...(
    [
      ['보류됨', { status: 'HELD', holdReason: 'RECALCULATION' }],
      ['묶음에서 빠짐', { payoutBatchId: null }],
      ['지급액이 1원 달라짐', 'amount'],
    ] as const
  ).map(([name, over]) => ({
    name: `정산서 하나가 ${name}이면 나머지도 적지 않고 STATEMENT로 답한다`,
    run: async (store: SettlementStore) => {
      const { batch, statements } = await approved(store);
      const input = intent(batch, statements);
      await store.saveStatement({ ...statements[1], ...(over === 'amount' ? { payoutAmount: statements[1].payoutAmount - 1 } : over) });
      expect(await planned(store).startPayouts(input)).toEqual({ ok: false, reason: 'STATEMENT' });
      expect(await store.listPayouts(batch.batchId)).toEqual([]);
    },
  })),
  {
    name: '이미 지급 건이 있는 정산서의 새 지급 건은 버리고(상태도 보지 않는다) 없는 것만 더해 전부를 돌려준다',
    run: async (store) => {
      const { batch, statements } = await approved(store);
      const first = { ...releasePayout(batch, statements[0]), pgPayoutId: 'pg-1' };
      await store.insertPayouts([first]);
      await store.saveStatement({ ...statements[0], status: 'SCHEDULED' });
      const input = intent(batch, statements);
      const kept = [first.payoutId, input.payouts[1]!.payoutId].sort();
      const out = await planned(store).startPayouts(input);
      expect(out.ok && out.payouts.map((p) => p.payoutId).sort()).toEqual(kept);
      expect(await payoutsOf(store, batch.batchId)).toEqual(kept);
    },
  },
  ...[...LIVE, ...CLOSED].flatMap((status) =>
    ([true, false] as const).map((unbatch) => ({
      name: `${status} 지급 건이 있는 정산서는 noLivePayout 보류가 ${LIVE.includes(status) ? '전체를 되돌린다' : '된다'}(${unbatch ? '묶음에서 빼며' : '묶음은 그대로'})`,
      run: async (store: SettlementStore) => {
        const { batch, statements } = await approved(store);
        const [s, other] = statements;
        await store.insertPayouts([{ ...releasePayout(batch, s), status }]);
        const out = await planned(store).writePayoutChanges({
          // 같은 쓰기의 다른 전이도 함께 되돌아가야 한다
          transitions: [held(other, { expect: {} }), held(s, unbatch ? { expect: { noLivePayout: true, payoutBatchId: batch.batchId }, unbatch: { batchId: batch.batchId, amount: s.payoutAmount } } : {})],
        });
        const live = LIVE.includes(status);
        expect(out.ok).toBe(!live);
        for (const x of [s, other]) expect((await store.findStatementById(x.statementId))?.status).toBe(live ? 'CONFIRMED' : 'HELD');
        expect(await store.findPayoutBatch(batch.batchId)).toMatchObject(live || !unbatch ? { totalAmount: batch.totalAmount, statementCount: 2 } : { totalAmount: batch.totalAmount - s.payoutAmount, statementCount: 1 });
      },
    })),
  ),
  {
    name: '살아 있는 지급 건이 다른 묶음의 것이어도 noLivePayout 보류를 되돌린다',
    run: async (store) => {
      const { statements } = await approved(store);
      const elsewhere = { ...releaseBatchRecord({ status: 'SUBMITTED', pg: 'PORTONE', approvalId: randomUUID() }), pgStore: 'ESCROW' as const };
      await store.insertPayoutBatch(elsewhere);
      await store.insertPayouts([releasePayout(elsewhere, statements[0])]);
      expect((await planned(store).writePayoutChanges({ transitions: [held(statements[0])] })).ok).toBe(false);
      expect((await store.findStatementById(statements[0].statementId))?.status).toBe('CONFIRMED');
    },
  },
  {
    name: '같은 쓰기에서 닫은 지급 건은 살아 있는 것으로 세지 않는다',
    run: async (store) => {
      const { batch, statements } = await approved(store);
      const p = releasePayout(batch, statements[0]);
      await store.insertPayouts([p]);
      const out = await planned(store).writePayoutChanges({
        payoutUpdates: [{ payoutId: p.payoutId, from: ['REQUESTED'], expect: { unsent: true, updatedAt: p.updatedAt }, set: { status: 'CANCELED', updatedAt: LATER } }],
        transitions: [held(statements[0], { expect: { noLivePayout: true, payoutBatchId: batch.batchId }, unbatch: { batchId: batch.batchId, amount: statements[0].payoutAmount } })],
      });
      expect(out.ok).toBe(true);
      expect(await store.findStatementById(statements[0].statementId)).toMatchObject({ status: 'HELD', payoutBatchId: null });
      expect((await store.listPayouts(batch.batchId)).map((x) => x.status)).toEqual(['CANCELED']);
    },
  },
  ...(
    [
      ['읽은 그대로면 바꾼다', {}, true],
      ['updated_at이 1ms 다르면 아무것도 쓰지 않는다', { updatedAt: new Date(NOW.getTime() + 1) }, false],
      ['결제사 지급 ID가 이미 적혔으면 아무것도 쓰지 않는다', { pgPayoutId: 'pg-1' }, false],
      ['REQUESTED가 아니면 아무것도 쓰지 않는다', { status: 'CANCELED' }, false],
    ] as const
  ).map(([name, now, ok]) => ({
    name: `보내는 중인 지급 건의 조건부 갱신: ${name}`,
    run: async (store: SettlementStore) => {
      const { batch, statements } = await approved(store);
      const read = releasePayout(batch, statements[0]);
      const stored: PayoutRecord = { ...read, ...now };
      await store.insertPayouts([stored]);
      const out = await planned(store).writePayoutChanges({ payoutUpdates: [{ payoutId: read.payoutId, expect: { unsent: true, updatedAt: read.updatedAt }, set: { updatedAt: LATER } }], transitions: [held(statements[1], { expect: {} })] });
      expect(out.ok).toBe(ok);
      expect((await store.listPayouts(batch.batchId))[0]?.updatedAt).toEqual(ok ? LATER : stored.updatedAt);
      expect((await store.findStatementById(statements[1].statementId))?.status).toBe(ok ? 'HELD' : 'CONFIRMED');
    },
  })),
  ...(
    [
      ['SCHEDULED', 'same', true],
      ['FAILED', 'same', true],
      ['CONFIRMED', 'same', false],
      ['HELD', 'same', false],
      ['SUPERSEDED', 'same', false],
      ['CARRIED_OVER', 'same', false],
      ['PAID', 'same', false],
      ['SCHEDULED', 'other', false],
      ['FAILED', 'other', false],
      ['SCHEDULED', 'none', false],
      ['FAILED', 'none', false],
    ] as const
  ).map(([status, bound, ok]) => ({
    name: `C-R1 ${status} 정산서(${{ same: '같은 묶음', other: '다른 묶음', none: '묶음 없음' }[bound]})의 실패한 지급 건 다시 보내기는 ${ok ? '새 순번 하나를 넣는다' : '아무것도 쓰지 않는다'}`,
    run: async (store: SettlementStore, auditsOf: (payoutId: string) => Promise<number>) => {
      const { batch, statements } = await boundBatch(store, { status: 'SUBMITTED', pg: 'TOSS', approvalId: randomUUID() });
      const elsewhere = { ...releaseBatchRecord({ status: 'SUBMITTED', pg: 'TOSS', approvalId: randomUUID() }), pgStore: 'ESCROW' as const };
      await store.insertPayoutBatch(elsewhere);
      const old: PayoutRecord = { ...releasePayout(batch, statements[0]), status: 'FAILED', failureClass: 'ACCOUNT', pgPayoutId: 'pg-old' };
      await store.insertPayouts([old]);
      await store.saveStatement({ ...statements[0], status, holdReason: status === 'HELD' ? 'RECALCULATION' : null, payoutBatchId: { same: batch.batchId, other: elsewhere.batchId, none: null }[bound] });
      const before = { batch: await store.findPayoutBatch(batch.batchId), payouts: await store.listPayouts(batch.batchId) };
      const newPayoutId = randomUUID();
      const out = await store.writePayoutChanges({
        retries: [{ oldPayoutId: old.payoutId, newPayoutId, auditId: randomUUID(), payoutDate: '2026-12-02', autoRetryCount: 0, actor: 'operator-1', reason: 'ACCOUNT', at: LATER }],
        batch: { batchId: batch.batchId, set: { nextSubmitAt: LATER, updatedAt: LATER } },
      });
      expect([out.ok, out.retried.map((p) => p.payoutId)]).toEqual(ok ? [true, [newPayoutId]] : [false, []]);
      const after = { batch: await store.findPayoutBatch(batch.batchId), payouts: await store.listPayouts(batch.batchId) };
      if (ok) {
        expect(after.batch?.nextSubmitAt).toEqual(LATER);
        expect(after.payouts.map((p) => [p.payoutId, p.seq, p.status, p.retryOfPayoutId])).toEqual([[old.payoutId, 1, 'FAILED', null], [newPayoutId, 2, 'REQUESTED', old.payoutId]]);
      } else expect(after).toEqual(before);
      expect(await auditsOf(old.payoutId)).toBe(ok ? 1 : 0);
    },
  })),
  ...(
    [
      ['모두 닫았다고 확인한 그대로면 묶음과 지급 건을 함께 지운다', 'all', true],
      ['하나라도 확인 목록에 없으면 그대로 둔다', 'one', false],
      ['확인한 뒤 시각이 바뀐 지급 건이 있으면 그대로 둔다', 'stale', false],
      ['확인 목록이 없으면 지금처럼 그대로 둔다', 'none', false],
    ] as const
  ).map(([name, closed, ok]) => ({
    name: `지급 건이 있는 묶음 풀기: ${name}`,
    run: async (store: SettlementStore) => {
      const { batch, statements } = await approved(store);
      const payouts = statements.map((s) => releasePayout(batch, s));
      await store.insertPayouts(payouts);
      const seen = payouts.map((p) => ({ payoutId: p.payoutId, updatedAt: p.updatedAt }));
      const list = { all: seen, one: seen.slice(0, 1), stale: [seen[0]!, { ...seen[1]!, updatedAt: new Date(NOW.getTime() - 1) }], none: undefined }[closed];
      expect(await planned(store).releasePayoutBatch(batch.batchId, list)).toBe(ok);
      expect(await store.findPayoutBatch(batch.batchId)).toEqual(ok ? undefined : expect.objectContaining({ status: 'APPROVED' }));
      expect(await payoutsOf(store, batch.batchId)).toEqual(ok ? [] : payouts.map((p) => p.payoutId).sort());
      for (const s of statements) expect(await store.findStatementById(s.statementId)).toMatchObject({ status: 'CONFIRMED', payoutBatchId: ok ? null : batch.batchId });
    },
  })),
];
