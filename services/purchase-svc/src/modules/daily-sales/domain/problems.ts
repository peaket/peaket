// 날짜별 판매표가 거절하는 까닭(openapi 문제 유형 이름). 받는 층이 상태 코드와 제목을 붙인다.
export type DailySalesProblemType = 'not-found' | 'dependency-unavailable';

export class DailySalesProblem extends Error {
  constructor(readonly type: DailySalesProblemType) {
    super(type);
    this.name = 'DailySalesProblem';
  }
}
