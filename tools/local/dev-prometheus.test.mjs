// 로컬 Prometheus 도구의 순수 부분 시험(dev-prometheus.mjs). 컨테이너는 띄우지 않는다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prometheusConfig, prometheusImage, prometheusRunArgs, recordingRules } from './dev-prometheus.mjs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('SCR-029 서비스마다 운영과 같은 app 이름표로 호스트의 관리 포트를 긁는다(원천이 긁히는지 보는 식이 이 이름표를 쓴다)', () => {
  const { scrape_configs: jobs } = prometheusConfig({ 'queue-svc': 29462, 'ops-svc': 29468 });
  assert.deepEqual(jobs[0].static_configs, [
    { targets: ['host.docker.internal:29462'], labels: { app: 'queue-svc' } },
    { targets: ['host.docker.internal:29468'], labels: { app: 'ops-svc' } },
  ]);
});

test('SCR-029 운영 규칙에서 기록 규칙만 싣고, 관제가 읽는 남은 허용 실패 규칙이 들어 있다', () => {
  const rules = recordingRules(read('deploy/platform/observability/rules/slo-onsale.yaml')).groups.flatMap((g) => g.rules);
  assert.equal(rules.some((r) => r.alert), false);
  const names = new Set(rules.map((r) => r.record));
  for (const name of ['peaket:slo:onsale_allowed', 'peaket:slo:onsale_used', 'peaket:slo:onsale_burn_short', 'peaket:slo:onsale_burn_long']) assert.ok(names.has(name), name);
});

test('SCR-029 로컬 Prometheus는 이 PC에만 열고 메모리 상한과 이름 붙은 볼륨을 두며, kind와 같은 고정 이미지를 쓴다', () => {
  const image = prometheusImage(read('deploy/local/observability.yaml'));
  const args = prometheusRunArgs({ port: 29090, configDir: 'D:/x', image });
  assert.equal(args[args.indexOf('-p') + 1], '127.0.0.1:29090:9090');
  assert.equal(args[args.indexOf('--memory') + 1], '512m');
  assert.ok(args.includes('peaket-dev-prometheus-data:/prometheus'));
  assert.match(image, /@sha256:/);
});
