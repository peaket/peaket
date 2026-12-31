// GAT-250 F-06-6 ⑱~⑳: 알림 발송 배포 단위(core-notify-sender) 값의 정적·렌더 시험.
// 정본: ADR-0420 결정 6(같은 core-svc 이미지, 앱 포트·Service 없는 작업자 모드, 환경 무관 값은 배포 단위에, 비밀은 ExternalSecret
// peaket/<환경>/notify/<이름>), docs/security/secrets-and-keys.md 'Web Push VAPID 키쌍'·'Web Push Topic 키'·'수신 거부 토큰 키'·'Amazon SES 발송 권한',
// docs/features/notify.md §4.4(서울 리전, configuration set peaket-notify, 발신 도메인 notify.peaket.example, SES 샌드박스 초당 1통),
// ADR-0285 결정 5·6(관리 포트 9464, 업무 gRPC 주소 <워크로드>-grpc:<포트>), 메시 원천 deploy/platform/mesh/port-allow.yaml,
// 계획 docs/review/plans/F-06-6.md §12.4.5·§12.6 RC-14·RC-15·§12.8 ⑱~⑳.
// 값은 정본·계획에서 그대로 적는다(값 파일에서 가져오지 않는다). helm은 tools/local/tools.mjs의 고정 판을 쓴다.
// 실행(저장소 뿌리): node --test "deploy/workloads/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { ensureTool } from '../../../tools/local/tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKLOADS = resolve(HERE, '..');
const REPO = resolve(WORKLOADS, '..', '..');
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');
const NAME = 'core-notify-sender';
const VALUES = join(WORKLOADS, NAME, 'values.yaml');
const CORE_CONFIG = join(REPO, 'services', 'core-svc', 'src', 'modules', 'notify', 'adapters', 'config.ts');
const PORT_ALLOW = join(REPO, 'deploy', 'platform', 'mesh', 'port-allow.yaml');
const helm = await ensureTool('helm');

// ---- 정본 값 ----
/** core-svc와 같은 시작 명령(텔레메트리 먼저, dist/main.js) */
const COMMAND = ['node', '--import', '@peaket/platform/telemetry/register', 'dist/main.js'];
const MANAGEMENT_PORT = 9464;
/** 환경과 무관한 발송 값(ADR-0420 결정 6, 계획 §12.4.5). 문자·알림톡은 끔. 초당 1통은 SES 샌드박스 한도(notify §4.4) */
const SENDER_ENV = {
  PEAKET_NOTIFY_MAIL_PROVIDER: 'ses',
  PEAKET_SES_REGION: 'ap-northeast-2',
  PEAKET_NOTIFY_MAIL_FROM: 'no-reply@notify.peaket.example',
  PEAKET_NOTIFY_MAIL_FROM_DOMAIN: 'notify.peaket.example',
  PEAKET_SES_CONFIGURATION_SET: 'peaket-notify',
  PEAKET_NOTIFY_MAIL_RATE_PER_SEC: '1',
  PEAKET_NOTIFY_SMS_PROVIDER: 'off',
  PEAKET_NOTIFY_ALIMTALK_PROVIDER: 'off',
  PEAKET_IDENTITY_GRPC_URL: 'identity-svc-grpc:50051',
};
/** ExternalSecret 다섯(ADR-0420 결정 6): 서비스가 읽는 이름 → Secrets Manager 환경 안쪽 경로 */
const SECRETS = {
  PEAKET_VAPID_PRIVATE_KEY: 'notify/vapid-private-key',
  PEAKET_VAPID_PUBLIC_KEY: 'notify/vapid-public-key',
  PEAKET_VAPID_SUBJECT: 'notify/vapid-subject',
  PEAKET_NOTIFY_OPTOUT_KEY: 'notify/optout-key',
  PEAKET_NOTIFY_TOPIC_KEY: 'notify/topic-key',
  // 보내기 직전에 purchase-svc의 알림 내용을 읽는다(RX-02, ADR-0388)
  PEAKET_INTERNAL_TOKEN: 'notify/internal-token',
};
/** env에 두면 안 되는 비밀 같은 이름 */
const SECRET_LIKE = /(_KEY|_SECRET|_TOKEN|_PASSWORD)$/;

function load() {
  assert.ok(existsSync(VALUES), `배포 단위 값이 없다: deploy/workloads/${NAME}/values.yaml`);
  return { v: parse(readFileSync(VALUES, 'utf8')), text: readFileSync(VALUES, 'utf8') };
}
/** env와 service.env를 합친다(같은 이름이 둘에 있으면 실패) */
function envOf(v) {
  const top = v?.env ?? {};
  const svc = v?.service?.env ?? {};
  for (const k of Object.keys(top)) assert.ok(!(k in svc), `${k}가 env와 service.env에 둘 다 있다`);
  return { ...top, ...svc };
}
/** 운영 꼴로 렌더한다: PEAKET_ENV=prod, 환경 prod의 ExternalSecret, 다이제스트 이미지, 진단 버킷(운영 필수) */
function renderProd() {
  load();
  const r = spawnSync(
    helm,
    [
      'template', NAME, CHART, '--namespace', 'core',
      '-f', VALUES,
      '--set', 'image.repository=ghcr.io/peaket/core-svc', '--set', `image.digest=sha256:${'c'.repeat(64)}`,
      '--set', 'env.PEAKET_ENV=prod', '--set', 'diagnose.bucket=peaket-diag-test', '--set', 'externalSecret.environment=prod',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `helm template 실패: ${r.stderr}`);
  return parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean);
}
const one = (objs, kind) => {
  const found = objs.filter((o) => o.kind === kind);
  assert.equal(found.length, 1, `${kind} ${found.length}개`);
  return found[0];
};

test('GAT-250 F-06-6 ⑱ core-notify-sender 값 파일: 이름·작업자 모드·core-svc와 같은 시작 명령·발송 env 값, env에 비밀 같은 이름·허용 목록이 없고 secretEnvFrom이 ExternalSecret 대상과 같다', () => {
  const { v } = load();
  assert.equal(v.name, NAME);
  assert.equal(v.worker?.enabled, true, '앱 포트·Service 없는 작업자 모드여야 한다');
  assert.equal(v.managementPort, MANAGEMENT_PORT);
  assert.deepEqual(v.service?.command, COMMAND);
  // 같은 이미지·같은 시작점: core-svc 배포 단위 값의 명령과 같다
  assert.deepEqual(v.service.command, parse(readFileSync(join(WORKLOADS, 'core-svc', 'values.yaml'), 'utf8')).service.command);
  // SES 샌드박스 초당 1통을 넘지 않게 한 파드(파드마다 한도를 따로 센다)
  assert.equal(v.service?.replicas, 1);

  const env = envOf(v);
  for (const [k, want] of Object.entries(SENDER_ENV)) assert.equal(env[k], want, `env ${k}`);
  for (const k of Object.keys(env)) assert.doesNotMatch(k, SECRET_LIKE, `비밀 같은 이름 ${k}를 env에 두었다(ExternalSecret으로만 받는다)`);
  assert.equal(Object.hasOwn(env, 'PEAKET_NOTIFY_TEST_ALLOWLIST'), false, '허용 목록은 데모 D만 비밀로 더한다(운영 기본은 없음)');
  for (const k of Object.keys(env)) {
    assert.doesNotMatch(k, /^PEAKET_SOLAPI_/, `문자를 끈 배포 단위에 ${k}가 있다`);
    assert.doesNotMatch(k, /DATABASE_URL$/, `DB 주소 ${k}는 이 값 파일에 두지 않는다`);
  }
  // 이미지는 승격 값이, 마이그레이션은 core-svc가 한다
  assert.equal(v.image, undefined, '배포 단위 값에 image를 두었다(승격 값이 core-svc 이미지 다이제스트를 넣는다)');
  assert.notEqual(v.migration?.enabled, true, '발송 배포 단위가 마이그레이션을 켰다');

  assert.equal(v.secretEnvFrom, `${NAME}-secrets`);
  assert.equal(v.externalSecret?.target?.name, v.secretEnvFrom, 'ExternalSecret 대상 이름이 서비스가 받는 Secret과 다르다');
});

test('GAT-250 F-06-6 ⑲ ExternalSecret 행은 정확히 여섯이고 remoteRef는 환경 안쪽 notify/ 경로 하나뿐이다. 운영 렌더는 peaket/prod/notify/, 서비스 계정 core-notify-sender·토큰 자동 탑재 끔, Service 없음, envFrom은 그 Secret 하나다', () => {
  const { v, text } = load();
  const es = v.externalSecret;
  assert.equal(es?.enabled, true);
  assert.deepEqual(es.secretStoreRef, { name: 'peaket-secrets', kind: 'ClusterSecretStore' });
  const data = es.data ?? [];
  assert.deepEqual(Object.fromEntries(data.map((d) => [d.secretKey, d.remoteRef?.key])), SECRETS);
  assert.equal(data.length, Object.keys(SECRETS).length, 'ExternalSecret 행 수');
  for (const d of data) {
    assert.deepEqual(Object.keys(d).sort(), ['remoteRef', 'secretKey'], `${d.secretKey}: 값 칸(value·valueFrom)을 두었다`);
    assert.deepEqual(Object.keys(d.remoteRef), ['key'], d.secretKey);
    assert.match(d.remoteRef.key, /^notify\/[a-z0-9-]+$/, `${d.secretKey}: 환경 안쪽 notify/ 경로가 아니다`);
  }
  // 서비스가 실제로 읽는 이름이다(core-svc config.ts의 상수)
  const config = readFileSync(CORE_CONFIG, 'utf8');
  for (const k of Object.keys(SECRETS).filter((n) => n !== 'PEAKET_INTERNAL_TOKEN')) assert.ok(config.includes(`'${k}'`), `core-svc config.ts가 ${k}를 읽지 않는다`);
  // 모든 환경이 함께 쓰는 값 파일에 운영 경로·값을 박지 않는다
  assert.doesNotMatch(text, /peaket\/prod/);
  assert.doesNotMatch(text, /^\s*(value|valueFrom)\s*:/m);
  assert.doesNotMatch(text, /BEGIN [A-Z ]*PRIVATE KEY|"kty"|"d"\s*:/);

  const objs = renderProd();
  const ext = one(objs, 'ExternalSecret');
  assert.equal(ext.spec.target.name, `${NAME}-secrets`);
  const keys = ext.spec.data.map((d) => d.remoteRef.key).sort();
  assert.deepEqual(keys, Object.values(SECRETS).map((k) => `peaket/prod/${k}`).sort());

  const sa = one(objs, 'ServiceAccount');
  assert.equal(sa.metadata.name, NAME, 'Pod Identity 연결(core/core-notify-sender)과 서비스 계정 이름이 다르다');
  assert.equal(sa.automountServiceAccountToken, false);
  const dep = one(objs, 'Deployment');
  const pod = dep.spec.template.spec;
  assert.equal(pod.serviceAccountName, NAME);
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(objs.filter((o) => o.kind === 'Service').length, 0, '작업자 모드인데 Service가 있다');
  assert.equal(pod.containers.length, 1);
  assert.deepEqual(pod.containers[0].envFrom, [{ secretRef: { name: `${NAME}-secrets` } }]);
  for (const e of pod.containers[0].env ?? []) assert.equal(Object.hasOwn(SECRETS, e.name), false, `비밀 ${e.name}을 env로 렌더했다`);
});

test('GAT-250 F-06-6 ⑳ 렌더한 파드 라벨·네임스페이스·서비스 계정이 메시 원천의 core-notify-sender와 같고, PEAKET_IDENTITY_GRPC_URL이 identity-svc 업무 gRPC이며, mesh-policies --check가 0으로 끝난다', () => {
  const allow = parse(readFileSync(PORT_ALLOW, 'utf8'));
  const caller = allow.callers?.[NAME];
  assert.ok(caller, `메시 원천 callers에 ${NAME}가 없다`);
  const objs = renderProd();
  const dep = one(objs, 'Deployment');
  const labels = dep.spec.template.metadata.labels;
  for (const [k, want] of Object.entries(caller.meshless.podLabels)) assert.equal(labels[k], want, `파드 라벨 ${k}`);
  assert.equal(caller.meshless.namespace, 'core');
  // 운영 신원 cluster.local/ns/<네임스페이스>/sa/<서비스 계정>
  const principal = /^cluster\.local\/ns\/([^/]+)\/sa\/([^/]+)$/.exec(caller.principal);
  assert.ok(principal, `principal 꼴: ${caller.principal}`);
  assert.equal(principal[1], caller.meshless.namespace);
  assert.equal(principal[2], dep.spec.template.spec.serviceAccountName);
  // 받는 사람 조회(BatchGetRecipients)를 받는 identity-svc 업무 gRPC로 간다. 부르는 쪽은 발송기와, 주문 연락처를 읽는 core-svc·purchase-svc 셋뿐이다(ADR-0503)
  assert.deepEqual(allow.workloads['identity-svc'].ports.grpc.services['peaket.identity.v1.RecipientQueryService'].methods.BatchGetRecipients, [NAME, 'core-svc', 'purchase-svc']);
  const grpcUrl = (dep.spec.template.spec.containers[0].env ?? []).find((e) => e.name === 'PEAKET_IDENTITY_GRPC_URL');
  assert.equal(grpcUrl?.value, `identity-svc-grpc:${allow.workloads['identity-svc'].ports.grpc.port}`);

  const r = spawnSync(process.execPath, [join(REPO, 'tools', 'ci', 'mesh-policies.mjs'), '--check'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, `mesh-policies --check: ${r.stderr || r.stdout}`);
});
