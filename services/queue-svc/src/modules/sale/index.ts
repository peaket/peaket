// 회차 판매 상태 받기 컨텍스트의 공개 면(HOT-010, ADR-0214). Kafka 구독(src/consumers)과 시험은 이 파일로만 들어온다.
// 엣지 매진 표시 포트와 시험 대역(HOT-011, ADR-0219)도 여기서 낸다. 실제 어댑터는 쓰기 전용 함수를 부르는 LambdaEdgeSaleFlags다(HOT-012, ADR-0456).
export { type EdgeWriterResult, edgeSaleFlagsFromEnv, LambdaEdgeSaleFlags, type LambdaEdgeSaleFlagsOptions } from './adapters/lambda-edge-sale-flags.js';
export { MemoryEdgeSaleFlags } from './adapters/memory-edge-sale-flags.js';
export { MemorySaleStates } from './adapters/memory-sale-states.js';
export { PromEdgeWriterSignals } from './adapters/prom-edge-writer-signals.js';
export { RedisSaleStates, SALE_STATE_LUA } from './adapters/redis-sale-states.js';
export { ApplySaleChange, type ApplySaleChangeOptions } from './application/apply-sale-change.js';
export { EdgeFlagSync, type EdgeFlagSyncOptions, edgeSyncPausedFromEnv } from './application/edge-flag-sync.js';
export {
  EDGE_FLAG_BREAKER,
  EDGE_FLAG_CACHE_MAX,
  EDGE_FLAG_KEY_PREFIX,
  EDGE_FLAG_PUT_DEADLINE_MS,
  EDGE_FLAG_RESYNC_BATCH,
  EDGE_FLAG_RESYNC_EVERY_MS,
  EDGE_FLAG_RESYNC_MS,
  type EdgeFlagEntry,
  EdgeFlagRejected,
  type EdgeFlagRejectReason,
  type EdgeFlagSignals,
  EdgeFlagsUnavailable,
  type EdgePutResult,
  type EdgeSaleFlag,
  type EdgeSaleFlags,
  edgeExpiryOf,
  edgeFlagEntry,
} from './domain/edge.js';
export {
  AVG_TICKETS_MAX,
  AVG_TICKETS_MIN,
  type EventSaleStatus,
  type QueueSaleState,
  SALE_STATE_FALLBACK_TTL_MS,
  SALE_STATES,
  type SaleApplyOutcome,
  type SaleApplyResult,
  type SaleChange,
  type SaleChangedEvent,
  type SaleStates,
  SEAT_COUNT_CLOCK_SKEW_MS,
  type SeatCounts,
} from './domain/sale.js';
export { seatsEventReaderFromEnv } from './inbound/sale-events-reader.js';
export { EventSaleChangedHandler, type SaleRecord, SEATS_TOPIC } from './inbound/event-sale-changed.handler.js';
export { SetSaleSuspensionCopy, type SaleSuspensionCopyResult, type SetSaleSuspensionCopyInput } from './application/set-sale-suspension-copy.js';
export { MemorySaleSuspensionCopies } from './adapters/memory-sale-suspension-copies.js';
export { RedisSaleSuspensionCopies, SALE_SUSPENSION_COPY_TTL_MS } from './adapters/redis-sale-suspension-copies.js';
export { SALE_SUSPENSION_ACTIONS, SALE_SUSPENSION_COPIES, type SaleSuspensionAction, type SaleSuspensionCopies, type SaleSuspensionCopyWrite } from './domain/sale-suspension.js';
export { SaleSuspensionCopyController } from './inbound/sale-suspension-copy.controller.js';
export { SaleSuspensionModule } from './sale-suspension.module.js';
// 명령 3·7의 대기 화면 제어 상태(F-02-1 OPS-300, ADR-0365 결정 2·6)
export { SetQueueNotice, QueueNoticeRejected, type SetQueueNoticeInput } from './application/set-queue-notice.js';
export { RedisQueueNotices } from './adapters/redis-queue-notices.js';
export { MemoryQueueNotices } from './adapters/memory-queue-notices.js';
export {
  LOBBY_BANNER_MAX,
  NEXT_NOTICE_FIELD,
  type NextNotice,
  nextNoticeOf,
  QUEUE_NOTICE_FIELDS,
  QUEUE_NOTICE_KINDS,
  QUEUE_NOTICE_PLATFORM,
  QUEUE_NOTICES,
  noticeValueOf,
  type QueueNoticeKind,
  type QueueNotices,
  type QueueNoticeWrite,
} from './domain/queue-notice.js';
