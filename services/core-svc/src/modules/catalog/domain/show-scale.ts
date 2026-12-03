// 공연 규모 등급(ADR-0078 결정 1, POL-030). 규모의 원본은 core event.scale이고 판매 승인·규모 올리기가 정한다.
// 수요 예측 식과 계산은 ops-svc가 한다(ADR-0416 결정 1). core는 구독 수와 지금 규모만 넘긴다(demand-inputs).
export type ShowScale = 'LARGE' | 'MEDIUM' | 'SMALL';

const rank: Record<ShowScale, number> = { SMALL: 0, MEDIUM: 1, LARGE: 2 };
export const scaleRank = (s: ShowScale): number => rank[s];
