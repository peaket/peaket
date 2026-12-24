// Kyverno CEL 정책의 정적 시험(KV-01·KV-04~07·KV-05 ⑤·V-01, D-T11 ①·D-T18 ②·D-T28·D-T33·D-T54 ①, ADR-0318, BAT-085).
// 생성 파일(deploy/policies/kyverno/envs/<환경>/policies.yaml)과 설치 값(deploy/platform/kyverno/values.yaml)을 읽고,
// 정본(docs/devops.md §4.2·§4.3, 계획 BAT-085 §6·§12)의 값과 견준다. 원천(policy-values.yaml)에서 기대값을 만들지 않는다.
// 차트 렌더는 Helm을 쓴다(tools/local/tools.mjs가 고정 판을 받는다). 실행: node --test "deploy/policies/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { ensureTool } from '../../../tools/local/tools.mjs';
import { POLICY_NAMES, WEBHOOK_TIMEOUT_SECONDS } from '../../../tools/ci/kyverno-policies.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const POLICIES = resolve(HERE, '..', 'kyverno');
const REPO = resolve(HERE, '..', '..', '..');
const ENVS = ['demo', 'staging', 'prod'];
const SYSTEM_NAMESPACES = ['kube-system', 'kyverno', 'kube-node-lease', 'kube-public'];
const SERVICE_NAMESPACES = ['queue', 'purchase', 'ticket', 'trust', 'core', 'web', 'platform', 'ops-breakglass'];
const HOT_PATH = ['queue-svc', 'admission-ctrl', 'purchase-svc', 'realtime-gw', 'web'];
const DEMO_IMAGES = ['pg-simulator', 'identity-simulator', 'demo-helper', 'bundle', 'example-svc'];
const ISSUER = 'https://token.actions.githubusercontent.com';
const REKOR = 'https://rekor.sigstore.dev';
const REPOSITORY = 'https://github.com/peaket/peaket';
const WORKFLOW = '.github/workflows/build-image.yml';
const BUILD_TYPE = 'https://actions.github.io/buildtypes/workflow/v1';
const PREDICATE = 'https://slsa.dev/provenance/v1';
const ECR = '000000000000.dkr.ecr.ap-northeast-2.amazonaws.com/';
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');

const policyFile = (env) => join(POLICIES, 'envs', env, 'policies.yaml');
const load = (env) => {
  assert.ok(existsSync(policyFile(env)), `정책 파일이 없다: deploy/policies/kyverno/envs/${env}/policies.yaml`);
  return parseAllDocuments(readFileSync(policyFile(env), 'utf8')).map((d) => d.toJS()).filter(Boolean);
};
const byName = (docs, name) => {
  const d = docs.find((o) => o.metadata?.name === name);
  assert.ok(d, `정책 ${name}이 없다`);
  return d;
};
const expressions = (spec) => (spec.validations ?? []).map((v) => v.expression).join('\n');
/** 데모 전용 이미지 목록 전체를 담은 검사(스테이징·운영에만 하나) */
const demoImageValidations = (spec) => (spec.validations ?? []).filter((v) => DEMO_IMAGES.every((name) => String(v.expression).includes(`'${name}'`)));
/** 평문 Kafka 값(PEAKET_KAFKA_AUTH)을 보는 검사(KV-05 ⑤) */
const kafkaAuthValidations = (spec) => (spec.validations ?? []).filter((v) => String(v.expression).includes('PEAKET_KAFKA_AUTH'));
const namespaceList = (spec) => {
  // Kyverno v1.20 CEL 정책은 matchConditions를 spec 바로 아래에 둔다(CRD 스키마, V-01)
  const e = spec.matchConditions?.[0]?.expression ?? '';
  const m = /object\.metadata\.namespace in \[(.*)\]/.exec(e);
  assert.ok(m, `네임스페이스 고정 matchConditions가 없다: ${e}`);
  return m[1].split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
};
const helm = await ensureTool('helm');
function render(name) {
  const r = spawnSync(
    helm,
    [
      'template', name, CHART, '--namespace', 'queue',
      '-f', join(REPO, 'deploy', 'workloads', name, 'values.yaml'),
      '--set', `image.repository=ghcr.io/peaket/${name}`, '--set', `image.digest=sha256:${'c'.repeat(64)}`, '--set', 'env.PEAKET_ENV=prod', '--set', 'diagnose.bucket=peaket-diag-test', '--set', 'externalSecret.environment=prod',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr);
  return parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean);
}
const deploymentOf = (objects, name) => {
  const d = objects.find((o) => o.kind === 'Deployment' && o.metadata?.name === name);
  assert.ok(d, `Deployment ${name}이 없다`);
  return d;
};

// ===================== KV-01 D-T11 ①: 서명·출처·다이제스트 정책 =====================

test('KV-01 D-T11 ① 환경마다 정책 다섯이 정해진 이름·종류·API 판으로 있고, 데모는 Audit/Ignore, 스테이징·운영은 Deny/Fail이다', () => {
  for (const env of ENVS) {
    const docs = load(env);
    assert.equal(docs.length, 5, `${env}: 정책이 다섯이 아니다(${docs.length})`);
    assert.deepEqual(docs.map((d) => [d.metadata.name, d.kind]).sort(), [
      [POLICY_NAMES.image, 'ImageValidatingPolicy'],
      [POLICY_NAMES.leaderMark, 'ValidatingPolicy'],
      [POLICY_NAMES.placement, 'ValidatingPolicy'],
      [POLICY_NAMES.pod, 'ValidatingPolicy'],
      [POLICY_NAMES.registry, 'ValidatingPolicy'],
    ].sort());
    const wantMode = env === 'demo' ? 'Audit' : 'Deny';
    const wantFailure = env === 'demo' ? 'Ignore' : 'Fail';
    for (const d of docs) {
      assert.equal(d.apiVersion, 'policies.kyverno.io/v1', `${env}/${d.metadata.name}`);
      assert.deepEqual(d.spec.validationActions, [wantMode], `${env}/${d.metadata.name} validationActions`);
      assert.equal(d.spec.failurePolicy, wantFailure, `${env}/${d.metadata.name} failurePolicy`);
      assert.equal(d.spec.webhookConfiguration?.timeoutSeconds, WEBHOOK_TIMEOUT_SECONDS, `${env}/${d.metadata.name} timeoutSeconds`);
      assert.equal(d.metadata.labels['peaket.io/generated-by'], 'kyverno-policies');
      assert.equal(d.metadata.labels['peaket.io/environment'], env);
      // 파드에만 건다(서비스 네임스페이스를 이름 목록으로 고정)
      if (d.metadata.name === POLICY_NAMES.leaderMark) {
        // 리더 표시 정책은 파드 UPDATE만 본다(만들기·지우기는 서비스 계정이 하지 않는다, F028K ①)
        assert.deepEqual(d.spec.matchConstraints.resourceRules, [{ apiGroups: [''], apiVersions: ['v1'], operations: ['UPDATE'], resources: ['pods'] }]);
        const conditions = (d.spec.matchConditions ?? []).map((c) => c.expression).join('\n');
        assert.ok(conditions.includes("request.userInfo.username == 'system:serviceaccount:queue:admission-ctrl'"), `${env}/${d.metadata.name}: SA`);
        assert.ok(conditions.includes("object.metadata.namespace == 'queue'"), `${env}/${d.metadata.name}: namespace`);
      } else {
        assert.deepEqual(d.spec.matchConstraints.resourceRules, [{ apiGroups: [''], apiVersions: ['v1'], operations: ['CREATE', 'UPDATE'], resources: ['pods'] }]);
        assert.deepEqual(namespaceList(d.spec).sort(), [...SERVICE_NAMESPACES].sort(), `${env}/${d.metadata.name} namespaces`);
        for (const system of SYSTEM_NAMESPACES) assert.equal(namespaceList(d.spec).includes(system), false, `${env}/${d.metadata.name}: ${system}`);
      }
      // 넓은 제외(kube-*·*-system)를 쓰지 않는다
      assert.doesNotMatch(JSON.stringify(d.spec.matchConstraints), /kube-\*|\*-system/, `${env}/${d.metadata.name}`);
    }
  }
});

test('KV-01 D-T11 ① 이미지 정책: keyless 신원 둘(release·hotfix)·발급자·Rekor·required/verifyDigest·Deny를 갖춘다', () => {
  for (const env of ENVS) {
    const p = byName(load(env), POLICY_NAMES.image);
    assert.equal(p.kind, 'ImageValidatingPolicy');
    assert.deepEqual(p.spec.matchImageReferences, [{ glob: '*' }]);
    assert.equal(p.spec.validationConfigurations.required, true, `${env}: required`);
    assert.equal(p.spec.validationConfigurations.verifyDigest, true, `${env}: verifyDigest`);
    const cosign = p.spec.attestors?.[0]?.cosign;
    assert.ok(cosign, `${env}: cosign attestor`);
    assert.deepEqual(cosign.keyless?.identities, [
      { subject: `${REPOSITORY}/${WORKFLOW}@refs/heads/release/*`, issuer: ISSUER },
      { subject: `${REPOSITORY}/${WORKFLOW}@refs/heads/hotfix/*`, issuer: ISSUER },
    ]);
    assert.equal(cosign.ctlog?.url, REKOR);
    assert.equal(p.spec.attestations?.[0]?.intoto?.type, PREDICATE);
    // attestations[] 항목에는 서명자를 넣지 않는다(서명자는 spec.attestors에 있고, CRD 모양은 V-01)
    assert.equal(p.spec.attestations?.[0]?.attestors, undefined);
    const e = expressions(p.spec);
    // 컨테이너·초기 컨테이너·임시 컨테이너 모두 서명을 본다(M13)
    for (const list of ['images.containers', 'images.initContainers', 'images.ephemeralContainers']) assert.match(e, new RegExp(`${list}\\.map\\(image, verifyImageSignatures`), `${env}: ${list}`);
    assert.match(e, /verifyAttestationSignatures\(image, attestations\.peaketSlsa/);
    // 출처 증명의 정본 값(B3): 저장소·워크플로·release/hotfix·GitHub 호스트 러너·buildType
    for (const value of [BUILD_TYPE, REPOSITORY, WORKFLOW, 'refs/heads/release/', 'refs/heads/hotfix/', 'runner_environment', 'github-hosted']) assert.ok(e.includes(value), `${env}: ${value}`);
    assert.doesNotMatch(e, /refs\/heads\/develop|refs\/heads\/main/, env);
  }
});

// ===================== V-01(검증): 생성 정책이 Kyverno v1.20 CRD 모양을 따른다 =====================

test('V-01 생성 정책이 Kyverno v1.20 CRD 모양을 따른다: matchConditions는 spec 바로 아래, attestations[]에 attestors가 없다', () => {
  for (const env of ENVS) {
    const docs = load(env);
    for (const d of docs) {
      // 클러스터의 CRD가 선언한 칸만 보낸다. strict decoding은 모르는 칸이 하나라도 있으면 정책 전체를 거부한다
      assert.ok(Array.isArray(d.spec.matchConditions), `${env}/${d.metadata.name}: spec.matchConditions가 배열이 아니다`);
      assert.ok(d.spec.matchConditions.length > 0, `${env}/${d.metadata.name}: spec.matchConditions가 비었다`);
      assert.equal(
        d.spec.matchConstraints?.matchConditions,
        undefined,
        `${env}/${d.metadata.name}: matchConditions는 matchConstraints의 칸이 아니라 spec 바로 아래다(unknown field로 거부된다)`,
      );
      assert.equal(
        Object.keys(d.spec.matchConstraints ?? {}).includes('matchConditions'),
        false,
        `${env}/${d.metadata.name}: matchConstraints에 matchConditions가 남았다`,
      );
    }
    const p = byName(docs, POLICY_NAMES.image);
    assert.equal(p.kind, 'ImageValidatingPolicy');
    // 서명 검증자는 spec.attestors에 있고, 검증식이 attestors.<이름>·attestations.<이름>으로 부른다
    assert.ok(Array.isArray(p.spec.attestors) && p.spec.attestors.length > 0, `${env}: spec.attestors가 비었거나 목록이 아니다`);
    assert.ok(p.spec.attestors.some((a) => a.name === 'peaketCosign'), `${env}: peaketCosign attestor`);
    // attestations[] 항목은 name·intoto·referrer만 받는다. attestors를 넣으면 unknown field다
    assert.ok(Array.isArray(p.spec.attestations) && p.spec.attestations.length > 0, `${env}: spec.attestations가 비었거나 목록이 아니다`);
    for (const a of p.spec.attestations) {
      assert.ok(a.name, `${env}: attestations[].name이 없다`);
      assert.equal(a.attestors, undefined, `${env}/${a.name}: attestations[]에 attestors를 넣으면 CRD가 모르는 칸이라 거부된다(서명자는 spec.attestors에 둔다)`);
    }
  }
});

// ===================== KV-05: 파드 기준 =====================

test('KV-05 파드 기준: 자원·PSS Restricted·latest·hostPath·PEAKET_ENV·Node 플래그·디버그 금지를 모두 본다', () => {
  for (const env of ENVS) {
    const p = byName(load(env), POLICY_NAMES.pod);
    const e = expressions(p.spec);
    const variables = (p.spec.variables ?? []).map((v) => v.expression).join('\n');
    const allText = `${variables}\n${e}`;
    const all = p.spec.variables?.find((v) => v.name === 'allContainers')?.expression ?? '';
    for (const value of ['object.spec.containers', 'object.spec.initContainers', 'object.spec.ephemeralContainers']) assert.ok(all.includes(value), `${env}: allContainers ${value}`);
    // 자원
    assert.match(e, /resources\.requests\.size\(\) > 0/);
    assert.match(e, /resources\.limits\.size\(\) > 0/);
    // PSS Restricted
    for (const value of ['runAsNonRoot', 'allowPrivilegeEscalation', 'readOnlyRootFilesystem', 'capabilities', 'RuntimeDefault']) assert.ok(e.includes(value), `${env}: ${value}`);
    // 태그·hostPath
    assert.match(e, /image\.contains\('@sha256:'\)/);
    assert.match(e, /endsWith\(':latest'\)/);
    assert.match(e, /hostPath/);
    // PEAKET_ENV는 env에 직접, 그 환경 값
    assert.match(e, new RegExp(`e\\.name == 'PEAKET_ENV' && e\\.value == '${env}'`), env);
    assert.doesNotMatch(e, /envFrom/, 'envFrom으로 넣은 값을 보는 것처럼 읽히면 안 된다');
    // Node 컨테이너: command/args 또는 NODE_OPTIONS, sh -c "node …"도 놓치지 않는다
    for (const value of ['--disable-sigusr1', 'NODE_OPTIONS', '--inspect', '--no-disable-sigusr1', "a.contains('node ')"]) assert.ok(allText.includes(value), `${env}: ${value}`);
    assert.ok(p.spec.variables.some((v) => v.name === 'nodeContainers' && v.expression.includes('endsWith(\'/node\')')), env);
    // 정상 파드는 통과해야 한다: Node가 아닌 컨테이너는 플래그 검사 대상이 아니다(별도 목록)
    assert.ok(p.spec.variables.some((v) => v.name === 'nodeContainersWithFlag'), env);
    assert.ok(p.spec.variables.some((v) => v.name === 'nodeContainersWithDebug'), env);
  }
});

test('C-T47 ④ KV-05 [ASVS v5.0.0-15.2.3] 데모 전용 이미지는 스테이징·운영에서만 거부하고, 데모 정책에는 그 검사가 없다', () => {
  for (const env of ENVS) {
    const e = expressions(byName(load(env), POLICY_NAMES.pod).spec);
    if (env === 'demo') {
      for (const name of DEMO_IMAGES) assert.equal(e.includes(`'${name}'`), false, `demo: ${name}`);
      // 데모는 감사 모드라 데모 이미지를 허용한다(데모 이미지 검사가 하나도 없다)
      assert.equal(demoImageValidations(byName(load(env), POLICY_NAMES.pod).spec).length, 0, 'demo: 데모 이미지 검사');
    } else {
      for (const name of DEMO_IMAGES) assert.ok(e.includes(`'${name}'`), `${env}: ${name}`);
      assert.match(e, /c\.image\.contains\('\/' \+ name \+ ':'\)/);
      assert.match(e, /c\.image\.startsWith\(name \+ '@'\)/);
      // 데모 이미지 검사는 검사 하나에 모여 있다(전체 검사 수는 KV-05 ⑤가 본다. 이 시험은 검사가 늘어도 그대로다)
      assert.equal(demoImageValidations(byName(load(env), POLICY_NAMES.pod).spec).length, 1, `${env}: 데모 이미지 검사`);
    }
  }
});

// ----- D-T54 ①(KV-05 ⑤): 평문 Kafka 값(PEAKET_KAFKA_AUTH=plaintext) 거부(ADR-0425, 계획 F-03-7-demo 감독 결정 D-5) -----
// 평문 Kafka 명시 값은 local·ci·demo에서만 받는다(ADR-0425 결정 1). 함수가 스테이징·운영에서 던지는 것과 별개로,
// 스테이징·운영 정책은 그런 파드를 입장에서 거부하고(Deny), 데모 정책은 감사로 기록만 한다(ADR-0425 '비는 곳'의 막는 길, D-5).
// 정책이 실제로 거부하는지(본 컨테이너·초기 컨테이너·정상 파드 통과)는 kind 시험 D-T54 ②(tools/local/e2e/kyverno.e2e.mjs)가 본다.
// 여기서는 생성 파일의 검사 자리·범위·누락 칸 처리·모드를 본다. 시험 ID D-T54는 docs/devops.md 시험 표의 줄이다(시험 리뷰 2차 TR-09).

/** 공백을 지우고 큰따옴표를 작은따옴표로 바꾼다(같은 식을 줄바꿈·띄어쓰기만 다르게 써도 같은 글이 되게) */
const normalizeCel = (expression) => String(expression).replace(/\s+/g, '').replace(/"/g, "'");
/**
 * 평문 Kafka 검사로 받는 식(공백 정규화 뒤 글자 그대로). 방향이 맞는 알려진 꼴만 받는다(시험 리뷰 2차 TR-06, 3차 TR-10):
 * - 거부 목록: 컨테이너 env에 `PEAKET_KAFKA_AUTH == 'plaintext'`가 하나도 없다(`!c.env.exists(…)`, `c.env.all(e, !(…))`,
 *   `c.env.all(e, e.name != 'PEAKET_KAFKA_AUTH' || e.value != 'plaintext')`. `has(e.value)` 가름 허용)
 * - 허용 목록: 컨테이너 env의 `PEAKET_KAFKA_AUTH`는 모두 `'msk-iam'`이다(`has(e.value)` 가름 허용)
 * - 비교는 양쪽 순서 모두(`e.value == 'plaintext'`·`'plaintext' == e.value`), 거부 목록의 두 비교는 `&&` 앞뒤 순서 모두
 * - env 칸 없는 컨테이너 가름: `!has(c.env) || …`, `!(has(c.env) && …)`, `(has(c.env) ? c.env : [])`
 * - 모든 컨테이너: `variables.allContainers.all(c, …)` 또는 `!variables.allContainers.exists(c, …)`
 * 이 밖의 같은 뜻 꼴을 쓰려면 이 목록에 더한다. 목록에 없는 방향 오류는 kind 시험 D-T54 ②가 잡는다.
 */
const KAFKA_AUTH_FORMS = (() => {
  const both = (a, op, b) => [`${a}${op}${b}`, `${b}${op}${a}`];
  const NAME = "'PEAKET_KAFKA_AUTH'";
  const HAS = 'has(e.value)';
  const nameEq = both('e.name', '==', NAME);
  const nameNe = both('e.name', '!=', NAME);
  const plainEq = both('e.value', '==', "'plaintext'");
  const plainNe = both('e.value', '!=', "'plaintext'");
  const mskEq = both('e.value', '==', "'msk-iam'");
  // env 항목 하나가 평문 명시다(거부할 항목)
  const bad = nameEq.flatMap((n) => plainEq.flatMap((v) => [`${n}&&${v}`, `${v}&&${n}`, `${n}&&${HAS}&&${v}`, `${HAS}&&${v}&&${n}`]));
  // env 항목 하나가 괜찮다(평문 명시가 아니다, 또는 msk-iam이다)
  const good = [
    ...bad.map((b) => `!(${b})`),
    ...nameNe.flatMap((n) =>
      [...plainNe, ...mskEq].flatMap((v) => [`${n}||${v}`, `${n}||(${HAS}&&${v})`, `${n}||${HAS}&&${v}`, `${n}||!${HAS}||${v}`]),
    ),
  ];
  const safeList = '(has(c.env)?c.env:[])';
  // 컨테이너 하나가 통과하는 조건
  const containerOk = [];
  for (const b of bad) {
    const core = `!c.env.exists(e,${b})`;
    containerOk.push(`!has(c.env)||${core}`, `!has(c.env)||(${core})`, `!(has(c.env)&&c.env.exists(e,${b}))`, `!${safeList}.exists(e,${b})`);
  }
  for (const g of good) {
    const core = `c.env.all(e,${g})`;
    containerOk.push(`!has(c.env)||${core}`, `!has(c.env)||(${core})`, `${safeList}.all(e,${g})`);
  }
  // 컨테이너 하나가 걸리는 조건(부정 꼴 !allContainers.exists에 쓴다)
  const containerBad = bad.flatMap((b) => [`has(c.env)&&c.env.exists(e,${b})`, `${safeList}.exists(e,${b})`]);
  const forms = [...containerOk.map((q) => `variables.allContainers.all(c,${q})`), ...containerBad.map((q) => `!variables.allContainers.exists(c,${q})`)];
  return new Set(forms.flatMap((f) => [f, `(${f})`]));
})();

test('D-T54 ① (가) KV-05 ⑤ 스테이징·운영 파드 기준이 PEAKET_KAFKA_AUTH=plaintext를 거부하는 검사를 알려진 방향 맞는 꼴로 하나 두고, 그 정책은 Deny/Fail이다', () => {
  for (const env of ['staging', 'prod']) {
    const p = byName(load(env), POLICY_NAMES.pod);
    const found = kafkaAuthValidations(p.spec);
    assert.equal(found.length, 1, `${env}: PEAKET_KAFKA_AUTH를 보는 검사가 정확히 하나가 아니다(${found.length})`);
    const [v] = found;
    // 이름은 정확히 같은 글자, 값은 평문을 거부하는 방향(거부 목록 'plaintext' 또는 허용 목록 'msk-iam')이어야 한다.
    // 방향이 거꾸로인 식(평문을 통과시키는 식)은 같은 낱말을 써도 이 목록에 없어 실패한다(시험 리뷰 2차 TR-06)
    assert.ok(
      KAFKA_AUTH_FORMS.has(normalizeCel(v.expression)),
      `${env}: 평문 Kafka 검사 식이 방향이 맞는 알려진 꼴이 아니다(공백 정규화 뒤 비교): ${v.expression}\n받는 꼴 예: variables.allContainers.all(c, !has(c.env) || !c.env.exists(e, e.name == 'PEAKET_KAFKA_AUTH' && e.value == 'plaintext'))`,
    );
    // 거부 문구는 운영자가 고칠 값을 알게 한다
    assert.ok(String(v.message).includes('PEAKET_KAFKA_AUTH'), `${env}: 거부 문구에 PEAKET_KAFKA_AUTH가 없다: ${v.message}`);
    assert.ok(String(v.message).includes('ADR-0425'), `${env}: 거부 문구에 근거 ADR-0425가 없다: ${v.message}`);
    assert.deepEqual(p.spec.validationActions, ['Deny'], `${env}: 거부 모드`);
    assert.equal(p.spec.failurePolicy, 'Fail', `${env}: failurePolicy`);
    // 이 검사를 뺀 여덟에 이 검사와 순수 선착순 시험 값 검사(KV-05 ⑥)가 더해진다(다른 검사를 빼거나 합쳐 넣지 않았다)
    assert.equal(p.spec.validations.length, 10, `${env}: 파드 기준 검사 수`);
  }
});

test('D-T54 ① (나) KV-05 ⑤ 평문 Kafka 검사는 본 컨테이너만이 아니라 초기·임시 컨테이너까지 모두 본다(allContainers)', () => {
  // 근거: ADR-0425 '비는 곳'의 막는 길은 '모든 컨테이너(초기·임시 포함)의 env'를 적었고, docs/devops.md §4.3 '그 밖의 정책'은
  // peaket-pod-baseline이 초기·임시 컨테이너도 본다고 적었다. 초기 컨테이너(마이그레이션 등)도 같은 이미지·같은 env로 Kafka에 붙을 수 있다
  for (const env of ENVS) {
    const p = byName(load(env), POLICY_NAMES.pod);
    const [v] = kafkaAuthValidations(p.spec);
    assert.ok(v, `${env}: PEAKET_KAFKA_AUTH 검사가 없다`);
    // 식 앞머리 꼴은 묻지 않는다(괄호·부정이 붙어도 된다). 모든 컨테이너 목록을 쓰는지와 본 컨테이너 목록을 따로 보지 않는지만 본다(시험 리뷰 2차 TR-05)
    assert.ok(normalizeCel(v.expression).includes('variables.allContainers'), `${env}: 검사가 variables.allContainers를 보지 않는다: ${v.expression}`);
    assert.doesNotMatch(v.expression, /object\.spec\.containers/, `${env}: 본 컨테이너 목록만 따로 보면 초기 컨테이너가 빠진다`);
    const all = p.spec.variables?.find((x) => x.name === 'allContainers')?.expression ?? '';
    for (const part of ['object.spec.containers', 'object.spec.initContainers', 'object.spec.ephemeralContainers']) assert.ok(all.includes(part), `${env}: allContainers ${part}`);
  }
});

test('D-T54 ① (다) KV-05 ⑤ env가 없는 컨테이너·PEAKET_KAFKA_AUTH가 없는 컨테이너는 이 검사로 거부되지 않는다(정상 파드 회귀)', () => {
  // env 칸이 없는 컨테이너(초기 컨테이너에 흔하다)에서 c.env를 바로 읽으면 CEL 평가 오류가 나고, failurePolicy Fail이라 정상 파드까지 거부된다.
  // 그래서 has(c.env) 가름이 c.env를 처음 읽는 자리보다 앞에 있어야 한다(||·&&·삼항 꼴 모두 된다, 시험 리뷰 2차 TR-05).
  // 값이 msk-iam이거나 변수가 없는 파드가 통과하는지는 kind 시험 D-T54 ②가 실제로 본다
  for (const env of ENVS) {
    const [v] = kafkaAuthValidations(byName(load(env), POLICY_NAMES.pod).spec);
    assert.ok(v, `${env}: PEAKET_KAFKA_AUTH 검사가 없다`);
    const e = normalizeCel(v.expression);
    const guard = e.indexOf('has(c.env)');
    // has(c.env) 안의 c.env는 읽기가 아니라 가름이다. c.envFrom은 다른 칸이라 세지 않는다
    const firstRead = [...e.matchAll(/c\.env\b/g)].map((m) => m.index).find((i) => !e.slice(0, i).endsWith('has('));
    assert.ok(guard >= 0, `${env}: env 칸 없는 컨테이너를 가르는 has(c.env)가 없다: ${v.expression}`);
    assert.ok(firstRead === undefined || guard < firstRead, `${env}: c.env를 has(c.env) 가름보다 먼저 읽는다: ${v.expression}`);
    // 정책은 env에 직접 둔 값만 본다(PEAKET_ENV와 같은 규칙). envFrom을 보는 것처럼 읽히면 안 된다
    assert.doesNotMatch(v.expression, /envFrom/, env);
  }
});

test('D-T54 ① (라) KV-05 ⑤ 데모 정책에도 같은 검사가 있으나 감사(Audit)·Ignore라 파드를 막지 않는다', () => {
  // ADR-0425 결정 1: demo는 plaintext를 받는다. 클라우드 데모가 실수로 평문을 쓰면 기록으로 드러나게만 한다(D-5 'demo Audit')
  const p = byName(load('demo'), POLICY_NAMES.pod);
  const found = kafkaAuthValidations(p.spec);
  assert.equal(found.length, 1, `demo: PEAKET_KAFKA_AUTH를 보는 검사가 정확히 하나가 아니다(${found.length})`);
  assert.deepEqual(p.spec.validationActions, ['Audit'], 'demo: 감사 모드여야 파드를 막지 않는다');
  assert.equal(p.spec.failurePolicy, 'Ignore', 'demo: failurePolicy');
  // 데모 이미지 검사는 데모에 없으므로 스테이징·운영보다 하나 적다
  assert.equal(p.spec.validations.length, 9, 'demo: 파드 기준 검사 수');
  // 스테이징·운영과 같은 식이다(환경마다 다른 규칙으로 갈라지지 않는다)
  for (const env of ['staging', 'prod']) assert.equal(found[0].expression, kafkaAuthValidations(byName(load(env), POLICY_NAMES.pod).spec)[0]?.expression, `demo와 ${env}의 검사 식`);
});

// ----- KV-05 ⑥: 순수 선착순 시험 값(PEAKET_TEST_PLAIN_FIFO) 거부(ADR-0459 결정 8, docs/devops.md §4.3 '그 밖의 정책') -----
// 이름이 있기만 해도 값과 상관없이 거부한다(서비스의 시작 거절과 같은 규칙). 실제로 거부하는지는 kind 시험이 본다.

const PLAIN_FIFO = 'PEAKET_TEST_PLAIN_FIFO';
const plainFifoValidations = (spec) => (spec.validations ?? []).filter((v) => String(v.expression).includes(PLAIN_FIFO));

test('KV-05 ⑥ 모든 환경의 파드 기준이 모든 컨테이너에서 PEAKET_TEST_PLAIN_FIFO라는 이름을 값과 상관없이 막는 검사를 하나 둔다', () => {
  for (const env of ENVS) {
    const p = byName(load(env), POLICY_NAMES.pod);
    const found = plainFifoValidations(p.spec);
    assert.equal(found.length, 1, `${env}: ${PLAIN_FIFO}를 보는 검사가 정확히 하나가 아니다(${found.length})`);
    const [v] = found;
    // 계획 F-08-4-t1-2026-12-14 §3.6의 식. 값을 보지 않으므로 '0'·빈 글자·valueFrom도 걸린다. env 칸이 없는 컨테이너는 has(c.env)로 먼저 가른다
    assert.equal(normalizeCel(v.expression), `variables.allContainers.all(c,!has(c.env)||!c.env.exists(e,e.name=='${PLAIN_FIFO}'))`, `${env}: 검사 식`);
    assert.doesNotMatch(v.expression, /e\.value/, `${env}: 값을 보면 valueFrom과 '0'이 빠져나간다`);
    assert.ok(String(v.message).includes(PLAIN_FIFO), `${env}: 거부 문구에 ${PLAIN_FIFO}가 없다: ${v.message}`);
    assert.ok(String(v.message).includes('ADR-0459'), `${env}: 거부 문구에 근거 ADR-0459가 없다: ${v.message}`);
    // 스테이징·운영은 거부하고 데모는 기록만 한다
    assert.deepEqual(p.spec.validationActions, [env === 'demo' ? 'Audit' : 'Deny'], `${env}: 거부 모드`);
    assert.equal(p.spec.failurePolicy, env === 'demo' ? 'Ignore' : 'Fail', `${env}: failurePolicy`);
  }
});

test('KV-05 ⑥ 배포 값에 시험 값이 없다', () => {
  const texts = ['workloads', 'envs', 'jobs', 'data'].flatMap((dir) =>
    readdirSync(join(REPO, 'deploy', dir), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name)),
  );
  // 폴더를 잘못 짚어 아무것도 안 보고 통과하지 않게, 폴더마다 아는 파일이 들어 있는지 함께 본다
  for (const known of ['workloads/admission-ctrl/values.yaml', 'envs/local/v1-bundle.yaml', 'jobs/freeze-guard.yaml', 'data/peaket-data.yaml']) {
    assert.ok(texts.includes(join(REPO, 'deploy', ...known.split('/'))), `훑은 목록에 deploy/${known}이 없다`);
  }
  assert.deepEqual(texts.filter((f) => readFileSync(f, 'utf8').includes(PLAIN_FIFO)), [], '배포 값에 시험 값 이름이 있다(주석도 안 된다)');
});

// ===================== KV-06: 노드 배치 =====================

test('KV-06 노드 배치: 핫패스 다섯만 온디맨드를 요구하고 payment-svc는 뺀다, ops-svc는 관제 풀 toleration·peaket-control', () => {
  for (const env of ENVS) {
    const p = byName(load(env), POLICY_NAMES.placement);
    const e = expressions(p.spec);
    for (const name of HOT_PATH) assert.ok(e.includes(`'${name}'`), `${env}: ${name}`);
    assert.equal(e.includes("'payment-svc'"), false, `${env}: payment-svc는 일반 풀이다`);
    assert.ok(e.includes('karpenter.sh/capacity-type'), env);
    assert.ok(e.includes("== 'on-demand'"), env);
    assert.ok(e.includes("t.key == 'peaket.io/pool' && t.value == 'ops' && t.effect == 'NoSchedule'"), env);
    assert.ok(e.includes("priorityClassName == 'peaket-control'"), env);
    assert.ok(p.spec.variables.some((v) => v.name === 'appName' && v.expression.includes("'app.kubernetes.io/name' in object.metadata.labels")), env);
  }
});

test('KV-06 차트 렌더: queue-svc·purchase-svc·realtime-gw는 온디맨드 nodeSelector, payment-svc는 없고, ops-svc는 관제 풀·peaket-control을 파드에 낸다', () => {
  for (const name of ['queue-svc', 'purchase-svc', 'realtime-gw']) {
    const pod = deploymentOf(render(name), name).spec.template.spec;
    assert.deepEqual(pod.nodeSelector, { 'karpenter.sh/capacity-type': 'on-demand' }, name);
    assert.equal(pod.priorityClassName, undefined, name);
  }
  const payment = deploymentOf(render('payment-svc'), 'payment-svc').spec.template.spec;
  assert.equal(payment.nodeSelector, undefined, 'payment-svc는 일반 풀이라 온디맨드 강제에서 뺀다');
  assert.equal(payment.tolerations, undefined, 'payment-svc toleration');
  const ops = deploymentOf(render('ops-svc'), 'ops-svc').spec.template.spec;
  assert.deepEqual(ops.nodeSelector, { 'peaket.io/pool': 'ops' });
  assert.deepEqual(ops.tolerations, [{ key: 'peaket.io/pool', operator: 'Equal', value: 'ops', effect: 'NoSchedule' }]);
  assert.equal(ops.priorityClassName, 'peaket-control');
  // 빈 기본값이면 지금 렌더와 같다: 노드 배치 칸이 없다
  const identity = deploymentOf(render('identity-svc'), 'identity-svc').spec.template.spec;
  assert.equal(identity.nodeSelector, undefined);
  assert.equal(identity.tolerations, undefined);
  assert.equal(identity.priorityClassName, undefined);
});

// ===================== KV-07: Kyverno 설치 값 =====================

test('KV-07 Kyverno 설치 값: 복제 3·PDB 2·peaket-control·관제 풀·failurePolicy Fail·timeout 15·시스템 네임스페이스 제외·이미지 다이제스트', () => {
  const file = join(REPO, 'deploy', 'platform', 'kyverno', 'values.yaml');
  assert.ok(existsSync(file), 'deploy/platform/kyverno/values.yaml가 없다');
  const v = parse(readFileSync(file, 'utf8'));
  assert.equal(v.admissionController.replicas, 3);
  assert.equal(v.admissionController.podDisruptionBudget.enabled, true);
  assert.equal(v.admissionController.podDisruptionBudget.minAvailable, 2, 'minAvailable 3이면 복제 3에서 하나도 비우지 못한다(M15)');
  for (const part of ['admissionController', 'backgroundController', 'cleanupController', 'reportsController']) {
    assert.equal(v[part].priorityClassName, 'peaket-control', part);
    assert.deepEqual(v[part].nodeSelector, { 'peaket.io/pool': 'ops' }, part);
    assert.deepEqual(v[part].tolerations, [{ key: 'peaket.io/pool', operator: 'Equal', value: 'ops', effect: 'NoSchedule' }], part);
  }
  assert.equal(v.admissionController.topologySpreadConstraints?.[0]?.topologyKey, 'kubernetes.io/hostname');
  // 이미지: 판과 다이제스트를 함께 고정한다
  for (const [part, repo] of [
    ['admissionController', 'kyverno/kyverno'],
    ['admissionController', 'kyverno/kyvernopre'],
    ['backgroundController', 'kyverno/background-controller'],
    ['cleanupController', 'kyverno/cleanup-controller'],
    ['reportsController', 'kyverno/reports-controller'],
  ]) {
    const image = part === 'admissionController' && repo.endsWith('kyvernopre') ? v.admissionController.initContainer.image : v[part].container.image;
    assert.equal(image.repository, repo, `${part}/${repo}`);
    assert.match(image.tag, /^v1\.20\.0@sha256:[0-9a-f]{64}$/, `${part}/${repo}`);
  }
  // 웹훅 기본값(스테이징·운영)과 시스템 네임스페이스 제외
  assert.equal(v.policyDefaults.failurePolicy, 'Fail');
  assert.equal(v.policyDefaults.timeoutSeconds, WEBHOOK_TIMEOUT_SECONDS);
  const ns = v.config.webhooks.namespaceSelector.matchExpressions;
  assert.deepEqual(ns, [{ key: 'kubernetes.io/metadata.name', operator: 'NotIn', values: SYSTEM_NAMESPACES }]);
  // 생성 정책의 웹훅 값과 같은지(스테이징·운영)
  for (const env of ['staging', 'prod']) {
    for (const d of load(env)) {
      assert.equal(d.spec.failurePolicy, v.policyDefaults.failurePolicy, `${env}/${d.metadata.name} failurePolicy`);
      assert.equal(d.spec.webhookConfiguration.timeoutSeconds, v.policyDefaults.timeoutSeconds, `${env}/${d.metadata.name} timeoutSeconds`);
    }
  }
});

test('KV-07 ArgoCD Application은 공식 차트와 이 값 파일을 가리킨다', () => {
  const file = join(REPO, 'deploy', 'platform', 'kyverno', 'application.yaml');
  assert.ok(existsSync(file), 'application.yaml이 없다');
  const app = parse(readFileSync(file, 'utf8'));
  assert.equal(app.kind, 'Application');
  assert.equal(app.metadata.namespace, 'argocd');
  assert.equal(app.spec.destination.namespace, 'kyverno');
  assert.equal(app.spec.sources[0].chart, 'kyverno');
  assert.equal(app.spec.sources[0].repoURL, 'https://kyverno.github.io/kyverno/');
  assert.deepEqual(app.spec.sources[0].helm.valueFiles, ['$values/deploy/platform/kyverno/values.yaml']);
  assert.equal(app.spec.sources[1].ref, 'values');
  assert.equal(app.spec.syncPolicy?.automated?.prune, true);
});

// ===================== KV-08 RV-01: kind에서 Kyverno가 실제로 뜨는가 =====================

test('KV-08 RV-01 kind Kyverno는 peaket.io/pool=ops 라벨 없이 스케줄된다(운영 값은 관제 풀 그대로)', () => {
  const values = parse(readFileSync(join(REPO, 'deploy', 'platform', 'kyverno', 'values.yaml'), 'utf8'));
  const controllers = ['admissionController', 'backgroundController', 'cleanupController', 'reportsController'];
  // 운영 값은 관제 풀을 요구한다(이 시험은 kind 쪽만 본다)
  for (const part of controllers) assert.deepEqual(values[part].nodeSelector, { 'peaket.io/pool': 'ops' }, part);

  const cluster = readFileSync(join(REPO, 'tools', 'local', 'cluster.mjs'), 'utf8');
  // (가) kind 덧씌우기 값으로 네 컨트롤러의 nodeSelector·tolerations를 비우고 cluster.mjs가 그 파일을 함께 넘긴다
  const kindValuesFile = join(REPO, 'deploy', 'platform', 'kyverno', 'kind-values.yaml');
  let overlayClears = false;
  if (existsSync(kindValuesFile)) {
    const kindValues = parse(readFileSync(kindValuesFile, 'utf8')) ?? {};
    overlayClears = controllers.every((part) => {
      const selector = kindValues[part]?.nodeSelector;
      const tolerations = kindValues[part]?.tolerations;
      return (selector === undefined || Object.keys(selector).length === 0) && (tolerations === undefined || tolerations.length === 0);
    });
  }
  const overlayUsed = cluster.includes('kind-values');
  // (나) cluster.mjs가 kind 노드에 라벨을 단다(테인트는 없어 toleration은 무해하다)
  const labelsNode = /['"]label['"][\s\S]{0,300}peaket\.io\/pool=ops/.test(cluster);
  // (다) --set으로 컨트롤러의 nodeSelector를 비운다
  const clearsBySet = /--set[^\n]*nodeSelector/.test(cluster);
  assert.ok(
    (overlayClears && overlayUsed) || labelsNode || clearsBySet,
    'kind Kyverno 설치가 peaket.io/pool=ops 라벨을 요구해 네 컨트롤러가 Pending이 된다(RV-01). kind-values.yaml로 nodeSelector·tolerations를 비우고 cluster.mjs가 함께 넘기거나, cluster.mjs가 kind 노드에 라벨을 달거나, --set으로 비워야 한다',
  );
});

// ===================== KV-09 RV-04: 레지스트리 정책 CEL =====================

test('KV-09 D-T33 ①·② 레지스트리 CEL: 데모는 ghcr.io/peaket/와 imagePullSecrets 금지, 스테이징·운영은 ECR 계정 고정', () => {
  for (const env of ENVS) {
    const p = byName(load(env), POLICY_NAMES.registry);
    const e = expressions(p.spec);
    const images = p.spec.variables?.find((v) => v.name === 'images')?.expression ?? '';
    // 레지스트리 CEL은 앱·초기·임시 컨테이너를 모두 본다
    for (const list of ['object.spec.containers', 'object.spec.initContainers', 'object.spec.ephemeralContainers']) assert.ok(images.includes(list), `${env}: ${list}`);
    // 글롭(*)이 아니라 접두사 `startsWith`이고, 접두사 뒤의 `/` 경계를 지킨다(peaket-evil을 받지 않는다)
    assert.match(e, /image\.startsWith\(prefix\)/, env);
    assert.equal(e.includes('*'), false, `${env}: 글롭을 쓰면 안 된다`);
    if (env === 'demo') {
      assert.ok(e.includes("['ghcr.io/peaket/']"), env);
      assert.ok(p.spec.validations.some((v) => v.expression.includes('object.spec.imagePullSecrets') && v.expression.includes('size() > 0')), `${env}: imagePullSecrets 금지`);
    } else {
      assert.ok(e.includes(`['${ECR}']`), `${env}: ${ECR}`);
      assert.equal(e.includes('ghcr.io/peaket/'), false, `${env}: 운영은 GHCR을 허용하지 않는다`);
      assert.equal(e.includes('imagePullSecrets'), false, `${env}: 운영은 ECR 끌어오기 비밀을 쓸 수 있다`);
    }
    // `ghcr.io/peaket`(슬래시 없음) 같은 접두사가 남지 않는다
    assert.doesNotMatch(e, /ghcr\.io\/peaket[^/']/, env);
  }
});

// ===================== KV-04: 생성 파일이 원천과 같다 =====================

test('KV-04 생성 파일 셋은 원천(policy-values.yaml)을 다시 만든 것과 바이트가 같다', async () => {
  const { generateFromRoot } = await import('../../../tools/ci/kyverno-policies.mjs');
  const r = generateFromRoot(REPO);
  assert.deepEqual(r.problems, []);
  for (const env of ENVS) {
    const rel = `deploy/policies/kyverno/envs/${env}/policies.yaml`;
    assert.ok(r.files.has(rel), rel);
    assert.equal(readFileSync(join(REPO, rel), 'utf8'), r.files.get(rel), `${rel}: 손으로 고쳤거나 --write를 잊었다`);
  }
});
