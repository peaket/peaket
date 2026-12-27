// 소명이 기다리는 결정과 그 결과(ops appeal_account, ADR-0625).
/** RESTRICTION_APPROVAL은 남용 제한 풀기 승인 업무, FRAUD_CASE는 부정 예매 사건이다 */
export type AppealSource = { readonly kind: 'RESTRICTION_APPROVAL' | 'FRAUD_CASE'; readonly ref: string };
export type AppealResultCode = 'LIFTED' | 'KEPT' | 'ACCEPTED' | 'REJECTED';

export interface AppealVerdict {
  /** null은 따로 판단하지 않고 끝난 소명이다(받은 사람의 진술, 사건에서 뺀 계정) */
  readonly result: AppealResultCode | null;
  /** 팬에게 그대로 보이는 사유 */
  readonly note: string | null;
  readonly decidedAtMs: number;
}

export interface UnreportedAppeal {
  readonly appealId: string;
  readonly source: AppealSource;
  readonly createdAtMs: number;
  /** 결정은 났지만 아직 core-svc에 닿지 않았다 */
  readonly outcome: AppealVerdict | null;
}

export interface AppealResultStore {
  /** 결정을 core-svc에 돌려주지 않은 소명. 오래된 것부터 준다 */
  unreportedAppeals(limit: number): Promise<readonly UnreportedAppeal[]>;
  /** 처음 난 결정만 적는다 */
  recordAppealVerdict(appealId: string, o: AppealVerdict): Promise<void>;
  /** 돌려줬거나 돌려줄 것이 없다. 작업이 더 보지 않는다 */
  closeAppealReport(appealId: string, nowMs: number): Promise<void>;
}
