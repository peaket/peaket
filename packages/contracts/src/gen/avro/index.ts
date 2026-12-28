// 생성물: Avro 계약(docs/api/avro)의 레코드 전체 이름 → .avsc JSON. 서비스가 빌드된 계약 판으로 쓴다(ADR-0357 결정 2). 손으로 고치지 않는다.
import { auditDataAccessed } from './peaket-audit-DataAccessed.js';
import { auditDataErased } from './peaket-audit-DataErased.js';
import { controlSessionTerminated } from './peaket-control-SessionTerminated.js';
import { controlSettingChanged } from './peaket-control-SettingChanged.js';
import { identityAccountMerged } from './peaket-identity-AccountMerged.js';
import { identityAccountWithdrawn } from './peaket-identity-AccountWithdrawn.js';
import { identityAdConsentChanged } from './peaket-identity-AdConsentChanged.js';
import { identityLoginMethodChanged } from './peaket-identity-LoginMethodChanged.js';
import { identityNewDeviceLogin } from './peaket-identity-NewDeviceLogin.js';
import { identityVerificationExpiring } from './peaket-identity-VerificationExpiring.js';
import { supportCaseRequested } from './peaket-support-CaseRequested.js';
import { telemetryBehaviorSignal } from './peaket-telemetry-BehaviorSignal.js';
import { telemetryHoldAttempt } from './peaket-telemetry-HoldAttempt.js';
import { telemetryPipelinePulse } from './peaket-telemetry-PipelinePulse.js';
import { telemetryQueueAggregate } from './peaket-telemetry-QueueAggregate.js';
import { telemetryQueueEntryRecord } from './peaket-telemetry-QueueEntryRecord.js';
import { telemetryTrustCandidate } from './peaket-telemetry-TrustCandidate.js';
import { telemetryTrustVerdict } from './peaket-telemetry-TrustVerdict.js';
import { tradeEventSaleChanged } from './peaket-trade-EventSaleChanged.js';
import { tradeOrderEvent } from './peaket-trade-OrderEvent.js';
import { tradePaymentEvent } from './peaket-trade-PaymentEvent.js';
import { tradePurchaseSessionEnded } from './peaket-trade-PurchaseSessionEnded.js';
import { tradePurchaseSessionStarted } from './peaket-trade-PurchaseSessionStarted.js';
import { tradeSeatEvent } from './peaket-trade-SeatEvent.js';
import { tradeSettlementEvent } from './peaket-trade-SettlementEvent.js';
import { tradeTicketEvent } from './peaket-trade-TicketEvent.js';

/** .avsc JSON 하나(값은 파일 그대로) */
export type AvroSchema = Readonly<Record<string, unknown>>;

/** 레코드 전체 이름(예: peaket.trade.OrderEvent) → 계약 판 스키마 */
export const avroSchemas: Readonly<Record<string, AvroSchema>> = Object.freeze({
  "peaket.audit.DataAccessed": auditDataAccessed,
  "peaket.audit.DataErased": auditDataErased,
  "peaket.control.SessionTerminated": controlSessionTerminated,
  "peaket.control.SettingChanged": controlSettingChanged,
  "peaket.identity.AccountMerged": identityAccountMerged,
  "peaket.identity.AccountWithdrawn": identityAccountWithdrawn,
  "peaket.identity.AdConsentChanged": identityAdConsentChanged,
  "peaket.identity.LoginMethodChanged": identityLoginMethodChanged,
  "peaket.identity.NewDeviceLogin": identityNewDeviceLogin,
  "peaket.identity.VerificationExpiring": identityVerificationExpiring,
  "peaket.support.CaseRequested": supportCaseRequested,
  "peaket.telemetry.BehaviorSignal": telemetryBehaviorSignal,
  "peaket.telemetry.HoldAttempt": telemetryHoldAttempt,
  "peaket.telemetry.PipelinePulse": telemetryPipelinePulse,
  "peaket.telemetry.QueueAggregate": telemetryQueueAggregate,
  "peaket.telemetry.QueueEntryRecord": telemetryQueueEntryRecord,
  "peaket.telemetry.TrustCandidate": telemetryTrustCandidate,
  "peaket.telemetry.TrustVerdict": telemetryTrustVerdict,
  "peaket.trade.EventSaleChanged": tradeEventSaleChanged,
  "peaket.trade.OrderEvent": tradeOrderEvent,
  "peaket.trade.PaymentEvent": tradePaymentEvent,
  "peaket.trade.PurchaseSessionEnded": tradePurchaseSessionEnded,
  "peaket.trade.PurchaseSessionStarted": tradePurchaseSessionStarted,
  "peaket.trade.SeatEvent": tradeSeatEvent,
  "peaket.trade.SettlementEvent": tradeSettlementEvent,
  "peaket.trade.TicketEvent": tradeTicketEvent,
});

/** asyncapi 채널마다 Avro로 내는 주제 이름(<토픽>-<레코드 전체 이름>), 이름 차례 */
export const avroSubjects: readonly string[] = Object.freeze([
  "audit.data-accessed-peaket.audit.DataAccessed",
  "audit.data-erased-peaket.audit.DataErased",
  "control.sessions-terminated-peaket.control.SessionTerminated",
  "control.settings-peaket.control.SettingChanged",
  "identity.accounts-merged-peaket.identity.AccountMerged",
  "identity.accounts-withdrawn-peaket.identity.AccountWithdrawn",
  "identity.ad-consents-changed-peaket.identity.AdConsentChanged",
  "identity.login-methods-changed-peaket.identity.LoginMethodChanged",
  "identity.new-device-logins-peaket.identity.NewDeviceLogin",
  "identity.verifications-expiring-peaket.identity.VerificationExpiring",
  "support.cases-requested-peaket.support.CaseRequested",
  "telemetry.behavior-peaket.telemetry.BehaviorSignal",
  "telemetry.purchase-peaket.telemetry.HoldAttempt",
  "telemetry.purchase-peaket.telemetry.PipelinePulse",
  "telemetry.queue-peaket.telemetry.PipelinePulse",
  "telemetry.queue-peaket.telemetry.QueueAggregate",
  "telemetry.queue-peaket.telemetry.QueueEntryRecord",
  "telemetry.trust-candidates-peaket.telemetry.TrustCandidate",
  "telemetry.trust-verdicts-peaket.telemetry.PipelinePulse",
  "telemetry.trust-verdicts-peaket.telemetry.TrustVerdict",
  "trade.orders-peaket.trade.OrderEvent",
  "trade.payments-peaket.trade.PaymentEvent",
  "trade.purchase-sessions-peaket.trade.PurchaseSessionEnded",
  "trade.purchase-sessions-peaket.trade.PurchaseSessionStarted",
  "trade.seats-peaket.trade.EventSaleChanged",
  "trade.seats-peaket.trade.SeatEvent",
  "trade.settlements-peaket.trade.SettlementEvent",
  "trade.tickets-peaket.trade.TicketEvent"
]);

/** 로컬 클러스터·합본(레지스트리가 없다)의 고정 스키마 ID: avroSubjects를 이름 차례로 1부터(ADR-0357 결정 4). local-schema-ids.json과 같은 값 */
export const localSchemaIds: Readonly<Record<string, number>> = Object.freeze({
  "audit.data-accessed-peaket.audit.DataAccessed": 1,
  "audit.data-erased-peaket.audit.DataErased": 2,
  "control.sessions-terminated-peaket.control.SessionTerminated": 3,
  "control.settings-peaket.control.SettingChanged": 4,
  "identity.accounts-merged-peaket.identity.AccountMerged": 5,
  "identity.accounts-withdrawn-peaket.identity.AccountWithdrawn": 6,
  "identity.ad-consents-changed-peaket.identity.AdConsentChanged": 7,
  "identity.login-methods-changed-peaket.identity.LoginMethodChanged": 8,
  "identity.new-device-logins-peaket.identity.NewDeviceLogin": 9,
  "identity.verifications-expiring-peaket.identity.VerificationExpiring": 10,
  "support.cases-requested-peaket.support.CaseRequested": 11,
  "telemetry.behavior-peaket.telemetry.BehaviorSignal": 12,
  "telemetry.purchase-peaket.telemetry.HoldAttempt": 13,
  "telemetry.purchase-peaket.telemetry.PipelinePulse": 14,
  "telemetry.queue-peaket.telemetry.PipelinePulse": 15,
  "telemetry.queue-peaket.telemetry.QueueAggregate": 16,
  "telemetry.queue-peaket.telemetry.QueueEntryRecord": 17,
  "telemetry.trust-candidates-peaket.telemetry.TrustCandidate": 18,
  "telemetry.trust-verdicts-peaket.telemetry.PipelinePulse": 19,
  "telemetry.trust-verdicts-peaket.telemetry.TrustVerdict": 20,
  "trade.orders-peaket.trade.OrderEvent": 21,
  "trade.payments-peaket.trade.PaymentEvent": 22,
  "trade.purchase-sessions-peaket.trade.PurchaseSessionEnded": 23,
  "trade.purchase-sessions-peaket.trade.PurchaseSessionStarted": 24,
  "trade.seats-peaket.trade.EventSaleChanged": 25,
  "trade.seats-peaket.trade.SeatEvent": 26,
  "trade.settlements-peaket.trade.SettlementEvent": 27,
  "trade.tickets-peaket.trade.TicketEvent": 28
});

/** 레지스트리 주제 이름(TopicRecordNameStrategy, docs/api/avro/README.md §3): <토픽>-<네임스페이스.레코드> */
export function avroSubject(topic: string, fullName: string): string {
  return `${topic}-${fullName}`;
}
