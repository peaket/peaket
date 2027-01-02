// BAT-087 데모 무대의 객체·값(로컬 kind). 클러스터를 부르지 않는 순수 함수다(시험: demo-objects.test.mjs).
// - 워크로드: 서비스 5(새 이미지) + bundle·ops-svc·pg-simulator(기존 이미지) + 앱 5 + mock-idv·mock-oidc
// - 저장소: PostgreSQL 하나(purchase)에 논리 DB 셋, Valkey 하나(대기열·좌석·세션), Kafka 토픽(v1-objects.mjs의 목록)
// - 게이트웨이: deploy/gateways의 실제 HTTPRoute·ReferenceGrant를 그대로 올리고, 데모에만 필요한 것(앱 리스너·대기실 라우트·
//   포트 붙은 출처·bundle이 사는 purchase 네임스페이스로의 backendRef)만 더한다. 대역 백엔드(gateway-echo)는 쓰지 않는다
// - 로컬 데모의 PEAKET_ENV는 local이다(demo가 아니다). 합본은 local·ci에서만 시작한다(감독 결정 2026-11-20)
// - 비밀 값은 여기서 만들지 않는다. cluster.mjs가 이 PC에서 만들어 Secret으로만 넣고 `.cache/peaket-tools/demo-secrets/`에 둔다
import { createHash } from 'node:crypto';
import { V1_PORTS, v1EnvFiles } from './v1-stage.mjs';
import { DEMO_EXTRA_KAFKA_TOPICS, V1_KAFKA_TOPICS, V1_POSTGRES_TAG, V1_VALKEY_TAG } from './v1-objects.mjs';
import { demoOriginSecurityPatch, GATEWAY_PROXY_IMAGE, LOCAL_PROXY_CPU_REQUEST } from './gateway-objects.mjs';

export const DEMO_ENV = 'local';
export const DEMO_CLUSTER = 'lane4-demo';
export const DEMO_SEED_FILE = 'deploy/envs/demo/seed/base.yaml';
export const DEMO_OVERLAY_DIR = 'deploy/envs/local/demo';
export const DEMO_SECRETS_DIR = '.cache/peaket-tools/demo-secrets';
/** 로컬 데모 모의 OIDC 제공자(운영·클라우드에는 넣지 않는다) */
export const DEMO_MOCK_OIDC = Object.freeze({
  name: 'mock-oidc',
  namespace: 'web',
  port: 18900,
  pathPrefix: '/mock-oidc',
  internalBase: 'http://mock-oidc.web.svc.cluster.local:18900',
  clientSecret: (provider) => `${provider}-secret-${'x'.repeat(16)}`,
});
export const DEMO_MOCK_OIDC_USERS = Object.freeze({
  kakao: Object.freeze({ sub: 'demo-kakao-jimin', email: 'jimin@example.test' }),
  naver: Object.freeze({ sub: 'demo-naver-local', email: 'naver-local@example.test' }),
  google: Object.freeze({ sub: 'demo-google-haneul', email: 'haneul@example.test' }),
});
/** 데모 네임스페이스 여섯(deploy/gateways의 ReferenceGrant와 같은 이름) */
export const DEMO_NAMESPACES = Object.freeze(['queue', 'purchase', 'ticket', 'trust', 'core', 'web']);
/** 공용 AWS 흉내 서버(moto S3)가 사는 네임스페이스. 데모가 만들고 demo-down이 함께 지운다 */
export const DEMO_LOCAL_NAMESPACE = 'peaket-local';
export const DEMO_IMAGE_BUCKET = 'peaket-image';
export const DEMO_IMAGE_S3_ENDPOINT = 'http://aws.peaket-local.svc.cluster.local:5000';
export const DEMO_IMAGE_S3_REGION = 'ap-northeast-2';
/** demo가 적용하는 moto S3 원본(deploy/local/aws.yaml)과 그 Service·Deployment */
export const DEMO_MOTO = Object.freeze({
  manifest: 'deploy/local/aws.yaml',
  namespace: DEMO_LOCAL_NAMESPACE,
  deployment: 'aws',
  service: 'aws',
  port: 5000,
  image: 'motoserver/moto:5.2.5',
});
/** 로컬 모의 악성 코드 검사기(LCH-150 T1). core-svc 이미지의 node로 ConfigMap 스크립트를 돌린다 */
export const DEMO_MOCK_SCANNER = Object.freeze({
  name: 'mock-malware-scanner',
  configMap: 'mock-malware-scanner-script',
  namespace: 'core',
  file: 'mock-malware-scanner.mjs',
  mountPath: '/scripts',
  intervalMs: 100,
});
/** 로컬 이미지 출처(LCH-150 T2, ADR-0528). 운영의 CDN 자리에서 게시된 파생본만 읽어 준다. core-svc 이미지의 node로 ConfigMap 스크립트를 돌린다 */
export const DEMO_IMAGE_ORIGIN = Object.freeze({
  name: 'demo-image-origin',
  configMap: 'demo-image-origin-script',
  namespace: 'core',
  file: 'demo-image-origin.mjs',
  mountPath: '/scripts',
  port: 8080,
  // 게이트웨이는 갈래만 나누고 정확한 꼴은 이미지 출처가 본다. Envoy는 큰 정규식(반복 횟수 {8} 등을 펼친 크기 100 초과)을 거절하고,
  // 그러면 www 라우트 설정 전체가 적용되지 않는다(2026-12-23 Envoy v1.40.2에서 봄). 반복 횟수를 적지 않는다
  routePath: '^/(production|banner|review)/[0-9a-f-]+/[0-9]+\\.(avif|webp)$',
});
/** demo-down이 지우는 네임스페이스: 데모 여섯 + moto의 peaket-local */
export const DEMO_CLEANUP_NAMESPACES = Object.freeze([...DEMO_NAMESPACES, DEMO_LOCAL_NAMESPACE]);
/** 이 PC 포트의 시작 값과 워크로드별 포트(deploy/gateways 리스너 이름 차례와 같다) */
export const DEMO_GATEWAY_BASE_PORT = 18441;
/** 다른 kind 클러스터가 기본 포트를 쓰고 있으면 PEAKET_DEMO_GATEWAY_BASE_PORT(또는 PEAKET_GATEWAY_BASE_PORT)로 옮긴다 */
export const demoGatewayBasePort = (env = process.env) => Number(env.PEAKET_DEMO_GATEWAY_BASE_PORT || env.PEAKET_GATEWAY_BASE_PORT || DEMO_GATEWAY_BASE_PORT);
export const demoGatewayPorts = (base = demoGatewayBasePort()) =>
  Object.freeze({
    www: base,
    api: base,
    queue: base + 1,
    'queue-files': base + 1,
    partner: base + 2,
    'partner-api': base + 2,
    'ops-api': base + 3,
    console: base + 3,
    'scanner-api': base + 4,
    scanner: base + 4,
  });
export const DEMO_GATEWAY_PORTS = demoGatewayPorts(DEMO_GATEWAY_BASE_PORT);
/** 업무 gRPC(identity)와 모의 기관의 kind 노드 포트·이 PC 포트 */
export const DEMO_PORTS = Object.freeze({ grpc: 19051, grpcNodePort: 30051, idv: 18920, idvNodePort: 30189 });
/** 로컬 데모 모의 본인확인기관(같은 출처 www의 /mock-idv 경로로 연다) */
export const DEMO_MOCK_IDV = Object.freeze({
  name: 'mock-idv',
  namespace: 'core',
  port: DEMO_PORTS.idv,
  pathPrefix: '/mock-idv',
});
/** 정본 호스트 이름(deploy/gateways의 리스너 그대로) */
export const DEMO_HOSTS = Object.freeze({
  www: 'www.peaket.example',
  api: 'api.peaket.example',
  queue: 'queue.peaket.example',
  'queue-files': 'queue-files.peaket.example',
  partner: 'partner.peaket.example',
  'partner-api': 'partner-api.peaket.example',
  'ops-api': 'ops-api.peaket.example',
  console: 'console.peaket.example',
  'scanner-api': 'scanner-api.peaket.example',
  scanner: 'scanner.peaket.example',
});
/** 포트를 붙인 출처(브라우저 Origin·CORS·PEAKET_WEB_ORIGIN이 같아야 한다) */
export function demoOrigins(ports = demoGatewayPorts()) {
  return Object.fromEntries(Object.entries(DEMO_HOSTS).map(([k, host]) => [k, `https://${host}:${ports[k]}`]));
}
/** 호스트 키별 origin. 포트 없는 정본 이름을 포트 붙은 값으로 바꿀 때 쓴다 */
const baseOrigins = (ports = demoGatewayPorts()) =>
  Object.fromEntries(Object.entries(DEMO_HOSTS).map(([k, host]) => [`https://${host}`, `https://${host}:${ports[k]}`]));

/**
 * `deploy/envs/local/demo/*.yaml`의 출처 환경 값은 18441~18445로 적혀 있다. 다른 kind 클러스터가 그 포트를
 * 쓰고 있어 시작 포트를 옮기면(예: 19441) WebAuthn Origin·CSRF 검사가 브라우저 출처와 어긋난다.
 * 그때만 워크로드별로 덮어쓸 환경 값을 돌려준다. 값은 demoOrigins와 같은 포트 붙은 출처다.
 * 다만 웹 CSP는 기본 포트에서도 이 함수가 정한다(값이 없으면 포트 없는 PROD_ORIGINS로 떨어져 포트 붙은 API 출처를 막는다).
 */
export function demoPortEnvOverrides(ports = demoGatewayPorts()) {
  const o = demoOrigins(ports);
  // 소비자 웹의 CSP connect-src는 요청마다 이 값으로 만든다(포트 없는 기본값이면 브라우저가 API 출처를 막는다)
  const web = {
    PEAKET_WEB_ORIGIN: o.www,
    PEAKET_CSP_ORIGINS: JSON.stringify({
      api: o.api,
      queue: o.queue,
      queueFiles: o['queue-files'],
      partnerApi: o['partner-api'],
      opsApi: o['ops-api'],
      scannerApi: o['scanner-api'],
      apiWs: o.api.replace('https://', 'wss://'),
    }),
  };
  // 기본 포트 데모는 웹 CSP만 덮는다. 나머지 워크로드 환경 값은 YAML에 이미 같은 포트로 적혀 있어 롤아웃을 늘리지 않는다
  if (ports.www === DEMO_GATEWAY_PORTS.www) return { web };
  return {
    'core-svc': { PEAKET_IMAGE_BASE_URL: o.www },
    'identity-svc': {
      PEAKET_PARTNER_CONSOLE_ORIGIN: o.partner,
      PEAKET_OPS_CONSOLE_ORIGIN: o.console,
      PEAKET_SCANNER_PWA_ORIGIN: o.scanner,
      PEAKET_PUBLIC_ORIGIN: o['scanner-api'],
      PEAKET_STAFF_INVITATION_URL: `${o.www}/staff/invitations`,
    },
    'realtime-gw': { PEAKET_WEB_ORIGIN: o.www, PEAKET_ADMISSION_ISSUER: o.queue },
    'ticket-svc': { PEAKET_PUBLIC_ORIGIN: o['scanner-api'], PEAKET_SCANNER_PWA_ORIGIN: o.scanner },
    // 관제 콘솔은 이미지 ENV의 18444·18445를 런타임 값으로 덮는다(서버가 시작할 때 읽는다)
    'console-host': { PEAKET_OPS_API_ORIGIN: o['ops-api'], PEAKET_SCANNER_ORIGIN: o.scanner },
    web,
  };
}

/** 데모 이미지 이름(기존 셋은 재사용, 새 열은 demo-images.mjs가 만든다) */
export const DEMO_IMAGES = Object.freeze({
  'identity-svc': 'peaket/identity-svc:demo',
  'ticket-svc': 'peaket/ticket-svc:demo',
  'trust-svc': 'peaket/trust-svc:demo',
  'core-svc': 'peaket/core-svc:demo',
  'realtime-gw': 'peaket/realtime-gw:demo',
  bundle: 'peaket/bundle:demo',
  'ops-svc': 'peaket/ops-svc:demo',
  'pg-simulator': 'peaket/pg-simulator:demo',
  web: 'peaket/web:demo',
  partner: 'peaket/partner:demo',
  'console-host': 'peaket/console-host:demo',
  scanner: 'peaket/scanner:demo',
  'queue-room': 'peaket/queue-room:demo',
  // LCH-150 T1: image-worker는 core-svc 이미지의 다른 진입점이라 새로 굽지 않고 같은 이미지를 쓴다
  'image-worker': 'peaket/core-svc:demo',
});

/**
 * 데모 워크로드와 기대 복제 수. demo-status가 readyReplicas를 이 표와 견준다.
 * bundle은 queue·admission·purchase·payment를 한 파드로 덮는다(감독 결정 2). 운영 모양(서비스별 1복제)과 다르다.
 */
export const DEMO_WORKLOADS = Object.freeze([
  { name: 'identity-svc', namespace: 'core', port: 8080, extraPorts: [{ name: 'grpc', port: 50051 }], replicas: 1 },
  // core gRPC는 identity가 병합 확인·흡수 계정 통지(MergeNoticeService)에 부른다(ADR-0421 결정 4). 차트 값(deploy/workloads/core-svc)이 같은 포트를 연다
  { name: 'core-svc', namespace: 'core', port: 8080, extraPorts: [{ name: 'grpc', port: 50051 }], replicas: 1 },
  // LCH-150 T1: 이미지 처리기(core-svc 이미지의 다른 진입점). 업무 gRPC 50051 하나만 연다
  { name: 'image-worker', namespace: 'core', port: 50051, replicas: 1, reused: true },
  { name: 'ops-svc', namespace: 'core', port: 8080, replicas: 1, reused: true },
  { name: 'ticket-svc', namespace: 'ticket', port: 8080, extraPorts: [{ name: 'grpc', port: 50051 }], replicas: 1 },
  { name: 'trust-svc', namespace: 'trust', port: 8080, extraPorts: [{ name: 'grpc', port: 50051 }], replicas: 1 },
  // purchase-grpc는 회차 취소 환불·판정 미리보기(ops-svc → purchase-svc gRPC)를 위한 포트다. payment·queue와 겹치지 않게 50053
  { name: 'bundle', namespace: 'purchase', port: 8080, extraPorts: [{ name: 'purchase', port: 8081 }, { name: 'admission', port: 8082 }, { name: 'payment', port: 8084 }, { name: 'purchase-grpc', port: 50053 }], replicas: 1, reused: true },
  { name: 'pg-simulator', namespace: 'purchase', port: 8790, replicas: 1, reused: true },
  { name: 'realtime-gw', namespace: 'purchase', port: 8080, replicas: 1 },
  { name: 'web', namespace: 'web', port: 3000, replicas: 1 },
  { name: 'partner', namespace: 'web', port: 3001, replicas: 1 },
  { name: 'console-host', namespace: 'web', port: 8080, replicas: 1 },
  { name: 'scanner', namespace: 'web', port: 8080, replicas: 1 },
  { name: 'queue-room', namespace: 'web', port: 8080, replicas: 1 },
]);

/** 데모가 만드는 논리 DB 여섯(한 PostgreSQL) */
export const DEMO_DATABASES = Object.freeze({ identity: 'peaket_demo_identity', core: 'peaket_demo_core', ticket: 'peaket_demo_ticket', ops: 'peaket_demo_ops', purchase: 'peaket_demo_purchase', payment: 'peaket_demo_payment' });
/** 데모 DB 로그인 사용자(비밀번호는 무대마다 새로 만든 keys.dbPassword 하나) */
export const DEMO_DB_USERS = Object.freeze({
  identity: 'identity_app',
  ticket: 'ticket_app',
  ops: 'ops_app_login',
  opsPartner: 'ops_partner_login',
  purchase: 'purchase_app',
  payment: 'payment_app',
  core: ['core_app_login', 'core_partner_login', 'core_ops_login', 'core_search_login', 'core_notify_login'],
});

/** 데모 네임스페이스 객체 */
export function demoNamespaces() {
  return DEMO_NAMESPACES.map((name) => ({ apiVersion: 'v1', kind: 'Namespace', metadata: { name, labels: { 'app.kubernetes.io/part-of': 'peaket-demo' } } }));
}

/** moto S3가 사는 peaket-local 네임스페이스 객체 */
export function demoLocalNamespace() {
  return { apiVersion: 'v1', kind: 'Namespace', metadata: { name: DEMO_LOCAL_NAMESPACE, labels: { 'app.kubernetes.io/part-of': 'peaket-demo' } } };
}

const labels = (name) => ({ 'app.kubernetes.io/name': name, 'app.kubernetes.io/part-of': 'peaket-demo' });
const secret = (name, namespace, stringData) => ({ apiVersion: 'v1', kind: 'Secret', metadata: { name, namespace }, type: 'Opaque', stringData });

/** 서비스 하나의 클러스터 안 주소(네임스페이스·이름은 DEMO_WORKLOADS) */
export function demoServiceUrl(workload, port, namespace = DEMO_WORKLOADS.find((w) => w.name === workload)?.namespace) {
  if (!namespace) throw new Error(`모르는 워크로드: ${workload}`);
  return `http://${workload}.${namespace}.svc.cluster.local:${port}`;
}

/** DB 주소(로그인 사용자·DB마다). 비밀번호가 16자 이상 base64url이 아니면 던진다 */
export function demoDatabaseUrls(password) {
  if (typeof password !== 'string' || !/^[A-Za-z0-9_-]{16,}$/.test(password)) throw new RangeError('DB 비밀번호는 16자 이상의 base64url이다');
  const base = `postgres://`;
  const host = 'demo-postgres.purchase.svc.cluster.local:5432';
  const url = (user, db) => `${base}${user}:${password}@${host}/${db}`;
  return {
    identity: url(DEMO_DB_USERS.identity, DEMO_DATABASES.identity),
    ticket: url(DEMO_DB_USERS.ticket, DEMO_DATABASES.ticket),
    ops: url(DEMO_DB_USERS.ops, DEMO_DATABASES.ops),
    opsPartner: url(DEMO_DB_USERS.opsPartner, DEMO_DATABASES.ops),
    purchase: url(DEMO_DB_USERS.purchase, DEMO_DATABASES.purchase),
    payment: url(DEMO_DB_USERS.payment, DEMO_DATABASES.payment),
    core: url(DEMO_DB_USERS.core[0], DEMO_DATABASES.core),
    corePartner: url(DEMO_DB_USERS.core[1], DEMO_DATABASES.core),
    coreOps: url(DEMO_DB_USERS.core[2], DEMO_DATABASES.core),
    coreSearch: url(DEMO_DB_USERS.core[3], DEMO_DATABASES.core),
    coreNotify: url(DEMO_DB_USERS.core[4], DEMO_DATABASES.core),
  };
}

/** PostgreSQL 하나(데모 DB 셋). 임시 저장소(emptyDir)라 다시 올리면 새 비밀번호로 처음부터 만든다 */
export function demoPostgresObjects() {
  const name = 'demo-postgres';
  const l = labels(name);
  return [
    { apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: 'purchase', labels: l }, spec: { selector: l, ports: [{ name: 'pg', port: 5432, targetPort: 5432 }] } },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace: 'purchase', labels: l },
      spec: {
        replicas: 1,
        strategy: { type: 'Recreate' },
        selector: { matchLabels: l },
        template: {
          metadata: { labels: l },
          spec: {
            automountServiceAccountToken: false,
            securityContext: { runAsNonRoot: true, runAsUser: 70, runAsGroup: 70, fsGroup: 70, seccompProfile: { type: 'RuntimeDefault' } },
            containers: [
              {
                name: 'postgres',
                image: V1_POSTGRES_TAG,
                imagePullPolicy: 'IfNotPresent',
                args: ['-c', 'max_connections=300'],
                envFrom: [{ secretRef: { name: 'demo-postgres' } }],
                ports: [{ name: 'pg', containerPort: 5432 }],
                readinessProbe: { exec: { command: ['pg_isready', '-U', 'postgres'] }, periodSeconds: 2 },
                resources: { requests: { cpu: '250m', memory: '512Mi' }, limits: { memory: '1Gi' } },
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } },
                volumeMounts: [
                  { name: 'data', mountPath: '/var/lib/postgresql' },
                  { name: 'run', mountPath: '/var/run/postgresql' },
                  { name: 'tmp', mountPath: '/tmp' },
                ],
              },
            ],
            volumes: [{ name: 'data', emptyDir: {} }, { name: 'run', emptyDir: {} }, { name: 'tmp', emptyDir: {} }],
          },
        },
      },
    },
  ];
}

/** Valkey 하나(대기열·좌석·세션·샵). 로컬 데모는 TLS를 끈다(운영은 TLS·클러스터) */
export function demoValkeyObjects() {
  const name = 'demo-valkey';
  const l = labels(name);
  return [
    { apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: 'purchase', labels: l }, spec: { selector: l, ports: [{ name: 'redis', port: 6379, targetPort: 6379 }] } },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace: 'purchase', labels: l },
      spec: {
        replicas: 1,
        selector: { matchLabels: l },
        template: {
          metadata: { labels: l },
          spec: {
            automountServiceAccountToken: false,
            securityContext: { runAsNonRoot: true, runAsUser: 999, runAsGroup: 999, seccompProfile: { type: 'RuntimeDefault' } },
            containers: [
              {
                name: 'valkey',
                image: V1_VALKEY_TAG,
                imagePullPolicy: 'IfNotPresent',
                args: ['valkey-server', '--save', '', '--appendonly', 'no', '--protected-mode', 'no'],
                ports: [{ name: 'redis', containerPort: 6379 }],
                readinessProbe: { tcpSocket: { port: 6379 }, periodSeconds: 2 },
                resources: { requests: { cpu: '100m', memory: '128Mi' }, limits: { memory: '256Mi' } },
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } },
                volumeMounts: [{ name: 'data', mountPath: '/data' }],
              },
            ],
            volumes: [{ name: 'data', emptyDir: {} }],
          },
        },
      },
    },
  ];
}

/**
 * 데모의 Kafka 토픽: v1 무대 목록에 identity 알림 사건 둘(로그인 수단 변경·계정 병합)과 세션 종료 사건을 더한다(F-06-1, ADR-0421 결정 4).
 * 데모 identity Outbox 릴레이가 보내고 core 알림 소비자·제어 토픽 소비자가 읽는다. 로컬 Kafka는 자동 생성을 끄므로 미리 만든다
 */
export function demoTopics() {
  return [...new Set([...V1_KAFKA_TOPICS, ...DEMO_EXTRA_KAFKA_TOPICS])];
}

/**
 * bundle 한 파드가 덮는 서비스의 Service 별칭(데모 전용). 게이트웨이 HTTPRoute는 이름을 그대로 두고
 * 네임스페이스만 purchase로 바꾸므로, 같은 이름·포트(8080)의 Service가 bundle 파드를 가리켜야 한다.
 * targetPort는 합본 안 각 서비스의 앱 포트다(V1_PORTS: queue 8080·purchase 8081·admission 8082·payment 8084).
 */
export function bundleServiceAliases() {
  return [
    ['queue-svc', 'queue'],
    ['purchase-svc', 'purchase'],
    ['payment-svc', 'payment'],
    ['admission-ctrl', 'admission'],
  ].map(([name, key]) => ({
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name, namespace: 'purchase', labels: { 'app.kubernetes.io/name': name, 'app.kubernetes.io/part-of': 'peaket-demo' } },
    spec: { selector: { 'app.kubernetes.io/name': 'bundle' }, ports: [{ name: 'http', port: 8080, targetPort: V1_PORTS[key === 'admission' ? 'admission-ctrl' : `${key}-svc`].app }] },
  }));
}

/** 데모 무대의 클러스터 안 주소 묶음(env 파일·Secret이 쓴다) */
export function demoLayout() {
  return {
    postgresHost: 'demo-postgres.purchase.svc.cluster.local:5432',
    redisUrl: 'redis://demo-valkey.purchase.svc.cluster.local:6379',
    kafkaBrokers: 'peaket-kafka-bootstrap.kafka.svc.cluster.local:9092',
    pgSimUrl: 'http://pg-simulator.purchase.svc.cluster.local:8790',
    identityHttp: demoServiceUrl('identity-svc', 8080),
    identityGrpc: 'identity-svc.core.svc.cluster.local:50051',
    coreHttp: demoServiceUrl('core-svc', 8080),
    ticketGrpc: 'ticket-svc.ticket.svc.cluster.local:50051',
    trustGrpc: 'trust-svc.trust.svc.cluster.local:50051',
    purchaseGrpc: 'bundle.purchase.svc.cluster.local:50053',
    bundleServiceUrls: {
      'queue-svc': demoServiceUrl('bundle', V1_PORTS['queue-svc'].app),
      'purchase-svc': demoServiceUrl('bundle', V1_PORTS['purchase-svc'].app),
      'admission-ctrl': demoServiceUrl('bundle', V1_PORTS['admission-ctrl'].app),
      'payment-svc': demoServiceUrl('bundle', V1_PORTS['payment-svc'].app),
    },
  };
}

/** 비밀 파일의 Solapi 웹훅 서명 키(SHA1(secret) 소문자 hex 40자)를 확인한다. 비었으면 undefined(칸을 만들지 않는다) */
function demoWebhookKeyHex(value) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) return undefined;
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value)) {
    // 값은 싣지 않는다
    throw new Error('demo 비밀 파일 notify.sms.webhookSecret은 원래 비밀이 아니라 SHA1(secret)의 소문자 hex 40자여야 한다(Secrets Manager에 넣는 값과 같다, 런북 F-06-6 §5 단계 4)');
  }
  return value;
}

/**
 * 실제 발송 자격 증명(demo 비밀 파일의 notify)을 core-svc 환경 값으로 바꾼다. 값이 없으면 빈 객체다.
 * 비밀은 로컬 무대 Secret(demo-core)으로만 들어가고 저장소에는 남지 않는다. 없는 값은 넣지 않는다
 * (core-svc가 fail-closed로 시작을 멈춰 무엇이 빠졌는지 드러나게 한다).
 * notify.sms.webhookSecret은 Solapi 원래 비밀이 아니라 Secrets Manager에 넣는 것과 같은 SHA1(secret)의 소문자 hex 40자다
 * (notify §4.9.3, 런북 F-06-6 §5 단계 4). 그대로 옮기고 SHA-1을 계산하지 않는다. 꼴이 틀리면 값을 싣지 않은 오류로 멈춘다.
 * @param {any} notify
 * @returns {Record<string, string>}
 */
export function demoNotifyEnv(notify) {
  if (!notify || typeof notify !== 'object') return {};
  const env = {};
  const put = (name, value) => {
    if (typeof value === 'string' && value.trim() !== '') env[name] = value;
  };
  const rate = (name, value) => {
    if (value !== undefined && value !== null && value !== '') env[name] = String(value);
  };
  if (notify.mail?.from) {
    env.PEAKET_NOTIFY_MAIL_PROVIDER = 'ses';
    put('PEAKET_SES_REGION', notify.sesRegion);
    put('PEAKET_NOTIFY_MAIL_FROM', notify.mail.from);
    put('PEAKET_NOTIFY_MAIL_FROM_DOMAIN', notify.mail.fromDomain);
    put('PEAKET_SES_CONFIGURATION_SET', notify.mail.configurationSet);
    put('PEAKET_SES_SNS_TOPIC_ARN', notify.mail.snsTopicArn);
    rate('PEAKET_NOTIFY_MAIL_RATE_PER_SEC', notify.mail.ratePerSec);
  }
  if (notify.sms?.apiKey) {
    env.PEAKET_NOTIFY_SMS_PROVIDER = 'solapi';
    put('PEAKET_SOLAPI_API_KEY', notify.sms.apiKey);
    put('PEAKET_SOLAPI_API_SECRET', notify.sms.apiSecret);
    put('PEAKET_SOLAPI_SENDER_NUMBER', notify.sms.senderNumber);
    put('PEAKET_NOTIFY_SMS_WEBHOOK_SECRET', demoWebhookKeyHex(notify.sms.webhookSecret));
    rate('PEAKET_NOTIFY_SMS_RATE_PER_SEC', notify.sms.ratePerSec);
  }
  // 알림톡은 카카오 채널·템플릿 승인 전까지 끈다. 켤 때만 solapi와 PF·템플릿을 넣는다
  if (notify.alimtalk && notify.alimtalk.pfId && notify.alimtalk.templates) {
    env.PEAKET_NOTIFY_ALIMTALK_PROVIDER = 'solapi';
    put('PEAKET_SOLAPI_ALIMTALK_PF_ID', notify.alimtalk.pfId);
    put('PEAKET_NOTIFY_ALIMTALK_TEMPLATES', notify.alimtalk.templates);
  } else if (notify.sms) {
    env.PEAKET_NOTIFY_ALIMTALK_PROVIDER = 'off';
  }
  if (notify.vapid) {
    put('PEAKET_VAPID_PRIVATE_KEY', notify.vapid.privateKey);
    put('PEAKET_VAPID_PUBLIC_KEY', notify.vapid.publicKey);
    put('PEAKET_VAPID_SUBJECT', notify.vapid.subject);
  }
  put('PEAKET_NOTIFY_OPTOUT_KEY', notify.optoutKey);
  put('PEAKET_NOTIFY_TOPIC_KEY', notify.topicKey);
  put('PEAKET_PUBLIC_ORIGIN', notify.publicOrigin);
  // 실제 문자·메일을 받아도 되는 번호·주소(글자 또는 배열). 운영 밖 실제 제공자는 이것이 채널을 덮어야 시작한다(ADR-0420 결정 1).
  // 없거나 비면 넣지 않는다(core-svc가 시작 전에 PEAKET_NOTIFY_TEST_ALLOWLIST를 가리키며 멈춘다)
  const allowlist = Array.isArray(notify.testAllowlist)
    ? notify.testAllowlist.filter((v) => typeof v === 'string').map((v) => v.trim()).filter((v) => v !== '').join(',')
    : notify.testAllowlist;
  put('PEAKET_NOTIFY_TEST_ALLOWLIST', allowlist);
  return env;
}

/**
 * 데모 Secret들. keys는 cluster.mjs가 이 PC에서 새로 만든 시험 값이고 여기서 만들지 않는다.
 * - demo-postgres: PostgreSQL 비밀번호
 * - demo-identity·demo-core·demo-ticket·demo-trust·demo-realtime: 서비스 환경 값(DB 주소·Redis·토큰 키·TOTP/페퍼 키)
 * - demo-bundle-env: 합본의 서비스별 환경 파일 넷(`<서비스>.env`)
 * - demo-pg-simulator·demo-idv: 결제 시뮬레이터·모의 기관 시험 키
 * - demo-bootstrap: 첫 관리자·패스키·promoter 부트스트랩 값(감사 기록 없음, 로컬 데모 전용)
 * - demo-bootstrap-core: 첫 promoter 부트스트랩 Job 전용 슈퍼유저 DSN(실행 파드는 받지 않는다)
 * - demo-web·demo-partner: Next 서버 액션 암호화 키(keys.serverActionsKey, 두 앱이 같은 값)
 * @param {{ keys: { dbPassword: string, idvSecret: string, pgSim: { secretKey: string, clientKey: string }, tokenKeys: Record<string, { privateJwk: unknown }>, pepperKey: string, totpKey: string, internalToken: string, serverActionsKey?: string, queueTokenKey?: string, admission?: any, ecdh?: any, batchRandomness?: string }, bootstrap: unknown }} o
 */
export function demoSecrets(o) {
  const k = o.keys;
  const urls = demoDatabaseUrls(k.dbPassword);
  const L = demoLayout();
  const token = (name) => JSON.stringify(k.tokenKeys[name].privateJwk);
  const admissionKeys = k.admission ?? { privateJwk: (k.tokenKeys.admission ?? k.tokenKeys.fan).privateJwk, jwks: { keys: [] } };
  const ecdh = k.ecdh ?? { privateJwk: (k.tokenKeys.ecdh ?? k.tokenKeys.fan).privateJwk, publicJwk: (k.tokenKeys.ecdh ?? k.tokenKeys.fan).privateJwk };
  const bundleKeys = {
    admission: { privateJwk: admissionKeys.privateJwk, jwks: admissionKeys.jwks ?? { keys: [] } },
    ecdh,
    batchRandomness: k.batchRandomness ?? 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    pgSim: k.pgSim,
    queueTokenKey: k.queueTokenKey ?? `demoq:${k.dbPassword}`,
  };
  const files = v1EnvFiles({
    keys: bundleKeys,
    queueRedisUrl: L.redisUrl,
    seatRedisUrl: L.redisUrl,
    purchaseDatabaseUrl: urls.purchase,
    paymentDatabaseUrl: urls.payment,
    seatmapDir: '/etc/peaket/seatmaps',
    batchResultDir: '/var/peaket/batch-results',
    pgSimUrl: L.pgSimUrl,
    kafkaBrokers: L.kafkaBrokers,
    paymentPodCount: 1,
  });
  // 결제창 복귀(payment-svc)와 대기열 파일 CORS(queue-svc)가 브라우저 Origin(포트 포함)을 쓰게 한다(RV-02).
  // 포트 없는 기본값(https://www.peaket.example)·http://localhost:3000은 브라우저 출처와 달라 막힌다
  const webOrigin = demoOrigins().www;
  files['queue-svc'].PEAKET_WEB_ORIGIN = webOrigin;
  files['payment-svc'].PEAKET_WEB_ORIGIN = webOrigin;
  // 데모의 결제사는 pg-simulator 하나다. 판매 승인(F-07-7 ADR-0370)은 기본 결제사 채널이 켜져 있는지 보므로,
  // 시뮬레이터를 포트원 설정으로 함께 등록해 '채널이 켜짐'으로 보이게 한다. core-svc 오버레이는 PEAKET_PG_DEFAULT=PORTONE이다.
  // 시뮬레이터 키 접두사(sim_sk_)는 시험 환경에서만 허용되고, 주소도 공식 주소가 아니어야 한다(config.ts loadPortoneGatewayConfig)
  files['payment-svc'].PEAKET_PG_PORTONE_URL = L.pgSimUrl;
  files['payment-svc'].PEAKET_PG_PORTONE_SECRET = k.pgSim.secretKey;
  // 상점 ID는 pg-simulator의 PORTONE_STORE_ID(services/pg-simulator/src/portone-shape.ts)와 같아야 한다. 시뮬레이터는 다른 상점의 승인·조회를
  // 404 PAYMENT_NOT_FOUND로 답하고 포트원 어댑터는 그것을 UNKNOWN으로 읽어, 회차 결제사 사본이 PORTONE인 S1 결제가 확정되지 않는다(2026-12-04 kind 1차 창).
  // 이 파일은 원본(TS)을 읽지 않는 순수 모듈이라 글자로 맞춘다. 시뮬레이터 값을 바꾸면 여기도 바꾼다. 웹 결제창 storeId도 payment-svc가 이 값으로 준다
  files['payment-svc'].PEAKET_PG_PORTONE_STORE_ID = 'store-sim';
  files['payment-svc'].PEAKET_PG_PORTONE_CHANNEL_KEY = 'channel-demo';
  files['payment-svc'].PEAKET_PG_PORTONE_WEBHOOK_SECRET = `whsec_${createHash('sha256').update(`peaket-demo-portone-webhook:${k.pgSim.secretKey}`).digest().subarray(0, 24).toString('base64')}`;
  // 판매 승인 게이트(core)와 결제 경로가 같은 결제사를 보게, 데모의 기본 결제사를 시뮬레이터가 대신하는 포트원으로 맞춘다.
  // 지급대행 스위치도 켜야 청구서의 portoneEnabled가 참이 된다(결제 포트원 설정만으로는 꺼져 있다)
  // S1 재생은 시뮬레이터 인증 경로를 쓴다. PORTONE 채널 값은 판매 승인 확인용으로 그대로 둔다.
  files['payment-svc'].PEAKET_PG_DEFAULT = 'SIMULATOR';
  files['payment-svc'].PEAKET_PG_FALLBACK = 'none';
  files['payment-svc'].PEAKET_PAYOUT_PORTONE_ENABLED = 'true';
  files['payment-svc'].PEAKET_PAYOUT_PORTONE_CONTRACT_ID = 'contract-demo';
  // 팬 취소의 재인증 확인기(purchase-svc)가 identity 팬 공개키를 읽게 한다. 없으면 local·ci는 닫힌 대역(늘 403)이라
  // BAT-086의 S5(팬 재인증 → 티켓 취소)가 끝나지 않는다. 발급자는 identity-svc의 PEAKET_TOKEN_ISSUER와 같다
  files['purchase-svc'].PEAKET_IDENTITY_FAN_JWKS_URL = 'http://identity-svc.core.svc.cluster.local:8080/internal/jwks/fan.json';
  files['purchase-svc'].PEAKET_IDENTITY_ISSUER = 'https://identity.peaket.example';
  // 회차 취소 환불 gRPC(ops-svc가 부른다). payment-svc(50051)·queue-svc(50052)와 겹치지 않게 50053을 쓴다
  files['purchase-svc'].PEAKET_GRPC_PORT = '50053';
  // 발권·본인확인 재확인은 같은 무대의 ticket-svc·identity-svc gRPC를 쓴다. 없으면 purchase-svc가 '늘 발권' 대역을 써
  // ticket 원장에 티켓이 생기지 않아 S5·S8·S9가 빈 껍데기가 된다
  files['purchase-svc'].PEAKET_TICKET_GRPC_ADDR = 'ticket-svc.ticket.svc.cluster.local:50051';
  files['purchase-svc'].PEAKET_IDENTITY_GRPC_ADDR = 'identity-svc.core.svc.cluster.local:50051';
  // 합본의 purchase-relay 자식(회차 취소 환불 반복)이 쓰는 값. 릴레이는 아웃박스·정비 DB를 따로 받고,
  // 결제 HTTP는 같은 파드의 payment-svc(8084)를 본다. 없으면 relay-app이 시작하지 않는다
  files['purchase-svc'].PEAKET_OUTBOX_DATABASE_URL = urls.purchase;
  files['purchase-svc'].PEAKET_MAINTENANCE_DATABASE_URL = urls.purchase;
  files['purchase-svc'].PEAKET_PAYMENT_HTTP_URL = 'http://127.0.0.1:8084';
  // 좌석맵 판 파일은 데모 재생기가 회차마다 /tmp/seatmaps/{eventId}.json으로 쓴다(읽기 전용 마운트를 피한다).
  // 시드가 좌석맵을 만든 뒤 재생기가 파일을 쓰지 않으면 purchase-svc 홀드가 503 seat-store-unavailable이다
  files['purchase-svc'].PEAKET_SEATMAP_DIR = '/tmp/seatmaps';
  // 시드 회차는 위 폴더의 판 파일을 먼저 읽고, 화면에서 새로 승인한 회차는 core-svc에서 읽는다(ADR-0610)
  files['purchase-svc'].PEAKET_CORE_HTTP_URL = demoLayout().coreHttp;
  // gw-fan-buy의 Lua admissionIssuer는 데모에서 포트 붙은 queue 출처로 바뀐다(demo-objects의 출처 바꾸기).
  // 발급자도 같은 값으로 맞춘다. v1 기본값(https://queue.v1.peaket.local)과 다르면 게이트웨이가 입장 토큰을 401로 막는다
  const queueOrigin = demoOrigins().queue;
  files['queue-svc'].PEAKET_ADMISSION_TOKEN_ISSUER = queueOrigin;
  files['purchase-svc'].PEAKET_ADMISSION_ISSUER = queueOrigin;
  // ops-svc·core-svc와 주고받는 내부 HTTP의 데모 토큰. 없으면 승인 적용(payment → ops)과 CS 건 열기(purchase → ops)가 403이다.
  // payment-svc는 받는 쪽 검사에도 쓰므로, 서킷·정산 재계산을 부르는 purchase-svc에도 함께 준다
  for (const svc of ['payment-svc', 'purchase-svc']) files[svc].PEAKET_INTERNAL_TOKEN = k.internalToken;
  return [
    secret('demo-postgres', 'purchase', { POSTGRES_PASSWORD: k.dbPassword }),
    secret('demo-identity', 'core', {
      PEAKET_DATABASE_URL: urls.identity,
      PEAKET_IDENTITY_REDIS_URL: L.redisUrl,
      PEAKET_FAN_TOKEN_KEY: token('fan'),
      ...(k.tokenKeys.admin ? { PEAKET_ADMIN_TOKEN_KEY: token('admin') } : {}),
      ...(k.tokenKeys.staff ? { PEAKET_STAFF_TOKEN_KEY: token('staff') } : {}),
      PEAKET_ADMIN_PEPPER_KEY: k.pepperKey,
      PEAKET_ADMIN_TOTP_KEY: k.totpKey,
      PEAKET_INTERNAL_GRPC_TOKEN: k.internalToken,
      PEAKET_INTERNAL_TOKEN: k.internalToken,
      PEAKET_TEST_VERIFICATION_SECRET: k.idvSecret,
      // 연계정보·pid HMAC 키(local 전용 설정값 키, 운영은 KMS)
      PEAKET_PID_HMAC_KEY: k.pidHmacKey,
      PEAKET_CI_HMAC_KEY: k.ciHmacKey,
      // 기기·연락처 가명 라벨 키(local 전용 설정값 키, 운영은 KMS). 없으면 device_id가 비어 로그인마다 새 기기로 센다
      ...(k.invRefDeviceKey ? { PEAKET_INV_REF_DEVICE_KEY: k.invRefDeviceKey } : {}),
      ...(k.invRefContactKey ? { PEAKET_INV_REF_CONTACT_KEY: k.invRefContactKey } : {}),
      // Outbox 릴레이(identity-svc-outbox-relay, 데모 값 outboxRelay)가 받는 Outbox·정비 주소. 데모는 표 소유자인 identity_app 하나로 둘 다 쓰고, 릴레이의 정비 일이
      // 쓰는 서비스 역할 주소는 위의 PEAKET_DATABASE_URL이다(합본의 purchase-relay와 같은 꼴). 운영은 릴레이·정비 역할을 따로 받는다(docs/data.md §4의 7번). 브로커 주소는 값 파일의 outboxRelay.env다
      PEAKET_OUTBOX_DATABASE_URL: urls.identity,
      PEAKET_MAINTENANCE_DATABASE_URL: urls.identity,
    }),
    secret('demo-core', 'core', {
      PEAKET_DATABASE_URL: urls.core,
      PEAKET_PARTNER_DATABASE_URL: urls.corePartner,
      PEAKET_OPS_DATABASE_URL: urls.coreOps,
      PEAKET_SEARCH_DATABASE_URL: urls.coreSearch,
      // 웹훅 발송기 전용 core_notify 연결(ADR-0351). 팬 경로 주소로 대신하지 않는다
      PEAKET_NOTIFY_DATABASE_URL: urls.coreNotify,
      PEAKET_INTERNAL_TOKEN: k.internalToken,
      // 서비스 사이 gRPC 공유 토큰(identity AdminAuthzService가 요구한다)
      PEAKET_INTERNAL_GRPC_TOKEN: k.internalToken,
      // 굿즈 교환권 키(core만 받는다). 없으면 현장 수령 확인이 503이다
      PEAKET_MERCH_VOUCHER_KEY: k.merchVoucherKey,
      // SES·Solapi·VAPID 실제 발송 값(demo 비밀 파일에 있을 때만). 없으면 local 대역으로 뜬다
      ...demoNotifyEnv(k.notify),
    }),
    // 첫 promoter 부트스트랩 Job만 슈퍼유저 주소를 받는다(core-svc 실행 파드는 demo-core의 역할 주소만 받는다, RV-03)
    secret('demo-bootstrap-core', 'core', {
      PEAKET_BOOTSTRAP_DATABASE_URL: `postgres://postgres:${k.dbPassword}@${L.postgresHost}/${DEMO_DATABASES.core}`,
    }),
    secret('demo-ops', 'core', {
      PEAKET_DATABASE_URL: urls.ops,
      // 파트너 회차 취소 경로는 ops_partner 역할 사용자로 따로 접속한다(ops_app을 겸하지 않는다, 행 보안 2차 방어)
      PEAKET_PARTNER_DATABASE_URL: urls.opsPartner,
      PEAKET_INTERNAL_TOKEN: k.internalToken,
      PEAKET_INTERNAL_GRPC_TOKEN: k.internalToken,
    }),
    // Next 서버 액션 암호화 키. 무대마다 데모 비밀 파일에서 만든 값을 web·partner가 같은 값으로 Secret으로만 받는다
    // (이미지·오버레이 값 파일에는 굽지 않는다. 실행 때 받은 키가 빌드가 만든 키를 이긴다, docs/infra.md '로컬 데모의 비밀')
    secret('demo-web', 'web', {
      NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: k.serverActionsKey,
      ...(k.webAuthSecret ? { PEAKET_WEB_AUTH_SECRET: k.webAuthSecret } : {}),
      PEAKET_OIDC_KAKAO_CLIENT_SECRET: DEMO_MOCK_OIDC.clientSecret('kakao'),
      PEAKET_OIDC_NAVER_CLIENT_SECRET: DEMO_MOCK_OIDC.clientSecret('naver'),
      PEAKET_OIDC_GOOGLE_CLIENT_SECRET: DEMO_MOCK_OIDC.clientSecret('google'),
    }),
    secret('demo-partner', 'web', { NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: k.serverActionsKey }),
    secret('demo-ticket', 'ticket', {
      PEAKET_DATABASE_URL: urls.ticket,
      PEAKET_TICKET_REDIS_URL: L.redisUrl,
      PEAKET_INTERNAL_GRPC_TOKEN: k.internalToken,
      PEAKET_INTERNAL_TOKEN: k.internalToken,
      // 매표소 종이 표의 QR 서명 키(ticket-svc만 받는다, ADR-0648). 없으면 매표소 표만 발권하지 못한다
      ...(k.paperTicketKey ? { PEAKET_PAPER_TICKET_SIGNING_KEY: JSON.stringify(k.paperTicketKey.privateJwk) } : {}),
    }),
    secret('demo-trust', 'trust', { PEAKET_TRUST_REDIS_URL: L.redisUrl, PEAKET_INTERNAL_GRPC_TOKEN: k.internalToken }),
    secret('demo-bundle-env', 'purchase', Object.fromEntries(Object.entries(files).map(([svc, values]) => [`${svc}.env`, `${Object.entries({ ...values, PEAKET_INTERNAL_GRPC_TOKEN: k.internalToken }).sort(([a], [b]) => a.localeCompare(b)).map(([n, v]) => `${n}=${v}`).join('\n')}\n`]))),
    secret('demo-pg-simulator', 'purchase', { PG_SIMULATOR_SECRET_KEY: k.pgSim.secretKey }),
    secret('demo-realtime', 'purchase', { PEAKET_SEAT_REDIS_URL: L.redisUrl, PEAKET_ADMISSION_JWKS: JSON.stringify(admissionKeys.jwks ?? { keys: [] }), PEAKET_INTERNAL_GRPC_TOKEN: k.internalToken }),
    secret('demo-idv', 'core', { PEAKET_TEST_VERIFICATION_SECRET: k.idvSecret }),
    secret('demo-bootstrap', 'core', { 'bootstrap.json': JSON.stringify(o.bootstrap) }),
  ];
}

/** 모의 본인확인기관(identity 이미지 + 스크립트). 파드 18920·NodePort 30189·이 PC 18920 */
export function demoAppObjects() {
  const name = 'mock-idv';
  const l = labels(name);
  return [
    // bundle 한 파드가 덮는 네 서비스를 게이트웨이 HTTPRoute가 쓰는 이름(purchase-svc·payment-svc·queue-svc)으로도 연다.
    // HTTPRoute backendRef는 이름을 그대로 두고 네임스페이스만 purchase로 바꾸므로(계획 B7), 같은 이름의 Service가 필요하다
    ...bundleServiceAliases(),
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'demo-trust-rules', namespace: 'trust', labels: labels('trust-rules') }, data: { 'rules.json': JSON.stringify(DEMO_TRUST_RULES) } },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace: 'core', labels: l },
      spec: {
        replicas: 1,
        selector: { matchLabels: l },
        template: {
          metadata: { labels: l },
          spec: {
            automountServiceAccountToken: false,
            securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
            containers: [
              {
                name: 'mock-idv',
                image: DEMO_IMAGES['identity-svc'],
                imagePullPolicy: 'Never',
                command: ['node', 'scripts/mock-idv.mjs', '18920'],
                env: [
                  { name: 'PEAKET_ENV', value: DEMO_ENV },
                  { name: 'PEAKET_MOCK_IDV_HOST', value: '0.0.0.0' },
                  { name: 'PEAKET_MOCK_IDV_PATH_PREFIX', value: DEMO_MOCK_IDV.pathPrefix },
                  { name: 'PEAKET_TEST_VERIFICATION_RETURN_URL', value: `${demoOrigins().www}/verify/return` },
                ],
                envFrom: [{ secretRef: { name: 'demo-idv' } }],
                ports: [{ name: 'http', containerPort: 18920 }],
                readinessProbe: { tcpSocket: { port: 18920 }, periodSeconds: 2 },
                resources: { requests: { cpu: '20m', memory: '32Mi' }, limits: { memory: '64Mi' } },
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } },
              },
            ],
          },
        },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name, namespace: 'core', labels: l },
      spec: { type: 'NodePort', selector: l, ports: [{ name: 'http', port: 18920, targetPort: 18920, nodePort: DEMO_PORTS.idvNodePort }] },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: DEMO_MOCK_OIDC.name, namespace: DEMO_MOCK_OIDC.namespace, labels: labels(DEMO_MOCK_OIDC.name) },
      spec: {
        replicas: 1,
        selector: { matchLabels: labels(DEMO_MOCK_OIDC.name) },
        template: {
          metadata: { labels: labels(DEMO_MOCK_OIDC.name) },
          spec: {
            automountServiceAccountToken: false,
            securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
            containers: [
              {
                name: 'mock-oidc',
                image: DEMO_IMAGES.web,
                imagePullPolicy: 'Never',
                command: ['node', 'scripts/mock-oidc.mjs', String(DEMO_MOCK_OIDC.port)],
                env: [
                  { name: 'PEAKET_MOCK_OIDC_HOST', value: '0.0.0.0' },
                  { name: 'PEAKET_MOCK_OIDC_INTERNAL_BASE', value: DEMO_MOCK_OIDC.internalBase },
                  { name: 'PEAKET_MOCK_OIDC_PUBLIC_BASE', value: `${demoOrigins().www}${DEMO_MOCK_OIDC.pathPrefix}` },
                  { name: 'PEAKET_MOCK_OIDC_PATH_PREFIX', value: DEMO_MOCK_OIDC.pathPrefix },
                  { name: 'PEAKET_MOCK_OIDC_USERS', value: JSON.stringify(DEMO_MOCK_OIDC_USERS) },
                ],
                ports: [{ name: 'http', containerPort: DEMO_MOCK_OIDC.port }],
                readinessProbe: { tcpSocket: { port: DEMO_MOCK_OIDC.port }, periodSeconds: 2 },
                resources: { requests: { cpu: '20m', memory: '32Mi' }, limits: { memory: '64Mi' } },
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } },
              },
            ],
          },
        },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: DEMO_MOCK_OIDC.name, namespace: DEMO_MOCK_OIDC.namespace, labels: labels(DEMO_MOCK_OIDC.name) },
      spec: { selector: labels(DEMO_MOCK_OIDC.name), ports: [{ name: 'http', port: DEMO_MOCK_OIDC.port, targetPort: DEMO_MOCK_OIDC.port }] },
    },
    // core-svc의 좌석맵 가져오기(SeatmapImportService) 대역. DB·Kafka 자격 증명을 받지 않는 별도 프로세스다
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'core-seatmap-worker', namespace: 'core', labels: labels('core-seatmap-worker') },
      spec: {
        replicas: 1,
        selector: { matchLabels: labels('core-seatmap-worker') },
        template: {
          metadata: { labels: labels('core-seatmap-worker') },
          spec: {
            automountServiceAccountToken: false,
            securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
            containers: [
              {
                name: 'seatmap-worker',
                image: DEMO_IMAGES['core-svc'],
                imagePullPolicy: 'Never',
                command: ['node', 'dist/seatmap-worker/main.js'],
                env: [
                  { name: 'PEAKET_ENV', value: DEMO_ENV },
                  { name: 'PEAKET_GRPC_PORT', value: '50051' },
                ],
                ports: [{ name: 'grpc', containerPort: 50051 }],
                readinessProbe: { tcpSocket: { port: 50051 }, periodSeconds: 2 },
                resources: { requests: { cpu: '100m', memory: '256Mi' }, limits: { memory: '512Mi' } },
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } },
              },
            ],
          },
        },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'core-seatmap-worker', namespace: 'core', labels: labels('core-seatmap-worker') },
      spec: { selector: labels('core-seatmap-worker'), ports: [{ name: 'grpc', port: 50051, targetPort: 50051 }] },
    },
  ];
}

/**
 * 로컬 모의 악성 코드 검사기(LCH-150 T1, F-10-2 E5). 스크립트는 ConfigMap으로 마운트하고 core-svc 데모 이미지의 node로 돌린다.
 * DB·Kafka·Redis Secret과 서비스 계정 토큰을 받지 않는다. moto S3의 새 객체에 검사 태그를 붙인다.
 * @param {string} script tools/local/mock-malware-scanner.mjs 원문
 */
export function demoMockScannerObjects(script) {
  if (typeof script !== 'string' || script.trim() === '') throw new TypeError('모의 스캐너 스크립트가 비었다');
  const name = DEMO_MOCK_SCANNER.name;
  const l = labels(name);
  const configMapName = DEMO_MOCK_SCANNER.configMap;
  const scriptPath = `${DEMO_MOCK_SCANNER.mountPath}/${DEMO_MOCK_SCANNER.file}`;
  return [
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: configMapName, namespace: DEMO_MOCK_SCANNER.namespace, labels: labels(configMapName) },
      data: { [DEMO_MOCK_SCANNER.file]: script },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace: DEMO_MOCK_SCANNER.namespace, labels: l },
      spec: {
        replicas: 1,
        selector: { matchLabels: l },
        template: {
          metadata: { labels: l },
          spec: {
            automountServiceAccountToken: false,
            securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
            containers: [
              {
                name: 'scanner',
                image: DEMO_IMAGES['core-svc'],
                imagePullPolicy: 'Never',
                command: [
                  'node',
                  scriptPath,
                  '--endpoint',
                  DEMO_IMAGE_S3_ENDPOINT,
                  '--bucket',
                  DEMO_IMAGE_BUCKET,
                  '--watch',
                  '--interval-ms',
                  String(DEMO_MOCK_SCANNER.intervalMs),
                ],
                resources: { requests: { cpu: '20m', memory: '32Mi' }, limits: { memory: '128Mi' } },
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } },
                volumeMounts: [{ name: 'scanner-script', mountPath: DEMO_MOCK_SCANNER.mountPath, readOnly: true }],
              },
            ],
            volumes: [{ name: 'scanner-script', configMap: { name: configMapName } }],
          },
        },
      },
    },
  ];
}

/**
 * 로컬 이미지 출처(LCH-150 T2, ADR-0528). Secret·서비스 계정 토큰·S3 자격 증명을 받지 않는다.
 * @param {string} script tools/local/demo-image-origin.mjs 원문
 */
export function demoImageOriginObjects(script) {
  if (typeof script !== 'string' || script.trim() === '') throw new TypeError('이미지 출처 스크립트가 비었다');
  const { name, configMap, namespace, file, mountPath, port } = DEMO_IMAGE_ORIGIN;
  const l = labels(name);
  return [
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: configMap, namespace, labels: labels(configMap) }, data: { [file]: script } },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace, labels: l },
      spec: {
        replicas: 1,
        selector: { matchLabels: l },
        template: {
          metadata: { labels: l },
          spec: {
            automountServiceAccountToken: false,
            securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
            containers: [
              {
                name: 'origin',
                image: DEMO_IMAGES['core-svc'],
                imagePullPolicy: 'Never',
                command: ['node', `${mountPath}/${file}`, '--endpoint', DEMO_IMAGE_S3_ENDPOINT, '--bucket', DEMO_IMAGE_BUCKET, '--host', '0.0.0.0', '--port', String(port)],
                env: [{ name: 'PEAKET_ENV', value: DEMO_ENV }],
                ports: [{ name: 'http', containerPort: port }],
                readinessProbe: { tcpSocket: { port }, periodSeconds: 2 },
                resources: { requests: { cpu: '20m', memory: '32Mi' }, limits: { memory: '128Mi' } },
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } },
                volumeMounts: [{ name: 'origin-script', mountPath, readOnly: true }],
              },
            ],
            volumes: [{ name: 'origin-script', configMap: { name: configMap } }],
          },
        },
      },
    },
    { apiVersion: 'v1', kind: 'Service', metadata: { name, namespace, labels: l }, spec: { selector: l, ports: [{ name: 'http', port, targetPort: port }] } },
  ];
}

/**
 * moto S3에 이미지 버킷을 멱등하게 만든다(NoSuchBucket이면 PUT, 이미 있음 409는 성공).
 * 호스트에서 ClusterIP에 닿지 않으므로 moto 파드 안의 python으로 로컬 moto에 PUT한다.
 * @param {string} bucket
 */
export function demoS3BucketEnsureArgs(bucket = DEMO_IMAGE_BUCKET) {
  if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new RangeError(`버킷 이름이 틀렸다: ${bucket}`);
  const script = [
    'import urllib.request, urllib.error',
    `req = urllib.request.Request("http://127.0.0.1:5000/${bucket}", method="PUT")`,
    'try:',
    '    urllib.request.urlopen(req, timeout=5).read()',
    'except urllib.error.HTTPError as e:',
    '    if e.code != 409:',
    '        raise',
  ].join('\n');
  return ['-n', DEMO_LOCAL_NAMESPACE, 'exec', 'deploy/aws', '--', 'python', '-c', script];
}

/** identity gRPC를 이 PC 19051로 잇는 NodePort Service(파드 50051) */
export function demoGrpcNodePortService() {
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: 'identity-grpc-local', namespace: 'core', labels: labels('identity-grpc-local') },
    spec: { type: 'NodePort', selector: { 'app.kubernetes.io/name': 'identity-svc' }, ports: [{ name: 'grpc', port: 50051, targetPort: 'grpc', nodePort: DEMO_PORTS.grpcNodePort }] },
  };
}

/** 비공개 판정 규칙(합성, 데모 전용). 운영 규칙이 아니다(services/trust-svc/test/support.ts와 같은 꼴) */
export const DEMO_TRUST_RULES = Object.freeze({
  version: 7,
  intensities: {
    RELAXED: { ON: { threshold: 2, weights: profile() }, OFF: { threshold: 2, weights: profile() }, NONE: { threshold: 2, weights: profile() } },
    BASE: { ON: { threshold: 1, weights: profile() }, OFF: { threshold: 1, weights: profile() }, NONE: { threshold: 1, weights: profile() } },
    STRICT: { ON: { threshold: 0.5, weights: profile() }, OFF: { threshold: 0.5, weights: profile() }, NONE: { threshold: 0.5, weights: profile() } },
  },
  params: {
    device: { accountsFrom: 1, accountsAt: 3, sharedFrom: 1, sharedAt: 3, failuresFrom: 0, failuresAt: 2, newDevicesPerDay: 2 },
    behavior: { entropyLow: 0.1, entropyHigh: 1, intervalStdLow: 10, intervalStdHigh: 100, minPointerMoves: 5, minWindowMs: 1000 },
    network: { hosting: 1, proxy: 0.8, entriesFrom: 1, entriesAt: 3 },
    age: { cookieYoungMs: 1000, cookieOldMs: 2000, sessionYoungMs: 1000, sessionOldMs: 2000 },
    consistency: { mismatch: 1 },
  },
});

/** 점수기 여섯의 가중치(모두 1). 위에서 함께 쓴다 */
function profile() {
  return { HumanCheck: 1, DeviceTrust: 1, BehaviorScore: 1, NetworkScore: 1, AgeScore: 1, ConsistencyScore: 1 };
}

const BUNDLE_SERVICES = new Set(['queue-svc', 'purchase-svc', 'payment-svc', 'admission-ctrl']);

/** 객체 트리의 문자열을 포트 붙은 출처로 바꾼다(출처·corsOrigin·allowOrigins가 모두 같은 값을 쓴다) */
function rewriteOrigins(value) {
  const base = baseOrigins();
  const walk = (v) => {
    if (typeof v === 'string') return base[v] ?? v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value);
}

/** 데모에 백엔드가 없어 싣지 않는 라우트(텔레메트리 수집기, V-T56 ⑤ 전까지) */
const DEMO_SKIPPED_ROUTES = new Set(['gw-fan-telemetry']);

/**
 * 데모 게이트웨이 객체: deploy/gateways의 실제 정의를 그대로 쓰되 다음만 바꾼다.
 * ① 모든 출처 문자열을 포트 붙은 값으로(브라우저 Origin은 포트를 포함한다)
 * ② bundle이 덮는 네 서비스의 backendRef 네임스페이스를 purchase로(한 파드 재사용. 운영 모양과 다름)
 * ③ 앱 리스너 둘(console·scanner)과 그 라우트, 대기실 라우트 셋
 * ④ trust 네임스페이스 ReferenceGrant(게이트웨이가 gRPC 백엔드를 가리키지 않아도, 정리·확인용으로 여섯을 맞춘다)
 * ⑤ 백엔드가 없는 객체를 뺀다: otel·observability 네임스페이스 객체, 텔레메트리 입구 라우트와 그 라우트만 겨눈 정책
 * ⑥ 관제 API 라우트 정책 둘(gw-ops-api-edge·gw-ops-public-edge)의 원본 확인 필수·허용 IP만 끈다(브라우저는 원본 확인 머리를 못 보낸다)
 * 대역 백엔드(gateway-echo)와 localGatewayObjects는 쓰지 않는다(DS-03).
 * @param {Array<Record<string, any>>} objects deploy/gateways의 객체
 * @param {Record<string, string>} [origins] demoOrigins() 결과
 */
export function demoGatewayObjects(objects, origins = demoOrigins()) {
  const copy = rewriteOrigins(JSON.parse(JSON.stringify(objects)));
  const out = [];
  for (const o of copy) {
    // 로컬 데모에는 OTel 수집기가 없다(추적을 끈다). otel 네임스페이스의 ReferenceGrant는 대상이 없어 싣지 않는다
    if (o.metadata?.namespace === 'otel') continue;
    // 로컬 데모에는 브라우저 텔레메트리 수집기(observability/telemetry-ingest, F-01-12)가 없다. 대역 백엔드를 두지 않으므로(DS-03)
    // observability 네임스페이스 객체, 텔레메트리 입구 라우트, 그 라우트만 겨눈 정책을 싣지 않는다.
    // kind는 V-T56 ⑤의 cluster.mjs telemetry-ingest가 수집기를 올린다. 데모는 Prometheus·수집기를 올리는 묶음이 생길 때 이 빼기를 거둔다
    if (o.metadata?.namespace === 'observability') continue;
    if (o.kind === 'HTTPRoute' && DEMO_SKIPPED_ROUTES.has(o.metadata?.name)) continue;
    const targets = o.spec?.targetRefs ?? [];
    if (targets.length > 0 && targets.every((t) => t.kind === 'HTTPRoute' && DEMO_SKIPPED_ROUTES.has(t.name))) continue;
    if (o.kind === 'HTTPRoute') {
      for (const rule of o.spec?.rules ?? []) {
        for (const ref of rule.backendRefs ?? []) if (BUNDLE_SERVICES.has(ref.name)) ref.namespace = 'purchase';
      }
    }
    if (o.kind === 'Gateway') {
      const listeners = o.spec?.listeners ?? [];
      if (o.metadata.name === 'gw-ops' && !listeners.some((l) => l.name === 'console')) {
        listeners.push({ name: 'console', hostname: DEMO_HOSTS.console, port: 443, protocol: 'HTTPS', tls: { mode: 'Terminate', certificateRefs: [{ kind: 'Secret', name: 'gw-ops-console-tls' }] }, allowedRoutes: { namespaces: { from: 'Same' } } });
      }
      if (o.metadata.name === 'gw-scanner' && !listeners.some((l) => l.name === 'scanner')) {
        listeners.push({ name: 'scanner', hostname: DEMO_HOSTS.scanner, port: 443, protocol: 'HTTPS', tls: { mode: 'Terminate', certificateRefs: [{ kind: 'Secret', name: 'gw-scanner-scanner-tls' }] }, allowedRoutes: { namespaces: { from: 'Same' } } });
      }
    }
    if (o.kind === 'EnvoyProxy') {
      // 로컬 kind: 프록시 Service는 ClusterIP(이 PC로는 게이트웨이마다 만드는 NodePort Service와 포트 매핑이 잇는다),
      // 이미지는 미리 실은 태그, envoy CPU 요청은 100m(다섯 파드가 CI vCPU 4에 들어가게, BAT-055와 같은 이유)
      const k = (o.spec.provider ??= { type: 'Kubernetes' }).kubernetes ??= {};
      k.envoyService = { ...(k.envoyService ?? {}), type: 'ClusterIP' };
      const container = ((k.envoyDeployment ??= {}).container ??= {});
      container.image = GATEWAY_PROXY_IMAGE;
      const req = container.resources?.requests;
      if (req && req.cpu !== undefined) req.cpu = LOCAL_PROXY_CPU_REQUEST;
      // otel-gateway-collector는 로컬 데모에 없다. 추적을 끄지 않으면 프록시 설정이 Programmed되지 않는다
      if (o.spec.telemetry) delete o.spec.telemetry.tracing;
    }
    out.push(o);
  }
  const hasGrant = out.some((o) => o.kind === 'ReferenceGrant' && o.metadata?.namespace === 'trust');
  if (!hasGrant) out.push(referenceGrant('trust'));
  out.push(appRoute('demo-console', 'gw-ops', 'console', DEMO_HOSTS.console, 'console-host', 8080, [{ type: 'PathPrefix', value: '/' }]));
  // 정적 콘솔 문서는 브라우저가 원본 확인 머리를 보낼 수 없다. gw-ops 게이트웨이의 requireOriginVerify·허용 IP를
  // 이 라우트에서만 끈다(라우트 정책이 게이트웨이 정책을 덮는다). 운영·클라우드에는 없다
  out.push(demoConsoleEdge());
  out.push(appRoute('demo-scanner', 'gw-scanner', 'scanner', DEMO_HOSTS.scanner, 'scanner', 8080, [{ type: 'PathPrefix', value: '/' }]));
  out.push(
    appRoute('demo-queue-room', 'gw-queue', 'queue', DEMO_HOSTS.queue, 'queue-room', 8080, [
      // 정적 자산은 정규식으로 잡는다. PathPrefix /_q/는 같은 게이트웨이의 not-found 정규식(/.*)보다
      // Envoy 라우트 차례에서 밀려 404가 났다(데모 확인). 더 구체적인 정규식은 그 앞에 놓인다
      { type: 'RegularExpression', value: '^/_q/.*' },
      { type: 'RegularExpression', value: '^/queue/[^/]+/?$' },
      { type: 'RegularExpression', value: '^/(en|ja|zh)/queue/[^/]+/?$' },
      // S1 화면은 /events/{id}로 연다. 이 경로가 없으면 게이트웨이의 not-found(/.*)로 떨어져 404가 난다
      { type: 'RegularExpression', value: '^/events/[^/]+/?$' },
      { type: 'RegularExpression', value: '^/(en|ja|zh)/events/[^/]+/?$' },
      { type: 'RegularExpression', value: '^/shop/[^/]+/queue$' },
    ]),
  );
  // 추가 검증(/queue/{id}/verify)은 소비자 웹 화면이다. 대기실 정규식에 들지 않게 따로 웹 앱 서버로 보낸다
  out.push(appRoute('demo-queue-verify', 'gw-queue', 'queue', DEMO_HOSTS.queue, 'web', 3000, [{ type: 'RegularExpression', value: '^/(?:en|ja|zh)/(?:queue|events)/[^/]+/verify/?$|^/(?:queue|events)/[^/]+/verify/?$' }]));
  // www도 기기실 경로를 같은 출처로 연다(운영 www 배포의 CDN 경로 나눔과 같은 꼴). 로컬 데모에서 공연 상세→대기실 이동이
  // 같은 출처가 되어야 대기실이 `peaket.queue.{eventId}`의 사전 검증 토큰을 읽고 바로 입장한다. /events·/queue/{id}/verify는 웹 앱에 남긴다.
  out.push(
    appRoute('demo-www-queue-room', 'gw-fan', 'www', DEMO_HOSTS.www, 'queue-room', 8080, [
      { type: 'RegularExpression', value: '^/_q/.*' },
      { type: 'RegularExpression', value: '^/queue/[^/]+/?$' },
      { type: 'RegularExpression', value: '^/(en|ja|zh)/queue/[^/]+/?$' },
      { type: 'RegularExpression', value: '^/shop/[^/]+/queue$' },
    ]),
  );
  // www 좌석맵 파일: 운영은 www 배포의 정적 파일(S3/CDN, ADR-0063)이고, 로컬 데모는 core-svc가 공개 파일 저장소에서 읽어 준다
  out.push(
    appRoute('demo-www-seatmap', 'gw-fan', 'www', DEMO_HOSTS.www, 'core-svc', 8080, [
      { type: 'RegularExpression', value: '^/v1/events/[^/]+/seatmap-layouts/[1-9]\\d{0,9}\\.json$' },
    ], 'core'),
  );
  // www 이미지 파일(후기 사진·공연 이미지·배너): 운영은 이미지 출처(CDN)가 맡고, 로컬 데모는 게시된 파생본만 읽어 주는 대역이 답한다(ADR-0528)
  out.push(appRoute('demo-www-images', 'gw-fan', 'www', DEMO_HOSTS.www, DEMO_IMAGE_ORIGIN.name, DEMO_IMAGE_ORIGIN.port, [{ type: 'RegularExpression', value: DEMO_IMAGE_ORIGIN.routePath }], DEMO_IMAGE_ORIGIN.namespace));
  // 로컬 소셜 로그인의 모의 OIDC 제공자: 브라우저는 www 호스트의 /mock-oidc로 들어온다(같은 출처라 로그인 화면 form-action 'self'로 열린다).
  out.push(appRoute('demo-mock-oidc', 'gw-fan', 'www', DEMO_HOSTS.www, DEMO_MOCK_OIDC.name, DEMO_MOCK_OIDC.port, [{ type: 'PathPrefix', value: DEMO_MOCK_OIDC.pathPrefix }]));
  // 로컬 본인확인의 모의 기관: 브라우저는 www 호스트의 /mock-idv로 들어온다(같은 출처 HTTPS라 HTTPS 화면의 혼합 콘텐츠 차단을 받지 않는다).
  out.push(appRoute('demo-mock-idv', 'gw-fan', 'www', DEMO_HOSTS.www, DEMO_MOCK_IDV.name, DEMO_MOCK_IDV.port, [{ type: 'PathPrefix', value: DEMO_MOCK_IDV.pathPrefix }], DEMO_MOCK_IDV.namespace));
  // 브라우저는 원본 확인 머리를 못 보내므로 로컬 데모의 관제 API 라우트 정책 둘만 예외로 푼다(게이트웨이 정책은 그대로)
  demoOpsRouteEdgeException(out);
  // 데모에서만 필요한 출처는 공용 deploy/gateways에 두지 않고 여기서 더한다(리뷰 RV-01). gw-fan 정책만 넓힌다
  return demoOriginSecurityPatch(out, origins);
}

/** 로컬 데모에서 원본 확인 필수·허용 IP 예외를 받는 gw-ops 라우트 정책(deploy/gateways 원본 이름) */
const DEMO_OPS_ROUTE_EDGE_POLICIES = ['gw-ops-api-edge', 'gw-ops-public-edge'];

/**
 * 로컬 데모 관제 API 라우트의 원본 확인 예외. 브라우저의 프리플라이트·API 요청에는 `x-peaket-origin-verify`도
 * `CloudFront-Viewer-Address`(끝단 신호 머리)도 없어, 공통 Lua가 `requireOriginVerify: true`·허용 IP 검사에서 403으로 끝낸다.
 * 기존 라우트 정책 사본의 `filterContext`에서 그 둘만 끄고, `originVerify`(끝단 머리 지우기)·토큰/리프레시 쿠키·
 * `checkTyp`·`csrfOrigin`·JWT·CSRF·CORS는 그대로 둔다. 새 정책을 더하지 않는 까닭: Envoy Gateway v1.10은 한 대상에
 * EnvoyExtensionPolicy 하나만 붙여, 같은 라우트의 새 정책은 `Conflicted`로 채택되지 않는다. 운영·클라우드에는 없다.
 * @param {Array<Record<string, any>>} defs demoGatewayObjects가 만든 사본
 */
function demoOpsRouteEdgeException(defs) {
  for (const name of DEMO_OPS_ROUTE_EDGE_POLICIES) {
    const policy = defs.find((o) => o.kind === 'EnvoyExtensionPolicy' && o.metadata?.name === name);
    if (!policy) throw new Error(`데모 오버레이: EnvoyExtensionPolicy ${name}가 deploy/gateways에 없다`);
    const contexts = (policy.spec?.lua ?? []).filter((l) => l.type === 'ValueRef').map((l) => l.filterContext);
    if (contexts.length === 0 || contexts.some((c) => !c || typeof c !== 'object')) {
      throw new Error(`데모 오버레이: ${name}의 ValueRef filterContext가 없다`);
    }
    for (const c of contexts) {
      c.requireOriginVerify = false;
      delete c.opsAllowedIpsEnv;
    }
  }
}

/** 게이트웨이 다섯이 가리킬 수 있게 trust 네임스페이스 Service를 허락한다 */
function referenceGrant(namespace) {
  return {
    apiVersion: 'gateway.networking.k8s.io/v1beta1',
    kind: 'ReferenceGrant',
    metadata: { name: 'peaket-gateways', namespace },
    spec: {
      from: [
        { group: 'gateway.networking.k8s.io', kind: 'HTTPRoute', namespace: 'envoy-gateway-system' },
        { group: 'gateway.envoyproxy.io', kind: 'SecurityPolicy', namespace: 'envoy-gateway-system' },
        { group: 'gateway.envoyproxy.io', kind: 'EnvoyProxy', namespace: 'envoy-gateway-system' },
      ],
      to: [{ group: '', kind: 'Service' }],
    },
  };
}

/**
 * 로컬 데모 콘솔 문서 라우트의 원본 확인·허용 IP 예외. gw-ops 게이트웨이 정책은 `requireOriginVerify: true`라
 * 브라우저가 콘솔 문서를 열 때 403이 난다(2026-11-21 리뷰 반영에서 확인). 화면은 정적 콘솔 호스트라 예외로 두고,
 * API 라우트(gw-ops-api·gw-ops-public)는 demoOpsRouteEdgeException이 같은 방식으로 기존 라우트 정책 사본만 푼다.
 * 운영·클라우드에는 이 객체가 없다.
 */
function demoConsoleEdge() {
  return {
    apiVersion: 'gateway.envoyproxy.io/v1alpha1',
    kind: 'EnvoyExtensionPolicy',
    metadata: { name: 'demo-console-edge', namespace: 'envoy-gateway-system', labels: { 'app.kubernetes.io/part-of': 'peaket-demo' } },
    spec: {
      targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'HTTPRoute', name: 'demo-console' }],
      lua: [
        {
          type: 'ValueRef',
          valueRef: { group: '', kind: 'ConfigMap', name: 'peaket-gateway-edge-lua' },
          filterContext: { originVerify: true, requireOriginVerify: false, checkTyp: false, tokenCookie: '__Host-peaket_ops_at', tokenScheme: 'Bearer' },
        },
      ],
    },
  };
}

/** 앱 호스트 하나의 HTTPRoute(기본 web 네임스페이스의 앱 Service로) */
function appRoute(name, gateway, section, hostname, service, port, matches, namespace = 'web') {  return {
    apiVersion: 'gateway.networking.k8s.io/v1',
    kind: 'HTTPRoute',
    metadata: { name, namespace: 'envoy-gateway-system', labels: { 'app.kubernetes.io/part-of': 'peaket-demo' } },
    spec: {
      parentRefs: [{ name: gateway, sectionName: section }],
      hostnames: [hostname],
      rules: [{ matches: matches.map((m) => ({ path: { type: m.type, value: m.value } })), backendRefs: [{ group: '', kind: 'Service', name: service, namespace, port }] }],
    },
  };
}

/** 호스트 키 → 정본 호스트 이름(포트 없음). 게이트웨이 리스너 이름이 키다 */
export function demoHosts() {
  return { ...DEMO_HOSTS };
}

/** 데모 워크로드의 기대 준비 상태(이름·네임스페이스·복제 수). demo-status가 이 표를 읽는다 */
export function demoExpectedWorkloads() {
  return [
    ...DEMO_WORKLOADS.map(({ name, namespace, replicas }) => ({ name, namespace, expected: replicas })),
    // 차트 밖에서 raw 객체로 띄우는 다섯(모의 기관·모의 OIDC·좌석맵 작업자·모의 악성 코드 검사기·이미지 출처)
    { name: 'mock-idv', namespace: 'core', expected: 1 },
    { name: DEMO_MOCK_OIDC.name, namespace: DEMO_MOCK_OIDC.namespace, expected: 1 },
    { name: 'core-seatmap-worker', namespace: 'core', expected: 1 },
    { name: DEMO_MOCK_SCANNER.name, namespace: DEMO_MOCK_SCANNER.namespace, expected: 1 },
    { name: DEMO_IMAGE_ORIGIN.name, namespace: DEMO_IMAGE_ORIGIN.namespace, expected: 1 },
  ];
}

/**
 * 데모 DB 초기화 SQL(PostgreSQL 슈퍼유저로 한 번). PostgreSQL 자체는 demoPostgresObjects가 만들고,
 * 이 SQL은 논리 DB 셋·로그인 사용자·core 그룹 역할 부여를 만든다. core 그룹 역할은 마이그레이션이 만든 뒤 `demoCoreRolesSql`로 붙인다.
 *
 * 로컬 데모 한정 예외 — identity·ticket·purchase·payment의 앱 로그인에만 CREATEROLE을 준다. 데모는 이 넷을 그 DB의 소유자이자
 * 마이그레이션 DDL 사용자로 겸해서 쓰고(cluster.mjs의 demo-migrate-*가 그 로그인 주소로 scripts/migrate.mjs를 돌린다),
 * 마이그레이션 끝의 services/<svc>/db/roles.sql이 `CREATE ROLE <db>_outbox_relay·<db>_maintenance`를 실행하기 때문이다.
 * CREATEROLE이 없으면 그 문장이 42501(Only roles with the CREATEROLE attribute may create roles)로 거절되어 데모가 멈춘다.
 * core·ops 마이그레이션은 슈퍼유저(postgres)가 돌리고 그 앱 로그인은 마이그레이션 뒤 `demoCoreRolesSql`·`demoOpsRolesSql`이
 * 만들므로, ops 로그인 둘에는 주지 않는다(최소 권한). 운영은 DDL 역할과 앱 역할을 나누므로(docs/devops.md:623,
 * docs/data.md §4의 7) 이 예외는 로컬 kind·빈 DB·PEAKET_ENV=local인 데모 무대에만 해당한다.
 * @param {string} password
 */
export function demoDatabaseInitSql(password) {
  const p = String(password).replaceAll("'", "''");
  return [
    `CREATE USER ${DEMO_DB_USERS.identity} PASSWORD '${p}' CREATEROLE;`,
    `CREATE DATABASE ${DEMO_DATABASES.identity} OWNER ${DEMO_DB_USERS.identity};`,
    `CREATE USER ${DEMO_DB_USERS.ticket} PASSWORD '${p}' CREATEROLE;`,
    `CREATE DATABASE ${DEMO_DATABASES.ticket} OWNER ${DEMO_DB_USERS.ticket};`,
    // ops 로그인 사용자 둘: 관제(ops_app)와 파트너 회차 취소(ops_partner). 그룹 역할 둘은 마이그레이션이 만든다.
    // ops 마이그레이션은 슈퍼유저가 하므로 이 둘에는 CREATEROLE을 주지 않는다
    `CREATE USER ${DEMO_DB_USERS.ops} PASSWORD '${p}';`,
    `CREATE USER ${DEMO_DB_USERS.opsPartner} PASSWORD '${p}';`,
    `CREATE DATABASE ${DEMO_DATABASES.ops} OWNER ${DEMO_DB_USERS.ops};`,
    `CREATE USER ${DEMO_DB_USERS.purchase} PASSWORD '${p}' CREATEROLE;`,
    `CREATE DATABASE ${DEMO_DATABASES.purchase} OWNER ${DEMO_DB_USERS.purchase};`,
    `CREATE USER ${DEMO_DB_USERS.payment} PASSWORD '${p}' CREATEROLE;`,
    `CREATE DATABASE ${DEMO_DATABASES.payment} OWNER ${DEMO_DB_USERS.payment};`,
    `CREATE DATABASE ${DEMO_DATABASES.core};`,
  ].join('\n');
}

/** ops 마이그레이션 뒤 로그인 사용자를 그룹 역할에 넣는다(행 보안 정책은 그룹 역할에 걸린다) */
export function demoOpsRolesSql() {
  return [`GRANT ops_app TO ${DEMO_DB_USERS.ops};`, `GRANT ops_partner TO ${DEMO_DB_USERS.opsPartner};`].join('\n');
}

/** core 마이그레이션 뒤 로그인 사용자를 그룹 역할에 넣는다(통합 시험 roles.ts와 같은 꼴) */
export function demoCoreRolesSql(password) {
  const p = String(password).replaceAll("'", "''");
  return DEMO_DB_USERS.core
    .map((user, i) => `CREATE USER ${user} PASSWORD '${p}' NOBYPASSRLS NOSUPERUSER; GRANT ${['core_app', 'core_partner', 'core_ops', 'core_search', 'core_notify'][i]} TO ${user};`)
    .join('\n');
}
