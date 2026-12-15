// INF-020-evidence-2026-12-16 ⑪: 증거 수집기 배포 단위(evidence-collector) 정적·렌더 시험 EVCOL ①~②.
// 정본: docs/BUILD_ORDER.md:833 ⑪, docs/observability.md §5 '진단 증거'·'경보 보내는 길'·§9 681행,
// docs/security/asvs/delivery.md 14.2.3(나가는 통신은 저장소 S3 게이트웨이 엔드포인트·PostgreSQL·Redis만),
// docs/security/secrets-and-keys.md '진단 증거 KMS 키', docs/devops.md:462(platform 네임스페이스),
// services/evidence-collector/README.md·src/config.ts·src/main.ts·package.json·Dockerfile, ADR-0054·ADR-0070.
// 값은 정본·코드에서 그대로 적는다(값 파일에서 가져오지 않는다). helm은 tools/local/tools.mjs의 고정 판을 쓴다.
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
const REPO = resolve(HERE, '..', '..', '..');
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');
const NAME = 'evidence-collector';
const VALUES = join(REPO, 'deploy', 'workloads', NAME, 'values.yaml');
const PACKAGE = join(REPO, 'services', 'evidence-collector', 'package.json');
const DOCKERFILE = join(REPO, 'services', 'evidence-collector', 'Dockerfile');
const NAMESPACE = 'platform';
const APP_PORT = 8080;
const MANAGEMENT_PORT = 9464;
const COMMAND = ['node', '--import', '@peaket/platform/telemetry/register', 'dist/main.js'];
/** env에 두면 안 되는 비밀 같은 이름 */
const SECRET_LIKE = /(_KEY|_SECRET|_TOKEN|_PASSWORD|_URL)$/;

function load() {
  assert.ok(existsSync(VALUES), `배포 단위 값이 없다: deploy/workloads/${NAME}/values.yaml`);
  return { v: parse(readFileSync(VALUES, 'utf8')), text: readFileSync(VALUES, 'utf8') };
}
function envOf(v) {
  const top = v?.env ?? {};
  const svc = v?.service?.env ?? {};
  for (const k of Object.keys(top)) assert.ok(!(k in svc), `${k}가 env와 service.env에 둘 다 있다`);
  return { ...top, ...svc };
}
let rendered;
/** 운영 꼴로 한 번 렌더한다: PEAKET_ENV=prod, 다이제스트 이미지, 진단 버킷(운영 필수), ExternalSecret 환경 prod */
async function renderProd() {
  if (rendered) return rendered;
  load();
  const helm = await ensureTool('helm');
  const r = spawnSync(
    helm,
    [
      'template', NAME, CHART, '--namespace', NAMESPACE, '-f', VALUES,
      '--set', 'image.repository=ghcr.io/peaket/evidence-collector',
      '--set', `image.digest=sha256:${'c'.repeat(64)}`,
      '--set', 'env.PEAKET_ENV=prod',
      '--set', 'diagnose.bucket=peaket-evidence-test',
      '--set', 'externalSecret.environment=prod',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `helm template 실패: ${r.stderr}`);
  rendered = parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean);
  return rendered;
}
const one = (objs, kind) => {
  const found = objs.filter((o) => o.kind === kind);
  assert.equal(found.length, 1, `${kind} ${found.length}개`);
  return found[0];
};
const hasNamespace = (peer, ns) =>
  JSON.stringify(peer?.namespaceSelector ?? {}).includes(`"values":["${ns}"]`) ||
  (peer?.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'] === ns);

test('EVCOL ① evidence-collector 값 파일: platform 배포 단위, 복제 1, 앱 8080·관리 9464·시작 명령, ExternalSecret 경로만, 비밀 없는 env, 나가는 쪽 허용 넷, 경량 Dockerfile', () => {
  const { v, text } = load();
  assert.equal(v.name, NAME);
  assert.equal(v.secretEnvFrom, `${NAME}-secrets`);
  assert.equal(v.managementPort, MANAGEMENT_PORT);
  assert.equal(v.probes?.enabled, true, '관리 포트 프로브를 켜야 한다');
  assert.equal(v.service?.enabled, true);
  assert.equal(v.service?.replicas, 1, '증거 수집기는 복제 1개다');
  assert.equal(v.service?.port, APP_PORT, '앱 포트는 8080(Alertmanager 웹훅)이다');
  assert.deepEqual(v.service?.command, COMMAND);
  assert.equal(v.image, undefined, '이미지는 승격 값이 다이제스트로 넣는다');
  assert.equal(v.worker?.enabled, undefined, '앱 포트가 있는 일반 서비스 모드다');

  const pkg = JSON.parse(readFileSync(PACKAGE, 'utf8'));
  assert.equal(pkg.scripts?.start, COMMAND.join(' '), 'package.json start와 시작 명령이 다르다');

  // 비밀은 env에 없고 ExternalSecret 경로로만 받는다
  const env = envOf(v);
  for (const k of Object.keys(env)) assert.doesNotMatch(k, SECRET_LIKE, `비밀 같은 이름 ${k}를 env에 두었다(Secret으로만 받는다)`);
  for (const [k, value] of Object.entries(env)) assert.equal(typeof value, 'string', `${k} 값은 글이다`);
  const targets = JSON.parse(env.PEAKET_EVIDENCE_TARGETS);
  assert.ok(Array.isArray(targets) && targets.length >= 2, 'PEAKET_EVIDENCE_TARGETS는 대상 배열이다');
  const targetKinds = new Set(targets.map((t) => t.kind));
  assert.deepEqual([...targetKinds].sort(), ['postgres', 'redis'], '수집 대상 종류는 postgres·redis여야 한다');
  const names = targets.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, '수집 대상 이름이 겹친다');
  for (const t of targets) {
    assert.match(t.name, /^[a-z0-9-]+$/);
    assert.match(t.urlEnv, /^[A-Z][A-Z0-9_]*$/);
  }
  assert.doesNotMatch(text, /postgres(?:ql)?:\/\/|redis:\/\/|rediss:\/\/|Bearer\s+[A-Za-z0-9._~+/=-]{8,}/, '값 파일에 실제 접속 주소·토큰이 있다');
  assert.doesNotMatch(text, /\b\d{12}\b|arn:aws:[^\s]+/, '값 파일에 계정 ID·ARN이 있다');
  assert.match(text, /Pod Identity|evidence_collector/, '값 파일 머리 주석에 Pod Identity 역할 안내가 없다');

  const es = v.externalSecret;
  assert.equal(es?.enabled, true);
  assert.deepEqual(es.secretStoreRef, { name: 'peaket-secrets', kind: 'ClusterSecretStore' });
  assert.equal(es.target?.name, v.secretEnvFrom);
  const secrets = Object.fromEntries((es.data ?? []).map((d) => [d.secretKey, d.remoteRef?.key]));
  assert.deepEqual(secrets, {
    PEAKET_EVIDENCE_WEBHOOK_TOKEN: 'evidence/webhook-token',
    PEAKET_EVIDENCE_POSTGRES_URL: 'evidence/postgres-url',
    PEAKET_EVIDENCE_REDIS_URL: 'evidence/redis-url',
  });
  assert.equal((es.data ?? []).length, 3);
  for (const d of es.data ?? []) {
    assert.deepEqual(Object.keys(d).sort(), ['remoteRef', 'secretKey'], `${d.secretKey}: 값 칸을 두지 않는다`);
    assert.deepEqual(Object.keys(d.remoteRef).sort(), ['key'], `${d.secretKey}: remoteRef는 키 경로만`);
    assert.doesNotMatch(d.remoteRef.key, /^peaket\//, '배포 단위 값에는 환경 안쪽 경로만 적는다');
  }
  for (const t of targets) {
    assert.ok(Object.hasOwn(secrets, t.urlEnv), `PEAKET_EVIDENCE_TARGETS의 ${t.name}.urlEnv(${t.urlEnv})가 ExternalSecret 키에 없다`);
  }
  assert.doesNotMatch(text, /^\s*(value|valueFrom)\s*:/m, '값 파일에 value/valueFrom이 있다');

  // 네트워크 정책: 들어옴은 observability의 Alertmanager·Prometheus만, 나감은 S3·PostgreSQL·Redis·Pod Identity·DNS만
  const np = v.service.networkPolicy;
  assert.equal(np?.enabled, true);
  assert.equal(np.publicHttps ?? np.egress?.publicHttps, false, '공인 HTTPS를 열지 않는다');
  assert.ok((np.appFromNamespaces ?? []).includes('observability'), 'Alertmanager가 앱 포트에 들어오도록 appFromNamespaces에 observability가 없다');
  assert.ok((np.managementFromNamespaces ?? []).includes('observability'), 'Prometheus가 관리 포트에 들어오도록 managementFromNamespaces에 observability가 없다');
  assert.equal(np.egress?.publicHttps, false);
  const internal = np.egress?.internal ?? [];
  const hasRule = ({ cidrs = [], linkLocal = [], ports = [] }) =>
    internal.some(
      (rule) =>
        JSON.stringify(rule.ports) === JSON.stringify(ports) &&
        (cidrs.length === 0 || JSON.stringify(rule.cidrs) === JSON.stringify(cidrs)) &&
        (linkLocal.length === 0 || JSON.stringify(rule.allowLinkLocalCidrs) === JSON.stringify(linkLocal)),
    );
  assert.ok(hasRule({ cidrs: ['10.20.0.0/16'], ports: [443] }), 'S3 게이트웨이 엔드포인트(자리 표시자 대역, 443) 허용이 없다');
  assert.ok(hasRule({ cidrs: ['10.20.0.0/16'], ports: [5432] }), 'PostgreSQL(5432) 허용이 없다');
  assert.ok(hasRule({ cidrs: ['10.20.0.0/16'], ports: [6379] }), 'Redis(6379) 허용이 없다');
  assert.ok(hasRule({ linkLocal: ['169.254.170.23/32'], ports: [80] }), 'EKS Pod Identity 에이전트(169.254.170.23/32:80) 허용이 없다');
  for (const rule of internal) {
    assert.ok(rule.ports?.length > 0, '나가는 규칙에 포트가 비었다');
    for (const cidr of rule.cidrs ?? []) {
      assert.notEqual(cidr, '0.0.0.0/0');
      assert.notEqual(cidr, '::/0');
      assert.doesNotMatch(cidr, /^169\.254\.169\.254\//, '메타데이터 주소를 열었다');
    }
    for (const cidr of rule.allowLinkLocalCidrs ?? []) assert.doesNotMatch(cidr, /^169\.254\.169\.254\//, '메타데이터 주소를 열었다');
  }
  assert.ok(v.service.resources?.requests?.cpu && v.service.resources?.requests?.memory, '요청 자원이 없다');
  assert.ok(v.service.resources?.limits?.memory, '메모리 한도가 없다');

  // 경량 이미지: 빌드 뒤 실행 단계는 Node 슬림 이미지·비루트·같은 CMD
  assert.ok(existsSync(DOCKERFILE), 'services/evidence-collector/Dockerfile이 없다');
  const dockerfile = readFileSync(DOCKERFILE, 'utf8');
  const stages = dockerfile.split(/^FROM /m).slice(1);
  assert.ok(stages.length >= 2, 'Dockerfile은 빌드·실행 다단계다');
  const finalStage = stages.at(-1);
  assert.match(finalStage, /node:24[^\s]*-bookworm-slim/, '실행 단계는 슬림 Node 이미지다');
  assert.doesNotMatch(finalStage, /npm install --global pnpm|pnpm install|build-essential|python3/, '실행 단계에 빌드 도구가 있다');
  assert.match(finalStage, /USER node/);
  assert.match(finalStage, /CMD \["node", "--import", "@peaket\/platform\/telemetry\/register", "dist\/main\.js"\]/);
  assert.match(finalStage, /EXPOSE 8080 9464/);
});

test('EVCOL ② 운영 꼴 Helm 렌더: ServiceAccount·Deployment·Service·ExternalSecret·NetworkPolicy만 있고 Restricted 보안·환경 값·프로브·들어옴/나감 허용이 값 파일과 같다', async () => {
  const objs = await renderProd();
  assert.deepEqual(
    objs.map((o) => o.kind).sort(),
    ['Deployment', 'ExternalSecret', 'NetworkPolicy', 'Service', 'ServiceAccount'],
    '증거 수집기 렌더 객체 종류가 ServiceAccount·Deployment·Service·ExternalSecret·NetworkPolicy와 다르다',
  );
  for (const kind of ['Role', 'RoleBinding', 'HorizontalPodAutoscaler', 'ScaledObject', 'Rollout']) {
    assert.equal(objs.filter((o) => o.kind === kind).length, 0, `${kind}가 있다`);
  }

  const sa = one(objs, 'ServiceAccount');
  assert.equal(sa.metadata?.name, NAME, 'Pod Identity 연결(platform/evidence-collector)과 서비스 계정 이름이 다르다');
  assert.equal(sa.automountServiceAccountToken, false);
  assert.equal(sa.metadata?.annotations, undefined, '값 파일이 Pod Identity 역할을 IRSA 주석으로 흉내 내지 않는다');

  const dep = one(objs, 'Deployment');
  assert.equal(dep.metadata?.namespace, undefined);
  assert.equal(dep.spec?.replicas, 1);
  const pod = dep.spec.template.spec;
  assert.equal(pod.serviceAccountName, NAME);
  assert.equal(pod.automountServiceAccountToken, false);
  assert.deepEqual(pod.securityContext, {
    runAsNonRoot: true,
    runAsUser: 1000,
    runAsGroup: 1000,
    seccompProfile: { type: 'RuntimeDefault' },
  });
  assert.equal(pod.containers.length, 1);
  const [c] = pod.containers;
  assert.equal(c.name, 'app');
  assert.equal(c.image, `ghcr.io/peaket/evidence-collector@sha256:${'c'.repeat(64)}`);
  assert.deepEqual(c.command, COMMAND);
  assert.deepEqual(c.ports, [
    { name: 'http', containerPort: APP_PORT },
    { name: 'management', containerPort: MANAGEMENT_PORT },
  ]);
  assert.deepEqual(c.envFrom, [{ secretRef: { name: `${NAME}-secrets` } }]);
  assert.deepEqual(c.securityContext, {
    allowPrivilegeEscalation: false,
    readOnlyRootFilesystem: true,
    runAsNonRoot: true,
    capabilities: { drop: ['ALL'] },
    seccompProfile: { type: 'RuntimeDefault' },
  });
  for (const probe of ['readinessProbe', 'livenessProbe', 'startupProbe']) {
    assert.equal(c[probe]?.httpGet?.port, 'management', `${probe}가 관리 포트를 본다`);
    assert.ok(['/ready', '/livez'].includes(c[probe]?.httpGet?.path), `${probe} 경로 ${c[probe]?.httpGet?.path}`);
  }
  const env = Object.fromEntries((c.env ?? []).map((e) => [e.name, e.value]));
  assert.equal(env.PEAKET_ENV, 'prod');
  assert.equal(env.PORT, String(APP_PORT));
  assert.equal(env.PEAKET_MANAGEMENT_PORT, String(MANAGEMENT_PORT));
  assert.equal(env.PEAKET_DIAG_BUCKET, 'peaket-evidence-test', 'PEAKET_DIAG_BUCKET이 diagnose.bucket에서 오지 않는다');
  assert.equal(env.OTEL_SERVICE_NAME, NAME);
  assert.match(env.NODE_OPTIONS, /--disable-sigusr1/);
  const targets = JSON.parse(env.PEAKET_EVIDENCE_TARGETS);
  assert.ok(Array.isArray(targets) && targets.length >= 2);
  for (const e of c.env ?? []) assert.doesNotMatch(e.name, /^PEAKET_EVIDENCE_(WEBHOOK_TOKEN|POSTGRES_URL|REDIS_URL)$/, `${e.name}를 env로 렌더했다`);
  for (const e of c.env ?? []) assert.doesNotMatch(e.name, SECRET_LIKE, `${e.name}가 env에 있다`);
  assert.deepEqual(c.resources, { requests: { cpu: '50m', memory: '128Mi' }, limits: { memory: '256Mi' } });

  const svc = one(objs, 'Service');
  assert.equal(svc.spec?.ports?.length, 1);
  assert.deepEqual(svc.spec.ports[0], { name: 'http', port: APP_PORT, targetPort: 'http' });

  const ext = one(objs, 'ExternalSecret');
  assert.equal(ext.spec?.secretStoreRef?.name, 'peaket-secrets');
  assert.equal(ext.spec?.secretStoreRef?.kind, 'ClusterSecretStore');
  assert.equal(ext.spec?.target?.name, `${NAME}-secrets`);
  assert.equal(ext.spec?.target?.creationPolicy, 'Owner');
  assert.deepEqual(
    Object.fromEntries((ext.spec?.data ?? []).map((d) => [d.secretKey, d.remoteRef?.key])),
    {
      PEAKET_EVIDENCE_WEBHOOK_TOKEN: 'peaket/prod/evidence/webhook-token',
      PEAKET_EVIDENCE_POSTGRES_URL: 'peaket/prod/evidence/postgres-url',
      PEAKET_EVIDENCE_REDIS_URL: 'peaket/prod/evidence/redis-url',
    },
  );
  for (const t of targets) assert.ok(ext.spec.data.some((d) => d.secretKey === t.urlEnv), `${t.urlEnv}가 ExternalSecret에 없다`);
  for (const d of ext.spec.data ?? []) assert.deepEqual(Object.keys(d).sort(), ['remoteRef', 'secretKey']);

  const np = one(objs, 'NetworkPolicy');
  assert.deepEqual(np.spec?.policyTypes, ['Ingress', 'Egress']);
  assert.equal(np.spec?.ingress?.length, 2, '들어옴 규칙은 앱 포트·관리 포트 둘이어야 한다');
  const appIngress = np.spec.ingress.find((r) => r.ports?.some((p) => p.port === APP_PORT));
  const mgmtIngress = np.spec.ingress.find((r) => r.ports?.some((p) => p.port === MANAGEMENT_PORT));
  assert.ok(appIngress, '앱 포트 8080 들어옴 규칙이 없다');
  assert.ok(mgmtIngress, '관리 포트 9464 들어옴 규칙이 없다');
  for (const rule of [appIngress, mgmtIngress]) {
    assert.equal(rule.from?.length, 1);
    assert.ok(hasNamespace(rule.from[0], 'observability'), '들어오는 곳이 observability 네임스페이스로 좁혀지지 않았다');
  }
  assert.deepEqual(appIngress.ports, [{ protocol: 'TCP', port: APP_PORT }]);
  assert.deepEqual(mgmtIngress.ports, [{ protocol: 'TCP', port: MANAGEMENT_PORT }]);

  const egress = np.spec?.egress ?? [];
  assert.ok(egress.length >= 5, `나가는 규칙이 모자라다(${egress.length})`);
  const hasEgress = (predicate) => egress.some(predicate);
  assert.ok(
    hasEgress((r) =>
      r.ports?.some((p) => p.port === 53 && p.protocol === 'UDP') &&
      r.to?.some((t) => t.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'] === 'kube-system' && t.podSelector?.matchLabels?.['k8s-app'] === 'kube-dns'),
    ),
    '클러스터 DNS 나감 규칙이 없다',
  );
  for (const [cidr, port] of [['10.20.0.0/16', 443], ['10.20.0.0/16', 5432], ['10.20.0.0/16', 6379]]) {
    assert.ok(
      hasEgress((r) => r.ports?.some((p) => p.protocol === 'TCP' && p.port === port) && r.to?.some((t) => t.ipBlock?.cidr === cidr)),
      `${cidr}:${port} 나감 규칙이 없다`,
    );
  }
  assert.ok(
    hasEgress((r) => r.ports?.some((p) => p.protocol === 'TCP' && p.port === 80) && r.to?.some((t) => t.ipBlock?.cidr === '169.254.170.23/32')),
    'EKS Pod Identity 에이전트(169.254.170.23/32:80) 나감 규칙이 없다',
  );
  for (const rule of egress) {
    for (const to of rule.to ?? []) {
      const cidr = to.ipBlock?.cidr;
      if (!cidr) continue;
      assert.ok(!['0.0.0.0/0', '::/0'].includes(cidr), `공인 전체 대역 ${cidr}을 열었다`);
      assert.notEqual(cidr, '169.254.169.254/32', '메타데이터 주소를 열었다');
    }
  }
});
