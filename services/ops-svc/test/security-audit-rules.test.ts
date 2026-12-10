// WAF 로그·CloudTrail 보안 감사 규칙 파일 시험(F-09-6-t1, BOT-140, 시험 S441-01).
// 정본: docs/review/plans/F-09-6-t1.md §3.1·§3.2·§5.1, docs/observability.md §5·§8·§9,
//   docs/security/asvs/auth.md 고시 제6조 제1항, ADR-0441 결정 5·6.
// 구현 전에는 src/modules/security-audit/index.js가 없어 모든 시험이 'Cannot find module'로 실패한다.
// 시험은 deploy/security/audit-rules.json 실제 파일을 읽어 표(3.1·3.2)와 대조한다. 값을 시험에 옮겨 적지 않는다.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const RULES_PATH = join(REPO, 'deploy', 'security', 'audit-rules.json');

/** 구현 전에는 없는 모듈. 동적 가져오기라 파일이 생기기 전에도 각 시험이 실행되어 까닭을 남긴다. */
async function auditModule(): Promise<Record<string, any>> {
  const href = new URL('../src/modules/security-audit/index.js', import.meta.url).href;
  return (await import(/* @vite-ignore */ href)) as Record<string, any>;
}

/** 규칙 파일 원문(JSON). 파일이 없으면 그 자체가 실패 까닭이다. */
function rulesText(): string {
  return readFileSync(RULES_PATH, 'utf8');
}
function rulesJson(): any {
  return JSON.parse(rulesText());
}

/** 시험용 환경 값. 실제 계정 ID·ARN을 저장소에 두지 않는다(12자리 계정 번호 없음). */
const TEST_ENV = {
  PEAKET_BREAK_GLASS_ROLE_ARN: 'arn:aws:iam::acct:role/peaket-break-glass',
  PEAKET_PROTECTED_KMS_KEY_IDS: 'key/protected-a,key/protected-b',
  PEAKET_PROTECTED_BUCKET_NAMES: 'peaket-audit-logs,peaket-evidence',
  PEAKET_OPS_SECURITY_GROUP_IDS: 'sg-ops,sg-ops-alt',
};

const RULE_IDS = [
  'waf-blocked',
  'waf-console-ip-denied',
  'waf-rate-limit',
  'waf-count-mode',
  'waf-bot-control',
  'cloudtrail-root-activity',
  'cloudtrail-trail-tampered',
  'cloudtrail-break-glass-used',
  'cloudtrail-protected-kms-disabled',
  'cloudtrail-protected-kms-policy-change',
  'cloudtrail-iam-change',
  'cloudtrail-log-bucket-change',
  'cloudtrail-security-group-change',
  'cloudtrail-console-login-without-mfa',
] as const;

const METRICS: Record<string, string> = {
  'waf-blocked': 'blocked',
  'waf-console-ip-denied': 'console_ip_denied',
  'waf-rate-limit': 'rate_limit',
  'waf-count-mode': 'count_mode',
  'waf-bot-control': 'bot_control',
  'cloudtrail-root-activity': 'root_activity',
  'cloudtrail-trail-tampered': 'trail_tampered',
  'cloudtrail-break-glass-used': 'break_glass_used',
  'cloudtrail-protected-kms-disabled': 'protected_kms_disabled',
  'cloudtrail-protected-kms-policy-change': 'protected_kms_policy_change',
  'cloudtrail-iam-change': 'iam_change',
  'cloudtrail-log-bucket-change': 'log_bucket_change',
  'cloudtrail-security-group-change': 'security_group_change',
  'cloudtrail-console-login-without-mfa': 'console_login_without_mfa',
};

const THRESHOLDS: Record<string, number> = {
  'waf-blocked': 100,
  'waf-console-ip-denied': 20,
  'waf-rate-limit': 50,
  'waf-count-mode': 500,
  'waf-bot-control': 200,
  'cloudtrail-root-activity': 1,
  'cloudtrail-trail-tampered': 1,
  'cloudtrail-break-glass-used': 1,
  'cloudtrail-protected-kms-disabled': 1,
  'cloudtrail-protected-kms-policy-change': 1,
  'cloudtrail-iam-change': 1,
  'cloudtrail-log-bucket-change': 1,
  'cloudtrail-security-group-change': 1,
  'cloudtrail-console-login-without-mfa': 1,
};

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function ruleById(rules: any, id: string): any {
  return (rules.rules as any[]).find((r) => r.id === id);
}

describe('S441-01 (BOT-140) 보안 감사 규칙 파일', () => {
  test('S441-01 ① 규칙 파일은 창(5분·1분)과 규칙 14개( WAF 5·CloudTrail 9)를 담는다', async () => {
    const { loadAuditRules } = await auditModule();
    const rules = loadAuditRules(rulesJson(), TEST_ENV) as any;

    expect(rules.version).toBe(1);
    expect(rules.windowSeconds).toEqual({ waf: 300, cloudtrail: 60 });
    expect((rules.rules as any[]).map((r) => r.id).sort()).toEqual([...RULE_IDS].sort());
    expect((rules.rules as any[]).filter((r) => r.source === 'waf')).toHaveLength(5);
    expect((rules.rules as any[]).filter((r) => r.source === 'cloudtrail')).toHaveLength(9);
  });

  test('S441-01 ② 규칙 id는 정규식·유일하고 metric·source·groupBy가 표(3.1·3.2)와 같다', async () => {
    const { loadAuditRules } = await auditModule();
    const rules = loadAuditRules(rulesJson(), TEST_ENV) as any;
    const ids = (rules.rules as any[]).map((r) => r.id);

    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of rules.rules as any[]) {
      expect(rule.id).toMatch(/^[a-z][a-z0-9-]{1,40}$/);
      expect(['waf', 'cloudtrail']).toContain(rule.source);
      expect(rule.metric).toBe(METRICS[rule.id]);
      expect(rule.threshold).toBe(THRESHOLDS[rule.id]);
      expect(rule.enabled).toBe(true);
      // groupBy는 webacl만 허용한다. 표에서 webacl 단위로 세는 것은 waf-blocked 하나다.
      expect(rule.groupBy).toBe(rule.id === 'waf-blocked' ? 'webacl' : undefined);
    }
  });

  test('S441-01 ③ where 값은 문자열 배열 또는 {not: 배열}이고, 모르는 키·연산자·groupBy는 exitCode 2로 거절한다', async () => {
    const { loadAuditRules } = await auditModule();
    const raw = rulesJson();

    // 실제 파일의 where는 두 꼴만 쓴다(배열 또는 {not}).
    for (const rule of raw.rules as any[]) {
      for (const value of Object.values(rule.where ?? {})) {
        if (Array.isArray(value)) {
          expect(value.every((v) => typeof v === 'string' && v.length > 0)).toBe(true);
        } else {
          expect(value).toHaveProperty('not');
          expect(Array.isArray((value as any).not)).toBe(true);
        }
      }
    }

    const cases: Array<[string, (r: any) => void, RegExp]> = [
      [
        '중복 id',
        (r) => {
          r.rules.push(clone(r.rules[0]));
        },
        /중복|unique|id/i,
      ],
      [
        'id 정규식',
        (r) => {
          r.rules[0].id = 'WAF Blocked!';
        },
        /id|정규식|형식/i,
      ],
      [
        '임계값 0',
        (r) => {
          r.rules[0].threshold = 0;
        },
        /threshold|임계값/i,
      ],
      [
        '모르는 source',
        (r) => {
          r.rules[0].source = 'cloudwatch';
        },
        /source/i,
      ],
      [
        '모르는 where 키',
        (r) => {
          r.rules[0].where = { responseElements: ['x'] } as any;
        },
        /where|키|key/i,
      ],
      [
        '모르는 연산자',
        (r) => {
          r.rules[0].where = { action: { prefix: ['BLOCK'] } } as any;
        },
        /연산자|operator|where/i,
      ],
      [
        'groupBy 다른 값',
        (r) => {
          r.rules[0].groupBy = 'clientIp';
        },
        /groupBy|webacl/i,
      ],
      [
        '빈 rules',
        (r) => {
          r.rules = [];
        },
        /rules|규칙/i,
      ],
    ];

    for (const [label, mutate, message] of cases) {
      const broken = clone(raw);
      mutate(broken);
      expect(() => loadAuditRules(broken, TEST_ENV), label).toThrow(message);
      try {
        loadAuditRules(broken, TEST_ENV);
      } catch (err: any) {
        // 규칙·설정 오류는 일회 진입점에서 끝 코드 2다(계획 §5.3).
        expect(err.exitCode, label).toBe(2);
      }
    }
  });

  test('S441-01 ④ ${PEAKET_...} 자리는 환경 값으로 바뀌고, 값이 없으면 그 규칙만 꺼진다(rule_enabled 0)', async () => {
    const { loadAuditRules } = await auditModule();
    const raw = rulesJson();

    // 원문에는 계정 값 대신 자리만 있다.
    const text = rulesText();
    for (const name of [
      'PEAKET_BREAK_GLASS_ROLE_ARN',
      'PEAKET_PROTECTED_KMS_KEY_IDS',
      'PEAKET_PROTECTED_BUCKET_NAMES',
      'PEAKET_OPS_SECURITY_GROUP_IDS',
    ]) {
      expect(text).toContain('${' + name + '}');
    }

    const resolved = loadAuditRules(raw, TEST_ENV) as any;
    const breakGlass = ruleById(resolved, 'cloudtrail-break-glass-used');
    expect(breakGlass.enabled).toBe(true);
    expect(JSON.stringify(breakGlass.where)).toContain(TEST_ENV.PEAKET_BREAK_GLASS_ROLE_ARN);
    // 쉼표로 준 목록은 여러 값으로 나뉜다.
    const kms = ruleById(resolved, 'cloudtrail-protected-kms-disabled');
    expect(JSON.stringify(kms.where)).toContain('key/protected-a');
    expect(JSON.stringify(kms.where)).toContain('key/protected-b');

    // 값이 비면 그 규칙은 꺼지고, 다른 규칙은 켜진 채로 남는다.
    const disabled = loadAuditRules(raw, { ...TEST_ENV, PEAKET_BREAK_GLASS_ROLE_ARN: '' }) as any;
    expect(ruleById(disabled, 'cloudtrail-break-glass-used').enabled).toBe(false);
    expect(ruleById(disabled, 'cloudtrail-iam-change').enabled).toBe(true);

    const allEmpty = loadAuditRules(raw, {}) as any;
    for (const id of [
      'cloudtrail-break-glass-used',
      'cloudtrail-protected-kms-disabled',
      'cloudtrail-protected-kms-policy-change',
      'cloudtrail-log-bucket-change',
      'cloudtrail-security-group-change',
    ]) {
      expect(ruleById(allEmpty, id).enabled, id).toBe(false);
    }
  });

  test('S441-01 ⑤ 규칙 파일에 12자리 계정 ID·AKIA·계정이 박힌 ARN이 없다', async () => {
    const text = rulesText();

    expect(text).not.toMatch(/(?<!\d)\d{12}(?!\d)/);
    expect(text).not.toMatch(/\bAKIA[0-9A-Z]{16}\b/);
    expect(text).not.toMatch(/arn:aws:[^"\s]*:\d{12}:/);
    // 자리 표시가 아닌 arn:aws: 문자열 자체도 두지 않는다.
    expect(text).not.toMatch(/arn:aws:/);
  });

  test('S441-01 ⑥ version·windowSeconds가 틀리면 exitCode 2다', async () => {
    const { loadAuditRules } = await auditModule();
    const raw = rulesJson();

    for (const [label, broken] of [
      ['version', { ...clone(raw), version: 2 }],
      ['window waf 0', { ...clone(raw), windowSeconds: { waf: 0, cloudtrail: 60 } }],
      ['window cloudtrail -1', { ...clone(raw), windowSeconds: { waf: 300, cloudtrail: -1 } }],
      ['rules 없음', { ...clone(raw), rules: undefined }],
    ] as Array<[string, any]>) {
      expect(() => loadAuditRules(broken, TEST_ENV), label).toThrow();
      try {
        loadAuditRules(broken, TEST_ENV);
      } catch (err: any) {
        expect(err.exitCode, label).toBe(2);
      }
    }
  });
});
