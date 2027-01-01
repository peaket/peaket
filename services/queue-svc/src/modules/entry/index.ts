// 진입 컨텍스트의 공개 면(다른 모듈·시작 파일은 이 파일로만 들어온다).
export { HmacQueueTokens, QUEUE_TOKEN_KEY_ENV, QUEUE_TOKEN_KEY_PREVIOUS_ENV } from './adapters/hmac-tokens.js';
export { HmacArrivalCookies } from './adapters/arrival-cookie.js';
export { HmacFirstVisitCookies } from './adapters/first-visit-cookie.js';
export { PromFirstVisitSignals } from './adapters/prom-first-visit-signals.js';
export { KmsSeedSealer, kmsSealClient, SeedSealUnavailable, seedSealerFromEnv } from './adapters/kms-seed-sealer.js';
export { PromArrivalSignals } from './adapters/prom-arrival-signals.js';
export type { ArrivalCookies, ArrivalSignals, EligibilityCheck, EligibilitySignals, FirstVisitCookies, FirstVisitSignals, LobbyWindow } from './domain/ports.js';
export { MemoryEventSchedules } from './adapters/memory-entry-store.js';
export { guard, keys, QUEUE_REDIS } from './adapters/redis-entry-store.js';
export type { LobbyMarks, WithdrawnKeys } from './domain/ports.js';
export { RedisLobbyMarks } from './adapters/redis-lobby-marks.js';
export { QUEUE_PREVIEW_KEYS, PreviewWaiting, type QueuePreviewCount, type QueuePreviewUnavailable, type QueueWaitingReader } from './application/preview-waiting.js';
export { RedisQueueWaitingReader } from './adapters/redis-preview-waiting.js';
export { RedisEventSchedules } from './adapters/redis-event-schedules.js';
export { candidateEligibilityLists, type EligibilityConfig, type EligibilityGate, eligibilityAt, type EventSchedule, heldUntilExtraOpen, keepUntilOf, PLATFORM_SCOPE, QueueStoreUnavailable, REASONS, saleEndOf, seatmapLayoutPathOf, SEGMENT_SIZE, segmentOf } from './domain/queue.js';
export { type HeldRecord, parseHeld } from './domain/queue.js';
export { unavailableRisk } from './adapters/unavailable-risk.js';
export type { DegradedLimits, EventSchedules, LeaveSignals, LobbySignals, QueueCounts, QueueTokens, RiskPort, SeedSealer } from './domain/ports.js';
export { GrpcTrustRisk, PromRiskSignals, TRUST_BREAKER } from './adapters/grpc-trust-risk.js';
export { MemoryDegradedLimits } from './adapters/memory-degraded-limits.js';
export { ShuffleCommits, ShuffleCommitWorker } from './application/shuffle-commits.js';
export { RedisShuffleCommits } from './adapters/redis-entry-store.js';
export { RedisWithdrawnKeys } from './adapters/redis-withdrawn-keys.js';
export { PromLobbySignals } from './adapters/prom-lobby-signals.js';
export { PromEligibilitySignals } from './adapters/prom-eligibility-signals.js';
export { EligibilityLog, ELIGIBILITY_WARN_EVERY_MS } from './application/eligibility-log.js';
export { PromLeaveSignals } from './adapters/prom-leave-signals.js';
export { EntryModule, type EntryModuleOptions } from './entry.module.js';
export { PurgeWithdrawnKeys } from './application/purge-withdrawn-keys.js';
export {
  ACCOUNTS_WITHDRAWN_TOPIC,
  AccountWithdrawnHandler,
  type AccountWithdrawnCodec,
  type AccountWithdrawnEvent,
  jsonAccountWithdrawnCodec,
  MAX_PURGE_AFTER_MS,
} from './inbound/account-withdrawn.handler.js';
