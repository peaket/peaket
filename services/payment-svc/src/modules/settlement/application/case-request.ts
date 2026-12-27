// CS 처리함 건 요청 행. 정산 쓰기와 같은 트랜잭션에 넣고, 보내기는 ops-intake.ts가 한다.
import type { SettlementCaseKind, SettlementCaseRequestRecord } from '../domain/settlement.js';

export const caseOf = (kind: SettlementCaseKind, sourceId: string, eventKey: string, at: Date): SettlementCaseRequestRecord => ({ eventKey, kind, sourceId, createdAt: at, requestedAt: null });
