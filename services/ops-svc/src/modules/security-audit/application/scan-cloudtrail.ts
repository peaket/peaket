// CloudTrail 스캔 한 번(F-09-6-t1, BOT-140, 시험 S441-08 ①-2·②).
// 정본: docs/review/plans/F-09-6-t1.md §5.2·§5.3, ADR-0441 결정 2·3.
// 한 지역이 실패해도 다른 지역 이벤트를 평가하되, 오류가 하나라도 있으면 실패 지표를 밀고 끝 코드 1이다.
import { assertAuditRules, type AuditRules } from '../domain/audit-rules.js';
import { evaluateCloudTrail, type MetricSample } from '../domain/evaluate.js';
import type { ScanOutcome, ScanPush } from './scan-waf-logs.js';

export interface CloudTrailWindowSource {
  readWindow(window: { fromMs: number; toMs: number }): Promise<{
    events: unknown[];
    pages: number;
    skipped: number;
    errors: readonly { region: string; message: string }[];
  }>;
}

export interface ScanCloudTrailInput {
  readonly source: CloudTrailWindowSource;
  readonly rules: AuditRules;
  readonly push: ScanPush;
  readonly nowMs: number;
}

function failureSamples(rules: AuditRules): MetricSample[] {
  const samples: MetricSample[] = [
    { name: 'security_audit_scan_result', labels: { source: 'cloudtrail', result: 'failure' }, value: 1 },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'read' }, value: 0 },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'skipped' }, value: 0 },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'error' }, value: 1 },
  ];
  for (const rule of rules.rules) {
    if (rule.source === 'cloudtrail') {
      samples.push({ name: 'security_audit_rule_enabled', labels: { source: 'cloudtrail', rule: rule.metric }, value: rule.enabled ? 1 : 0 });
    }
  }
  return samples;
}

/** 지역 하나가 실패해도 읽은 다른 지역의 창 건수는 버리지 않고 실패와 함께 민다. */
function partialFailureSamples(evaluated: ReturnType<typeof evaluateCloudTrail>, errors: number): MetricSample[] {
  return [
    ...evaluated.samples,
    { name: 'security_audit_scan_result', labels: { source: 'cloudtrail', result: 'failure' }, value: 1 },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'read' }, value: evaluated.read },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'skipped' }, value: evaluated.skipped },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'error' }, value: errors },
  ];
}

async function pushFailure(push: ScanPush, rules: AuditRules): Promise<void> {
  try {
    await push('cloudtrail', failureSamples(rules));
  } catch {
    // 실패 지표를 밀지 못해도 원래 실패(끝 코드 1)를 덮지 않는다.
  }
}

/** CloudTrail 이벤트를 한 창 읽어 규칙 건수를 밀어 넣는다. 잘못된 규칙은 읽기 전에 끝 코드 2다. */
export async function scanCloudTrail(input: ScanCloudTrailInput): Promise<ScanOutcome> {
  let rules: AuditRules;
  try {
    rules = assertAuditRules(input.rules);
  } catch {
    return { exitCode: 2, result: 'config_error' };
  }

  let read: { events: unknown[]; pages: number; skipped: number; errors: readonly { region: string; message: string }[] };
  try {
    read = await input.source.readWindow({
      fromMs: input.nowMs - rules.windowSeconds.cloudtrail * 1000,
      toMs: input.nowMs,
    });
  } catch {
    await pushFailure(input.push, rules);
    return { exitCode: 1, result: 'failure' };
  }

  if (read.errors.length > 0) {
    const evaluated = evaluateCloudTrail(read.events, rules);
    try {
      await input.push('cloudtrail', partialFailureSamples(evaluated, read.errors.length));
    } catch {
      // 실패 지표를 밀지 못해도 원래 실패(끝 코드 1)를 덮지 않는다.
    }
    return { exitCode: 1, result: 'failure' };
  }

  const evaluated = evaluateCloudTrail(read.events, rules);
  const samples: MetricSample[] = [
    ...evaluated.samples,
    { name: 'security_audit_scan_result', labels: { source: 'cloudtrail', result: 'success' }, value: 1 },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'read' }, value: evaluated.read },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'skipped' }, value: evaluated.skipped },
    { name: 'security_audit_scan_records', labels: { source: 'cloudtrail', result: 'error' }, value: 0 },
    { name: 'security_audit_scan_last_success_timestamp_seconds', labels: { source: 'cloudtrail' }, value: input.nowMs / 1000 },
  ];
  try {
    await input.push('cloudtrail', samples);
  } catch {
    return { exitCode: 1, result: 'failure' };
  }
  return { exitCode: 0, result: 'success' };
}
