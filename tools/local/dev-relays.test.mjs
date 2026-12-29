// 로컬 서버 묶음(dev-stack.mjs)이 띄우는 Outbox 릴레이의 배선. dev-stack.mjs는 가져오면 바로 돌아 글로 본다.
// 실행: node --test tools/local/dev-relays.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const stack = read('./dev-stack.mjs');

test('F-02-5 로컬 dev 스택이 관제 Outbox 릴레이를 띄운다(없으면 설정형 명령이 전파 대기에 머문다)', () => {
  assert.match(stack, /\['ops-relay', 'services\/ops-svc', envs\.opsRelay, \{ entry: 'relay'/);
  assert.match(stack, /ensureRelayRoles\(pw, 'ops'\)/);
  const env = stack.slice(stack.indexOf('const opsRelay = {'), stack.indexOf('const pgSimulator = {'));
  for (const name of ['PEAKET_POD', 'PEAKET_OUTBOX_DATABASE_URL', 'PEAKET_MAINTENANCE_DATABASE_URL', 'PEAKET_KAFKA_BROKERS', 'PEAKET_MANAGEMENT_PORT']) assert.match(env, new RegExp(`${name}: `), name);
});

test('F-02-5 dev 스택이 띄우는 릴레이는 모두 쿠버네티스 없이도 리더를 뽑는다', () => {
  const services = [...stack.matchAll(/\['[\w-]+-relay', '(services\/[\w-]+)', envs\.\w+, \{ entry: 'relay'/g)].map((m) => m[1]);
  assert.ok(services.length >= 5, services.join(', '));
  for (const dir of services) assert.match(read(`../../${dir}/src/relay.ts`), /KUBERNETES_SERVICE_HOST \? memoryLeaseApi\(\)/, dir);
});

test('LCH-150 dev 스택의 포트는 서로 겹치지 않는다', () => {
  const block = stack.slice(stack.indexOf('const P = Object.freeze({'), stack.indexOf('});', stack.indexOf('const P = Object.freeze({')));
  const ports = [...block.matchAll(/^\s+\w+: (\d+),/gm)].map((m) => m[1]);
  assert.ok(ports.length > 20);
  assert.equal(new Set(ports).size, ports.length);
});
