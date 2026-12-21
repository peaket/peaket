// F-07-12-todo 정산 이의 기한 개수의 저장소 계약(계획 docs/review/plans/F-07-12-todo.md §2 AC-01·AC-02·AC-07, §5).
// 메모리(test/partner-todo-settlement.test.ts)와 Drizzle(test-int/partner-todo-settlement.int.test.ts)이 같은 경우를 돈다(짝 가짜의 행동 짝).
// 정본: docs/features/settlement.md §4.4 '이의 기한'(기한 시각부터 닫힌다, 1ms 전은 받는다)과 상태 표 NOTIFIED 행.
// 시험 담당이 구현 전에 썼다(ADR-0372). 저장소 메서드 disputeDueSummary는 아직 없다.
import type { StatementRecord, StatementStatus } from '../src/modules/settlement/domain/settlement.js';

/** 시험이 부르는 저장소 메서드(계획 §5: 개수와 가장 이른 기한만). 진짜 저장소가 이 모양으로 구현한다 */
export interface DisputeDueSummaryReader {
  disputeDueSummary(promoterId: string, now: Date): Promise<{ dueCount: number; earliestDueAt: Date | null }>;
}

export interface StatementWriter {
  insertStatement(record: StatementRecord, sources: readonly []): Promise<boolean>;
}

export const NOW = new Date('2026-12-21T03:00:00.000Z');
export const PROMOTER = '0194f0c1-0000-7000-8000-0000000007a1';
export const OTHER_PROMOTER = '0194f0c1-0000-7000-8000-0000000007a2';
/** 이 파트너의 정산서가 하나도 없는 파트너 */
export const EMPTY_PROMOTER = '0194f0c1-0000-7000-8000-0000000007a3';
const MS = 1;
const DAY = 86_400_000;

let seq = 0;
const id = (prefix: string): string => `0194f0c1-0000-7000-8000-${prefix}${String(++seq).padStart(12 - prefix.length, '0')}`;

/** 회차 정산서 한 판. 회차 ID를 정산서마다 달리해 (kind, promoter, pg, pgStore, event) 부분 유일에 걸리지 않게 한다 */
export function statement(o: { promoterId: string; status: StatementStatus; disputeDueAt: Date | null; holdReason?: StatementRecord['holdReason'] }): StatementRecord {
  return {
    statementId: id('5'),
    promoterId: o.promoterId,
    kind: 'EVENT',
    eventId: id('e'),
    pg: 'TOSS',
    pgStore: 'STANDARD',
    periodStart: null,
    periodEnd: null,
    grossAmount: 1_000_000,
    refundAmount: 0,
    commissionAmount: 100_000,
    commissionVat: 10_000,
    offsetAmount: 0,
    payoutAmount: 890_000,
    revision: 1,
    supersedesId: null,
    excludedPayments: [],
    status: o.status,
    holdReason: o.holdReason ?? null,
    disputeDueAt: o.disputeDueAt,
    payoutDate: null,
    payoutBankCode: null,
    payoutAccountLast4: null,
    payoutBatchId: null,
    adjustmentAmount: 0,
    commissionRateBp: 1000,
    createdAt: new Date(NOW.getTime() - 3 * DAY),
    updatedAt: new Date(NOW.getTime() - 3 * DAY),
  };
}

/** 세는 것 둘(기한 now+1ms, now+2일)과 세지 않는 것(기한 = now, 지난 기한, NOTIFIED가 아닌 상태, 다른 파트너)을 심는다 */
export async function seedDisputeCases(store: StatementWriter): Promise<void> {
  const rows: StatementRecord[] = [
    // AC-02 ① 기한 1ms 전: 아직 이의할 수 있어 센다
    statement({ promoterId: PROMOTER, status: 'NOTIFIED', disputeDueAt: new Date(NOW.getTime() + MS) }),
    // AC-01 ① 이틀 뒤 기한
    statement({ promoterId: PROMOTER, status: 'NOTIFIED', disputeDueAt: new Date(NOW.getTime() + 2 * DAY) }),
    // AC-02 ② 기한 = now: 기한 시각부터 닫혀 세지 않는다
    statement({ promoterId: PROMOTER, status: 'NOTIFIED', disputeDueAt: new Date(NOW.getTime()) }),
    // AC-01 ② 지난 기한
    statement({ promoterId: PROMOTER, status: 'NOTIFIED', disputeDueAt: new Date(NOW.getTime() - DAY) }),
    // AC-01 ③ 이미 이의했거나 확정된 정산서(기한이 남아도 세지 않는다)
    statement({ promoterId: PROMOTER, status: 'DISPUTED', disputeDueAt: new Date(NOW.getTime() + DAY) }),
    statement({ promoterId: PROMOTER, status: 'CONFIRMED', disputeDueAt: new Date(NOW.getTime() + DAY) }),
    // AC-01 ③ P-01은 NOTIFIED만 센다(시험 리뷰 RV-03): 다시 계산으로 돌아간 판(CALCULATED), 새 판에 밀린 옛 판(SUPERSEDED),
    // 다시 계산 대기로 묶인 판(HELD)은 기한이 남아 있어도 세지 않는다. 'DISPUTED·CONFIRMED만 뺀다'로 짜면 여기서 걸린다
    statement({ promoterId: PROMOTER, status: 'CALCULATED', disputeDueAt: new Date(NOW.getTime() + DAY) }),
    statement({ promoterId: PROMOTER, status: 'SUPERSEDED', disputeDueAt: new Date(NOW.getTime() + DAY) }),
    statement({ promoterId: PROMOTER, status: 'HELD', holdReason: 'RECALCULATION', disputeDueAt: new Date(NOW.getTime() + DAY) }),
    // AC-07 다른 파트너의 이의 기간 안 정산서. 기한이 가장 일러도 이 파트너 값에 섞이면 안 된다
    statement({ promoterId: OTHER_PROMOTER, status: 'NOTIFIED', disputeDueAt: new Date(NOW.getTime() + MS) }),
    statement({ promoterId: OTHER_PROMOTER, status: 'NOTIFIED', disputeDueAt: new Date(NOW.getTime() + 5 * DAY) }),
    statement({ promoterId: OTHER_PROMOTER, status: 'NOTIFIED', disputeDueAt: new Date(NOW.getTime() + 6 * DAY) }),
  ];
  for (const r of rows) {
    const ok = await store.insertStatement(r, []);
    if (!ok) throw new Error(`시험 정산서 ${r.statementId}를 넣지 못했다`);
  }
}

/** 단언에 쓰는 기대값(정본 settlement §4.4에서: NOTIFIED이고 기한 > now) */
export const EXPECTED = {
  promoter: { dueCount: 2, earliestDueAt: new Date(NOW.getTime() + MS) },
  other: { dueCount: 3, earliestDueAt: new Date(NOW.getTime() + MS) },
  empty: { dueCount: 0, earliestDueAt: null },
} as const;
