// 부정 예매 요약 내보내기 CronJob 정적 시험(LCH-330, FR-071, ADR-0526).
// 스케줄이 R3 마감(10:00 KST) 전에 끝나고, ops-svc 빌드의 실제 진입점을 부르며, 비밀을 Secret 참조로만 받고, T4 전에는 멈춰 있는지 본다.
// 클러스터·Docker 없이 파일만 읽는다. 실행(저장소 루트): node --test tools/ci/fraud-summary-export-cronjob.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const R3_HOUR_KST = 10;

test('A-T24 ④ 요약 CronJob은 하루 한 번 R3 마감 전에 끝나고 비밀은 Secret 키로만 받으며 T4 전에는 멈춰 있다', () => {
  const objects = parseAllDocuments(read('deploy/jobs/fraud-summary-export.yaml')).map((d) => d.toJS()).filter(Boolean);
  const cron = objects.find((o) => o.kind === 'CronJob');
  assert.equal(cron.metadata.name, 'fraud-summary-export');
  assert.equal(cron.spec.suspend, true, 'T4 전에는 멈춰 있다');
  assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
  assert.equal(cron.spec.timeZone, 'Etc/UTC');

  // 가장 늦게 시작해 가장 오래 돌아도 R3 마감 시각까지 끝난다
  const [minute, hour] = /^(\d+) (\d+) \* \* \*$/.exec(cron.spec.schedule).slice(1).map(Number);
  const job = cron.spec.jobTemplate.spec;
  const latestEndMinutes = (hour + 9) * 60 + minute + (cron.spec.startingDeadlineSeconds + job.activeDeadlineSeconds) / 60;
  assert.ok(latestEndMinutes <= R3_HOUR_KST * 60, `가장 늦은 끝이 KST ${latestEndMinutes}분`);

  const pod = job.template.spec;
  assert.ok(objects.some((o) => o.kind === 'ServiceAccount' && o.metadata.name === pod.serviceAccountName), '버킷 쓰기 역할을 붙일 전용 서비스 계정');
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(pod.securityContext.runAsNonRoot, true);
  const [box] = pod.containers;
  assert.equal(box.securityContext.readOnlyRootFilesystem, true);
  const entry = box.command.at(-1);
  assert.equal(entry, 'dist/jobs/fraud-summary-export.js');
  assert.ok(JSON.parse(read('services/ops-svc/package.json')).scripts['fraud-summary:export'].endsWith(entry), 'package.json 스크립트와 같은 파일');
  const env = Object.fromEntries(box.env.map((e) => [e.name, e]));
  assert.equal(env.PEAKET_DATABASE_URL.valueFrom.secretKeyRef.name, 'ops-svc-secrets');
  assert.equal(env.PEAKET_ANALYTICS_INTAKE_BUCKET.value, 'peaket-analytics-intake');
  assert.equal(env.PEAKET_ANALYTICS_INTAKE_DIR, undefined, '버킷과 폴더를 함께 주면 진입점이 끝 코드 2로 멈춘다');
  for (const e of box.env) if (/PASSWORD|DATABASE_URL|TOKEN|SECRET|ACCESS_KEY/.test(e.name)) assert.ok(e.valueFrom?.secretKeyRef, `${e.name}는 Secret 참조`);
});
