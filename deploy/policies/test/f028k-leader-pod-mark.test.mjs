// F-02-8-kyverno 정적 시험(F028K ①): 리더 파드 표시 정책(peaket-leader-pod-mark)과 이미지 정책의 UPDATE 범위.
// - 리더 표시: plan §4.1. `queue`의 admission-ctrl 서비스 계정이 보내는 파드 UPDATE만 보고, `admission-ctrl-` 이름·앱 라벨 파드의
//   `role`(`leader`/없음)·`controller.kubernetes.io/pod-deletion-cost`(`"1000"`/없음)만 허용하며 나머지 변경은 거부한다.
// - 이미지 UPDATE 범위: plan §4.2. CREATE이거나 본·초기·임시 컨테이너 이미지가 oldObject와 다를 때만 검증한다(D-T11 유지).
// 생성 파일(deploy/policies/kyverno/envs/<환경>/policies.yaml)만 읽는다. 원천에서 기대값을 만들지 않는다.
// 실행(저장소 루트): node --test "deploy/policies/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';
import { POLICY_NAMES } from '../../../tools/ci/kyverno-policies.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const POLICIES = resolve(HERE, '..', 'kyverno');
const ENVS = ['demo', 'staging', 'prod'];
const LEADER = 'peaket-leader-pod-mark';
const LEADER_SA = 'system:serviceaccount:queue:admission-ctrl';
const POD_LABEL_KEY = 'app.kubernetes.io/name';
const POD_LABEL_VALUE = 'admission-ctrl';
const POD_PREFIX = 'admission-ctrl-';
const ROLE_LABEL = 'role';
const ROLE_VALUE = 'leader';
const DELETE_COST = 'controller.kubernetes.io/pod-deletion-cost';
const DELETE_COST_VALUE = '1000';
const TIMEOUT_SECONDS = 15;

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
/** 공백을 지운 CEL(같은 식을 줄바꿈·띄어쓰기만 다르게 써도 같은 글이 되게) */
const normalized = (expression) => String(expression).replace(/\s+/g, '');
const expressions = (spec) => (spec.validations ?? []).map((v) => v.expression).join('\n');
/** 정책의 모든 CEL 글(변수 포함). 식이 변수로 목록을 빼 두어도 본다 */
const allCel = (spec) => [...(spec.variables ?? []).map((v) => v.expression), ...(spec.matchConditions ?? []).map((c) => c.expression), ...(spec.validations ?? []).map((v) => v.expression)].join('\n');
/** 문자열이 홑따옴표·겹따옴표 어느 쪽으로 적혔든 찾는다 */
const quoted = (text, value) => text.includes(`'${value}'`) || text.includes(`"${value}"`);

test('F028K ① 환경마다 정책 다섯: peaket-leader-pod-mark가 ValidatingPolicy로 있고 데모 Audit/Ignore, 스테이징·운영 Deny/Fail, timeout 15다', () => {
  assert.equal(POLICY_NAMES.leaderMark, LEADER, '생성기의 POLICY_NAMES.leaderMark가 peaket-leader-pod-mark가 아니다(plan §4.1)');
  for (const env of ENVS) {
    const docs = load(env);
    assert.equal(docs.length, 5, `${env}: 정책이 다섯이 아니다(${docs.length})`);
    assert.deepEqual(
      docs.map((d) => d.metadata.name).sort(),
      [POLICY_NAMES.image, POLICY_NAMES.registry, POLICY_NAMES.pod, POLICY_NAMES.placement, LEADER].sort(),
      `${env}: 정책 이름 목록`,
    );
    const p = byName(docs, LEADER);
    assert.equal(p.apiVersion, 'policies.kyverno.io/v1', `${env}/${LEADER} apiVersion`);
    assert.equal(p.kind, 'ValidatingPolicy', `${env}/${LEADER} kind`);
    assert.deepEqual(p.spec.validationActions, [env === 'demo' ? 'Audit' : 'Deny'], `${env}/${LEADER} validationActions`);
    assert.equal(p.spec.failurePolicy, env === 'demo' ? 'Ignore' : 'Fail', `${env}/${LEADER} failurePolicy`);
    assert.equal(p.spec.webhookConfiguration?.timeoutSeconds, TIMEOUT_SECONDS, `${env}/${LEADER} timeoutSeconds`);
    assert.equal(p.metadata.labels['peaket.io/generated-by'], 'kyverno-policies', `${env}/${LEADER} 생성 라벨`);
    assert.equal(p.metadata.labels['peaket.io/environment'], env, `${env}/${LEADER} 환경 라벨`);
    // 파드 UPDATE만 본다(만들기·지우기는 이 정책의 몫이 아니다)
    assert.deepEqual(
      p.spec.matchConstraints?.resourceRules,
      [{ apiGroups: [''], apiVersions: ['v1'], operations: ['UPDATE'], resources: ['pods'] }],
      `${env}/${LEADER} resourceRules는 pods UPDATE 하나여야 한다`,
    );
    // 생성 파일 머리말과 내용이 다섯째 정책을 말한다
    const text = readFileSync(policyFile(env), 'utf8');
    assert.match(text, /^# 정책 다섯:/m, `${env}: 생성 파일 머리말이 '정책 다섯'이 아니다`);
    assert.ok(text.includes(LEADER), `${env}: 생성 파일에 ${LEADER}가 없다`);
  }
});

test('F028K ① matchConditions는 queue의 admission-ctrl 서비스 계정 요청만 본다', () => {
  for (const env of ENVS) {
    const p = byName(load(env), LEADER);
    const conditions = p.spec.matchConditions ?? [];
    assert.ok(Array.isArray(conditions) && conditions.length === 2, `${env}: matchConditions가 SA·네임스페이스 둘이 아니다(${conditions.length})`);
    // matchConditions는 spec 바로 아래다(CRD 스키마, V-01)
    assert.equal(p.spec.matchConstraints?.matchConditions, undefined, `${env}: matchConditions가 matchConstraints 안에 있다`);
    const text = conditions.map((c) => c.expression).join('\n');
    assert.ok(text.includes(`request.userInfo.username == '${LEADER_SA}'`), `${env}: 대상 서비스 계정(${LEADER_SA}) 조건이 없다: ${text}`);
    assert.ok(text.includes(`object.metadata.namespace == 'queue'`), `${env}: queue 네임스페이스 조건이 없다: ${text}`);
    // 넓은 접두사(다른 SA·그룹 포함)를 쓰지 않는다
    assert.doesNotMatch(text, /startsWith\('system:serviceaccount:queue:/, `${env}: SA 접두사로 넓혔다`);
    assert.doesNotMatch(text, /request\.userInfo\.groups/, `${env}: 그룹 조건으로 넓혔다`);
  }
});

test('F028K ① 판정식: 이름 접두사·앱 라벨 대상, role·pod-deletion-cost만 바뀌고 spec·ownerReferences·finalizers·deletionTimestamp는 그대로여야 한다', () => {
  for (const env of ENVS) {
    const p = byName(load(env), LEADER);
    const validations = p.spec.validations ?? [];
    assert.ok(validations.length >= 3, `${env}: 판정식이 셋보다 적다(${validations.length})`);
    for (const v of validations) assert.ok(String(v.message ?? '').length > 0, `${env}: 판정식에 거부 문구가 없다: ${v.expression}`);
    const text = expressions(p.spec);
    const n = normalized(text);
    // 대상: admission-ctrl- 이름 + app.kubernetes.io/name=admission-ctrl
    assert.ok(n.includes(`object.metadata.name.startsWith('${POD_PREFIX}')`), `${env}: 이름 접두사(${POD_PREFIX}) 조건이 없다: ${text}`);
    assert.ok(quoted(text, POD_LABEL_KEY) && quoted(text, POD_LABEL_VALUE), `${env}: 앱 라벨(${POD_LABEL_KEY}=${POD_LABEL_VALUE}) 조건이 없다: ${text}`);
    // 라벨: 바뀐 키는 role 하나, 값은 leader 또는 없음. 양쪽 지도를 견준다
    assert.ok(n.includes('object.metadata.labels') && n.includes('oldObject.metadata.labels'), `${env}: 라벨은 object·oldObject 지도를 함께 봐야 한다: ${text}`);
    assert.ok(quoted(text, ROLE_LABEL) && quoted(text, ROLE_VALUE), `${env}: role=leader 조건이 없다: ${text}`);
    // 주석: 바뀐 키는 pod-deletion-cost 하나, 값은 "1000" 또는 없음
    assert.ok(n.includes('object.metadata.annotations') && n.includes('oldObject.metadata.annotations'), `${env}: 주석은 object·oldObject 지도를 함께 봐야 한다: ${text}`);
    assert.ok(text.includes(DELETE_COST) && quoted(text, DELETE_COST_VALUE), `${env}: ${DELETE_COST}="1000" 조건이 없다: ${text}`);
    // 그 밖의 필드 불변: spec·ownerReferences·finalizers·deletionTimestamp
    assert.ok(n.includes('oldObject.spec') && n.includes('object.spec'), `${env}: spec 불변 조건이 없다: ${text}`);
    for (const field of ['ownerReferences', 'finalizers', 'deletionTimestamp']) assert.ok(text.includes(field), `${env}: ${field} 불변 조건이 없다: ${text}`);
    // 없음(키 삭제)을 허용하는 가름이 있어야 한다: role/pod-deletion-cost가 없어진 패치가 거부되면 안 된다
    assert.match(n, /in\s*object\.metadata\.labels|has\(object\.metadata\.labels|orValue/, `${env}: 없는 라벨을 가르는 조건이 없다: ${text}`);
  }
});

test('F028K ① 이미지 정책 UPDATE 범위: CREATE이거나 본·초기·임시 이미지가 oldObject와 다를 때만 검증한다(D-T11 유지)', () => {
  for (const env of ENVS) {
    const p = byName(load(env), POLICY_NAMES.image);
    const conditions = p.spec.matchConditions ?? [];
    assert.equal(conditions.length, 2, `${env}: 이미지 정책 matchConditions가 둘(네임스페이스·UPDATE 범위)이 아니다(${conditions.length})`);
    assert.ok(
      conditions.some((c) => String(c.expression).includes('object.metadata.namespace in')),
      `${env}: 네임스페이스 조건이 사라졌다`,
    );
    const scoped = conditions.filter((c) => String(c.expression).includes('oldObject'));
    assert.equal(scoped.length, 1, `${env}: oldObject를 보는 UPDATE 범위 조건이 정확히 하나가 아니다(${scoped.length})`);
    const n = normalized(scoped[0].expression);
    // CREATE는 언제나 검증한다(만들기 때 이미지 검증을 건너뛰지 않는다). oldObject가 없는 CREATE이거나, 이미지가 바뀐 UPDATE만 평가한다
    assert.match(n, /request\.operation=='CREATE'\|/, `${env}: UPDATE 범위 조건이 CREATE를 먼저 통과시키지 않는다: ${scoped[0].expression}`);
    assert.ok(n.includes('oldObject!=null') || n.includes('has(oldObject)'), `${env}: CREATE(또는 oldObject 없음) 가름이 없다: ${scoped[0].expression}`);
    assert.ok(n.includes('!='), `${env}: 이미지 목록 차이 비교가 없다: ${scoped[0].expression}`);
    // 본·초기·임시 컨테이너의 이미지 목록을 object·oldObject 양쪽에서 본다(없는 목록은 빈 배열)
    const text = `${scoped[0].expression}\n${(p.spec.variables ?? []).map((v) => v.expression).join('\n')}`;
    const all = normalized(text);
    for (const side of ['object', 'oldObject']) {
      for (const list of ['containers', 'initContainers', 'ephemeralContainers']) {
        assert.ok(all.includes(`${side}.spec.${list}.map(c,c.image)`), `${env}: ${side}.spec.${list} 이미지 목록이 없다: ${text}`);
      }
      for (const list of ['initContainers', 'ephemeralContainers']) {
        assert.ok(all.includes(`has(${side}.spec.${list})`), `${env}: ${side}.spec.${list} 없는 목록 가름(빈 배열)이 없다: ${text}`);
      }
    }
    // 검증 자체는 그대로다: CREATE·이미지 변경 UPDATE는 서명·출처·다이제스트를 본다(D-T11)
    assert.equal(p.spec.validationConfigurations?.required, true, `${env}: required`);
    assert.equal(p.spec.validationConfigurations?.verifyDigest, true, `${env}: verifyDigest`);
    const e = expressions(p.spec);
    for (const list of ['images.containers', 'images.initContainers', 'images.ephemeralContainers']) {
      assert.match(e, new RegExp(`${list.replaceAll('.', '\\.')}\\.map\\(image, verifyImageSignatures`), `${env}: ${list} 서명 검증`);
    }
    assert.match(e, /verifyAttestationSignatures\(image, attestations\.peaketSlsa/);
    // 범위는 matchConditions로 좁히고 matchConstraints는 CREATE·UPDATE 그대로 둔다
    assert.deepEqual(p.spec.matchConstraints?.resourceRules?.[0]?.operations, ['CREATE', 'UPDATE'], `${env}: matchConstraints operations`);
  }
});
