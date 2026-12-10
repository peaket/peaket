// WAF 로그 스캔 한 번(F-09-6-t1, BOT-140, 시험 S441-08 ①~④).
// 정본: docs/review/plans/F-09-6-t1.md §5.2·§5.3, ADR-0441 결정 1·3.
// 읽기 → 순수 평가 → Pushgateway 밀기 순이고, 어느 단계가 실패해도 지표·끝 코드로 드러낸다.
import { assertAuditRules, type AuditRules } from '../domain/audit-rules.js';
import { evaluateWaf, type MetricSample } from '../domain/evaluate.js';

export interface WafLogWindowSource {
  readWindow(window: { fromMs: number; toMs: number }): Promise<{ objects: number; lines: string[] }>;
}

export interface ScanPush {
  (source: string, samples: readonly MetricSample[]): Promise<void>;
}

export interface ScanOutcome {
  readonly exitCode: 0 | 1 | 2;
  readonly result: 'success' | 'failure' | 'config_error';
}

export interface ScanWafLogsInput {
  readonly source: WafLogWindowSource;
  readonly rules: AuditRules;
  readonly push: ScanPush;
  readonly nowMs: number;
}

function failureSamples(source: 'waf' | 'cloudtrail', rules: AuditRules): MetricSample[] {
  const samples: MetricSample[] = [
    { name: 'security_audit_scan_result', labels: { source, result: 'failure' }, value: 1 },
    { name: 'security_audit_scan_records', labels: { source, result: 'read' }, value: 0 },
    { name: 'security_audit_scan_records', labels: { source, result: 'skipped' }, value: 0 },
    { name: 'security_audit_scan_records', labels: { source, result: 'error' }, value: 1 },
  ];
  for (const rule of rules.rules) {
    if (rule.source === source) samples.push({ name: 'security_audit_rule_enabled', labels: { source, rule: rule.metric }, value: rule.enabled ? 1 : 0 });
  }
  return samples;
}

async function pushFailure(push: ScanPush, source: 'waf' | 'cloudtrail', rules: AuditRules): Promise<void> {
  try {
    await push(source, failureSamples(source, rules));
  } catch {
    // 실패 지표를 밀지 못해도 원래 실패(끝 코드 1)를 덮지 않는다.
  }
}

function successSamples(result: ReturnType<typeof evaluateWaf>, source: 'waf' | 'cloudtrail', nowMs: number): MetricSample[] {
  return [
    ...result.samples,
    { name: 'security_audit_scan_result', labels: { source, result: 'success' }, value: 1 },
    { name: 'security_audit_scan_records', labels: { source, result: 'read' }, value: result.read },
    { name: 'security_audit_scan_records', labels: { source, result: 'skipped' }, value: result.skipped },
    { name: 'security_audit_scan_records', labels: { source, result: 'error' }, value: 0 },
    { name: 'security_audit_scan_last_success_timestamp_seconds', labels: { source }, value: nowMs / 1000 },
  ];
}

/** WAF 로그를 한 창 읽어 규칙 건수를 밀어 넣는다. 잘못된 규칙은 읽기 전에 끝 코드 2다. */
export async function scanWafLogs(input: ScanWafLogsInput): Promise<ScanOutcome> {
  let rules: AuditRules;
  try {
    rules = assertAuditRules(input.rules);
  } catch {
    return { exitCode: 2, result: 'config_error' };
  }

  let read: { objects: number; lines: string[] };
  try {
    read = await input.source.readWindow({
      fromMs: input.nowMs - rules.windowSeconds.waf * 1000,
      toMs: input.nowMs,
    });
  } catch {
    await pushFailure(input.push, 'waf', rules);
    return { exitCode: 1, result: 'failure' };
  }

  const evaluated = evaluateWaf(read.lines, rules);
  try {
    await input.push('waf', successSamples(evaluated, 'waf', input.nowMs));
  } catch {
    return { exitCode: 1, result: 'failure' };
  }
  return { exitCode: 0, result: 'success' };
}
