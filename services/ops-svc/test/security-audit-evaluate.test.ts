// WAF 로그·CloudTrail 이벤트의 순수 평가기 시험(F-09-6-t1, BOT-140, 시험 S441-02~S441-05).
// 정본: docs/review/plans/F-09-6-t1.md §3.1·§3.2·§5.2, docs/observability.md §5·§8·§9,
//   docs/security/asvs/auth.md 고시 제6조 제1항, ADR-0053 결정 1, ADR-0171 결정 1, ADR-0441 결정 5·6.
// 단언 값은 deploy/security/audit-rules.json과 test/fixtures/security-audit/의 고정 줄에서 온다.
// 구현 전에는 src/modules/security-audit/index.js가 없어 모든 시험이 'Cannot find module'로 실패한다.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const RULES_PATH = join(REPO, 'deploy', 'security', 'audit-rules.json');
const FIXTURES = join(HERE, 'fixtures', 'security-audit');

async function auditModule(): Promise<Record<string, any>> {
  const href = new URL('../src/modules/security-audit/index.js', import.meta.url).href;
  return (await import(/* @vite-ignore */ href)) as Record<string, any>;
}

const TEST_ENV = {
  PEAKET_BREAK_GLASS_ROLE_ARN: 'arn:aws:iam::acct:role/peaket-break-glass',
  PEAKET_PROTECTED_KMS_KEY_IDS: 'key/protected-a,key/protected-b',
  PEAKET_PROTECTED_BUCKET_NAMES: 'peaket-audit-logs,peaket-evidence',
  PEAKET_OPS_SECURITY_GROUP_IDS: 'sg-ops,sg-ops-alt',
};

function rules(): any {
  return JSON.parse(readFileSync(RULES_PATH, 'utf8'));
}
function wafLines(): string[] {
  return readFileSync(join(FIXTURES, 'waf', 'mixed.jsonl'), 'utf8').split(/\r?\n/);
}
function cloudTrailEvents(): any[] {
  return JSON.parse(readFileSync(join(FIXTURES, 'cloudtrail', 'events.json'), 'utf8'));
}

/** 지표 한 점. 같은 이름·라벨이 여럿이면 첫 점을 본다. */
function sample(result: any, name: string, labels: Record<string, string> = {}): any {
  const found = (result.samples as any[]).find(
    (s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels?.[k] === v),
  );
  expect(found, `${name} ${JSON.stringify(labels)} 점이 없다: ${JSON.stringify(result.samples)}`).toBeTruthy();
  return found;
}
function count(result: any, source: string, rule: string): number {
  return sample(result, 'security_audit_window_events', { source, rule }).value;
}
function enabled(result: any, source: string, rule: string): number {
  return sample(result, 'security_audit_rule_enabled', { source, rule }).value;
}

describe('S441-02 (BOT-140) WAF 로그 분류', () => {
  test('S441-02 ① 허용(ALLOW)은 0이고 차단·관제 IP·rate·세기·봇을 표(3.1)대로 센다', async () => {
    const { loadAuditRules, evaluateWaf } = await auditModule();
    const result = evaluateWaf(wafLines(), loadAuditRules(rules(), TEST_ENV));

    expect(count(result, 'waf', 'blocked')).toBe(1); // common BLOCK 하나. ALLOW·console-allowlist·rate는 빠진다
    expect(count(result, 'waf', 'console_ip_denied')).toBe(1); // screen-partner-console의 console-allowlist BLOCK
    expect(count(result, 'waf', 'rate_limit')).toBe(2); // rate BLOCK + rate COUNT
    expect(count(result, 'waf', 'count_mode')).toBe(2); // ip-reputation COUNT + common COUNT
    expect(count(result, 'waf', 'bot_control')).toBe(1); // bot-control COUNT
    expect(result.unknownRuleRecords).toBe(1); // mystery-rule COUNT 하나
    expect(sample(result, 'security_audit_unknown_rule_records', { source: 'waf' }).value).toBe(1);
  });

  test('S441-02 ② 깨진 JSON 줄·빈 줄은 건너뛰고 read/skipped 수에 남긴다', async () => {
    const { loadAuditRules, evaluateWaf } = await auditModule();
    const result = evaluateWaf(wafLines(), loadAuditRules(rules(), TEST_ENV));

    // fixture의 마지막 두 줄이 깨진 JSON과 빈 줄이다.
    expect(result.skipped).toBe(2);
    expect(result.read).toBe(10);
    expect(count(result, 'waf', 'blocked')).toBe(1);
  });

  test('S441-02 ③ webaclId ARN은 마지막 이름만 라벨로 쓰고 계정 ID·ARN을 남기지 않는다', async () => {
    const { loadAuditRules, evaluateWaf } = await auditModule();
    const result = evaluateWaf(wafLines(), loadAuditRules(rules(), TEST_ENV));

    const blocked = sample(result, 'security_audit_window_events', { source: 'waf', rule: 'blocked' });
    expect(blocked.labels.webacl).toBe('queue-api');

    const text = JSON.stringify(result);
    expect(text).not.toContain('arn:aws');
    expect(text).not.toContain('acct');
    expect(text).not.toContain('198.51.100.23');
    expect(text).not.toContain('2001:db8:abcd:12');
    expect(text).not.toContain('?token=');
    expect(text).not.toContain('Cookie');
  });

  test('S441-02 ④ where의 여러 키는 AND라 bot-control BLOCK은 action=COUNT인 bot 규칙에 세지 않는다', async () => {
    const { loadAuditRules, evaluateWaf } = await auditModule();
    const lines = [
      ...wafLines(),
      JSON.stringify({
        timestamp: 1765000020000,
        webaclId: 'arn:aws:wafv2:ap-northeast-2:acct:regional/webacl/queue-api/0001',
        terminatingRuleId: 'bot-control',
        action: 'BLOCK',
        httpRequest: { clientIp: '198.51.100.90', host: 'queue.peaket.example', uri: '/v1/queue/join' },
      }),
    ];
    const result = evaluateWaf(lines, loadAuditRules(rules(), TEST_ENV));
    // fixture의 common BLOCK 하나 + 방금 더한 bot-control BLOCK 하나. waf-blocked는 console-allowlist·rate만 뺀다.
    expect(count(result, 'waf', 'blocked')).toBe(2);
    // fixture의 COUNT 하나만 센다. BLOCK은 bot_control 규칙의 action 조건에 맞지 않는다.
    expect(count(result, 'waf', 'bot_control')).toBe(1);
  });
});

describe('S441-03 (BOT-140) CloudTrail 이벤트 분류', () => {
  test('S441-03 ① root·추적 변경·비상 접근·보호 KMS·IAM·버킷·보안 그룹·MFA 없음 로그인을 각 1건으로 세고, 규칙이 다른 실패 이벤트도 0으로 둔다', async () => {
    const { loadAuditRules, evaluateCloudTrail } = await auditModule();
    const events = cloudTrailEvents();
    const result = evaluateCloudTrail(events, loadAuditRules(rules(), TEST_ENV));

    // 실패한 위험 변경은 성공한 변경으로 세지 않는다(계획 §3.2). 실패 이벤트가 여러 규칙에 흩어져 있다.
    const failed = events.filter((e) => e.errorCode === 'AccessDenied');
    expect(failed.map((e) => e.eventName).sort()).toEqual(['CreateAccessKey', 'DisableKey', 'StopLogging']);

    expect(count(result, 'cloudtrail', 'root_activity')).toBe(1);
    expect(count(result, 'cloudtrail', 'trail_tampered')).toBe(1);
    expect(count(result, 'cloudtrail', 'break_glass_used')).toBe(1);
    expect(count(result, 'cloudtrail', 'protected_kms_disabled')).toBe(1);
    expect(count(result, 'cloudtrail', 'protected_kms_policy_change')).toBe(1);
    expect(count(result, 'cloudtrail', 'iam_change')).toBe(1);
    expect(count(result, 'cloudtrail', 'log_bucket_change')).toBe(1);
    expect(count(result, 'cloudtrail', 'security_group_change')).toBe(1);
    expect(count(result, 'cloudtrail', 'console_login_without_mfa')).toBe(1);
    // 무관 이벤트와 errorCode=AccessDenied로 실패한 변경은 세지 않는다.
    expect(result.unknownRuleRecords ?? 0).toBe(0);
  });

  test('S441-03 ② root ConsoleLogin과 IAMUser ConsoleLogin을 구분하고, MFAUsed=Yes는 MFA 경보에 넣지 않는다', async () => {
    const { loadAuditRules, evaluateCloudTrail } = await auditModule();
    const events = cloudTrailEvents();
    const result = evaluateCloudTrail(events, loadAuditRules(rules(), TEST_ENV));

    const root = events.find((e) => e.eventName === 'ConsoleLogin' && e.userIdentity?.type === 'Root');
    const mfaYes = events.find((e) => e.eventName === 'ConsoleLogin' && e.userIdentity?.type === 'IAMUser' && e.additionalEventData?.MFAUsed === 'Yes');
    expect(root).toBeTruthy();
    expect(mfaYes).toBeTruthy();
    expect(count(result, 'cloudtrail', 'root_activity')).toBe(1);
    expect(count(result, 'cloudtrail', 'console_login_without_mfa')).toBe(1);
  });

  test('S441-03 ③ 환경 값이 빈 비상 접근·KMS·버킷·보안 그룹 규칙은 AssumeRole·위험 변경이 있어도 0이고 enabled 0이다', async () => {
    const { loadAuditRules, evaluateCloudTrail } = await auditModule();
    // 값 없이 모든 ARN과 비교해 오탐을 내지 않는지 본다(계획 §9 실패 시나리오).
    const result = evaluateCloudTrail(cloudTrailEvents(), loadAuditRules(rules(), {}));

    for (const rule of ['break_glass_used', 'protected_kms_disabled', 'protected_kms_policy_change', 'log_bucket_change', 'security_group_change']) {
      expect(count(result, 'cloudtrail', rule), rule).toBe(0);
      expect(enabled(result, 'cloudtrail', rule), rule).toBe(0);
    }
    // 환경 값이 필요 없는 규칙은 그대로 센다.
    expect(count(result, 'cloudtrail', 'root_activity')).toBe(1);
    expect(count(result, 'cloudtrail', 'trail_tampered')).toBe(1);
    expect(count(result, 'cloudtrail', 'iam_change')).toBe(1);
  });

  test('S441-03 ④ 읽지 않는 칸(responseElements·resources)은 출력에 싣지 않는다', async () => {
    const { loadAuditRules, evaluateCloudTrail } = await auditModule();
    const events = cloudTrailEvents();
    const result = evaluateCloudTrail(events, loadAuditRules(rules(), TEST_ENV));

    const text = JSON.stringify(result);
    expect(text).not.toContain('DO-NOT-READ');
    expect(text).not.toContain('responseElements');
    expect(text).not.toContain('resources');
    expect(text).not.toContain('arn:aws');
  });
});

describe('S441-04 (BOT-140) 식별자 마스킹', () => {
  test('S441-04 ① IPv4는 /24, IPv6는 /48로 가린다', async () => {
    const { maskIp } = await auditModule();

    expect(maskIp('198.51.100.23')).toBe('198.51.100.0/24');
    expect(maskIp('203.0.113.255')).toBe('203.0.113.0/24');
    expect(maskIp('2001:db8:abcd:12:3456:789a:bcde:f012')).toBe('2001:db8:abcd::/48');
    expect(maskIp('2001:db8:ffff::1')).toBe('2001:db8:ffff::/48');
  });

  test('S441-04 ② 마스킹 값은 지표 라벨에 넣지 않고, WAF·CloudTrail 결과에 IP·ARN·경로 원문이 없다', async () => {
    const { loadAuditRules, evaluateWaf, evaluateCloudTrail } = await auditModule();
    const loaded = loadAuditRules(rules(), TEST_ENV);
    const waf = evaluateWaf(wafLines(), loaded);
    const trail = evaluateCloudTrail(cloudTrailEvents(), loaded);

    for (const result of [waf, trail]) {
      const labels = (result.samples as any[]).flatMap((s) => Object.keys(s.labels ?? {}));
      expect(labels).not.toContain('clientIp');
      expect(labels).not.toContain('client_ip');
      expect(labels).not.toContain('sourceIPAddress');
      expect(labels).not.toContain('source_ip');
      expect(labels).not.toContain('arn');
      const text = JSON.stringify(result.samples);
      expect(text).not.toMatch(/(?<!\d)(?:\d{1,3}\.){3}\d{1,3}(?!\d)/);
      expect(text).not.toMatch(/2001:db8:/);
      expect(text).not.toContain('arn:aws');
      expect(text).not.toContain('/v1/queue/join');
    }
  });
});

describe('S441-05 (BOT-140) 창·재실행', () => {
  test('S441-05 ① 같은 창을 두 번 읽어도 같은 게이지이고 누적 카운터(_total)가 없다', async () => {
    const { loadAuditRules, evaluateWaf, evaluateCloudTrail } = await auditModule();
    const loaded = loadAuditRules(rules(), TEST_ENV);

    const waf1 = evaluateWaf(wafLines(), loaded);
    const waf2 = evaluateWaf(wafLines(), loaded);
    expect(waf2).toEqual(waf1);

    const trail1 = evaluateCloudTrail(cloudTrailEvents(), loaded);
    const trail2 = evaluateCloudTrail(cloudTrailEvents(), loaded);
    expect(trail2).toEqual(trail1);

    for (const result of [waf1, waf2, trail1, trail2]) {
      for (const s of result.samples as any[]) expect(s.name).not.toMatch(/_total$/);
    }
  });

  test('S441-05 ② 줄 순서를 바꿔도 같은 값을 내고, 빈 입력은 모든 규칙 0이다', async () => {
    const { loadAuditRules, evaluateWaf } = await auditModule();
    const loaded = loadAuditRules(rules(), TEST_ENV);
    const lines = wafLines();
    const forward = evaluateWaf(lines, loaded);
    const reverse = evaluateWaf([...lines].reverse(), loaded);
    expect(reverse.samples).toEqual(forward.samples);

    const empty = evaluateWaf([], loaded);
    for (const rule of ['blocked', 'console_ip_denied', 'rate_limit', 'count_mode', 'bot_control']) {
      expect(count(empty, 'waf', rule), rule).toBe(0);
    }
    expect(empty.skipped).toBe(0);
  });
});
