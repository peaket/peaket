// 날짜별 판매표의 값(ADR-0720 결정 3, FR-026). 날짜는 한국 시각이다.

export interface SalesCounts {
  readonly soldCount: number;
  /** 팔린 표의 판매 가격 합(원) */
  readonly soldAmount: number;
  readonly canceledCount: number;
  /** 취소된 표의 판매 가격 합(원). 공제하고 돌려준 금액은 정산서가 정한다 */
  readonly canceledAmount: number;
  /** 초대권은 판매에 넣지 않는다(ADR-0713) */
  readonly invitationIssuedCount: number;
  readonly invitationEndedCount: number;
}

export interface DailySalesRow extends SalesCounts {
  /** YYYY-MM-DD */
  readonly date: string;
}

export interface DailySalesReader {
  /** 그 회차에서 판매, 취소, 초대권이 있던 날만 이른 날부터 준다 */
  read(eventId: string): Promise<readonly DailySalesRow[]>;
}

const NONE: SalesCounts = { soldCount: 0, soldAmount: 0, canceledCount: 0, canceledAmount: 0, invitationIssuedCount: 0, invitationEndedCount: 0 };

export const totalOf = (rows: readonly SalesCounts[]): SalesCounts =>
  rows.reduce<SalesCounts>(
    (sum, row) => ({
      soldCount: sum.soldCount + row.soldCount,
      soldAmount: sum.soldAmount + row.soldAmount,
      canceledCount: sum.canceledCount + row.canceledCount,
      canceledAmount: sum.canceledAmount + row.canceledAmount,
      invitationIssuedCount: sum.invitationIssuedCount + row.invitationIssuedCount,
      invitationEndedCount: sum.invitationEndedCount + row.invitationEndedCount,
    }),
    NONE,
  );
