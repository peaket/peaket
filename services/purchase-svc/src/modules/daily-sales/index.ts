// 날짜별 판매표 모듈의 공개 면(ADR-0720 결정 3). 다른 모듈·시작 파일은 이 파일로만 들어온다.
export { DailySalesModule } from './daily-sales.module.js';
export { DailySales } from './application/daily-sales.js';
export { DrizzleDailySales } from './adapters/db/drizzle-daily-sales.js';
export type { DailySalesReader, DailySalesRow, SalesCounts } from './domain/daily-sales.js';
