// 감사 공개·감사 확인·만료 차단 정리 CronJob 셋의 정적 시험(RC-03, docs/features/control-tower.md §5·§7, ADR-0341·0348·0349).
// 실제 진입점을 부르고, 진입점이 꼭 요구하는 값을 빠뜨리지 않으며, 비밀을 Secret 참조로만 받고, 서비스 계정을 ops-svc와 나누는지 본다.
// 클러스터·Docker 없이 파일만 읽는다. 실행(저장소 루트): node --test tools/ci/control-cronjobs.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';

const url = (rel) => new URL(`../../${rel}`, import.meta.url);
const read = (rel) => readFileSync(url(rel), 'utf8');

/** 작업 → 일정, 진입점이 없으면 끝 코드 2로 멈추는 값(ops-svc 원본의 해당 설정 함수) */
const JOBS = {
  'audit-anchor': {
    schedule: '*/5 * * * *',
    needs: ['PEAKET_DATABASE_URL', 'PEAKET_AUDIT_CHECKPOINT_KMS_KEY_ID', 'PEAKET_AUDIT_PUBLIC_BUCKET', 'PEAKET_AUDIT_ANCHOR_BUCKET', 'PEAKET_OTS_CALENDAR_URLS', 'PEAKET_CORE_HTTP_URL', 'PEAKET_INTERNAL_TOKEN'],
  },
  'verify-audit-chain': { schedule: '7 * * * *', needs: ['PEAKET_DATABASE_URL', 'PEAKET_AUDIT_CHAIN_KMS_KEY_ID', 'PEAKET_KMS_FAILOVER_REGION', 'PEAKET_AUDIT_ANCHOR_BUCKET'] },
  'waf-block-expirer': { schedule: '* * * * *', needs: ['PEAKET_DATABASE_URL', 'PEAKET_WAF_IPSET_V4', 'PEAKET_WAF_IPSET_V6', 'PEAKET_WAF_SCOPE'] },
};

for (const [name, { schedule, needs }] of Object.entries(JOBS)) {
  test(`C-T61 OPS-270 ${name}: 실제 진입점을 정한 주기로 부르고, 전용 계정과 비밀 참조만 쓰며, T4 전에는 멈춰 있다 [ASVS v5.0.0-13.2.2]`, () => {
    const objects = parseAllDocuments(read(`deploy/jobs/${name}.yaml`)).map((d) => d.toJS()).filter(Boolean);
    const of = (kind) => objects.find((o) => o.kind === kind);
    const cron = of('CronJob');
    assert.equal(cron.metadata.name, name);
    assert.equal(cron.spec.schedule, schedule);
    assert.equal(cron.spec.concurrencyPolicy, 'Forbid', '겹쳐 돌지 않는다');
    assert.equal(cron.spec.suspend, true, 'T4 전에는 멈춰 있다');

    const pod = cron.spec.jobTemplate.spec.template.spec;
    assert.equal(pod.serviceAccountName, name, 'ops-svc와 권한을 나눈다');
    assert.equal(of('ServiceAccount').metadata.name, name);
    assert.equal(pod.automountServiceAccountToken, false);
    const [box, ...rest] = pod.containers;
    assert.equal(rest.length, 0);
    assert.equal(box.securityContext.readOnlyRootFilesystem, true);

    const entry = box.command.at(-1);
    assert.equal(entry, `dist/jobs/${name}.js`);
    assert.ok(existsSync(url(`services/ops-svc/src/jobs/${name}.ts`)));
    assert.ok(Object.values(JSON.parse(read('services/ops-svc/package.json')).scripts).some((s) => s.endsWith(entry)), 'package.json 스크립트와 같은 파일');

    const env = new Map(box.env.map((e) => [e.name, e]));
    assert.deepEqual(needs.filter((n) => !env.has(n)), [], '진입점이 요구하는 값이 빠졌다');
    const secret = of('ExternalSecret');
    const keys = secret.spec.data.map((d) => d.secretKey);
    for (const e of box.env) {
      if (!/DATABASE_URL|TOKEN|PASSWORD|SECRET/.test(e.name)) continue;
      assert.equal(e.valueFrom?.secretKeyRef?.name, secret.spec.target.name, `${e.name}는 Secret 참조`);
      assert.ok(keys.includes(e.valueFrom.secretKeyRef.key), e.name);
    }
  });
}

test('C-T61 감사 공개 작업이 부르는 core-svc 경로를 메시가 그 계정에 연다', () => {
  const allow = parse(read('deploy/platform/mesh/port-allow.yaml'));
  assert.equal(allow.callers['audit-anchor'].principal, 'cluster.local/ns/platform/sa/audit-anchor');
  assert.ok(allow.workloads['core-svc'].ports.rest.callers.includes('audit-anchor'));
});
