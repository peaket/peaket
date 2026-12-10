// 도메인 포트: 재승인 뒤 아직 오픈 전인 비취소 회차의 purchase·queue 판매 중지 표시를 푼다(F-07-4, ADR-0123 결정 5).
// 판매 중지 동안 오픈 시각이 지난 회차는 재개 때 열지 않으므로, 파트너가 오픈 시각을 바꿔 재승인을 받으면
// 그 회차의 남은 suspended 표시를 ops-svc 내부 경로로 풀어야 한다. 실패는 승인 응답을 깨지 않고 경고·정비 재시도로 남긴다.
export const SALE_REOPEN = Symbol('SALE_REOPEN');

export interface SaleReopenInput {
  readonly productionId: string;
  /** 다시 열 회차(아직 오픈 전인 비취소 회차). 비어 있으면 부르지 않는다 */
  readonly eventIds: readonly string[];
}

export interface SaleReopenPort {
  /** purchase → queue 차례로 RESUME을 부른다. 이미 풀린 회차도 멱등이다. 실패하면 던진다 */
  reopen(input: SaleReopenInput): Promise<void>;
}
