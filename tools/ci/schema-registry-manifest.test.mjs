// Avro 스키마 등록 Job·ConfigMap 정본(BUILD_ORDER BAS-030, docs/api/avro/README.md §3, D-T39) 시험.
// 읽는 것: deploy/charts/peaket-service/templates/schema-registry-job.yaml 하나. 클러스터·Helm·Schema Registry를
// 부르지 않고 템플릿 글만 본다. 이 Job이 ArgoCD PreSync 훅으로 서야 스키마 ID가 서비스 파드보다 먼저 ConfigMap에
// 실리고, 생산자는 실행 중에 Schema Registry를 부르지 않고 그 ID로 Avro 바이트를 만든다(ADR-0357).
// 실행(저장소 뿌리): node --test tools/ci/schema-registry-manifest.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEMPLATE = join(REPO, 'deploy', 'charts', 'peaket-service', 'templates', 'schema-registry-job.yaml');

test('D-T39: 스키마 등록 Job은 ArgoCD PreSync 훅이고 주제별 ID를 ConfigMap schema-ids에 쓰며 등록 도구 이미지를 고정한다', () => {
  const text = readFileSync(TEMPLATE, 'utf8');
  // PreSync라 서비스 파드보다 먼저 돈다. 등록이 실패하면 동기화가 멈춰 깨진 스키마로 서비스가 뜨지 않는다
  assert.match(text, /argocd\.argoproj\.io\/hook:\s*PreSync/);
  // 주제별 스키마 ID를 담는 ConfigMap. 생산자 파드가 붙여 시작할 때 읽는 기본 이름이라 그대로 `schema-ids`여야 한다
  assert.match(text, /kind:\s*ConfigMap[\s\S]*name:\s*schema-ids/);
  assert.match(text, /kind:\s*Job/);
  // Job이 이 ConfigMap을 만들고 고칠 수 있게 권한을 configmaps로만 좁힌다
  assert.match(text, /resources:\s*\["configmaps"\]/);
  assert.match(text, /verbs:\s*\["get",\s*"create",\s*"update",\s*"patch"\]/);
  // 등록 도구 이미지·레지스트리 주소·등록 스크립트는 차트 값과 파일 이름으로 이어진다
  assert.match(text, /schemaRegistry\.image/);
  assert.match(text, /PEAKET_SCHEMA_REGISTRY_URL/);
  assert.match(text, /register-avro\.mjs/);
  // 등록 결과는 JSON으로 ConfigMap에 쓰인다(생산자가 읽는 파일 이름)
  assert.match(text, /schema-ids\.json/);
});
