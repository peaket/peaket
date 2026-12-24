// Game Day의 경보 길 무대: 정본 경보 규칙 → 저장소의 Alertmanager 설정 그대로 → 받은 시각을 적는 수신기.
//
// 까닭: K8 판정(docs/observability.md §12)은 Prometheus가 조건을 알아챈 때(T1p)가 아니라 Alertmanager 알림(T1)까지 잰다. 묶음 대기도 그 시간에 든다.
// - Alertmanager 이미지는 태그 없이 다이제스트로만 받아져 있다. kind 노드는 태그로 찾으므로 이 PC 안에서 이름표만 붙인다(내려받지 않는다).
// - 받는 곳 여섯은 모두 이 무대의 수신기다. 바깥 계정으로 나가는 요청은 없다.
// - kube-state-metrics 이미지는 이 PC에 없다. 규칙이 읽는 지표 하나(kube_deployment_status_replicas_ready)를 쿠버네티스 API에서 읽어 같은 이름으로 내는 작은 대역을 쓴다.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const NS = 'observability';
const PART_OF = 'peaket-gameday';
export const ALERTMANAGER = Object.freeze({ image: 'prom/alertmanager:v0.35.0', digest: 'sha256:e638797febd034838eca8b98cdbd46f951e9bf7f178777aa8669167406a9946c' });
const LOG = 'gd-alert-log';
const AM = 'gd-alertmanager';
const KUBE = 'gd-kube-metrics';
/** 알림으로 세는 받는 곳(사람에게 가는 길). 콘솔 기록과 증거 수집은 세지 않는다 */
export const PAGING = Object.freeze(['irm-oncall', 'slack-ops']);

/** 정본 규칙 파일 가운데 훈련이 기대하는 경보가 든 것 */
export const RULE_FILES = Object.freeze([
  'deploy/platform/observability/rules/slo-onsale.yaml',
  'deploy/platform/observability/alerts/control-plane.yaml',
  'deploy/platform/observability/alerts/outbox.yaml',
  'deploy/platform/observability/alerts/ops-140.yaml',
  'deploy/platform/observability/alerts/realtime-gw.yaml',
]);

const ruleKey = (r) => JSON.stringify([r.record ?? r.alert, Object.entries(r.labels ?? {}).sort()]);

/** 정본 규칙에서 로컬에 이미 실린 것만 뺀다. 식·간격은 고치지 않는다 */
export function gamedayRuleGroups(sources, localRules) {
  const have = new Set((localRules.groups ?? []).flatMap((g) => g.rules).map(ruleKey));
  return { groups: sources.flatMap((s) => s.spec.groups).map((g) => ({ ...g, name: `gameday-${g.name}`, rules: g.rules.filter((r) => !have.has(ruleKey(r))) })).filter((g) => g.rules.length) };
}

/** Prometheus 설정에 규칙 파일·경보 보낼 곳·파드 수 대역을 더한다. 파드 수는 운영과 같은 15초로 긁는다 */
export function gamedayPrometheusConfig(config) {
  return {
    ...config,
    rule_files: [...config.rule_files, '/etc/prometheus/gameday-rules.yaml'],
    alerting: { alertmanagers: [{ static_configs: [{ targets: [`${AM}.${NS}.svc.cluster.local:9093`] }] }] },
    scrape_configs: [...config.scrape_configs, { job_name: 'gd-kube-metrics', scrape_interval: '15s', static_configs: [{ targets: [`${KUBE}.${NS}.svc.cluster.local:8080`] }] }],
  };
}

const LOG_SERVER = `
import { createServer } from 'node:http';
const log = [];
createServer((req, res) => {
  if (req.method === 'GET') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(log)); }
  let body = '';
  req.on('data', (d) => { if (body.length < 1e6) body += d; });
  req.on('end', () => { log.push({ at: Date.now(), receiver: req.url.slice(1), body }); if (log.length > 2000) log.shift(); res.end('ok'); });
}).listen(8080);`;

const KUBE_SERVER = `
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const root = '/var/run/secrets/kubernetes.io/serviceaccount/';
const read = async (ns) => {
  const r = await fetch('https://kubernetes.default.svc/apis/apps/v1/namespaces/' + ns + '/deployments', { headers: { authorization: 'Bearer ' + readFileSync(root + 'token', 'utf8') } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return (await r.json()).items.flatMap((d) => [['status_replicas_ready', d.status.readyReplicas ?? 0], ['spec_replicas', d.spec.replicas ?? 1]].map(([name, n]) => 'kube_deployment_' + name + '{namespace="' + ns + '",deployment="' + d.metadata.name + '"} ' + n));
};
createServer(async (req, res) => {
  try { res.end((await Promise.all(process.env.NAMESPACES.split(',').map(read))).flat().join('\\n') + '\\n'); }
  catch (e) { res.statusCode = 503; res.end(String(e.message)); }
}).listen(8080);`;

const labelsOf = (name) => ({ 'app.kubernetes.io/name': name, 'app.kubernetes.io/part-of': PART_OF });
const service = (name, port) => ({ apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: NS, labels: labelsOf(name) }, spec: { selector: labelsOf(name), ports: [{ name: 'http', port, targetPort: port }] } });
const RESTRICTED = { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } };
function deployment(name, container, volumes = [], pod = {}) {
  return {
    apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name, namespace: NS, labels: labelsOf(name) },
    spec: { replicas: 1, selector: { matchLabels: labelsOf(name) }, template: { metadata: { labels: labelsOf(name) }, spec: { automountServiceAccountToken: false, securityContext: { runAsNonRoot: true, runAsUser: 1000, seccompProfile: { type: 'RuntimeDefault' } }, ...pod, containers: [{ name, securityContext: RESTRICTED, resources: { requests: { cpu: '20m', memory: '32Mi' }, limits: { memory: '128Mi' } }, ...container }], volumes } } },
  };
}

/** 저장소의 Alertmanager 설정이 읽는 비밀 파일 아홉. 주소는 모두 이 무대의 수신기이고 토큰은 새로 만든 값이다 */
export function alertmanagerSecrets(config) {
  const files = [...new Set([...config.matchAll(/\/etc\/alertmanager\/secrets\/([a-z-]+)/g)].map((m) => m[1]))];
  const receiverOf = { 'alert-issue-relay': 'github-issues', 'healthchecks-ping': 'deadman', 'ops-svc-webhook': 'ops-svc' };
  return Object.fromEntries(files.map((f) => {
    if (f.endsWith('-token')) return [f, randomBytes(18).toString('base64url')];
    const base = f.replace(/-url$/, '');
    return [f, `http://${LOG}.${NS}.svc.cluster.local:8080/${receiverOf[base] ?? base}`];
  }));
}

/** 만드는 객체들. nodeImage는 node가 든 받아 둔 이미지, namespaces는 파드 수를 읽을 곳 */
export function alertingObjects({ nodeImage, namespaces }) {
  const config = readFileSync(resolve(REPO, 'deploy/platform/observability/alertmanager/alertmanager.yaml'), 'utf8');
  const template = readFileSync(resolve(REPO, 'deploy/platform/observability/alertmanager/templates/peaket.tmpl'), 'utf8');
  const node = (script, env = []) => ({ image: nodeImage, imagePullPolicy: 'Never', command: ['node', '--input-type=module', '-e', script], ports: [{ containerPort: 8080 }], readinessProbe: { tcpSocket: { port: 8080 }, periodSeconds: 2 }, ...(env.length ? { env } : {}) });
  const role = { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: KUBE };
  return [
    { apiVersion: 'v1', kind: 'Secret', metadata: { name: AM, namespace: NS, labels: labelsOf(AM) }, type: 'Opaque', stringData: alertmanagerSecrets(config) },
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: AM, namespace: NS, labels: labelsOf(AM) }, data: { 'alertmanager.yaml': config, 'peaket.tmpl': template } },
    { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: KUBE, namespace: NS, labels: labelsOf(KUBE) } },
    // 배포 목록 읽기만 준다
    { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: KUBE, labels: labelsOf(KUBE) }, rules: [{ apiGroups: ['apps'], resources: ['deployments'], verbs: ['list'] }] },
    { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRoleBinding', metadata: { name: KUBE, labels: labelsOf(KUBE) }, roleRef: role, subjects: [{ kind: 'ServiceAccount', name: KUBE, namespace: NS }] },
    service(LOG, 8080), service(AM, 9093), service(KUBE, 8080),
    deployment(LOG, node(LOG_SERVER)),
    deployment(KUBE, node(KUBE_SERVER, [{ name: 'NAMESPACES', value: namespaces.join(',') }, { name: 'NODE_EXTRA_CA_CERTS', value: '/var/run/secrets/kubernetes.io/serviceaccount/ca.crt' }]), [], { serviceAccountName: KUBE, automountServiceAccountToken: true }),
    deployment(AM, {
      image: ALERTMANAGER.image, imagePullPolicy: 'Never', args: ['--config.file=/etc/alertmanager/config/alertmanager.yaml', '--storage.path=/data', '--cluster.listen-address='],
      ports: [{ containerPort: 9093 }], readinessProbe: { httpGet: { path: '/-/ready', port: 9093 }, periodSeconds: 2 },
      volumeMounts: [{ name: 'config', mountPath: '/etc/alertmanager/config' }, { name: 'templates', mountPath: '/etc/alertmanager/templates' }, { name: 'secrets', mountPath: '/etc/alertmanager/secrets' }, { name: 'data', mountPath: '/data' }],
    }, [
      { name: 'config', configMap: { name: AM, items: [{ key: 'alertmanager.yaml', path: 'alertmanager.yaml' }] } },
      { name: 'templates', configMap: { name: AM, items: [{ key: 'peaket.tmpl', path: 'peaket.tmpl' }] } },
      { name: 'secrets', secret: { secretName: AM } }, { name: 'data', emptyDir: {} },
    ]),
  ];
}

/** 수신기 기록에서 사람에게 간 알림의 이름과 시각만 꺼낸다. 여정이 있으면 '이름:여정'으로도 부른다 */
export function notificationsOf(log) {
  const out = [];
  for (const { at, receiver, body } of log) {
    if (!PAGING.includes(receiver)) continue;
    let v;
    try { v = JSON.parse(body); } catch { continue; }
    if (Array.isArray(v.alerts)) {
      for (const a of v.alerts) if (a.status === 'firing') out.push({ at, ids: [a.labels?.alertname, ...(a.labels?.journey ? [`${a.labels.alertname}:${a.labels.journey}`] : [])] });
    } else {
      // Slack 꼴: 글 앞의 '*경보 이름*'이 그 묶음의 경보다(templates/peaket.tmpl)
      const text = JSON.stringify(v);
      if (text.includes('[RESOLVED]')) continue;
      for (const m of text.matchAll(/\*([a-zA-Z][a-zA-Z0-9_]+)\*/g)) out.push({ at, ids: [m[1]] });
    }
  }
  return out;
}

/** 경보 길을 세운다. 바꾸기 전에 되돌리는 법을 적는다 */
export async function alertingUp(kube, journal, { nodeImage, preload }) {
  const { parse, stringify } = await import('yaml');
  const cm = JSON.parse(await kube.kc(NS, ['get', 'configmap', 'prometheus-config', '-o', 'json']));
  if (cm.data['gameday-rules.yaml']) return;
  await kube.tagImage(ALERTMANAGER.digest, ALERTMANAGER.image);
  await preload([ALERTMANAGER.image]);
  const undo = { Secret: 'delete-secret', ConfigMap: 'delete-configmap', Service: 'delete-service', Deployment: 'delete-deployment' };
  const names = [];
  for (const o of alertingObjects({ nodeImage, namespaces: kube.stage.namespaces.filter((n) => n !== NS) })) {
    if (undo[o.kind]) journal({ op: undo[o.kind], ns: NS, name: o.metadata.name });
    else journal({ op: 'delete-rbac', kind: o.kind.toLowerCase(), name: o.metadata.name });
    await kube.kc(NS, ['create', '-f', '-'], { input: JSON.stringify(o) });
    if (o.kind === 'Deployment') names.push(o.metadata.name);
  }
  for (const n of names) await kube.kc(NS, ['rollout', 'status', `deploy/${n}`, '--timeout=180s'], { timeout: 200_000 });
  const sources = RULE_FILES.map((f) => parse(readFileSync(resolve(REPO, f), 'utf8')));
  journal({ op: 'prometheus-config', data: { 'prometheus.yml': cm.data['prometheus.yml'], 'gameday-rules.yaml': null } });
  const data = { 'prometheus.yml': stringify(gamedayPrometheusConfig(parse(cm.data['prometheus.yml']))), 'gameday-rules.yaml': stringify(gamedayRuleGroups(sources, parse(cm.data['rules.yaml']))) };
  // 규칙이 커서 명령줄 인자로 넘기지 않는다. 읽은 판 번호가 그대로일 때만 바뀐다
  await kube.kc(NS, ['replace', '-f', '-'], { input: JSON.stringify({ ...cm, data: { ...cm.data, ...data } }) });
}
