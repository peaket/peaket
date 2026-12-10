// 봇 판정 표본 배정 CronJob 정적 시험(BOT-080 잔여, FR-049, ADR-0406).
// CronJob이 ops-svc 빌드의 실제 실행 파일·인자를 부르고, 비밀은 Secret 참조로만 받으며, T4 전에는 멈춰 있는지 본다.
// 클러스터·Docker 없이 파일만 읽는다. 실행(저장소 루트): node --test tools/ci/bot-review-assign-cronjob.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');

test('FR-049 BOT-080 ⑨ 배정 CronJob은 한 시간마다 --due로 돌고 겹치지 않으며 비밀은 Secret 키로만 받고 T4 전에는 멈춰 있다', () => {
  const objects = parseAllDocuments(read('deploy/jobs/bot-review-assign.yaml')).map((d) => d.toJS()).filter(Boolean);
  assert.equal(objects.length, 1, '문서 하나');
  const c = objects[0];
  assert.equal(c.kind, 'CronJob');
  assert.equal(c.metadata.name, 'bot-review-assign');
  assert.match(c.spec.schedule, /^\d{1,2} \* \* \* \*$/, '한 시간마다');
  assert.equal(c.spec.timeZone, 'Etc/UTC');
  assert.equal(c.spec.concurrencyPolicy, 'Forbid', '앞 실행과 겹치지 않는다');
  assert.equal(c.spec.suspend, true, 'T4 전에는 멈춰 있다');
  assert.ok(c.spec.jobTemplate.spec.activeDeadlineSeconds < 3600, '다음 실행 전에 끊는다');

  const pod = c.spec.jobTemplate.spec.template.spec;
  assert.equal(pod.containers.length, 1);
  const box = pod.containers[0];
  // 실행 파일은 ops-svc 빌드가 실제로 만드는 이름이고, package.json 스크립트와 같은 파일이다
  const pkg = JSON.parse(read('services/ops-svc/package.json'));
  assert.match(pkg.scripts['assign-bot-review'], /dist\/bot-review-assign\.js/);
  assert.ok(box.command.includes('dist/bot-review-assign.js'), '배정 실행 파일');
  assert.deepEqual(box.args, ['--due']);
  assert.match(read('services/ops-svc/src/bot-review-assign.ts'), /args\.includes\('--due'\)/, '실행 파일이 --due를 받는다');

  const env = Object.fromEntries(box.env.map((e) => [e.name, e]));
  assert.equal(env.PEAKET_ENV.value, 'prod');
  assert.equal(env.PEAKET_BOT_REVIEW_SOURCE.value, 'clickhouse');
  assert.equal(env.PEAKET_ANALYTICS_CLICKHOUSE_USER.value, 'an_ops_reader');
  assert.equal(env.PEAKET_BOT_SAMPLE_CLICKHOUSE_USER.value, 'bot_sample_writer');
  for (const name of ['PEAKET_DATABASE_URL', 'PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD', 'PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD']) {
    assert.equal(env[name].value, undefined, `${name}는 값을 직접 두지 않는다`);
    assert.equal(env[name].valueFrom.secretKeyRef.name, 'ops-svc-secrets', `${name}는 ops-svc-secrets에서`);
    assert.equal(env[name].valueFrom.secretKeyRef.key, name);
  }
  // 이름에 PASSWORD·URL이 든 다른 값을 평문으로 두지 않는다(ClickHouse 주소는 비밀이 아니다)
  for (const e of box.env) {
    if (/PASSWORD|DATABASE_URL|TOKEN/.test(e.name)) assert.ok(e.valueFrom?.secretKeyRef, `${e.name}는 Secret 참조`);
  }
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(pod.securityContext.runAsNonRoot, true);
  assert.equal(box.securityContext.readOnlyRootFilesystem, true);
  assert.equal(box.securityContext.allowPrivilegeEscalation, false);
});
