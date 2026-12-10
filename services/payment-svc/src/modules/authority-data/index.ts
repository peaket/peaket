// 수사기관 자료 원천(payment 몫, F-03-8, ADR-0430)의 공개 표면. start.ts가 DB 저장소·유스케이스·gRPC 처리기를 잇는다(Nest 모듈 없음).
// 계획 docs/review/plans/F-03-8-src-b.md §4.1. ops-svc 시험(-ops)은 처리기·메모리 저장소를 원본 경로로 가져와 짝으로 쓴다.
export { DrizzleAuthorityPayments } from './adapters/db/drizzle-authority-payments.js';
export { MemoryAuthorityPayments, type MemoryAuthorityPayment } from './adapters/memory-authority-payments.js';
export { AuthorityDataReads, type PaymentPage } from './application/authority-data-reads.js';
export { authorityDataHandlers, paymentAuthorityPackage, type AuthorityDataHandlerOptions, type AuthorityDataLog, type PaymentAuthorityPackage } from './inbound/authority-data.grpc.js';
export {
  AUTHORITY_CALL_TIMEOUT_MS,
  AUTHORITY_MAX_ORDER_IDS,
  AUTHORITY_MAX_REQUEST_ID_LENGTH,
  AUTHORITY_PAGE_SIZE,
  type AuthorityPaymentStore,
  type PaymentMethodKind,
} from './domain/authority-data.js';
