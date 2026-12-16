// 위험 판정 모듈의 공개 파일. 시작 파일은 층 폴더가 아니라 이 파일로만 가져온다(시험은 층 폴더를 바로 가져오기도 한다).
// 층 안쪽 구현(inbound·application·domain·adapters)이 밖으로 새지 않게 경계를 한 곳에 모은다.
export { ScoreRisk } from './application/score-risk.js';
export { ApplyLabel } from './application/apply-label.js';
export { GetVerdictEvidence } from './application/get-verdict-evidence.js';
export { RecordHoneypot } from './application/record-honeypot.js';
export { TrustError } from './application/trust-error.js';
export { deviceRefsFromEnv } from './adapters/device-refs.js';
export { kmsMacClient } from './adapters/kms-mac-client.js';
export { AvroTelemetryRecorder, BEHAVIOR_SIGNAL_RECORD, BEHAVIOR_TOPIC, TRUST_VERDICT_RECORD, TRUST_VERDICTS_TOPIC } from './adapters/avro-telemetry-recorder.js';
export { LogBlockListChange, LogVerdictRecorder, PromTrustSignals } from './adapters/prom-trust-signals.js';
export { RedisFeatureStore } from './adapters/redis-feature-store.js';
export { RedisLabelStore } from './adapters/redis-label-store.js';
export { RuleBook } from './adapters/rule-book.js';
export { BOT_LEVEL_SETTING_KEY, bindBotLevelSetting, intensityOfBotLevel } from './adapters/control-settings-intensity.js';
export { startRuleRefresh } from './adapters/rule-refresh.js';
export { TURNSTILE_BREAKER, TurnstileHumanCheck, turnstileFromEnv } from './adapters/turnstile-human-check.js';
export { trustLabelServiceHandlers, trustPackage, trustServiceHandlers } from './inbound/trust.grpc.js';
export { trustEvidenceServiceHandlers } from './inbound/evidence.grpc.js';
export { ConsumeTrustCandidate } from './application/consume-trust-candidate.js';
export { BotLevelReassessMode } from './adapters/reassess-mode-setting.js';
export { MemoryCandidateDedupe } from './adapters/memory-candidate-dedupe.js';
export { RedisCandidateDedupe } from './adapters/redis-candidate-dedupe.js';
export { GrpcWaitingIsolation } from './adapters/grpc-waiting-isolation.js';
export { PromReassessSignals } from './adapters/prom-reassess-signals.js';
export { startTrustCandidateConsumer, trustCandidateGroupId, trustCandidateSchemaSource, TRUST_CANDIDATE_BATCH, TRUST_CANDIDATE_RECORD, TRUST_CANDIDATES_TOPIC } from './consumer/reassess-consumer.js';
export type { CandidateDedupe, IsolateResult, ReassessMode, ReassessPattern, ReassessVerdict, ReassessVerdictSink, TrustCandidate, WaitingIsolation } from './domain/reassess-ports.js';
