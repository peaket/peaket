#!/usr/bin/env node
// 배포 단위마다 나가는 통신의 허용 목록(NetworkPolicy)을 만든다(ADR-0731, RX-05, docs/infra.md §9 '네트워크 격리 계층').
// 쓰는 법: node tools/ci/egress-policies.mjs --write | --check [--root <폴더>]
// 입력: deploy/platform/mesh/egress-allow.yaml(저장소와 바깥), port-allow.yaml(서비스끼리 부르는 표), namespaces.yaml(메시에 든 네임스페이스),
//   deploy/workloads/*/values.yaml·start-env.yaml(환경 값 이름으로 빠진 곳을 찾는다), 공용 차트의 공인 주소 제외 대역
// 출력: deploy/platform/mesh/egress-networkpolicies.yaml. 파드마다 <이름>-egress 하나이고, 정책이 고른 파드는 적힌 곳 말고는 나가지 못한다.
// 끝 코드: 0 같음·씀, 1 다름 또는 원천 오류, 2 인자 오류
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments, stringify } from 'yaml';
import { runIfMain } from './entry.mjs';

export const EGRESS_SOURCE = 'deploy/platform/mesh/egress-allow.yaml';
export const EGRESS_FILE = 'deploy/platform/mesh/egress-networkpolicies.yaml';
const PORT_ALLOW = 'deploy/platform/mesh/port-allow.yaml';
const NAMESPACES = 'deploy/platform/mesh/namespaces.yaml';
const WORKLOADS = 'deploy/workloads';
const CHART_HELPERS = 'deploy/charts/peaket-service/templates/_helpers.tpl';
const NAMESPACE_LABEL = 'kubernetes.io/metadata.name';
/** 앰비언트 메시가 mTLS로 싸서 보내는 포트 */
const MESH_PORT = 15008;

/** 환경 값 이름 → 그 값이 있으면 닿아야 하는 곳 */
const DESTINATION_OF_ENV = [
  [/_(?:DATABASE|POSTGRES)_URL$/, 'postgres'],
  [/_REDIS(?:_CLUSTER)?_URLS?$/, 'redis'],
  [/_KAFKA_BROKERS$/, 'kafka'],
  [/_(?:BUCKET|KMS_KEYS?|KMS_KEY_ID)$/, 'aws'],
  [/_SCHEMA_REGISTRY_URL$/, 'schema-registry'],
  [/_CLICKHOUSE_URL$/, 'clickhouse'],
  [/_PROMETHEUS_URL$/, 'prometheus'],
  [/_ALERTMANAGER_URL$/, 'alertmanager'],
];
/** start-env.yaml에서 배포하려면 있어야 하는 묶음. optional은 없어도 뜨는 값이다 */
const NEEDED_GROUPS = ['secret', 'environment', 'gap'];

const unique = (xs) => [...new Set(xs)];
const read = (root, rel) => parse(readFileSync(join(root, rel), 'utf8'));

function unitsOf(root) {
  return readdirSync(join(root, WORKLOADS))
    .filter((n) => existsSync(join(root, WORKLOADS, n, 'values.yaml')))
    .sort()
    .map((name) => ({ name, values: read(root, `${WORKLOADS}/${name}/values.yaml`) }));
}

/** 그 배포 단위가 받는 환경 값(이름 → 값. 비밀과 환경마다 다른 값은 글이 없어 빈 글) */
function envOf(values, startEnv) {
  const env = { ...values.env, ...values.service?.env, ...values.outboxRelay?.env };
  for (const { secretKey } of values.externalSecret?.data ?? []) env[secretKey] ??= '';
  for (const group of NEEDED_GROUPS) for (const name of Object.keys(startEnv?.[group] ?? {})) env[name] ??= '';
  return env;
}

/** port-allow.yaml을 뒤집는다: 부르는 쪽 → [{ 네임스페이스, 라벨, 포트, 이름 }] */
export function calleesOf(portAllow) {
  const out = new Map();
  for (const [name, w] of Object.entries(portAllow.workloads)) {
    for (const spec of Object.values(w.ports)) {
      const services = Object.values(spec.services ?? {});
      const callers = unique([...(spec.callers ?? []), ...services.flatMap((s) => (Array.isArray(s) ? s : Object.values(s.methods).flat()))]);
      for (const caller of callers) {
        if (!out.has(caller)) out.set(caller, []);
        out.get(caller).push({ name, namespace: w.namespace, podLabels: w.podLabels, port: spec.port });
      }
    }
  }
  return out;
}

/** 공용 차트가 공인 주소에서 빼는 대역 */
export function publicExceptions(helpers) {
  const block = /\{\{- if \.publicHttps \}\}([\s\S]*?)ports:/.exec(helpers)?.[1] ?? '';
  const ranges = [...block.matchAll(/^\s+- "?([0-9a-f:.]+\/\d+)"?\s*$/gm)].map((m) => m[1]);
  return { v4: ranges.filter((r) => !r.includes(':')), v6: ranges.filter((r) => r.includes(':')) };
}

const tcp = (ports) => ports.map((port) => ({ protocol: 'TCP', port }));
const inNamespace = (namespace, podLabels) => ({ namespaceSelector: { matchLabels: { [NAMESPACE_LABEL]: namespace } }, ...(podLabels ? { podSelector: { matchLabels: podLabels } } : {}) });

/** 정책 하나의 나가는 규칙 */
function rulesOf({ destinations, callees, source, meshed, exceptions }) {
  const named = destinations.map((d) => source.destinations[d]);
  const vpcPorts = unique(named.flatMap((d) => d.vpcPorts ?? [])).sort((a, b) => a - b);
  const meshNamespaces = unique([...named.flatMap((d) => (d.namespace ? [d.namespace] : [])), ...callees.map((c) => c.namespace)]).filter((n) => meshed.has(n)).sort();
  return [
    // 이름 풀이
    { to: [{ namespaceSelector: { matchLabels: { [NAMESPACE_LABEL]: 'kube-system' } }, podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } } }], ports: [{ protocol: 'UDP', port: 53 }, { protocol: 'TCP', port: 53 }] },
    ...(vpcPorts.length > 0 ? [{ to: [{ ipBlock: { cidr: source.vpc } }], ports: tcp(vpcPorts) }] : []),
    ...named.flatMap((d) => (d.linkLocal ? [{ to: [{ ipBlock: { cidr: d.linkLocal.cidr } }], ports: tcp(d.linkLocal.ports) }] : [])),
    ...named.flatMap((d) => (d.namespace ? [{ to: [inNamespace(d.namespace)], ports: tcp(d.ports) }] : [])),
    ...callees.map((c) => ({ to: [inNamespace(c.namespace, c.podLabels)], ports: tcp([c.port]) })),
    ...(meshNamespaces.length > 0 ? [{ to: meshNamespaces.map((n) => inNamespace(n)), ports: tcp([MESH_PORT]) }] : []),
    ...(named.some((d) => d.public)
      ? [{ to: [{ ipBlock: { cidr: '0.0.0.0/0', except: exceptions.v4 } }, { ipBlock: { cidr: '::/0', except: exceptions.v6 } }], ports: tcp([443]) }]
      : []),
  ];
}

/** 원천이 배포 값과 어긋난 곳 */
function problemsOf({ units, source, startEnv, callees, portAllow }) {
  const problems = [];
  const names = units.map((u) => u.name);
  for (const n of names) if (!source.workloads[n]) problems.push(`${n}: 나가는 곳이 적혀 있지 않다(없으면 []로 둔다)`);
  for (const n of Object.keys(source.workloads)) if (!names.includes(n)) problems.push(`${n}: 그런 배포 단위가 없다`);
  for (const { name, values } of units) {
    const allowed = source.workloads[name] ?? [];
    for (const d of allowed) if (!source.destinations[d]) problems.push(`${name}: destinations에 ${d}가 없다`);
    const called = new Set([name, `${name}-outbox-relay`].flatMap((caller) => (callees.get(caller) ?? []).map((c) => c.name)));
    for (const [key, value] of Object.entries(envOf(values, startEnv.services?.[name]))) {
      const needed = DESTINATION_OF_ENV.find(([pattern]) => pattern.test(key))?.[1];
      if (needed && !allowed.includes(needed)) problems.push(`${name}: ${key}를 받는데 ${needed}가 허용 목록에 없다`);
      const host = /^(?:https?:\/\/)?([a-z0-9-]+?)(?:-grpc)?(?:\.[a-z-]+\.svc[a-z.]*)?:\d+/.exec(String(value))?.[1];
      if (host && portAllow.workloads[host] && !called.has(host)) problems.push(`${name}: ${key}가 ${host}를 가리키는데 ${PORT_ALLOW}에 부르는 쪽으로 없다`);
    }
  }
  return problems;
}

const HEADER = `# 생성 파일이다. 손으로 고치지 않는다(원천 ${EGRESS_SOURCE}·${PORT_ALLOW}에서 node tools/ci/egress-policies.mjs --write가 만든다, ADR-0731).
# 스테이징·운영 몫: 파드마다 나가는 곳의 허용 목록 <이름>-egress. 정책이 고른 파드는 적힌 곳 말고는 나가지 못한다.
# 공용 차트의 나가는 정책(service.networkPolicy.egress)과 겹치면 둘을 합친 것이 허용된다.
`;

/** @returns {{ text: string, problems: string[] }} */
export function generateEgress(root) {
  const source = read(root, EGRESS_SOURCE);
  const portAllow = read(root, PORT_ALLOW);
  const startEnv = read(root, `${WORKLOADS}/start-env.yaml`);
  const units = unitsOf(root);
  const callees = calleesOf(portAllow);
  const exceptions = publicExceptions(readFileSync(join(root, CHART_HELPERS), 'utf8'));
  const problems = problemsOf({ units, source, startEnv, callees, portAllow });
  if (exceptions.v4.length === 0 || exceptions.v6.length === 0) problems.push(`${CHART_HELPERS}: 공인 주소의 제외 대역을 읽지 못했다`);
  if (problems.length > 0) return { text: '', problems };

  const meshed = new Set(parseAllDocuments(readFileSync(join(root, NAMESPACES), 'utf8')).map((d) => d.toJS()?.metadata?.name));
  const policies = units.flatMap(({ name, values }) =>
    [
      { policy: name, component: 'service' },
      ...(values.outboxRelay?.enabled ? [{ policy: `${name}-outbox-relay`, component: 'outbox-relay' }] : []),
    ].map(({ policy, component }) => ({
      apiVersion: 'networking.k8s.io/v1',
      kind: 'NetworkPolicy',
      metadata: { name: `${policy}-egress`, namespace: values.namespace, labels: { 'peaket.io/generated-by': 'egress-policies', 'peaket.io/workload': name } },
      spec: {
        podSelector: { matchLabels: { 'app.kubernetes.io/name': name, 'app.kubernetes.io/component': component } },
        policyTypes: ['Egress'],
        egress: rulesOf({ destinations: source.workloads[name], callees: callees.get(policy) ?? [], source, meshed, exceptions }),
      },
    })),
  );
  return { text: HEADER + policies.map((p) => `---\n${stringify(p, { aliasDuplicateObjects: false })}`).join(''), problems };
}

export function main(argv) {
  const mode = argv[0];
  const rootAt = argv.indexOf('--root');
  if (mode !== '--write' && mode !== '--check') {
    console.error('쓰는 법: node tools/ci/egress-policies.mjs --write | --check [--root <폴더>]');
    return 2;
  }
  const root = rootAt > 0 ? resolve(argv[rootAt + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const { text, problems } = generateEgress(root);
  if (problems.length > 0) {
    for (const p of problems) console.error(`막음: ${EGRESS_SOURCE}: ${p}`);
    return 1;
  }
  const file = join(root, EGRESS_FILE);
  if (mode === '--write') {
    writeFileSync(file, text);
    console.log(`egress-policies: ${EGRESS_FILE}을 썼다`);
    return 0;
  }
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) {
    console.error(`막음: ${EGRESS_FILE}: 다시 만든 결과와 다르다. 원천을 고쳐 --write로 다시 만든다`);
    return 1;
  }
  console.log('egress-policies: 생성 파일이 원천과 같다');
  return 0;
}

await runIfMain(import.meta.url, () => main(process.argv.slice(2)));
