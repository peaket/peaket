// 수사기관 자료 원천(purchase 몫, F-03-8, ADR-0430)의 공개 표면. start.ts가 DB 저장소·유스케이스·gRPC 처리기를 잇는다(Nest 모듈 없음).
// 계획 docs/review/plans/F-03-8-src-a.md §5. ops-svc 시험(-ops)은 처리기·메모리 저장소를 원본 경로로 가져와 짝으로 쓴다.
export { DrizzleAuthorityOrders } from './adapters/db/drizzle-authority-orders.js';
export { MemoryAuthorityOrders, type MemoryAuthorityOrder } from './adapters/memory-authority-orders.js';
export { AuthorityDataReads, type OrderPage } from './application/authority-data-reads.js';
export { authorityDataHandlers, purchaseAuthorityPackage, type AuthorityDataHandlerOptions, type AuthorityDataLog, type PurchaseAuthorityPackage } from './inbound/authority-data.grpc.js';
export {
  AUTHORITY_CALL_TIMEOUT_MS,
  AUTHORITY_MAX_ACCOUNT_IDS,
  AUTHORITY_MAX_REQUEST_ID_LENGTH,
  AUTHORITY_MAX_SUBJECTS,
  AUTHORITY_PAGE_SIZE,
  type AuthorityOrderStore,
} from './domain/authority-data.js';
