// 홈 구성의 공연 ID를 이름으로. 승인 목록에 없는 공연(승인이 풀렸거나 지워짐)은 이름을 몰라 끝자리만 적는다.
import type { ApprovedProduction } from '../../model/home-layout';

export type ProductionNames = (productionId: string) => string;

export function productionNames(productions: readonly ApprovedProduction[]): ProductionNames {
  const titles = new Map(productions.map((p) => [p.productionId, p.title]));
  return (productionId) => titles.get(productionId) ?? `판매 승인되지 않은 공연 …${productionId.slice(-6)}`;
}
