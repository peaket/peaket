#!/usr/bin/env node
// 배포 상태(GitOps) 정적 검사(docs/devops.md §3.2 '배포 상태', §4.3, D-T28·D-T32 ③·D-T33, ADR-0319).
// 쓰는 법: node tools/ci/gitops-check.mjs --check [--root <폴더>] [--env <demo|staging|prod|local|ci>] [--image <이름>=<저장소>@sha256:<64자리>]
//   --check  검사만 한다. 문제가 있으면 1, 인자 오류는 2
//   --root   저장소 뿌리(기본은 이 파일의 두 단계 위)
//   --env    검사할 환경(기본 prod). local·ci는 데모의 허용 레지스트리(GHCR)를 쓴다
//   --image  값 파일과 별개로 확인할 이미지(여러 번 쓸 수 있다). 이름=저장소@다이제스트 꼴
//   --changed·--labels·--body·--now·--base  동결 게이트(freeze-gate.mjs)에 넘길 PR 정보.
//     파일·라벨은 환경 변수 PEAKET_CHANGED_FILES·PEAKET_PR_LABELS의 값과 합치고, 본문·기준은 주지 않았을 때만
//     PEAKET_PR_BODY·PEAKET_PR_BASE에서 읽는다. --now를 주지 않으면 지금 시각이다.
// 출력: 검사마다 `ok <검사>`·`skip <검사>: <까닭>`·`fail <검사>: <까닭>` 한 줄, 마지막에 요약.
// 검사: render(최종 오버레이) · D-T28(운영 메시 필수) · D-T33(환경별 허용 레지스트리) · digest(태그 금지) · signature(서명·출처) · freeze-gate(승격 동결).
// 자리 표시자(placeholder): 승격 값에 `<…>`가 남으면 실패한다(FIX-kafka-wiring-2026-12-24, docs/devops.md §9.4).
// Helm 렌더는 ArgoCD ApplicationSet과 같은 값 파일로 한다(출시 환경은 배포 단위 값 위에 환경 값, deploy/projects/applicationsets.yaml, docs/devops.md §5.2).
// 값 파일(deploy/envs/<환경>)이 아직 없으면 '아직 승격 없음'을 남기고 건너뛴다(조용한 통과가 아니다).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { runIfMain } from './entry.mjs';
import { gatePromotion } from './freeze-gate.mjs';
import { digestProblem, imageReference, verifyImage } from './supply-chain-verify.mjs';

export const WORKLOAD_VALUES_DIR = 'deploy/workloads';
export const ENV_VALUES_DIR = 'deploy/envs';
export const CHART_DIR = 'deploy/charts/peaket-service';
export const MESH_DIR = 'deploy/platform/mesh';
export const POLICY_VALUES_FILE = 'deploy/policies/kyverno/policy-values.yaml';
export const ENVS = ['local', 'ci', 'demo', 'staging', 'prod'];
/** 배포 단위 값 위에 환경 값을 겹치는 환경(ADR-0731) */
export const LAYERED_ENVS = ['staging', 'demo', 'prod'];
/** 운영 오버레이 메시 필수 검사를 받는 환경(D-T28). local·demo는 메시 없이 돈다 */
export const MESH_ENVS = ['prod'];
/** 앰비언트 등록 라벨이 있어야 하는 네임스페이스(deploy/platform/mesh/namespaces.yaml) */
export const MESH_NAMESPACES = ['queue', 'purchase', 'ticket', 'trust', 'core', 'web', 'data', 'observability', 'otel', 'ops-breakglass', 'platform', 'envoy-gateway-system'];
/** 금지하는 gRPC 부하 분산 프로필(D-T28 ③) */
export const FORBIDDEN_GRPC_LB_PROFILE = 'headless-round-robin';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** YAML 파일 하나의 객체 목록(없으면 빈 목록) */
export function readYamlDocuments(root, rel) {
  const file = join(root, rel);
  if (!existsSync(file)) return { objects: [], problems: [`${rel}: 파일이 없다`] };
  try {
    const objects = [];
    for (const doc of parseAllDocuments(readFileSync(file, 'utf8'))) {
      if (doc.errors.length) return { objects: [], problems: [`${rel}: YAML을 읽지 못했다: ${doc.errors[0].message}`] };
      const value = doc.toJS();
      if (isObject(value)) objects.push(value);
    }
    return { objects, problems: [] };
  } catch (e) {
    return { objects: [], problems: [`${rel}: YAML을 읽지 못했다: ${e.message}`] };
  }
}

/** 묶음 깊은 합치기(환경 값이 배포 단위 값을 덮는다). 목록은 통째로 바꾼다 */
export function mergeValues(base, over) {
  if (!isObject(base) || !isObject(over)) return over ?? base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(v) && isObject(base[k]) ? mergeValues(base[k], v) : v;
  return out;
}

/** deploy/workloads/<이름>/values.yaml */
export function readWorkloadValues(root) {
  const dir = join(root, WORKLOAD_VALUES_DIR);
  const values = new Map();
  const problems = [];
  if (!existsSync(dir)) return { values, problems: [`${WORKLOAD_VALUES_DIR}: 폴더가 없다`] };
  for (const name of readdirSync(dir).sort(byText)) {
    const rel = `${WORKLOAD_VALUES_DIR}/${name}/values.yaml`;
    if (!existsSync(join(root, rel))) continue;
    try {
      values.set(name, parse(readFileSync(join(root, rel), 'utf8')) ?? {});
    } catch (e) {
      problems.push(`${rel}: YAML을 읽지 못했다: ${e.message}`);
    }
  }
  return { values, problems };
}

/** deploy/envs/<환경>/*.yaml(README는 읽지 않는다). 파일마다 이름·값을 돌려준다 */
export function readEnvValues(root, env) {
  const relDir = `${ENV_VALUES_DIR}/${env}`;
  const dir = join(root, relDir);
  if (!existsSync(dir)) return { files: [], problems: [] };
  const files = [];
  const problems = [];
  for (const name of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort(byText)) {
    const rel = `${relDir}/${name}`;
    try {
      const value = parse(readFileSync(join(root, rel), 'utf8')) ?? {};
      if (isObject(value)) files.push({ file: rel, name: value.name ?? name.replace(/\.ya?ml$/, ''), values: value });
    } catch (e) {
      problems.push(`${rel}: YAML을 읽지 못했다: ${e.message}`);
    }
  }
  return { files, problems };
}

/** env 값 묶음의 컨테이너 환경 변수 목록(env·service.env·outboxRelay.env) */
export function envOfValues(values) {
  const out = {};
  for (const at of ['env', 'service.env', 'outboxRelay.env']) {
    const v = at.split('.').reduce((o, k) => (isObject(o) ? o[k] : undefined), values);
    if (isObject(v)) for (const [k, x] of Object.entries(v)) if (typeof x === 'string') out[k] = x;
  }
  return out;
}

/** 환경 값 하나에서 이미지 참조를 만든다(다이제스트 우선) */
export function imageOfValues(name, values) {
  const repo = values?.image?.repository;
  if (typeof repo !== 'string' || repo === '') return undefined;
  if (values?.image?.digest) return { name, repository: repo, digest: values.image.digest, reference: `${repo}@${values.image.digest}` };
  if (values?.image?.tag) return { name, repository: repo, tag: values.image.tag, reference: `${repo}:${values.image.tag}` };
  return { name, repository: repo, reference: repo };
}

/**
 * 최종 오버레이를 읽는다. 메시 객체는 늘 읽고, 환경 값이 있으면 ArgoCD와 같은 값 파일로 Helm 렌더한다.
 * 환경 값이 없으면 배포 단위 값으로 만든 가벼운 Deployment(환경 변수만)를 쓴다. Helm이 없거나 실패하면 문제로 돌려준다.
 * @param {string} root
 * @param {string} env
 * @param {{ helm?: string, run?: (cmd: string, args: string[]) => string }} [o]
 */
export function renderOverlay(root, env, o = {}) {
  const problems = [];
  const objects = [];
  for (const rel of [`${MESH_DIR}/namespaces.yaml`, `${MESH_DIR}/peer-authentication.yaml`]) {
    const r = readYamlDocuments(root, rel);
    objects.push(...r.objects);
    problems.push(...r.problems);
  }
  const workloads = readWorkloadValues(root);
  problems.push(...workloads.problems);
  const envs = readEnvValues(root, env);
  problems.push(...envs.problems);

  // 환경 값이 없더라도 배포 단위 값의 환경 변수는 본다(차트가 값을 그대로 파드 env에 넣는다).
  // 환경 값이 있으면 배포 단위 값과 합친 가벼운 Deployment도 함께 만든다(Helm이 없어도 검사할 수 있게).
  const synthesise = (name, values) => ({
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name, labels: { 'app.kubernetes.io/name': name, 'app.kubernetes.io/component': 'service' } },
    spec: { template: { spec: { containers: [{ name: 'app', env: Object.entries(envOfValues(values)).map(([k, v]) => ({ name: k, value: v })) }] } } },
  });
  for (const [name, values] of workloads.values) objects.push(synthesise(name, values));
  for (const e of envs.files) {
    const base = workloads.values.get(e.name);
    if (!base) {
      problems.push(`${e.file}: 배포 단위 값 ${WORKLOAD_VALUES_DIR}/${e.name}/values.yaml이 없다`);
      continue;
    }
    // ArgoCD는 이 칸으로 네임스페이스와 프로젝트를 정한다. 다른 곳에 뜨면 메시 신원과 내부 주소가 맞지 않는다(ADR-0731)
    if (base.namespace !== undefined && e.values.namespace !== base.namespace) problems.push(`${e.file}: namespace가 ${e.values.namespace ?? '없다'}(배포 단위 값은 ${base.namespace})`);
    objects.push(synthesise(e.name, mergeValues(base, e.values)));
  }

  let helmUsed = false;
  let helmSkip;
  if (envs.files.length > 0) {
    const helm = o.helm ?? 'helm';
    const run = o.run ?? ((cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
    for (const e of envs.files) {
      const base = workloads.values.get(e.name);
      if (!base) continue; // 위에서 문제로 남겼다
      const namespace = e.values.namespace ?? 'platform';
      // ArgoCD와 같은 값 파일과 차례(deploy/projects/applicationsets.yaml). local·ci의 값 파일은 혼자 쓴다
      const files = [...(LAYERED_ENVS.includes(env) ? [`${WORKLOAD_VALUES_DIR}/${e.name}/values.yaml`] : []), e.file];
      const args = ['template', e.name, join(root, CHART_DIR), '--namespace', namespace, ...files.flatMap((f) => ['-f', join(root, f)])];
      try {
        const text = run(helm, args);
        for (const d of text.split(/^---$/m)) {
          if (!d.trim()) continue;
          const value = parse(d);
          if (isObject(value)) objects.push(value);
        }
        helmUsed = true;
      } catch (err) {
        // Helm이 없으면 합친 값으로 만든 가벼운 객체로 계속 본다(까닭을 낸다). 렌더 자체가 실패하면 문제다
        if (err?.code === 'ENOENT') helmSkip = `Helm을 찾지 못했다(${helm}). 합친 배포 값으로 검사했다`;
        else problems.push(`${e.file}: Helm 렌더가 실패했다: ${String(err.stderr ?? err.message).trim().split(/\r?\n/).at(-1) ?? '까닭 없음'}`);
      }
    }
  }

  const images = [
    ...[...envs.files].map((e) => imageOfValues(e.name, e.values)).filter(Boolean),
    ...[...workloads.values].map(([name, v]) => imageOfValues(name, v)).filter(Boolean),
  ];
  const uniqueImages = [...new Map(images.map((i) => [i.reference, i])).values()].sort((a, b) => byText(a.reference, b.reference));
  return { objects, workloads, envs: envs.files, images: uniqueImages, helmUsed, helmSkip, problems };
}

/** 정책 원천에서 환경의 허용 레지스트리를 읽는다(local·ci는 demo) */
export function registryAllowlist(root, env) {
  const policyEnv = env === 'local' || env === 'ci' ? 'demo' : env;
  const file = join(root, POLICY_VALUES_FILE);
  if (!existsSync(file)) return { registries: [], problems: [`${POLICY_VALUES_FILE}: 파일이 없다`] };
  try {
    const raw = parse(readFileSync(file, 'utf8'));
    const registries = raw?.environments?.[policyEnv]?.registries;
    if (!Array.isArray(registries) || registries.length === 0) return { registries: [], problems: [`${POLICY_VALUES_FILE}: environments.${policyEnv}.registries가 없다`] };
    const account = typeof raw?.ecr?.account === 'string' ? raw.ecr.account.replaceAll('-', '') : '';
    return { registries: registries.map((r) => (typeof r === 'string' ? r.replaceAll('{ecr}', account) : r)), problems: [] };
  } catch (e) {
    return { registries: [], problems: [`${POLICY_VALUES_FILE}: YAML을 읽지 못했다: ${e.message}`] };
  }
}

/**
 * D-T28: 운영 오버레이 메시 필수(앰비언트 라벨 값, STRICT PeerAuthentication 하나, headless-round-robin 금지).
 * prod가 아니면 검사하지 않는다(로컬·데모는 메시 없이 돈다).
 * @param {{ objects: any[], env: string }} o
 */
export function checkMeshRequired({ objects, env }) {
  if (!MESH_ENVS.includes(env)) return { checked: false, reason: `${env}는 메시 없이 돈다(운영만 검사한다)`, problems: [] };
  const problems = [];
  const namespaces = objects.filter((o) => o.kind === 'Namespace');
  for (const name of MESH_NAMESPACES) {
    const ns = namespaces.find((o) => o.metadata?.name === name);
    if (!ns) problems.push(`네임스페이스 ${name}가 오버레이에 없다`);
    else if (ns.metadata?.labels?.['istio.io/dataplane-mode'] !== 'ambient') problems.push(`네임스페이스 ${name}의 istio.io/dataplane-mode가 ambient가 아니다(${JSON.stringify(ns.metadata?.labels?.['istio.io/dataplane-mode'])})`);
  }
  const peers = objects.filter((o) => o.kind === 'PeerAuthentication');
  if (peers.length !== 1) problems.push(`PeerAuthentication이 하나가 아니다(${peers.length}개). 메시 전체 STRICT 하나만 둔다`);
  const peer = peers.find((o) => o.metadata?.namespace === 'istio-system' && o.metadata?.name === 'default');
  if (!peer) problems.push('istio-system/default PeerAuthentication이 없다');
  else {
    if (peer.spec?.mtls?.mode !== 'STRICT') problems.push(`PeerAuthentication의 mtls.mode가 STRICT가 아니다(${JSON.stringify(peer.spec?.mtls?.mode)})`);
    if (peer.spec?.selector) problems.push('PeerAuthentication에 selector(워크로드별)가 있다');
    if (peer.spec?.portLevelMtls) problems.push('PeerAuthentication에 portLevelMtls(포트별)가 있다');
  }
  for (const o of objects) {
    for (const envEntry of envsOfObjects(o)) {
      if (envEntry.name === 'PEAKET_GRPC_LB_PROFILE' && envEntry.value === FORBIDDEN_GRPC_LB_PROFILE) problems.push(`${o.kind}/${o.metadata?.name}: PEAKET_GRPC_LB_PROFILE=${FORBIDDEN_GRPC_LB_PROFILE}은 쓸 수 없다(D-T28 ③)`);
    }
  }
  return { checked: true, problems };
}

/** 객체 안의 컨테이너 env 목록(초기·임시 포함) */
function envsOfObjects(o) {
  const specs = [];
  const pod = o?.spec?.template?.spec;
  if (pod) specs.push(pod);
  if (o?.kind === 'Pod') specs.push(o.spec);
  const out = [];
  for (const s of specs) for (const key of ['containers', 'initContainers', 'ephemeralContainers']) for (const c of s?.[key] ?? []) for (const e of c?.env ?? []) if (isObject(e)) out.push(e);
  return out;
}

/**
 * D-T33: 허용 레지스트리 접두사. 접두사 뒤의 `/`까지 견준다(ghcr.io/peaket-evil/을 받지 않는다).
 * @param {Array<{ reference: string }>} images
 * @param {string[]} registries
 */
export function checkRegistry(images, registries) {
  const problems = [];
  if (registries.length === 0) problems.push('허용 레지스트리 목록이 비었다');
  for (const i of images) {
    if (!registries.some((prefix) => i.reference.startsWith(prefix))) problems.push(`${i.name}: ${i.reference}가 허용 레지스트리(${registries.join(', ')}) 밖이다(D-T33)`);
  }
  return problems;
}

/**
 * 배포 값의 이미지 다이제스트(태그 금지). 값 파일이 하나도 없으면 건너뛴다.
 * 태그는 나중에 다른 이미지를 가리킬 수 있어 승격 값은 다이제스트로만 고정한다(D-T32 ③).
 * @param {Array<{ file: string, values: any }>} files
 */
export function checkDigests(files) {
  const problems = [];
  for (const { file, values } of files) {
    if (!isObject(values.image)) continue;
    if (values.image.tag) problems.push(`${file}: image.tag를 쓸 수 없다. 승격 값은 image.digest로만 고정한다(D-T32 ③)`);
    const d = digestProblem(values.image.digest);
    if (d) problems.push(`${file}: ${d}`);
    if (typeof values.image.repository !== 'string' || values.image.repository === '') problems.push(`${file}: image.repository가 없다`);
  }
  return problems;
}

/**
 * 승격 값의 서명·출처 검증(D-T32 ③). 값 파일이 없으면 부르지 않는다.
 * 다이제스트가 없는 파일은 서명을 확인할 대상이 없어 problems가 아니라 skip으로 남긴다(조용히 넘기지 않는다).
 * @param {Array<{ file: string, values: any }>} files
 * @param {{ run?: (cmd: string, args: string[]) => string }} [o]
 */
export function verifyPromotions(files, o = {}) {
  const problems = [];
  const skip = [];
  for (const { file, name, values } of files) {
    const image = imageOfValues(name, values);
    if (!image?.digest) {
      skip.push(`${file}: 이미지 다이제스트가 없어 서명 검증을 건너뛴다`);
      continue;
    }
    const r = verifyImage({ image: image.repository, digest: image.digest, run: o.run });
    for (const p of r.problems) problems.push(`${file}: ${p}`);
  }
  return { problems, skip };
}

/** 문서용 도메인을 남기면 안 되는 환경 */
const REAL_DOMAIN_ENVS = ['staging', 'prod'];

/**
 * D-T32 ⑤: 승격 값(배포 단위 값 위에 환경 값을 덮은 것)에 자리 표시자 `<…>`가 남았는지 본다.
 * 저장소는 실제 주소·계정 대신 자리 표시자를 두고 환경 값이 덮는다(§9.4). 덮지 않으면 배포 뒤 시작에서야 멈추므로 승격 PR에서 막는다.
 * @param {{ workloads: { values: Map<string, any> }, envs: Array<{ file: string, name: string, values: any }> }} overlay
 */
export function checkPlaceholders(overlay, env = '') {
  const problems = [];
  const walk = (file, value, at) => {
    if (typeof value === 'string') for (const m of value.matchAll(/<[^<>\s]+>/g)) problems.push(`${file}: ${at.join('.')}에 자리 표시자 ${m[0]}가 남았다`);
    // 저장소의 기본 값은 문서용 도메인(peaket.example)이다. 진짜 고객을 받는 환경에서는 모두 덮어야 한다(발급자·쿠키 도메인·메일 발신 도메인 포함)
    if (typeof value === 'string' && REAL_DOMAIN_ENVS.includes(env)) for (const m of value.matchAll(/[a-z0-9.-]+\.example\b/gi)) problems.push(`${file}: ${at.join('.')}에 자리 표시 도메인 ${m[0]}이 남았다`);
    if (value !== null && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(file, v, [...at, k]);
  };
  for (const e of overlay.envs) walk(e.file, mergeValues(overlay.workloads.values.get(e.name) ?? {}, e.values), []);
  return problems;
}

/** 데이터 계층의 권한 선언. 어느 배포 단위가 어느 Kafka 클러스터에 붙는지의 원천이다 */
export const DATA_FILE = 'deploy/data/peaket-data.yaml';
/** Kafka 연결을 검사하는 환경(ADR-0249 '값 있음은 배포 검사가 막는다'). local·ci·demo는 MSK가 없다 */
export const KAFKA_ENVS = ['staging', 'prod'];
const CLUSTER_ENV = { 'trade-control': 'PEAKET_KAFKA_BROKERS', telemetry: 'PEAKET_TELEMETRY_KAFKA_BROKERS' };
/** 비면 서비스가 뜬 채 그 기능만 꺼지는 비밀 값(ADR-0249). 값은 볼 수 없으므로 환경 값의 externalSecret.data에 이름이 있는지 본다 */
const SILENT_SECRETS = { 'queue-svc': ['PEAKET_FIRST_VISIT_COOKIE_KEYS'] };

/**
 * D-T32 ⑥: 승격한 배포 단위가 붙는 Kafka 클러스터마다 주소와 인증이 환경 값에 있는지 본다.
 * 텔레메트리 주소가 비면 서비스는 떠서 판정·행동 기록을 버린다(경고와 지표뿐). ArgoCD는 환경 값 파일 하나만 쓰므로 그 파일의 값만 센다.
 * @param {Array<{ file: string, name: string, values: any }>} files
 * @param {any[]} workloads peaket-data.yaml mskIam.workloads
 */
export function checkKafkaValues(files, workloads) {
  const problems = [];
  const byName = new Map(workloads.map((w) => [w.name, w]));
  // 릴레이 파드는 역할이 따로다(peaket-msk-<서비스>-outbox-relay). 켠 환경 값이면 그 값도 함께 본다(ADR-0560)
  const units = files.flatMap(({ file, name, values }) => [
    { file, name, values, own: values.service?.env, at: '' },
    ...(values.outboxRelay?.enabled === true ? [{ file, name: `${name}-outbox-relay`, values, own: values.outboxRelay.env, at: '릴레이', secret: Boolean(values.outboxRelay.secretEnvFrom) }] : []),
  ]);
  for (const { file: path, name, values, own, at, secret } of units) {
    const file = at ? `${path}: ${at}` : path;
    const env = { ...(isObject(values.env) ? values.env : {}), ...(isObject(own) ? own : {}) };
    const w = byName.get(name);
    const clusters = new Set((w?.mskRole?.permissions ?? []).flatMap((p) => p.resources ?? []).filter((x) => x.startsWith('cluster:')).map((x) => x.slice(8)));
    for (const c of [...clusters].sort(byText)) {
      const key = CLUSTER_ENV[c];
      const pieces = typeof env[key] === 'string' ? env[key].split(',').map((x) => x.trim()).filter(Boolean) : [];
      // 릴레이는 주소를 Secret으로 받을 수 있다(identity-svc). 그때는 값을 볼 수 없으므로 인증 값만 본다
      if (pieces.length === 0 && secret && env[key] === undefined) continue;
      if (pieces.length === 0) problems.push(`${file}: ${key}가 없다(${c} 클러스터에 붙는다)`);
      else if (!pieces.every((x) => /^[A-Za-z0-9.-]+:\d{1,5}$/.test(x))) problems.push(`${file}: ${key}가 '호스트:포트' 목록이 아니다`);
    }
    if (clusters.size > 0) {
      if (env.PEAKET_KAFKA_AUTH !== 'msk-iam') problems.push(`${file}: PEAKET_KAFKA_AUTH가 msk-iam이 아니다`);
      if (!String(env.PEAKET_KAFKA_MSK_ROLE_ARN ?? '').endsWith(`:role/${w.mskRole.name}`)) problems.push(`${file}: PEAKET_KAFKA_MSK_ROLE_ARN이 ${w.mskRole.name}이 아니다`);
      if (!env.AWS_REGION) problems.push(`${file}: AWS_REGION이 없다`);
    }
    const secrets = new Set((values.externalSecret?.enabled === true ? (values.externalSecret.data ?? []) : []).map((d) => d?.secretKey));
    for (const k of SILENT_SECRETS[name] ?? []) if (!secrets.has(k)) problems.push(`${file}: externalSecret.data에 ${k}가 없다(비면 최초 방문 확인이 조용히 꺼진다)`);
  }
  return problems;
}

/** `--image` 인자: 이름=저장소@다이제스트(이름은 생략할 수 있다) */
export function parseImageArg(text) {
  const eq = text.indexOf('=');
  const name = eq >= 0 ? text.slice(0, eq) : '';
  const ref = eq >= 0 ? text.slice(eq + 1) : text;
  const m = /^([a-z0-9][a-z0-9._/-]*)@(sha256:[0-9a-f]{64})$/.exec(ref);
  if (!m) return { problem: `--image는 <이름>=<저장소>@sha256:<64자리> 꼴이다(${text})` };
  return { name: name || m[1], repository: m[1], digest: m[2], reference: imageReference(m[1], m[2]) };
}

const USAGE =
  '쓰는 법: node tools/ci/gitops-check.mjs --check [--root <폴더>] [--env <demo|staging|prod|local|ci>] [--image <이름>=<저장소>@sha256:<64자리>] [--changed <파일,…>] [--labels <라벨,…>] [--body <본문 파일>] [--now <ISO>] [--base <git 기준>]';

/** @param {string[]} argv */
export function main(argv) {
  let check = false;
  let root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  let env = 'prod';
  const images = [];
  let changed = [];
  let labels = [];
  let body = '';
  let nowMs = Date.now();
  let baseRef;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') check = true;
    else if (a === '--root') {
      if (!argv[i + 1]) {
        console.error(`gitops-check: --root 뒤에 폴더가 없다\n${USAGE}`);
        return 2;
      }
      root = resolve(argv[++i]);
    } else if (a === '--env') {
      if (!argv[i + 1] || !ENVS.includes(argv[i + 1])) {
        console.error(`gitops-check: --env는 ${ENVS.join('·')} 가운데 하나다\n${USAGE}`);
        return 2;
      }
      env = argv[++i];
    } else if (a === '--image') {
      if (!argv[i + 1]) {
        console.error(`gitops-check: --image 뒤에 값이 없다\n${USAGE}`);
        return 2;
      }
      const parsed = parseImageArg(argv[++i]);
      if (parsed.problem) {
        console.error(`gitops-check: ${parsed.problem}\n${USAGE}`);
        return 2;
      }
      images.push(parsed);
    } else if (a === '--changed') {
      if (!argv[i + 1]) {
        console.error(`gitops-check: --changed 뒤에 파일이 없다\n${USAGE}`);
        return 2;
      }
      changed = changed.concat(argv[++i].split(',').map((x) => x.trim()).filter(Boolean));
    } else if (a === '--labels') {
      if (!argv[i + 1]) {
        console.error(`gitops-check: --labels 뒤에 라벨이 없다\n${USAGE}`);
        return 2;
      }
      labels = labels.concat(argv[++i].split(',').map((x) => x.trim()).filter(Boolean));
    } else if (a === '--body') {
      if (!argv[i + 1]) {
        console.error(`gitops-check: --body 뒤에 파일이 없다\n${USAGE}`);
        return 2;
      }
      try {
        body = readFileSync(resolve(argv[++i]), 'utf8');
      } catch {
        console.error(`gitops-check: --body 파일을 읽지 못했다\n${USAGE}`);
        return 2;
      }
    } else if (a === '--now') {
      const text = argv[++i];
      const ms = text ? Date.parse(text) : NaN;
      if (!text || !Number.isFinite(ms)) {
        console.error(`gitops-check: --now는 ISO 시각이어야 한다\n${USAGE}`);
        return 2;
      }
      nowMs = ms;
    } else if (a === '--base') {
      if (!argv[i + 1]) {
        console.error(`gitops-check: --base 뒤에 git 기준이 없다\n${USAGE}`);
        return 2;
      }
      baseRef = argv[++i];
    } else {
      console.error(`gitops-check: 모르는 인자 ${a}\n${USAGE}`);
      return 2;
    }
  }
  if (!check) {
    console.error(USAGE);
    return 2;
  }
  if (process.env.PEAKET_CHANGED_FILES) changed = changed.concat(process.env.PEAKET_CHANGED_FILES.split(/[\r\n,]+/).map((x) => x.trim()).filter(Boolean));
  if (process.env.PEAKET_PR_LABELS) labels = labels.concat(process.env.PEAKET_PR_LABELS.split(',').map((x) => x.trim()).filter(Boolean));
  if (process.env.PEAKET_PR_BODY && !body) body = process.env.PEAKET_PR_BODY;
  if (process.env.PEAKET_PR_BASE && baseRef === undefined) baseRef = process.env.PEAKET_PR_BASE;
  const lines = [];
  let failures = 0;
  let skips = 0;
  const ok = (name, msg) => lines.push(`ok ${name}: ${msg}`);
  const skip = (name, msg) => {
    skips++;
    lines.push(`skip ${name}: ${msg}`);
  };
  const fail = (name, problems) => {
    failures++;
    lines.push(`fail ${name}: ${problems.join(' / ')}`);
  };

  const overlay = renderOverlay(root, env);
  if (overlay.problems.length) fail('render', overlay.problems);
  else {
    ok('render', `객체 ${overlay.objects.length}개(${overlay.helmUsed ? 'Helm 렌더함' : '합친 배포 값으로 검사'})`);
    if (overlay.helmSkip) skip('render(Helm)', overlay.helmSkip);
  }

  const mesh = checkMeshRequired({ objects: overlay.objects, env });
  if (!mesh.checked) skip('D-T28', mesh.reason);
  else if (mesh.problems.length) fail('D-T28', mesh.problems);
  else ok('D-T28', '운영 오버레이의 앰비언트 라벨·STRICT PeerAuthentication·headless-round-robin 금지');

  const allow = registryAllowlist(root, env);
  const allImages = [...overlay.images, ...images];
  if (allow.problems.length) fail('D-T33', allow.problems);
  else if (allImages.length === 0) skip('D-T33', `이미지가 없다(${ENV_VALUES_DIR}/${env}에 승격 값이 아직 없다)`);
  else {
    const p = checkRegistry(allImages, allow.registries);
    if (p.length) fail('D-T33', p);
    else ok('D-T33', `이미지 ${allImages.length}개가 허용 레지스트리 안이다`);
  }

  const digestProblems = [
    ...checkDigests(overlay.envs),
    ...images.flatMap((i) => (digestProblem(i.digest) ? [`${i.name}: ${digestProblem(i.digest)}`] : [])),
  ];
  if (overlay.envs.length === 0 && images.length === 0) skip('digest', `아직 승격 없음(${ENV_VALUES_DIR}/${env} 값 파일이 없다)`);
  else if (digestProblems.length) fail('digest', digestProblems);
  else ok('digest', '배포 값의 이미지가 다이제스트로 고정됐다(태그 없음)');

  const left = checkPlaceholders(overlay, env);
  if (overlay.envs.length === 0) skip('placeholder', `아직 승격 없음(${ENV_VALUES_DIR}/${env} 값 파일이 없다)`);
  else if (left.length) fail('placeholder', left);
  else ok('placeholder', '배포 값에 자리 표시자가 남지 않았다');

  if (!KAFKA_ENVS.includes(env)) skip('kafka', `${env}에는 MSK가 없다(스테이징·운영만 검사한다)`);
  else if (overlay.envs.length === 0) skip('kafka', `아직 승격 없음(${ENV_VALUES_DIR}/${env} 값 파일이 없다)`);
  else {
    const data = readYamlDocuments(root, DATA_FILE);
    const kafka = [...data.problems, ...checkKafkaValues(overlay.envs, data.objects[0]?.mskIam?.workloads ?? [])];
    if (kafka.length) fail('kafka', kafka);
    else ok('kafka', '붙는 Kafka 클러스터마다 주소와 인증이 환경 값에 있다');
  }

  const sig = verifyPromotions(overlay.envs);
  for (const s of sig.skip) skip('signature', s);
  if (sig.problems.length) fail('signature', sig.problems);
  else if (sig.skip.length === 0 && overlay.envs.length === 0) skip('signature', `아직 승격 없음(${ENV_VALUES_DIR}/${env} 값 파일이 없다)`);
  else if (sig.skip.length === 0) ok('signature', '서명·출처 증명이 정본과 같다');

  const gate = gatePromotion({ root, env, nowMs, changedFiles: changed, labels, body, baseRef });
  if (gate.decision === 'skip') {
    skip('freeze-gate', gate.reasons.join(' / ') || '동결 게이트 대상 아님');
    for (const n of gate.notes) console.log(`note freeze-gate: ${n}`);
  } else if (gate.decision === 'block') {
    fail('freeze-gate', gate.reasons);
    for (const n of gate.notes) console.log(`note freeze-gate: ${n}`);
  } else {
    ok('freeze-gate', gate.reasons.join(' / ') || '동결 창 밖 또는 긴급 변경');
    if (gate.audit) console.log(`audit ${JSON.stringify(gate.audit)}`);
    for (const n of gate.notes) console.log(`note freeze-gate: ${n}`);
    for (const w of gate.warnings) console.log(`warn freeze-gate: ${w}`);
  }

  for (const line of lines) console.log(line);
  console.log(`요약: 통과 ${lines.filter((l) => l.startsWith('ok ')).length}, 건너뜀 ${skips}, 실패 ${failures}(환경 ${env})`);
  return failures ? 1 : 0;
}

await runIfMain(import.meta.url, () => main(process.argv.slice(2)));
