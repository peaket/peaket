// ASN 분류표 CronJob 정적 시험(ADR-0726, docs/features/bot-defense.md §3.1). 클러스터·Docker 없이 파일만 읽는다.
// 실행(저장소 루트): node --test tools/ci/asn-table-build-cronjob.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

test('B-T7 ⑪ 하루 한 번 겹치지 않게 돌고, trust-svc의 실제 진입점을 부르며, 목록 주소를 정하기 전에는 멈춰 있다', () => {
  const objects = parseAllDocuments(read('deploy/jobs/asn-table-build.yaml')).map((d) => d.toJS()).filter(Boolean);
  const cron = objects.find((o) => o.kind === 'CronJob');
  assert.equal(cron.spec.suspend, true);
  assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
  assert.match(cron.spec.schedule, /^\d+ \d+ \* \* \*$/);
  const pod = cron.spec.jobTemplate.spec.template.spec;
  assert.ok(objects.some((o) => o.kind === 'ServiceAccount' && o.metadata.name === pod.serviceAccountName), '버킷 쓰기 역할을 붙일 전용 서비스 계정');
  assert.equal(pod.automountServiceAccountToken, false);
  const [box] = pod.containers;
  assert.match(box.image, /\/trust-svc:/);
  assert.equal(box.securityContext.readOnlyRootFilesystem, true);
  assert.ok(JSON.parse(read('services/trust-svc/package.json')).scripts['asn-table:build'].endsWith(box.command.at(-1)), 'package.json 스크립트와 같은 파일');
  const names = box.env.map((e) => e.name);
  for (const name of ['PEAKET_ASN_TABLE_BUCKET', 'PEAKET_ASN_HOSTING_LIST', 'PEAKET_ASN_PROXY_LIST']) assert.ok(names.includes(name), name);
  assert.equal(names.includes('PEAKET_DATABASE_URL'), false, '쓰지 않는 비밀을 주지 않는다');
});
