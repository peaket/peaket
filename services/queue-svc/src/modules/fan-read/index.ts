// 팬 조회(SCR-066, F-06-5) 대기 참여 이력 공개 표면.
export { MemoryFanQueueHistory } from './adapters/memory-fan-queue-history.js';
export { RedisFanQueueHistory } from './adapters/redis-fan-queue-history.js';
export { FanReadModule } from './fan-read.module.js';
export { fanQueueQueryHandlers, type FanQueueQueryGrpcOptions } from './inbound/fan-queue-query.grpc.js';
export {
  decodeCursor as decodeFanQueueCursor,
  encodeCursor as encodeFanQueueCursor,
  FAN_PAGE_LIMIT_DEFAULT as FAN_QUEUE_PAGE_DEFAULT,
  FAN_PAGE_LIMIT_MAX as FAN_QUEUE_PAGE_MAX,
  FAN_QUEUE_HISTORY,
  pageOf as fanQueuePageOf,
  sortKeyOf as fanQueueSortKeyOf,
  type FanQueueHistory,
  type FanQueueHistoryEntry,
  type FanQueueStatus,
} from './domain/fan-queue-history.js';
