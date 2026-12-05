// Pushgateway 밀기 시험(F-09-6-t1, BOT-140, 시험 S441-08).
// 정본: docs/review/plans/F-09-6-t1.md §5.2·§5.3, ADR-0441 결정 3, docs/observability.md §5·§8.
// 실제 Pushgateway에 닿지 않는다. fetch를 가짜로 넣어 URL·grouping key·본문·실패만 본다.
// 구현 전에는 src/modules/security-audit/index.js가 없어 모든 시험이 'Cannot find module'로 실패한다.
import { describe, expect, test } from 'vitest';

async function auditModule(): Promise<Record<string, any>> {
  const href = new URL('../src/modules/security-audit/index.js', import.meta.url).href;
  return (await import(/* @vite-ignore */ href)) as Record<string, any>;
}

const SAMPLES = [
  { name: 'security_audit_window_events', labels: { source: 'waf', rule: 'blocked', webacl: 'queue-api' }, value: 101 },
  { name: 'security_audit_rule_enabled', labels: { source: 'waf', rule: 'blocked' }, value: 1 },
];

function fakeFetch(status = 200) {
  const calls: Array<{ url: string; init: any }> = [];
  const fetch = async (url: string, init: any) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, text: async () => '' };
  };
  return { fetch, calls };
}

describe('S441-08 (BOT-140) Pushgateway 밀기', () => {
  test('S441-08 ⑤ source별 grouping key로 PUT하고 Prometheus 본문을 보낸다', async () => {
    const { PushgatewayWriter } = await auditModule();
    const { fetch, calls } = fakeFetch();
    const writer = new PushgatewayWriter({ baseUrl: 'http://pushgateway.example:9091', fetch });

    await writer.push('waf', SAMPLES);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://pushgateway.example:9091/metrics/job/security-audit/source/waf');
    expect(calls[0].init.method).toBe('PUT');
    expect(String(calls[0].init.headers?.['content-type'] ?? calls[0].init.headers?.['Content-Type'])).toContain('text/plain');
    const body = String(calls[0].init.body ?? '');
    expect(body).toContain('security_audit_window_events{source="waf",rule="blocked",webacl="queue-api"} 101');
    expect(body).toContain('security_audit_rule_enabled{source="waf",rule="blocked"} 1');
    expect(body.endsWith('\n')).toBe(true);
  });

  test('S441-08 ⑥ base URL의 끝 슬래시를 정리하고 cloudtrail은 다른 그룹으로 밀어 서로 지우지 않는다', async () => {
    const { PushgatewayWriter } = await auditModule();
    const { fetch, calls } = fakeFetch();
    const writer = new PushgatewayWriter({ baseUrl: 'http://pushgateway.example:9091/', fetch });

    await writer.push('waf', SAMPLES);
    await writer.push('cloudtrail', [{ name: 'security_audit_rule_enabled', labels: { source: 'cloudtrail', rule: 'iam_change' }, value: 1 }]);

    expect(calls.map((c) => c.url)).toEqual([
      'http://pushgateway.example:9091/metrics/job/security-audit/source/waf',
      'http://pushgateway.example:9091/metrics/job/security-audit/source/cloudtrail',
    ]);
  });

  test('S441-08 ⑦ 2xx가 아니면 상태 코드를 담아 실패한다', async () => {
    const { PushgatewayWriter } = await auditModule();
    const { fetch } = fakeFetch(500);
    const writer = new PushgatewayWriter({ baseUrl: 'http://pushgateway.example:9091', fetch });

    await expect(writer.push('waf', SAMPLES)).rejects.toThrow(/500/);
  });

  test('S441-08 ⑧ 네트워크 오류는 그대로 실패로 올린다(고정 대기·재시도 없음)', async () => {
    const { PushgatewayWriter } = await auditModule();
    let calls = 0;
    const writer = new PushgatewayWriter({
      baseUrl: 'http://pushgateway.example:9091',
      fetch: async () => {
        calls += 1;
        throw new Error('ECONNREFUSED');
      },
    });

    await expect(writer.push('waf', SAMPLES)).rejects.toThrow(/ECONNREFUSED/);
    expect(calls).toBe(1);
  });

  test('S441-08 ⑨ IP 원문·ARN·계정 ID가 라벨에 있으면 밀지 않는다', async () => {
    const { PushgatewayWriter } = await auditModule();
    const { fetch, calls } = fakeFetch();
    const writer = new PushgatewayWriter({ baseUrl: 'http://pushgateway.example:9091', fetch });

    for (const bad of [
      { name: 'security_audit_window_events', labels: { source: 'waf', rule: 'blocked', clientIp: '198.51.100.23' }, value: 1 },
      { name: 'security_audit_window_events', labels: { source: 'waf', rule: 'blocked', webacl: 'arn:aws:wafv2:ap-northeast-2:acct:regional/webacl/queue-api/1' }, value: 1 },
      { name: 'security_audit_window_events', labels: { source: 'cloudtrail', rule: 'iam_change', arn: 'arn:aws:iam::acct:user/ops' }, value: 1 },
    ]) {
      await expect(writer.push('waf', [bad])).rejects.toThrow();
    }
    expect(calls).toHaveLength(0);
  });

  test('S441-08 ⑩ 라벨 값의 따옴표·역슬래시를 본문에서 이스케이프한다', async () => {
    const { PushgatewayWriter } = await auditModule();
    const { fetch, calls } = fakeFetch();
    const writer = new PushgatewayWriter({ baseUrl: 'http://pushgateway.example:9091', fetch });

    await writer.push('waf', [{ name: 'security_audit_rule_enabled', labels: { source: 'waf', rule: 'a"b\\c' }, value: 1 }]);
    expect(String(calls[0].init.body)).toContain('rule="a\\"b\\\\c"');
  });
});
