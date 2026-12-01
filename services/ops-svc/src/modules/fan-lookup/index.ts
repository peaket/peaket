// 팬 조회(F-06-5, SCR-066) 공개 표면. AppModule·시험이 여기서만 가져온다.
export { FanLookup } from './application/fan-lookup.js';
export { FanLookupModule, type FanLookupModuleDeps } from './fan-lookup.module.js';
export {
  BULK_LOOKUP_THRESHOLD,
  BULK_LOOKUP_WINDOW_MS,
  LOOKUP_PER_MINUTE_MAX,
  PAGE_LIMIT_MAX,
  REASON_MAX,
  REASON_MIN,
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
  type FanPage,
  type FanQueueEntry,
  type FanStatus,
  type FanSummary,
  type FanTicket,
  type FanTransfer,
  type FanUnmasking,
  type UnmaskField,
} from './domain/fan-lookup.js';
export type { FanAccessEntry, FanAccessLog, FanAccountRecord, FanAccountSource, FanCaseSource, FanLookupInput, FanLookupSignals, FanOrderSource, FanQueueSource, FanTicketSource, FanTransferSource, FanUnmaskResult, PageQuery } from './domain/ports.js';
export { AuditFanAccessLog, FAN_ACCESS_RECORD_TYPE } from './adapters/audit-fan-access-log.js';
export { MemoryFanAccessLog, MemoryFanLookupSource, type FanSeed } from './adapters/memory-fan-source.js';
export { PromFanLookupSignals } from './adapters/prom-fan-lookup-signals.js';
export { FanSourceUnavailable, unavailableFanLookup, type UnavailableFanLookup } from './adapters/unavailable-fan-source.js';
