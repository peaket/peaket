// WAF S3 로그·CloudTrail LookupEvents 어댑터와 스캔 한 번의 시험(F-09-6-t1, BOT-140, 시험 S441-06~S441-08).
// 정본: docs/review/plans/F-09-6-t1.md §2·§5.2·§5.3, docs/observability.md §9, ADR-0139 결정 8, ADR-0441 결정 1·2·3.
// AWS를 부르지 않는다. S3·CloudTrail 클라이언트는 좁은 가짜 포트이고, Pushgateway는 콜백 가짜다.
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

function loadedRules(): any {
  // 시험은 모듈의 규칙 해석기를 거치지 않고 원문만 쓴다. 실제 해석은 security-audit-rules.test.ts가 본다.
  return JSON.parse(readFileSync(RULES_PATH, 'utf8'));
}
function wafLines(): string[] {
  return readFileSync(join(FIXTURES, 'waf', 'mixed.jsonl'), 'utf8').split(/\r?\n/);
}
function cloudTrailEvents(): any[] {
  return JSON.parse(readFileSync(join(FIXTURES, 'cloudtrail', 'events.json'), 'utf8'));
}

/** S3WafLogSource가 받는 좁은 포트. 실제 S3 SDK 래퍼는 구현 몫이다. */
class FakeWafLogStore {
  constructor(
    public objects: Array<{ key: string; lastModifiedMs: number; body: Uint8Array }>,
    public failGet = false,
  ) {}
  async list(prefix: string): Promise<Array<{ key: string; lastModifiedMs: number }>> {
    return this.objects.filter((o) => o.key.startsWith(prefix)).map(({ key, lastModifiedMs }) => ({ key, lastModifiedMs }));
  }
  async get(key: string): Promise<Uint8Array> {
    if (this.failGet) throw new Error('AccessDenied');
    const found = this.objects.find((o) => o.key === key);
    if (!found) throw new Error(`NoSuchKey ${key}`);
    return found.body;
  }
}

function page(events: any[], nextToken?: string) {
  return {
    Events: events.map((e) => ({ CloudTrailEvent: typeof e === 'string' ? e : JSON.stringify(e) })),
    ...(nextToken ? { NextToken: nextToken } : {}),
  };
}

function fakeCloudTrail(pages: any[]) {
  const calls: any[] = [];
  let index = 0;
  return {
    calls,
    async lookupEvents(input: any) {
      calls.push(input);
      const value = pages[Math.min(index, pages.length - 1)];
      index += 1;
      return value;
    },
  };
}

describe('S441-06 (BOT-140) WAF S3 로그 어댑터', () => {
  test('S441-06 ① 접두사·창 안 오브젝트만 나열하고 gzip과 평문 JSONL을 모두 읽는다', async () => {
    const { S3WafLogSource } = await auditModule();
    const gzBody = readFileSync(join(FIXTURES, 'waf', 'gzip.jsonl.gz'));
    const gzLines = readFileSync(join(FIXTURES, 'waf', 'gzip.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean);
    const plainLine = JSON.stringify({ timestamp: 1500, action: 'COUNT', terminatingRuleId: 'common' });
    const store = new FakeWafLogStore([
      { key: 'AWSLogs/a/2026/12/05/12/a.jsonl.gz', lastModifiedMs: 1200, body: gzBody },
      { key: 'AWSLogs/a/2026/12/05/12/b.jsonl', lastModifiedMs: 1400, body: Buffer.from(`${plainLine}\n`) },
      { key: 'AWSLogs/a/2026/12/05/11/old.jsonl.gz', lastModifiedMs: 500, body: gzBody },
      { key: 'AWSLogs/a/2026/12/05/13/future.jsonl.gz', lastModifiedMs: 5000, body: gzBody },
      { key: 'Other/a.jsonl', lastModifiedMs: 1200, body: Buffer.from(`${plainLine}\n`) },
    ]);
    const source = new S3WafLogSource({ store, prefix: 'AWSLogs/a/' });

    const result = await source.readWindow({ fromMs: 1000, toMs: 2000 });
    expect(result.objects).toBe(2);
    expect(result.lines).toEqual([...gzLines, plainLine]);
  });

  test('S441-06 ② 창 안 오브젝트가 없으면 성공(0건)이고, 읽기 권한 오류·깨진 gzip은 실패한다', async () => {
    const { S3WafLogSource } = await auditModule();

    const empty = new S3WafLogSource({ store: new FakeWafLogStore([]), prefix: 'AWSLogs/a/' });
    await expect(empty.readWindow({ fromMs: 1000, toMs: 2000 })).resolves.toEqual({ objects: 0, lines: [] });

    const denied = new S3WafLogSource({
      store: new FakeWafLogStore([{ key: 'AWSLogs/a/a.jsonl', lastModifiedMs: 1200, body: Buffer.from('') }], true),
      prefix: 'AWSLogs/a/',
    });
    await expect(denied.readWindow({ fromMs: 1000, toMs: 2000 })).rejects.toThrow(/AccessDenied/);

    const broken = new S3WafLogSource({
      store: new FakeWafLogStore([{ key: 'AWSLogs/a/a.jsonl.gz', lastModifiedMs: 1200, body: Buffer.from('not gzip') }]),
      prefix: 'AWSLogs/a/',
    });
    await expect(broken.readWindow({ fromMs: 1000, toMs: 2000 })).rejects.toThrow();
  });
});

describe('S441-07 (BOT-140) CloudTrail LookupEvents 어댑터', () => {
  test('S441-07 ① 지역 둘을 읽고 NextToken 페이지를 따라가며 CloudTrailEvent JSON을 푼다', async () => {
    const { CloudTrailLookupSource } = await auditModule();
    const events = cloudTrailEvents();
    const first = fakeCloudTrail([page([events[0]], 'next-1'), page([events[1]])]);
    const second = fakeCloudTrail([page([events[2], 'not-json'])]);

    const source = new CloudTrailLookupSource({ clients: { 'ap-northeast-2': first, 'us-east-1': second } });
    const result = await source.readWindow({ fromMs: 1000, toMs: 2000 });

    expect(result.events).toHaveLength(3);
    expect(result.events[0]).toMatchObject({ eventName: 'ConsoleLogin' });
    expect(result.events[1]).toMatchObject({ eventName: 'ConsoleLogin' });
    expect(result.events[2]).toMatchObject({ eventName: 'ConsoleLogin' });
    // 깨진 CloudTrailEvent는 건너뛰고 수에 남긴다.
    expect(result.skipped).toBe(1);
    expect(result.pages).toBe(3);
    // 두 번째 페이지는 NextToken을 그대로 넘긴다.
    expect(first.calls).toHaveLength(2);
    expect(first.calls[1]).toMatchObject({ NextToken: 'next-1' });
    // 창은 두 지역 모두에 같은 시각으로 넘긴다.
    for (const call of [...first.calls, ...second.calls]) {
      expect(new Date(call.StartTime).getTime()).toBe(1000);
      expect(new Date(call.EndTime).getTime()).toBe(2000);
    }
  });

  test('S441-07 ② 한 지역이 실패해도 다른 지역 이벤트를 읽고 오류를 지역과 함께 돌려준다', async () => {
    const { CloudTrailLookupSource } = await auditModule();
    const events = cloudTrailEvents();
    const ok = fakeCloudTrail([page([events[0]])]);
    const bad = {
      async lookupEvents() {
        throw new Error('ThrottlingException');
      },
    };
    const source = new CloudTrailLookupSource({ clients: { 'ap-northeast-2': ok, 'us-east-1': bad } });

    const result = await source.readWindow({ fromMs: 1000, toMs: 2000 });
    expect(result.events).toHaveLength(1);
    expect(result.errors).toEqual([{ region: 'us-east-1', message: 'ThrottlingException' }]);
  });
});

describe('S441-08 (BOT-140) 스캔 한 번', () => {
  test('S441-08 ① 성공하면 창 건수·rule_enabled·scan_result·scan_records·last_success를 source 그룹으로 민다', async () => {
    const { loadAuditRules, scanWafLogs } = await auditModule();
    const pushed: Array<{ source: string; samples: any[] }> = [];
    const source = { async readWindow() { return { objects: 1, lines: wafLines() }; } };
    const nowMs = 1765000100000;

    const outcome = await scanWafLogs({
      source,
      rules: loadAuditRules(loadedRules(), TEST_ENV),
      push: async (name: string, samples: any[]) => pushed.push({ source: name, samples }),
      nowMs,
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.result).toBe('success');
    expect(pushed).toHaveLength(1);
    expect(pushed[0].source).toBe('waf');
    const sample = (name: string, labels: Record<string, string> = {}) =>
      pushed[0].samples.find((s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels?.[k] === v));
    // 탐지의 핵심 게이지: 창 건수와 규칙 켜짐이 없으면 성공 스캔이 아니다.
    expect(sample('security_audit_window_events', { source: 'waf', rule: 'blocked' })?.value).toBe(1);
    expect(sample('security_audit_rule_enabled', { source: 'waf', rule: 'blocked' })?.value).toBe(1);
    expect(sample('security_audit_scan_result', { result: 'success' })?.value).toBe(1);
    expect(sample('security_audit_scan_last_success_timestamp_seconds')?.value).toBe(nowMs / 1000);
    expect(sample('security_audit_scan_records', { result: 'read' })?.value).toBe(10);
    expect(sample('security_audit_scan_records', { result: 'skipped' })?.value).toBe(2);
    expect(sample('security_audit_scan_records', { result: 'error' })?.value).toBe(0);
  });

  test('S441-08 ①-2 CloudTrail 성공 스캔도 window_events·rule_enabled·scan_records를 민다', async () => {
    const { loadAuditRules, scanCloudTrail } = await auditModule();
    const events = cloudTrailEvents();
    const pushed: Array<{ source: string; samples: any[] }> = [];
    const nowMs = 1765000100000;

    const outcome = await scanCloudTrail({
      source: { async readWindow() { return { events, pages: 1, skipped: 0, errors: [] }; } },
      rules: loadAuditRules(loadedRules(), TEST_ENV),
      push: async (name: string, samples: any[]) => pushed.push({ source: name, samples }),
      nowMs,
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.result).toBe('success');
    expect(pushed).toHaveLength(1);
    expect(pushed[0].source).toBe('cloudtrail');
    const sample = (name: string, labels: Record<string, string> = {}) =>
      pushed[0].samples.find((s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels?.[k] === v));
    expect(sample('security_audit_window_events', { source: 'cloudtrail', rule: 'root_activity' })?.value).toBe(1);
    expect(sample('security_audit_rule_enabled', { source: 'cloudtrail', rule: 'root_activity' })?.value).toBe(1);
    expect(sample('security_audit_scan_result', { result: 'success' })?.value).toBe(1);
    expect(sample('security_audit_scan_last_success_timestamp_seconds')?.value).toBe(nowMs / 1000);
    expect(sample('security_audit_scan_records', { result: 'read' })?.value).toBe(events.length);
    expect(sample('security_audit_scan_records', { result: 'skipped' })?.value).toBe(0);
    expect(sample('security_audit_scan_records', { result: 'error' })?.value).toBe(0);
  });

  test('S441-08 ② S3·CloudTrail 읽기가 실패하면 실패 지표를 먼저 밀고 끝 코드 1이다', async () => {
    const { loadAuditRules, scanWafLogs, scanCloudTrail } = await auditModule();
    const rules = loadAuditRules(loadedRules(), TEST_ENV);

    const wafPush: any[] = [];
    const waf = await scanWafLogs({
      source: { async readWindow() { throw new Error('AccessDenied'); } },
      rules,
      push: async (name: string, samples: any[]) => wafPush.push({ name, samples }),
      nowMs: 1000,
    });
    expect(waf.exitCode).toBe(1);
    expect(wafPush).toHaveLength(1);
    expect(wafPush[0].samples.find((s: any) => s.name === 'security_audit_scan_result' && s.labels.result === 'failure')?.value).toBe(1);

    const trailPush: any[] = [];
    const trail = await scanCloudTrail({
      source: { async readWindow() { return { events: [], pages: 1, skipped: 0, errors: [{ region: 'us-east-1', message: 'ThrottlingException' }] }; } },
      rules,
      push: async (name: string, samples: any[]) => trailPush.push({ name, samples }),
      nowMs: 1000,
    });
    expect(trail.exitCode).toBe(1);
    expect(trailPush[0].samples.find((s: any) => s.name === 'security_audit_scan_result' && s.labels.result === 'failure')?.value).toBe(1);
  });

  test('S441-08 ③ Pushgateway 밀기가 실패하면 끝 코드 1이고 다시 밀지 않는다', async () => {
    const { loadAuditRules, scanWafLogs } = await auditModule();
    let calls = 0;
    const outcome = await scanWafLogs({
      source: { async readWindow() { return { objects: 1, lines: wafLines() }; } },
      rules: loadAuditRules(loadedRules(), TEST_ENV),
      push: async () => {
        calls += 1;
        throw new Error('pushgateway 500');
      },
      nowMs: 1000,
    });
    expect(outcome.exitCode).toBe(1);
    expect(calls).toBe(1);
  });

  test('S441-08 ④ 잘못된 규칙은 스캔을 시작하지 않고 exitCode 2이며 읽기·푸시가 0이다', async () => {
    const { loadAuditRules, scanWafLogs } = await auditModule();
    const broken = loadedRules();
    broken.rules[0].threshold = 0;
    try {
      loadAuditRules(broken, TEST_ENV);
      throw new Error('틀린 규칙을 통과시켰다');
    } catch (err: any) {
      expect(err.exitCode).toBe(2);
    }

    // 규칙 해석을 건너뛰고 scanWafLogs에 틀린 규칙을 바로 줘도 시작하지 않아야 한다.
    let reads = 0;
    let pushes = 0;
    const outcome = await scanWafLogs({
      source: {
        async readWindow() {
          reads += 1;
          return { objects: 1, lines: wafLines() };
        },
      },
      rules: { ...broken, rules: [{ ...broken.rules[0], threshold: 0, enabled: true }] },
      push: async () => {
        pushes += 1;
      },
      nowMs: 1000,
    });
    expect(outcome.exitCode).toBe(2);
    expect(reads).toBe(0);
    expect(pushes).toBe(0);
  });
});
