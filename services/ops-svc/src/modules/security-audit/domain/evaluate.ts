// WAF 로그·CloudTrail 이벤트의 순수 평가기(F-09-6-t1, BOT-140, 시험 S441-02~S441-05).
// 정본: docs/review/plans/F-09-6-t1.md §3.1·§3.2·§5.2, ADR-0441 결정 5·6.
// 입력 레코드와 해석한 규칙만 받아 창 안 건수 게이지를 계산한다. AWS·네트워크·시계를 쓰지 않는다.
// 원본 IP·ARN·경로·responseElements·resources는 읽지도 출력하지도 않는다(계획 T1-2·T1-4·T1-5).
import type { AuditRule, AuditRules } from './audit-rules.js';
import { webaclName } from './mask.js';

export interface MetricSample {
  readonly name: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly value: number;
}

export interface EvaluationResult {
  /** 같은 입력·같은 규칙이면 늘 같은 차례·같은 값이다(재실행·창 겹침). */
  readonly samples: readonly MetricSample[];
  /** JSON으로 읽은 레코드 수(깨진 줄·빈 줄은 세지 않는다). */
  readonly read: number;
  /** 깨진 JSON·빈 줄처럼 건너뛴 줄 수. */
  readonly skipped: number;
  /** 모르는 WAF terminatingRuleId 수(경보 없이 로그만 남긴다). */
  readonly unknownRuleRecords: number;
}

/** WAF 로그 필터가 남기는 판정의 규칙 이름. 이 밖의 이름은 unknown으로 센다. */
const KNOWN_WAF_RULES = new Set(['console-allowlist', 'rate', 'ip-reputation', 'common', 'bot-control']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getPath(record: Record<string, unknown>, path: string): unknown {
  let current: unknown = record;
  for (const part of path.split('.')) {
    if (!isRecord(current)) return undefined;
    current = current[part];
  }
  return current;
}

function isNotCondition(condition: readonly string[] | { readonly not: readonly string[] }): condition is { readonly not: readonly string[] } {
  return !Array.isArray(condition);
}

/**
 * 규칙의 where 조건과 레코드가 맞는가. 값 목록은 그 값이면 참이고, `{not: [...]}`는 그 값이면 거짓이다.
 * 레코드에 칸이 없으면 목록 조건은 거짓, not 조건은 참으로 본다.
 */
function matchesWhere(record: Record<string, unknown>, where: AuditRule['where']): boolean {
  if (!where) return true;
  for (const [key, condition] of Object.entries(where)) {
    const actual = getPath(record, key);
    if (isNotCondition(condition)) {
      if (actual !== undefined && condition.not.includes(String(actual))) return false;
    } else if (actual === undefined || !condition.includes(String(actual))) {
      return false;
    }
  }
  return true;
}

function windowSample(rule: AuditRule, value: number, webacl?: string): MetricSample {
  return {
    name: 'security_audit_window_events',
    labels: { source: rule.source, rule: rule.metric, ...(webacl === undefined ? {} : { webacl }) },
    value,
  };
}

function enabledSample(rule: AuditRule): MetricSample {
  return {
    name: 'security_audit_rule_enabled',
    labels: { source: rule.source, rule: rule.metric },
    value: rule.enabled ? 1 : 0,
  };
}

function parseLine(line: string): Record<string, unknown> | undefined {
  const text = line.trim();
  if (text.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function countUp(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** 모르는 규칙 이름으로 끝난 WAF 기록인가(ALLOW와 규칙 이름이 없는 기록은 세지 않는다) */
function endedByUnknownWafRule(record: Record<string, unknown>): boolean {
  if (record.action === 'ALLOW') return false;
  return typeof record.terminatingRuleId === 'string' && !KNOWN_WAF_RULES.has(record.terminatingRuleId);
}

/** webacl별 규칙의 게이지: webacl 이름 순으로 하나씩, 한 건도 없으면 webacl 없는 0 하나 */
function webaclSamples(rule: AuditRule, byWebacl: ReadonlyMap<string, number> | undefined): MetricSample[] {
  if (!byWebacl || byWebacl.size === 0) return [windowSample(rule, 0)];
  return [...byWebacl.keys()].sort().map((webacl) => windowSample(rule, byWebacl.get(webacl) ?? 0, webacl));
}

/** WAF 로그 한 창을 분류한다. ALLOW는 규칙에서도 세지 않는다(로그 필터가 이미 버린다). */
export function evaluateWaf(lines: readonly string[], rules: AuditRules): EvaluationResult {
  const wafRules = rules.rules.filter((rule) => rule.source === 'waf');
  const totals = new Map<string, number>();
  const groups = new Map<string, Map<string, number>>();
  let read = 0;
  let skipped = 0;
  let unknownRuleRecords = 0;

  for (const line of lines) {
    const record = parseLine(line);
    if (!record) {
      skipped += 1;
      continue;
    }
    read += 1;
    if (endedByUnknownWafRule(record)) unknownRuleRecords += 1;
    const webacl = webaclName(record.webaclId) ?? 'unknown';
    for (const rule of wafRules) {
      if (!rule.enabled || !matchesWhere(record, rule.where)) continue;
      countUp(totals, rule.id);
      if (rule.groupBy !== 'webacl') continue;
      const byWebacl = groups.get(rule.id) ?? new Map<string, number>();
      countUp(byWebacl, webacl);
      groups.set(rule.id, byWebacl);
    }
  }

  const samples: MetricSample[] = [];
  for (const rule of wafRules) {
    if (rule.groupBy === 'webacl') samples.push(...webaclSamples(rule, groups.get(rule.id)));
    else samples.push(windowSample(rule, totals.get(rule.id) ?? 0));
  }
  for (const rule of wafRules) samples.push(enabledSample(rule));
  samples.push({
    name: 'security_audit_unknown_rule_records',
    labels: { source: 'waf' },
    value: unknownRuleRecords,
  });

  return { samples, read, skipped, unknownRuleRecords };
}

/**
 * CloudTrail 이벤트 한 창을 분류한다.
 * 실패한 이벤트(errorCode)는 성공한 위험 변경으로 세지 않는다(계획 §3.2).
 */
export function evaluateCloudTrail(events: readonly unknown[], rules: AuditRules): EvaluationResult {
  const trailRules = rules.rules.filter((rule) => rule.source === 'cloudtrail');
  const totals = new Map<string, number>();
  let read = 0;
  let skipped = 0;

  for (const event of events) {
    if (!isRecord(event)) {
      skipped += 1;
      continue;
    }
    read += 1;
    if (event.errorCode !== undefined && event.errorCode !== null && event.errorCode !== '') continue;
    for (const rule of trailRules) {
      if (!rule.enabled || !matchesWhere(event, rule.where)) continue;
      countUp(totals, rule.id);
    }
  }

  const samples: MetricSample[] = [];
  for (const rule of trailRules) samples.push(windowSample(rule, totals.get(rule.id) ?? 0));
  for (const rule of trailRules) samples.push(enabledSample(rule));
  samples.push({
    name: 'security_audit_unknown_rule_records',
    labels: { source: 'cloudtrail' },
    value: 0,
  });

  return { samples, read, skipped, unknownRuleRecords: 0 };
}
