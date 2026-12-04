// F-03-7-demo-fix: 데모 무대 ops-svc 값으로 수사기관 자료 추출 조립이 시작하는지(계획 docs/review/plans/F-03-7-demo-fix.md §2, 감독 결정 D-1~D-3).
// 데모 무대(stage-demo.mjs)는 ops-svc를 PEAKET_ENV=demo로 띄운다. demo는 local·ci가 아니므로 ops-svc의 complianceExtractionFromEnv
// (services/ops-svc/src/modules/compliance/authority-extraction-wiring.ts)가 추출 설정 하나라도 비면 시작을 멈춘다.
// - 무대가 실제로 주는 값을 본다: 진짜 createDemoStage(...)의 opsEnv()를 부른다(값을 이 파일에 베끼지 않는다).
//   가짜는 무대 바깥 경계인 docker·waitFor·freePort뿐이다(Docker 없음, 고정 대기 없음). ops-svc 로직은 빌드(dist) 그대로 쓴다.
// - stage.mjs opsEnvOf가 이미 주는 주소·토큰(identity·payment·core gRPC, 내부 토큰 둘)은 이 시험이 시험용 값으로 두고,
//   stage.mjs와 같이 그 위에 opsEnv()를 얹는다(PEAKET_ENV는 local 위에 demo가 얹힌다).
// - 먼저 빌드: pnpm exec turbo run build --filter=@peaket/ops-svc (dist가 없으면 그 글로 실패한다).
// - 비밀 값(읽기 비밀번호·파트너 로그인 주소)은 단언 글·로그에 싣지 않는다.
// 실행: tools/web-checks 폴더에서 node --test console-commands/stage-demo.test.mjs (PEAKET_* 환경 값을 읽지 않는다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDemoStage } from './stage-demo.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WIRING = join(REPO, 'services', 'ops-svc', 'dist', 'modules', 'compliance', 'authority-extraction-wiring.js');
const CONSUMERS = join(REPO, 'services', 'ops-svc', 'dist', 'consumers', 'index.js');

/** ops-svc 빌드의 추출 조립 함수. 빌드가 없으면 무엇을 할지 말하고 실패한다 */
async function loadWiring() {
  for (const f of [WIRING, CONSUMERS]) {
    if (!existsSync(f)) throw new Error(`ops-svc 빌드가 없다(${f}): 먼저 pnpm exec turbo run build --filter=@peaket/ops-svc`);
  }
  const mod = await import(pathToFileURL(WIRING).href);
  assert.equal(typeof mod.complianceExtractionFromEnv, 'function', 'ops-svc 빌드에 complianceExtractionFromEnv가 없다(옛 빌드)');
  return mod.complianceExtractionFromEnv;
}

/**
 * 무대 바깥 경계(docker CLI·기다리기·빈 포트)만 가짜로 둔 진짜 데모 덧붙임.
 * docker 가짜는 무대가 부르는 명령(run·port·exec)만 받고, 모르는 명령은 던진다(조용히 통과하지 않게).
 */
async function preparedDemoStage() {
  const calls = [];
  let n = 0;
  /** @type {(args: string[], opts?: { timeout?: number }) => string} */
  const docker = (args) => {
    calls.push(args[0]);
    switch (args[0]) {
      case 'run':
        n += 1;
        return `fake-container-${n}`;
      case 'port':
        return '127.0.0.1:46379';
      case 'exec':
        return '';
      default:
        throw new Error(`가짜 docker가 모르는 명령: ${args[0]}`);
    }
  };
  /** 조건을 부르지 않고 바로 끝난다(가짜 컨테이너라 기다릴 것이 없다. 실제 Kafka 접속을 하지 않는다) */
  /** @type {(what: string, cond: () => unknown, timeoutMs?: number, intervalMs?: number) => Promise<void>} */
  const waitFor = async () => undefined;
  const demo = createDemoStage({ repo: REPO, containerPrefix: 'gate-test-', docker, log: () => undefined, freePort: async () => 39092, waitFor });
  await demo.startContainers();
  demo.createPartnerLogin({ id: 'fake-postgres', port: 55432 });
  assert.equal(demo.kafkaReady(), true, '가짜 의존으로 데모 덧붙임 준비가 끝나지 않았다');
  return { demo, calls };
}

/** stage.mjs opsEnvOf가 주는 값 가운데 추출 조립이 읽는 것(시험용 값) 위에 데모 값을 얹는다(stage.mjs와 같은 차례) */
function stageOpsEnv(demo) {
  const base = {
    PEAKET_ENV: 'local',
    PEAKET_IDENTITY_GRPC_URL: '127.0.0.1:40051',
    PEAKET_PAYMENT_GRPC_ADDR: '127.0.0.1:40052',
    PEAKET_CORE_GRPC_URL: '127.0.0.1:40053',
    PEAKET_INTERNAL_GRPC_TOKEN: 'test-internal-grpc-token',
    PEAKET_INTERNAL_TOKEN: 'test-internal-http-token',
  };
  return { ...base, ...demo.opsEnv() };
}

const clock = { now: () => Date.UTC(2026, 11, 5), monotonicMs: () => 0 };
function recordingLog() {
  const lines = [];
  return { lines, log: { info: (_o, msg) => lines.push(['info', msg]), warn: (_o, msg) => lines.push(['warn', msg]) } };
}

test('F-03-7-fix T2-15 ① 데모 무대 ops-svc 값(PEAKET_ENV=demo)으로 수사기관 자료 추출 조립이 시작한다: 던지지 않고 missing 빔, 제출 파일 저장소 있음, close 됨', async () => {
  const complianceExtractionFromEnv = await loadWiring();
  const { demo, calls } = await preparedDemoStage();
  assert.ok(calls.includes('run') && calls.includes('exec'), '가짜 docker가 무대 명령을 받지 않았다');
  const env = stageOpsEnv(demo);
  assert.equal(env.PEAKET_ENV, 'demo', 'opsEnv()가 PEAKET_ENV=demo를 얹지 않으면 이 시험은 데모 시작 조건을 보지 못한다');

  const { log } = recordingLog();
  let wiring;
  // 실패 글에는 ops-svc 오류 글(설정 이름만 싣는다)이 함께 찍힌다. 비밀 값은 싣지 않는다
  assert.doesNotThrow(() => {
    wiring = complianceExtractionFromEnv(env, { clock, log });
  }, '데모 무대 값으로 ops-svc 추출 조립이 시작하지 못했다');
  assert.deepEqual(wiring.missing, []);
  assert.ok(wiring.documentBlobs, '제출 파일 저장소(버킷)가 조립되지 않았다');
  assert.equal(typeof wiring.documentBlobs.put, 'function');
  assert.equal(typeof wiring.documentBlobs.get, 'function');
  assert.doesNotThrow(() => wiring.close());
  demo.removeContainersSync();
});

test('F-03-7-fix T2-15 ② 짝(음성 대조): 같은 데모 값에서 PEAKET_COMPLIANCE_BUCKET 하나를 지우면 그 이름을 담아 시작을 멈춘다', async () => {
  const complianceExtractionFromEnv = await loadWiring();
  const { demo } = await preparedDemoStage();
  const env = stageOpsEnv(demo);
  assert.equal(env.PEAKET_ENV, 'demo');
  delete env.PEAKET_COMPLIANCE_BUCKET;

  const { log } = recordingLog();
  assert.throws(
    () => complianceExtractionFromEnv(env, { clock, log }),
    (e) => e instanceof Error && e.message.includes('수사기관 자료 추출 설정이 없다') && e.message.includes('PEAKET_COMPLIANCE_BUCKET'),
  );
  demo.removeContainersSync();
});
