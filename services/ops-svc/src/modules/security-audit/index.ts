// WAF 로그·CloudTrail 보안 감사 스캔의 공개 면(F-09-6-t1, BOT-140, ADR-0441).
// 다른 컨텍스트·일회 진입점·시험은 이 파일로만 가져온다(architecture §3.1).
export { AuditRulesError, assertAuditRules, loadAuditRules, type AuditEnv, type AuditRule, type AuditRuleNot, type AuditRules, type AuditRuleWhere, type AuditSource } from './domain/audit-rules.js';
export { evaluateCloudTrail, evaluateWaf, type EvaluationResult, type MetricSample } from './domain/evaluate.js';
export { maskIp, webaclName } from './domain/mask.js';
export {
  S3WafLogSource,
  S3WafLogStore,
  type S3WafLogSourceOptions,
  type S3WafLogStoreOptions,
  type WafLogObject,
  type WafLogStore,
  type WafLogWindow,
} from './adapters/s3-waf-log-source.js';
export {
  CloudTrailLookupSource,
  CloudTrailSdkClient,
  type CloudTrailLookupClient,
  type CloudTrailLookupInput,
  type CloudTrailLookupPage,
  type CloudTrailLookupSourceOptions,
  type CloudTrailWindow,
} from './adapters/cloudtrail-lookup-source.js';
export { PushgatewayWriter, type PushFetch, type PushgatewayWriterOptions } from './adapters/pushgateway.js';
export { scanWafLogs, type ScanOutcome, type ScanPush, type ScanWafLogsInput, type WafLogWindowSource } from './application/scan-waf-logs.js';
export { scanCloudTrail, type CloudTrailWindowSource, type ScanCloudTrailInput } from './application/scan-cloudtrail.js';
