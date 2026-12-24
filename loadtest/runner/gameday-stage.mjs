// Game Day 무대 보강: v1 합본을 역할별 배포로 나누고 비상 런북을 보낼 자리를 둔다. 받아 둔 이미지만 쓴다. 경보 길은 gameday-alerting.mjs다.
//
// 까닭: 합본(파드 라벨 bundle)만 있으면 정본의 번 레이트 규칙이 보는 up{app="purchase-svc"} 같은 대상이 없어 경보가 절대 울리지 않고,
//       purchase-svc나 입장 제어 리더 하나만 멈추는 훈련(G-09·G-14)도 할 수 없다.
// 꼴:   합본에는 queue-svc만 남기고 payment-svc·purchase-svc(홀드 포함)·admission-ctrl을 따로 띄운다.
//       부하 도구는 여전히 Service `bundle`의 8080·8081·8083으로 보내므로, 작은 nginx가 포트마다 맞는 역할로 넘긴다.
// 되돌리기: 바꾸기 전에 일지에 적고 `stage-down`이 뒤에서부터 되돌린다.
import { generateKeyPairSync } from 'node:crypto';
import { alertingUp } from './gameday-alerting.mjs';

const NS = 'v1';
const PART_OF = 'peaket-gameday';
const SECRET = 'gd-bundle-env';
const ROUTER = 'gd-router';
const QUEUE_SERVICE = 'gd-queue';
const KEYS = 'gd-runbook-keys';
const CONTROL_PORT = 50061;

/** 역할마다 복제 수와 포트. 포트 번호는 합본의 환경 파일 값 그대로다(tools/local/v1-stage.mjs V1_PORTS) */
export const SPLIT_ROLES = Object.freeze({
  'payment-svc': Object.freeze({ replicas: 1, app: 8084, management: 9474, grpc: 50051 }),
  'purchase-svc': Object.freeze({ replicas: 2, app: 8081, management: 9473, hold: 8083, holdManagement: 9465 }),
  'admission-ctrl': Object.freeze({ replicas: 2, app: 8082, management: 9472 }),
});

const labelsOf = (name) => ({ 'app.kubernetes.io/name': name, 'app.kubernetes.io/component': 'service', 'app.kubernetes.io/part-of': PART_OF });

/** 환경 파일 한 칸을 바꾼다. 없던 칸이면 더한다 */
function setEnvLine(text, key, value) {
  const lines = String(text).split('\n').filter((l) => l !== '' && !l.startsWith(`${key}=`));
  return `${[...lines, `${key}=${value}`].join('\n')}\n`;
}

/** 역할이 제어 명령(비상 런북)을 받게 하는 환경 값. 받는 포트 이름은 서비스마다 다르다 */
const CONTROL_ENV = { 'admission-ctrl': 'PEAKET_ADMISSION_CONTROL_GRPC_PORT', 'purchase-svc': 'PEAKET_PURCHASE_CONTROL_GRPC_PORT' };

/** 파드 안 127.0.0.1로 부르던 결제 gRPC를 파드 사이로 잇는다. 나머지 값은 그대로다 */
export function splitEnvFiles(files) {
  for (const f of ['payment-svc.env', 'purchase-svc.env', 'admission-ctrl.env', 'queue-svc.env']) if (typeof files?.[f] !== 'string') throw new Error(`합본 환경 파일이 없다: ${f}`);
  return {
    ...files,
    'payment-svc.env': setEnvLine(files['payment-svc.env'], 'PEAKET_GRPC_HOST', '0.0.0.0'),
    'purchase-svc.env': setEnvLine(files['purchase-svc.env'], 'PEAKET_PAYMENT_GRPC_ADDR', `payment-svc.${NS}.svc.cluster.local:${SPLIT_ROLES['payment-svc'].grpc}`),
  };
}

/** 돌고 있는 합본 배포에서 역할 하나의 배포를 만든다(이미지·볼륨·보안 설정·프로브 꼴을 그대로 물려받는다) */
export function roleDeployment(bundle, role) {
  const r = SPLIT_ROLES[role];
  if (!r) throw new Error(`모르는 역할: ${role}`);
  const template = structuredClone(bundle.spec.template);
  const labels = labelsOf(role);
  template.metadata = { labels, annotations: { 'prometheus.io/scrape': 'true', 'prometheus.io/port': String(r.management), 'prometheus.io/path': '/metrics' } };
  template.spec.volumes = template.spec.volumes.map((v) => (v.name === 'bundle-env' ? { ...v, secret: { secretName: SECRET } } : v));
  const base = template.spec.containers.find((c) => c.name === 'app');
  if (!base) throw new Error('합본 배포에 app 컨테이너가 없다');
  const container = (name, args, app, management, extraEnv = []) => {
    const c = structuredClone(base);
    c.name = name;
    c.command = ['node', '--import', '@peaket/platform/telemetry/register', 'dist/service-worker.js', ...args];
    delete c.args;
    // 프로브는 이름(management)으로 포트를 부른다. 이름은 두고 번호만 역할 것으로 바꾼다
    c.ports = [{ name: name === 'app' ? 'http' : `${name}-http`, containerPort: app }, { name: name === 'app' ? 'management' : `${name}-mgmt`, containerPort: management }];
    c.env = [...(c.env ?? []).filter((e) => e.name !== 'OTEL_SERVICE_NAME' && !extraEnv.some((x) => x.name === e.name)), { name: 'OTEL_SERVICE_NAME', value: role }, ...extraEnv];
    if (name !== 'app') {
      for (const k of ['readinessProbe', 'livenessProbe', 'startupProbe']) {
        const probe = c[k];
        if (probe?.httpGet?.port === 'management') probe.httpGet.port = `${name}-mgmt`;
      }
    }
    return c;
  };
  const control = CONTROL_ENV[role] ? [{ name: CONTROL_ENV[role], value: String(CONTROL_PORT) }, { name: 'PEAKET_RUNBOOK_COMMANDER_KEYS', valueFrom: { secretKeyRef: { name: KEYS, key: 'PEAKET_RUNBOOK_COMMANDER_KEYS' } } }] : [];
  template.spec.containers = [container('app', [role], r.app, r.management, control)];
  if (r.grpc) template.spec.containers[0].ports.push({ name: 'grpc', containerPort: r.grpc });
  if (r.hold) {
    template.spec.containers.push(container('hold', [role, '--hold'], r.hold, r.holdManagement, [
      { name: 'PEAKET_HOLD_PORT', value: String(r.hold) },
      { name: 'PEAKET_HOLD_MANAGEMENT_PORT', value: String(r.holdManagement) },
    ]));
  }
  return { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: role, namespace: NS, labels }, spec: { replicas: r.replicas, selector: { matchLabels: { 'app.kubernetes.io/name': role, 'app.kubernetes.io/part-of': PART_OF } }, template } };
}

/** 역할로 넘기는 nginx 설정. 구매 쪽이 죽어도 대기열 포트는 그대로 이어진다 */
export function routerConf() {
  const to = [[8080, `${QUEUE_SERVICE}.${NS}.svc.cluster.local:8080`], [8081, `purchase-svc.${NS}.svc.cluster.local:8081`], [8083, `purchase-svc.${NS}.svc.cluster.local:8083`]];
  return [
    'worker_processes 2;', 'pid /tmp/nginx.pid;', 'error_log /dev/stderr warn;',
    'events { worker_connections 8192; }',
    'stream {', '  proxy_connect_timeout 1s;',
    ...to.map(([port, upstream]) => `  server { listen ${port}; proxy_pass ${upstream}; }`),
    '}', '',
  ].join('\n');
}

/** 새로 만드는 객체. 배포 이름이 서비스 이름과 같아 Prometheus의 app 라벨도 정본 규칙과 맞는다 */
export function splitObjects(bundle, envFiles, nginxImage, keys = runbookKeys()) {
  const service = (name, selector, ports) => ({ apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: NS, labels: { 'app.kubernetes.io/part-of': PART_OF } }, spec: { selector, ports: ports.map(([n, port]) => ({ name: n, port, targetPort: port })) } });
  const roleSelector = (role) => ({ 'app.kubernetes.io/name': role, 'app.kubernetes.io/part-of': PART_OF });
  const p = SPLIT_ROLES;
  return {
    secrets: [[SECRET, splitEnvFiles(envFiles)], [KEYS, { PEAKET_RUNBOOK_COMMANDER_KEYS: keys.publicList, GD_SIGNING_KEYS: keys.signing }]].map(([name, stringData]) => ({ apiVersion: 'v1', kind: 'Secret', metadata: { name, namespace: NS, labels: { 'app.kubernetes.io/part-of': PART_OF } }, type: 'Opaque', stringData })),
    configMap: { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: ROUTER, namespace: NS, labels: { 'app.kubernetes.io/part-of': PART_OF } }, data: { 'nginx.conf': routerConf(), 'runbook.mjs': RUNBOOK_SCRIPT } },
    services: [
      service(QUEUE_SERVICE, bundle.spec.selector.matchLabels, [['http', 8080]]),
      service('payment-svc', roleSelector('payment-svc'), [['http', p['payment-svc'].app], ['grpc', p['payment-svc'].grpc]]),
      service('purchase-svc', roleSelector('purchase-svc'), [['http', p['purchase-svc'].app], ['hold', p['purchase-svc'].hold]]),
    ],
    deployments: [
      ...Object.keys(p).map((role) => roleDeployment(bundle, role)),
      runbookDeployment(bundle.spec.template.spec.containers.find((c) => c.name === 'app').image),
      {
        apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: ROUTER, namespace: NS, labels: labelsOf(ROUTER) },
        spec: {
          replicas: 1, selector: { matchLabels: roleSelector(ROUTER) },
          template: {
            metadata: { labels: labelsOf(ROUTER) },
            spec: {
              automountServiceAccountToken: false,
              securityContext: { runAsNonRoot: true, runAsUser: 101, runAsGroup: 101, seccompProfile: { type: 'RuntimeDefault' } },
              containers: [{
                name: 'nginx', image: nginxImage, imagePullPolicy: 'Never',
                command: ['nginx', '-c', '/etc/gd/nginx.conf', '-g', 'daemon off;'],
                ports: [8080, 8081, 8083].map((n) => ({ name: `p${n}`, containerPort: n })),
                readinessProbe: { tcpSocket: { port: 8080 }, periodSeconds: 2 },
                resources: { requests: { cpu: '100m', memory: '32Mi' }, limits: { memory: '128Mi' } },
                securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
                volumeMounts: [{ name: 'conf', mountPath: '/etc/gd', readOnly: true }, { name: 'tmp', mountPath: '/tmp' }],
              }],
              volumes: [{ name: 'conf', configMap: { name: ROUTER } }, { name: 'tmp', emptyDir: {} }],
            },
          },
        },
      },
    ],
  };
}

/** 비상 런북을 돌리는 파드의 글. 제품의 CLI를 그대로 부르고, KMS 자리만 이 무대에서 만든 열쇠로 서명한다 */
const RUNBOOK_SCRIPT = `
import { createPrivateKey, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
const [preset, eventId, address] = process.argv.slice(2);
const root = realpathSync('/app/node_modules/@peaket/admission-ctrl');
const { runRunbookCliMain } = await import(root + '/dist/runbook-cli-main.js');
const dir = mkdtempSync('/tmp/runbook-');
const file = dir + '/bundle.json';
const keys = JSON.parse(process.env.GD_SIGNING_KEYS);
const env = { ...process.env, PEAKET_RUNBOOK_AUDIT_DIR: dir + '/audit', PEAKET_ADMISSION_CONTROL_GRPC_ADDRS: address };
const kmsSign = async (id, message) => sign('sha256', message, createPrivateKey(keys[id]));
const lines = [];
const cli = (argv) => runRunbookCliMain({ argv, env, kmsSign, print: (l) => lines.push(l) });
let exitCode = await cli(['draft', preset, '--event', eventId, '--reason', 'Game Day', '--out', file]);
for (const id of Object.keys(keys)) if (exitCode === 0) exitCode = await cli(['sign', '--in', file, '--signer', id]);
if (exitCode === 0) exitCode = await cli(['run', '--in', file]);
const { bundle } = JSON.parse(readFileSync(file, 'utf8'));
let audit = {};
try { audit = JSON.parse(readFileSync(dir + '/audit/' + bundle.commandId + '/result.json', 'utf8')); } catch {}
console.log('@@RESULT ' + JSON.stringify({ exitCode, issuedAt: bundle.issuedAt, applied: audit.applied ?? [], failed: audit.failed ?? [], lines: lines.slice(-3) }));
process.exit(0);
`;

/** 운영자 둘의 서명 열쇠. 무대마다 새로 만든다 */
export function runbookKeys() {
  const pairs = ['gd-commander-a', 'gd-commander-b'].map((id) => ({ id, ...generateKeyPairSync('ec', { namedCurve: 'prime256v1' }) }));
  return {
    publicList: JSON.stringify(pairs.map((p) => ({ id: p.id, role: 'commander', publicKey: p.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }))),
    signing: JSON.stringify(Object.fromEntries(pairs.map((p) => [p.id, p.privateKey.export({ format: 'pem', type: 'pkcs8' })]))),
  };
}

function runbookDeployment(image) {
  const labels = labelsOf('gd-runbook');
  return {
    apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'gd-runbook', namespace: NS, labels },
    spec: {
      replicas: 1, selector: { matchLabels: { 'app.kubernetes.io/name': 'gd-runbook', 'app.kubernetes.io/part-of': PART_OF } },
      template: {
        metadata: { labels },
        spec: {
          automountServiceAccountToken: false,
          securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
          containers: [{
            name: 'runbook', image, imagePullPolicy: 'Never', command: ['node', '-e', 'setInterval(() => {}, 1e9)'],
            env: [{ name: 'PEAKET_ENV', value: 'local' }, { name: 'NODE_ENV', value: 'local' }], envFrom: [{ secretRef: { name: KEYS } }],
            resources: { requests: { cpu: '20m', memory: '64Mi' }, limits: { memory: '256Mi' } },
            securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
            volumeMounts: [{ name: 'script', mountPath: '/scripts', readOnly: true }, { name: 'tmp', mountPath: '/tmp' }],
          }],
          volumes: [{ name: 'script', configMap: { name: ROUTER, items: [{ key: 'runbook.mjs', path: 'runbook.mjs' }] } }, { name: 'tmp', emptyDir: {} }],
        },
      },
    },
  };
}

/** 무대를 나누고 규칙을 싣는다. 실패하면 부르는 쪽이 일지로 되돌린다 */
export async function stageUp(kube, journal, preload, log = () => {}) {
  const { kc } = kube;
  const bundle = await kube.deployment(NS, 'bundle');
  const app = bundle.spec.template.spec.containers.find((c) => c.name === 'app');
  const envOf = (k) => app.env?.find((e) => e.name === k)?.value ?? null;
  if (envOf('PEAKET_BUNDLE_MODE') !== 'split') throw new Error('합본이 처음 꼴(PEAKET_BUNDLE_MODE=split)이 아니다. 이미 나뉘었거나 다른 설정이다');
  const nginxImage = (await kube.deployment(NS, 'queue-state-cache')).spec.template.spec.containers[0].image;
  const secretName = bundle.spec.template.spec.volumes.find((v) => v.name === 'bundle-env')?.secret?.secretName;
  const secret = JSON.parse(await kc(NS, ['get', 'secret', secretName, '-o', 'json']));
  const envFiles = Object.fromEntries(Object.entries(secret.data).map(([k, v]) => [k, Buffer.from(v, 'base64').toString('utf8')]));
  const objects = splitObjects(bundle, envFiles, nginxImage);
  const create = (o) => kc(NS, ['create', '-f', '-'], { input: JSON.stringify(o) });

  log('역할별 배포를 만든다');
  for (const s of objects.secrets) { journal({ op: 'delete-secret', ns: NS, name: s.metadata.name }); await create(s); }
  journal({ op: 'delete-configmap', ns: NS, name: ROUTER });
  await create(objects.configMap);
  for (const s of objects.services) { journal({ op: 'delete-service', ns: NS, name: s.metadata.name }); await create(s); }
  log('합본에는 대기열만 남긴다');
  journal({ op: 'env', ns: NS, name: 'bundle', values: { PEAKET_BUNDLE_MODE: envOf('PEAKET_BUNDLE_MODE'), PEAKET_BUNDLE_SERVICES: envOf('PEAKET_BUNDLE_SERVICES') } });
  await kc(NS, ['set', 'env', 'deploy/bundle', 'PEAKET_BUNDLE_MODE=single', 'PEAKET_BUNDLE_SERVICES=queue-svc']);
  await kc(NS, ['rollout', 'status', 'deploy/bundle', '--timeout=400s'], { timeout: 420_000 });
  for (const d of objects.deployments) { journal({ op: 'delete-deployment', ns: NS, name: d.metadata.name }); await create(d); }
  for (const d of objects.deployments) await kc(NS, ['rollout', 'status', `deploy/${d.metadata.name}`, '--timeout=300s'], { timeout: 320_000 });
  log('부하가 가는 주소를 옮긴다');
  journal({ op: 'service-selector', ns: NS, name: 'bundle', selector: await kube.serviceSelector(NS, 'bundle') });
  await kube.setSelector(NS, 'bundle', { 'app.kubernetes.io/name': ROUTER, 'app.kubernetes.io/part-of': PART_OF });
  log('정본 경보 규칙과 알림 길을 세운다');
  await alertingUp(kube, journal, { nodeImage: app.image, preload });
}
