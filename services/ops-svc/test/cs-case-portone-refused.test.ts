// F-06-3 IR-02 J-T44 ⑩ U-47: 포트원 실행 기록의 거절 건은 같은 묶음의 잔액 차이 건이 열려 있어도 묻히지 않는다(시험 담당, 2026-12-14). 계획 §2.10·§4.4c, 시험 리뷰 RV-07.
// 정본: docs/features/settlement.md §5.3 '실행 기록을 적지 못할 때', docs/data.md §5(cs_case (kind, target_ref) 열린 건 유일), docs/runbooks/RB-19.md.
// 이중 지급을 막는 할 일은 건의 본문 글에만 있다. 진짜 ReceiveCaseRequested와 메모리 저장소로 본다. 지금 코드도 통과하는 회귀 시험이고,
// payment가 대상을 무엇으로 보내는지는 payment-svc test/settlement-portone-record.test.ts U-40이 본다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryCsCaseStore, ReceiveCaseRequested, type CaseRequested } from '../src/modules/cases/index.js';

const NOW = Date.parse('2026-12-01T06:00:00.000Z');

const stage = () => {
  const batchId = randomUUID();
  const store = new MemoryCsCaseStore();
  const receive = new ReceiveCaseRequested(store);
  const base = { kind: 'PORTONE_LEDGER_MISMATCH', category: 'SETTLEMENT', createdAt: new Date(NOW).toISOString() } as const;
  /** 묶음을 만들 때의 잔액 차이(payment settlements.ts portone-balance) */
  const balance: CaseRequested = { ...base, eventKey: `portone-balance:${batchId}`, sourceId: batchId };
  const refused = (bulkPayoutId: string, sourceId = `${batchId}:${bulkPayoutId}`): CaseRequested => ({
    ...base,
    eventKey: `portone-execution-refused:${batchId}:${bulkPayoutId}`,
    sourceId,
    detail: `실행 기록 거절: 묶음 ${batchId}, 일괄 지급 ID ${bulkPayoutId}, 까닭 묶음 없음. 콘솔 출금을 확인할 때까지 다음 포트원 묶음을 승인하지 않는다`,
  });
  return { batchId, store, balance, refused, send: (r: CaseRequested) => receive.handle(r, NOW) };
};

describe('F-06-3 IR-02 ⑩ 포트원 실행 기록의 거절 건', () => {
  test('F-06-3 IR-02 J-T44 ⑩ U-47 잔액 차이 건이 열려 있어도 일괄 지급 ID마다 본문 글이 있는 새 건이 열리고 되풀이는 하나다', async () => {
    const s = stage();
    const balance = (await s.send(s.balance)).case!;
    const before = structuredClone(balance);
    const a = s.refused('bulk-1');
    const b = s.refused('bulk-2');

    const first = await s.send(a);
    expect(first).toMatchObject({ accepted: true, result: 'opened', case: { status: 'OPEN', targetRef: a.sourceId, detail: a.detail } });
    expect(await s.send(b)).toMatchObject({ accepted: true, result: 'opened', case: { status: 'OPEN', targetRef: b.sourceId, detail: b.detail } });
    expect(await s.send(a)).toMatchObject({ result: 'duplicate', case: { caseId: first.case!.caseId } });

    // 해결한 뒤 같은 요청이 늦게 다시 와도 새로 열리지 않는다
    const opened = first.case!;
    expect(await s.store.update({ ...opened, status: 'RESOLVED', version: opened.version + 1 }, opened.version)).toBe(true);
    expect(await s.send(a)).toMatchObject({ result: 'duplicate', case: { caseId: opened.caseId, status: 'RESOLVED' } });

    expect(s.store.cases.size).toBe(3);
    expect(s.store.cases.get(balance.caseId)).toEqual(before);
  });

  test('F-06-3 IR-02 J-T44 ⑩ U-47 대조: 대상이 묶음 ID뿐이면 잔액 차이 건에 묻혀 할 일이 어디에도 남지 않는다', async () => {
    const s = stage();
    const balance = (await s.send(s.balance)).case!;
    expect(await s.send(s.refused('bulk-1', s.batchId))).toMatchObject({ result: 'existing', case: { caseId: balance.caseId } });
    expect([...s.store.cases.values()].map((c) => c.detail ?? null)).toEqual([null]);
  });
});
