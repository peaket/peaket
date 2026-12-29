// 팬 조회(F-06-5, SCR-066) 공개 표면. AppModule·시험이 여기서만 가져온다.
export { FanLookup, kstDayOf, kstNextDayStartMs } from './application/fan-lookup.js';
export { FanLookupModule, type FanLookupModuleDeps } from './fan-lookup.module.js';
export {
  BULK_LOOKUP_THRESHOLD,
  BULK_LOOKUP_WINDOW_MS,
  LOOKUP_PER_MINUTE_MAX,
  PAGE_LIMIT_MAX,
  REASON_MAX,
  REASON_MIN,
  SEARCH_RESULT_MAX,
  UNMASK_DAILY_MAX,
  decodeCursor,
  encodeCursor,
  maskEmail,
  maskName,
  maskNickname,
  maskPhone,
  pageOf,
  reasonProblem,
  sortKey,
  type FanActor,
  type FanCase,
  type FanDetail,
  type FanLookupKey,
  type FanOrder,
  type FanOrderRefundBasis,
  type FanPage,
  type FanQueueEntry,
  type FanSearchHit,
  type FanSearchKey,
  type FanSearchResult,
  type FanSearchTerm,
  type FanStatus,
  type FanSummary,
  type FanTicket,
  type FanTransfer,
  type FanUnmasking,
  type UnmaskField,
} from './domain/fan-lookup.js';
export type { FanAccessEntry, FanAccessLog, FanAccountRecord, FanAccountSource, FanCaseSource, FanLookupInput, FanLookupSignals, FanOrderSource, FanQueueSource, FanRefundSource, FanSearchAccessEntry, FanTicketSource, FanTransferSource, FanUnmaskResult, PageQuery, UnmaskDailyCounter } from './domain/ports.js';
export { AuditFanAccessLog, FAN_ACCESS_RECORD_TYPE, fanAccessRowOf, fanSearchRowOf } from './adapters/audit-fan-access-log.js';
export { MemoryFanAccessLog, MemoryFanLookupSource, type FanSeed } from './adapters/memory-fan-source.js';
export { MemoryUnmaskDailyCounter, RedisUnmaskDailyCounter, unmaskDailyKey } from './adapters/unmask-daily-counter.js';
export { PromFanLookupSignals } from './adapters/prom-fan-lookup-signals.js';
export { FanSourceUnavailable, unavailableFanLookup, type UnavailableFanLookup } from './adapters/unavailable-fan-source.js';
export { CompositeFanAccountSource, UnavailableFanAccountSource, type FanAccountSourceDeps, type FanSelfRequests } from './adapters/fan-account-source.js';
export { DrizzleFanRestrictions, type FanRestrictionReader } from './adapters/drizzle-fan-restrictions.js';
export { DrizzleOpsFanCases, type OpsFanCasesDeps } from './adapters/drizzle-ops-fan-cases.js';
export { GrpcIdentityFans, type GrpcIdentityFansOptions, type IdentityFanBase, type IdentityFans } from './adapters/grpc-identity-fans.js';
export { GrpcQueueFan, type GrpcQueueFanOptions } from './adapters/grpc-queue-fan.js';
export { GrpcTicketFan, type GrpcTicketFanOptions, type TicketFanTickets, type TicketFanTransfers } from './adapters/grpc-ticket-fan.js';
export { HttpCoreFanInquiries, type FanInquiries, type FanInquiryRef } from './adapters/http-core-fan-inquiries.js';
export { HttpCoreFanOrders, type MerchFanOrders } from './adapters/http-core-fan-orders.js';
export { CompositeFanOrderSource } from './adapters/composite-fan-orders.js';
export { HttpEventTitles, NoEventTitles, type EventTitles } from './adapters/http-event-titles.js';
export { HttpPurchaseFanOrders, type PurchaseFanOrders } from './adapters/http-purchase-fan-orders.js';
export { fanLookupWiringFromEnv, type FanLookupWiring, type FanLookupWiringOptions } from './wiring.js';
// 관리 계정 열람 기록의 접속지 규칙(입구가 다시 쓴 x-forwarded-for 한 값 또는 연결 상대 주소). 법정 자료 제출 파일 내려받기도 같은 규칙을 쓴다
export { clientIpOf } from './inbound/client-ip.js';
