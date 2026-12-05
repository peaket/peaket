// WAF 로그·CloudTrail 보안 감사 규칙 데이터의 스키마·환경 값 해석(F-09-6-t1, BOT-140, 시험 S441-01).
// 정본: docs/review/plans/F-09-6-t1.md §3.1·§3.2·§5.1, ADR-0441 결정 5·6.
// 규칙 파일(deploy/security/audit-rules.json)은 자리 표시(${PEAKET_...})만 두고, 실행 환경 값은 여기서 푼다.
// 값이 없으면 그 규칙만 끈다(모든 ARN과 비교하는 오탐을 막는다). 규칙·설정 오류는 일회 진입점에서 끝 코드 2다.
export type AuditSource = 'waf' | 'cloudtrail';

export interface AuditRuleNot {
  readonly not: readonly string[];
}

export type AuditRuleWhere = Readonly<Record<string, readonly string[] | AuditRuleNot>>;

export interface AuditRule {
  readonly id: string;
  readonly source: AuditSource;
  readonly metric: string;
  readonly where?: AuditRuleWhere;
  readonly groupBy?: 'webacl';
  readonly threshold: number;
  readonly enabled: boolean;
}

export interface AuditRules {
  readonly version: 1;
  readonly windowSeconds: { readonly waf: number; readonly cloudtrail: number };
  readonly rules: readonly AuditRule[];
}

export type AuditEnv = Readonly<Record<string, string | undefined>>;

/** 규칙·설정 오류. 일회 진입점은 이 오류를 끝 코드 2로 옮긴다(계획 §5.3). */
export class AuditRulesError extends Error {
  readonly exitCode = 2;

  constructor(message: string) {
    super(message);
    this.name = 'AuditRulesError';
  }
}

const ID_RE = /^[a-z][a-z0-9-]{1,40}$/;
const PLACEHOLDER_RE = /^\$\{(PEAKET_[A-Z0-9_]+)\}$/;
const SOURCES = new Set<AuditSource>(['waf', 'cloudtrail']);

/** T1-2: WAF 로그에서 규칙이 읽는 칸(그 밖의 칸은 규칙 조건에 쓰지 않는다). */
const WAF_WHERE_KEYS = new Set(['action', 'terminatingRuleId']);
/** T1-4: CloudTrail에서 규칙이 읽는 칸. responseElements·resources는 없다. */
const CLOUDTRAIL_WHERE_KEYS = new Set([
  'eventName',
  'eventSource',
  'awsRegion',
  'sourceIPAddress',
  'userIdentity.type',
  'userIdentity.arn',
  'errorCode',
  'additionalEventData.MFAUsed',
  'requestParameters.keyId',
  'requestParameters.roleArn',
  'requestParameters.bucketName',
  'requestParameters.groupId',
]);

interface ResolveState {
  disabled: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new AuditRulesError(message);
}

function positiveInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    fail(`${label}은 1 이상의 정수여야 한다`);
  }
  return value;
}

/** 자리 표시 하나를 환경 값(쉼표 목록)으로 푼다. 값이 없으면 규칙을 끈다. */
function expandPlaceholder(value: string, env: AuditEnv, state: ResolveState): string[] {
  const match = PLACEHOLDER_RE.exec(value);
  if (!match) return [value];
  const name = match[1] ?? '';
  const parts = (env[name] ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) state.disabled = true;
  return parts;
}

function resolveValues(values: readonly unknown[], env: AuditEnv, state: ResolveState, key: string): string[] {
  const out: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string' || value.length === 0) fail(`where.${key}의 값은 비지 않은 문자열이어야 한다`);
    out.push(...expandPlaceholder(value, env, state));
  }
  return out;
}

function resolveWhere(source: AuditSource, where: unknown, env: AuditEnv, state: ResolveState): AuditRuleWhere | undefined {
  if (where === undefined) return undefined;
  if (!isRecord(where)) fail('where는 객체여야 한다');
  const allowed = source === 'waf' ? WAF_WHERE_KEYS : CLOUDTRAIL_WHERE_KEYS;
  const out: Record<string, readonly string[] | AuditRuleNot> = {};
  for (const [key, value] of Object.entries(where)) {
    if (!allowed.has(key)) fail(`${source} 규칙의 where 키 ${key}를 모른다`);
    if (Array.isArray(value)) {
      out[key] = Object.freeze(resolveValues(value, env, state, key));
      continue;
    }
    if (isRecord(value)) {
      const operators = Object.keys(value);
      if (operators.length !== 1 || operators[0] !== 'not' || !Array.isArray(value.not)) {
        fail(`where.${key}의 연산자를 모른다(허용: not)`);
      }
      out[key] = Object.freeze({ not: Object.freeze(resolveValues(value.not as readonly unknown[], env, state, key)) });
      continue;
    }
    fail(`where.${key}의 값은 문자열 배열 또는 { not: [...] }여야 한다`);
  }
  return Object.freeze(out);
}

function normalizeRule(raw: unknown, env: AuditEnv, seen: Set<string>): AuditRule {
  if (!isRecord(raw)) fail('규칙이 객체가 아니다');
  const id = raw.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) fail(`규칙 id가 정규식 ^[a-z][a-z0-9-]{1,40}$에 맞지 않는다: ${String(id)}`);
  if (seen.has(id)) fail(`규칙 id가 중복된다: ${id}`);
  seen.add(id);

  const source = raw.source;
  if (source !== 'waf' && source !== 'cloudtrail') fail(`규칙 ${id}의 source가 waf·cloudtrail이 아니다: ${String(source)}`);
  const metric = raw.metric;
  if (typeof metric !== 'string' || !/^[a-z][a-z0-9_]*$/.test(metric)) fail(`규칙 ${id}의 metric이 비었거나 형식이 틀렸다`);
  const threshold = positiveInteger(raw.threshold, `규칙 ${id}의 threshold(임계값)`);

  const groupBy = raw.groupBy;
  if (groupBy !== undefined && groupBy !== 'webacl') fail(`규칙 ${id}의 groupBy는 webacl만 허용한다: ${String(groupBy)}`);
  const declaredEnabled = raw.enabled;
  if (declaredEnabled !== undefined && typeof declaredEnabled !== 'boolean') fail(`규칙 ${id}의 enabled는 참·거짓이어야 한다`);

  const state: ResolveState = { disabled: declaredEnabled === false };
  const where = resolveWhere(source, raw.where, env, state);
  return Object.freeze({
    id,
    source,
    metric,
    ...(where === undefined ? {} : { where }),
    ...(groupBy === undefined ? {} : { groupBy }),
    threshold,
    enabled: !state.disabled,
  });
}

/**
 * 규칙 파일 원문과 환경 값을 받아 실행에 쓰는 규칙을 만든다.
 * 잘못된 규칙·설정은 `exitCode=2`인 AuditRulesError로 끝낸다.
 */
export function loadAuditRules(raw: unknown, env: AuditEnv): AuditRules {
  if (!isRecord(raw)) fail('규칙 파일이 객체가 아니다');
  if (raw.version !== 1) fail(`규칙 파일 version이 1이 아니다: ${String(raw.version)}`);

  const windows = raw.windowSeconds;
  if (!isRecord(windows)) fail('windowSeconds가 없다');
  const waf = positiveInteger(windows.waf, 'windowSeconds.waf');
  const cloudtrail = positiveInteger(windows.cloudtrail, 'windowSeconds.cloudtrail');

  const list = raw.rules;
  if (!Array.isArray(list) || list.length === 0) fail('규칙(rules)이 비었다');
  const seen = new Set<string>();
  const rules = list.map((rule) => normalizeRule(rule, env, seen));

  return Object.freeze({
    version: 1 as const,
    windowSeconds: Object.freeze({ waf, cloudtrail }),
    rules: Object.freeze(rules),
  });
}

/**
 * 이미 해석한 규칙(loadAuditRules 결과)을 스캔 직전에 다시 검사한다.
 * 규칙을 건너뛰고 틀린 값을 바로 넣은 호출도 읽기·밀기 전에 끝 코드 2로 만든다(시험 S441-08 ④).
 */
export function assertAuditRules(rules: unknown): AuditRules {
  return loadAuditRules(rules, {});
}
