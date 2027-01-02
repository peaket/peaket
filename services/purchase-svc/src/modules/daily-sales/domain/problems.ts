// 날짜별 판매표가 거절하는 까닭(openapi 문제 유형 이름).
import { NamedProblem } from '@peaket/platform/named-problem';

export type DailySalesProblemType = 'not-found' | 'dependency-unavailable';

export class DailySalesProblem extends NamedProblem<DailySalesProblemType> {}
