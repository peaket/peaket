// 운영 기록 내보내기 CronJob 정적 시험(ADR-0703, docs/features/analytics.md §3.2).
// R0 마감 전에 한 번은 돌고, ops-svc 빌드의 실제 진입점을 부르며, 비밀을 Secret 참조로만 받고, T4 전에는 멈춰 있는지 본다.
// 클러스터·Docker 없이 파일만 읽는다. 실행(저장소 루트): node --test tools/ci/ops-record-export-cronjob.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
/** R0 마감은 온세일 윈도우가 끝나고 30분 뒤다(analytics §4.2) */
const R0_AFTER_WINDOW_MINUTES = 30;

test('A-T28 ⑦ 운영 기록 CronJob은 R0 마감 전에 한 번은 끝나고 비밀은 Secret 키로만 받으며 T4 전에는 멈춰 있다', () => {
  const objects = parseAllDocuments(read('deploy/jobs/ops-record-export.yaml')).map((d) => d.toJS()).filter(Boolean);
  const cron = objects.find((o) => o.kind === 'CronJob');
  assert.equal(cron.metadata.name, 'ops-record-export');
  assert.equal(cron.spec.suspend, true, 'T4 전에는 멈춰 있다');
  assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
  const every = Number(/^\*\/(\d+) \* \* \* \*$/.exec(cron.spec.schedule)[1]);
  assert.ok(every <= R0_AFTER_WINDOW_MINUTES, `${every}분마다`);

  const pod = cron.spec.jobTemplate.spec.template.spec;
  assert.ok(objects.some((o) => o.kind === 'ServiceAccount' && o.metadata.name === pod.serviceAccountName), '버킷 쓰기 역할을 붙일 전용 서비스 계정');
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(pod.securityContext.runAsNonRoot, true);
  const [box] = pod.containers;
  assert.equal(box.securityContext.readOnlyRootFilesystem, true);
  const entry = box.command.at(-1);
  assert.equal(entry, 'dist/jobs/ops-record-export.js');
  assert.ok(JSON.parse(read('services/ops-svc/package.json')).scripts['ops-record:export'].endsWith(entry), 'package.json 스크립트와 같은 파일');
  for (const e of box.env) if (/PASSWORD|DATABASE_URL|TOKEN|SECRET|ACCESS_KEY/.test(e.name)) assert.ok(e.valueFrom?.secretKeyRef, `${e.name}는 Secret 참조`);
});
