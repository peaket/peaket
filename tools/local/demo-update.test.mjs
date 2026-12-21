import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoUpdatePlan } from './demo-update.mjs';

test('demo-update ① 고른 앱 워크로드의 이미지와 워크로드만 계획에 든다', () => {
  const plan = demoUpdatePlan(['web,queue-room']);
  assert.deepEqual(plan.images, ['peaket/web:demo', 'peaket/queue-room:demo']);
  assert.deepEqual(plan.workloads.map((w) => w.name), ['web', 'queue-room']);
  assert.equal(plan.builds.length, 2);
  assert.ok(plan.builds.every((b) => b.type === 'image'));
});

test('demo-update ② core-svc와 image-worker는 같은 이미지를 쓰므로 함께 계획에 든다', () => {
  const core = demoUpdatePlan(['core-svc']);
  assert.deepEqual(core.images, ['peaket/core-svc:demo']);
  assert.deepEqual(core.workloads.map((w) => w.name), ['core-svc', 'image-worker']);
  const worker = demoUpdatePlan(['image-worker']);
  assert.deepEqual(worker.images, ['peaket/core-svc:demo']);
  assert.deepEqual(worker.workloads.map((w) => w.name), ['core-svc', 'image-worker']);
});

test('demo-update ③ 재사용 이미지 셋은 Dockerfile 빌드로 계획하고 중복 이름은 한 번만 센다', () => {
  const plan = demoUpdatePlan(['bundle,ops-svc,pg-simulator,bundle']);
  assert.deepEqual(plan.images, ['peaket/bundle:demo', 'peaket/ops-svc:demo', 'peaket/pg-simulator:demo']);
  assert.deepEqual(plan.builds.map((b) => b.type), ['docker', 'docker', 'docker']);
  assert.deepEqual(plan.builds.map((b) => b.dockerfile), [
    'services/bundle/Dockerfile',
    'services/ops-svc/Dockerfile',
    'services/pg-simulator/Dockerfile',
  ]);
  assert.deepEqual(plan.workloads.map((w) => w.name), ['ops-svc', 'bundle', 'pg-simulator']);
});

test('demo-update ④ --skip-build와 모르는 인자·워크로드·빈 목록을 닫힌 쪽으로 다룬다', () => {
  assert.equal(demoUpdatePlan(['web', '--skip-build']).skipBuild, true);
  assert.throws(() => demoUpdatePlan([]), /워크로드 이름을 쉼표로/);
  assert.throws(() => demoUpdatePlan(['nope']), /모르는 워크로드: nope/);
  assert.throws(() => demoUpdatePlan(['--wat']), /모르는 인자/);
});
