// 매표소 모듈의 공개 면(ADR-0648, docs/features/box-office.md). 다른 모듈·시작 파일은 이 파일로만 들어온다.
export { BoxOfficeModule, type BoxOfficeModuleDeps, type BoxOfficeParts, createBoxOffice } from './box-office.module.js';
export { BoxOffice } from './application/box-office.js';
export { type CustomerRefund, WalkupSales } from './application/walkup-sales.js';
export { WalkupSaleRunner } from './application/walkup-sale-runner.js';
export { SettleWalkupSale } from './application/settle-walkup-sale.js';
export { DrizzleWalkupSaleStore, walkupSalePresence } from './adapters/db/drizzle-walkup-sale-store.js';
export { MemoryWalkupSaleStore } from './adapters/memory-walkup-sale-store.js';
export { GrpcOnsitePayments } from './adapters/grpc-onsite-payments.js';
export { GrpcPaperTickets } from './adapters/grpc-paper-tickets.js';
export { GrpcAdminAuthz, GrpcScannerDevices, GrpcScannerSessions } from './adapters/grpc-staff-auth.js';
export { RedisDpopReplay } from './adapters/redis-dpop-replay.js';
export { HttpEventOwners } from './adapters/http-event-owners.js';
export { LayoutBoxOfficeCatalog } from './adapters/layout-box-office-catalog.js';
export * from './domain/walkup-sale.js';
export { BoxOfficeProblem, type BoxOfficeProblemType } from './domain/problems.js';
export { OnsitePaymentUnavailable, PaperTicketsUnavailable } from './domain/ports.js';
export type { BoxOfficeCatalog, BoxOfficeEvent, BoxOfficeLogger, EventOwners, NewWalkupSale, OnsitePayments, OnsitePaymentReading, OnsitePaymentState, PaperTicket, PaperTickets, WalkupRefunds, WalkupSaleStore } from './domain/ports.js';
