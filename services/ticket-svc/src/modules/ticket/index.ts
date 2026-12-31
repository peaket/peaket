// ticket 모듈 공개 파일(단위·계약 시험과 서비스 조립이 쓴다).
export * from './domain/ticket.js';
export * from './domain/ports.js';
export { TicketService, type TicketServiceDeps } from './application/ticket-service.js';
export { DEVICE_KEY_REAUTH_ACT, DEVICE_KEY_REAUTH_OP, DeviceKeyError, DeviceKeys, type DeviceKeyRegistrationOutcome, type DeviceKeysDeps, type ReauthGate } from './application/device-keys.js';
export { AdmissionDeviceError, AdmissionDevices, ADMISSION_DEVICE_LIMIT, type AdmissionDeviceErrorCode, type AdmissionDevicesDeps } from './application/admission-devices.js';
export { normalizeAdmissionDeviceName, isAdmissionDevicePlatform, type AdmissionDevice, type AdmissionDevicePlatform, type AdmissionDeviceRegistrationResult } from './domain/admission-device.js';
export type { AdmissionDeviceStore } from './domain/admission-device-ports.js';
export { MemoryAdmissionDeviceStore } from './adapters/memory-admission-device-store.js';
export { DrizzleAdmissionDeviceStore } from './adapters/db/drizzle-admission-device-store.js';
export { AdmissionDevicesController } from './inbound/admission-devices.controller.js';
export {
  DEVICE_KEY_NOTICE_EVERY_MS,
  DEVICE_KEY_NOTICE_LEASE_MS,
  DEVICE_KEY_NOTICE_RETENTION_MS,
  DEVICE_KEY_NOTICE_RETRY_MS,
  DeviceKeyNoticeSender,
  deviceKeyNoticeEventOf,
  deviceKeyNoticeRetryDelayMs,
  type DeviceKeyNoticeRunResult,
  type DeviceKeyNoticeSenderDeps,
} from './application/device-key-notices.js';
export { DEVICE_KEY_NOTICE_PATH, HttpDeviceKeyNoticeSink } from './adapters/http-key-notice-sink.js';
export { deviceKeyMaterialOf, keyIdBytesOf, keyIdTextOf, type DeviceKeyReason, type PublicKeyJwk } from './domain/device-key.js';
export { MemoryTicketStore } from './adapters/memory-ticket-store.js';
export { MemoryTransferStore } from './adapters/memory-transfer-store.js';
export { MemoryDeviceKeyStore } from './adapters/memory-device-key-store.js';
export { PaperTicketKeys, PAPER_TICKET_SIGNING_KEY_ENV, PAPER_TICKET_VERIFY_KEYS_ENV } from './adapters/paper-ticket-keys.js';
export { DrizzleTicketStore, type DrizzleTicketStoreOptions } from './adapters/db/drizzle-ticket-store.js';
export { DrizzleFanTicketReads } from './adapters/db/drizzle-fan-ticket-reads.js';
export { FanTicketQuery, type FanTicketQueryDeps } from './application/fan-ticket-query.js';
export {
  ListWalletReminderCandidates,
  WALLET_REMINDER_CANDIDATE_LIMIT_MAX,
  type WalletReminderCandidatePage,
  type WalletReminderCandidateRepository,
  type WalletReminderTicket,
} from './application/wallet-reminder-candidates.js';
export { PaperExchange, type PaperExchangeDeps } from './application/paper-exchange.js';
export { DrizzlePaperExchangeStore } from './adapters/db/drizzle-paper-exchange-store.js';
export { MemoryPaperExchangeStore } from './adapters/memory-paper-exchange-store.js';
export { paperExchangeHandlers, paperExchangeServiceDefinition } from './inbound/paper-exchange.grpc.js';
export { GetOrderTransfers } from './application/order-transfers.js';
export { DrizzleOrderTransferReads } from './adapters/db/drizzle-order-transfers.js';
export { DrizzleWalletReminderCandidateRepository } from './adapters/db/drizzle-wallet-reminder-candidates.js';
export {
  decodeCursor as decodeFanCursor,
  encodeCursor as encodeFanCursor,
  FAN_PAGE_LIMIT_DEFAULT,
  FAN_PAGE_LIMIT_MAX,
  maskNickname as maskFanNickname,
  type FanPageQuery,
  type FanTicketPage,
  type FanTicketReads,
  type FanTicketRow,
  type FanTransferPage,
  type FanTransferRow,
} from './domain/fan-ticket-query.js';
export { fanTicketQueryHandlers, type FanTicketQueryGrpcOptions } from './inbound/fan-ticket-query.grpc.js';
export {
  MERGE_BLOCKS_PER_REASON_MAX,
  MERGE_WINDOW_EXCLUDED_STATUSES,
  mergeBlocksOf,
  type AccountMergeReads,
  type MergeBlock,
  type MergeBlockReason,
  type MergeEntryCandidate,
} from './domain/account-merge.js';
export { AccountMergeCheck, type AccountMergeCheckDeps } from './application/account-merge-check.js';
export { accountMergeCheckHandlers, type AccountMergeCheckUseCases } from './inbound/account-merge-check.grpc.js';
export { MemoryAccountMergeReads } from './adapters/memory-account-merge-reads.js';
export { DrizzleAccountMergeReads } from './adapters/db/drizzle-account-merge-reads.js';
export { DrizzleTransferStore, type DrizzleTransferStoreOptions } from './adapters/db/drizzle-transfer-store.js';
export { DrizzleDeviceKeyStore } from './adapters/db/drizzle-device-key-store.js';
export { JwksFanReauthGate } from './adapters/jwks-fan-reauth-gate.js';
export { GrpcMemberCodeDirectory } from './adapters/identity-member-codes.js';
export { GrpcBoothReverificationVerifier } from './adapters/grpc-booth-reverification.js';
export { DrizzleBoothStore } from './adapters/db/drizzle-booth-store.js';
export { MemoryBoothStore } from './adapters/memory-booth-store.js';
export { MemoryBoothAttemptLimiter } from './adapters/memory-booth-attempt-limiter.js';
export { RedisBoothAttemptLimiter } from './adapters/redis-booth-attempt-limiter.js';
export { TransferError, Transfers, type TransferReauthGate, type TransferStore, type TransferAct, type TransferOp } from './application/transfers.js';
export { TransferWithdrawal, type TransferWithdrawalDeps, type TransferWithdrawalResult } from './application/account-withdrawal.js';
export { TRANSFER_EVENT_TOPIC, TransferOutbox, type TransferEventCodec, type TransferOutboxMessage } from './application/transfer-outbox.js';
export {
  TRANSFER_NOTICE_EVERY_MS,
  TRANSFER_NOTICE_LEASE_MS,
  TRANSFER_NOTICE_RETENTION_MS,
  TRANSFER_NOTICE_RETRY_MS,
  TransferNoticeSender,
  noticesOf,
  transferNoticeEventOf,
  transferNoticeRetryDelayMs,
  type TransferNoticeEvent,
  type TransferNoticeParty,
  type TransferNoticeRecord,
  type TransferNoticeRunResult,
  type TransferNoticeSendResult,
  type TransferNoticeSenderDeps,
  type TransferNoticeSink,
  type TransferNoticeType,
} from './domain/transfer-notice.js';
export { noticesOf as transferNoticesOf } from './domain/transfer-notice.js';
export { ticketEventOf, transferEventKeyOf, type TransferEventRecord, type TransferEventType } from './domain/transfer-events.js';
export { TicketEventOutbox, ticketEventKeyOf, type EntryClosedRecord, type EntryScanDirection, type EntryScannedRecord, type EntryScanResult } from './domain/ticket-event-outbox.js';
export { HttpTransferNoticeSink, TRANSFER_NOTICE_PATH } from './adapters/http-transfer-notice-sink.js';
export { transferEventWithdrawalHandlers, transferWithdrawalHandlers, type TransferEventWithdrawalUseCases, type TransferWithdrawalUseCases } from './inbound/transfer-withdrawal.grpc.js';
export { TransfersController } from './inbound/transfers.controller.js';
export { transferLockHandlers, type TransferLockUseCases } from './inbound/ticket.grpc.js';
export { TicketDeviceKeysController } from './inbound/device-keys.controller.js';
export { WalletTicketsController } from './inbound/wallet-tickets.controller.js';
export { TicketModule, type TicketWiring } from './ticket.module.js';
export { TicketBooth, BoothBeforeEntry, BoothCodeExpired, BoothLimit, BoothMismatch, BoothNotFound, BoothRateLimited, type BoothEntryPolicy, type BoothReverificationVerifier, type TicketBoothDeps } from './application/booth.js';
export { BOOTH_FAILURE_LIMIT, BOOTH_FAILURE_WINDOW_MS, type BoothAttemptLimiter, BoothInputError, boothDayKey, boothHash, newBoothCode, parseBoothCode, type BoothAuthorizeOutcome, type BoothRequestOutcome, type GateStatusDeviceView, type GateStatusView, type OverridePassView, type OverrideReviewStatus } from './domain/booth.js';
export { TicketBoothController } from './inbound/booth.controller.js';
export { ticketPackage, ticketServiceHandlers, type TicketGrpcUseCases, type TicketPackage } from './inbound/ticket.grpc.js';
