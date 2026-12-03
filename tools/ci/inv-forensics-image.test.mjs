// F-04-19 잔여(2026-12-03): 조사 계산기 inv-forensics 이미지와 ops-svc 이미지에 구운 CLI 정적 시험(ADR-0403 결정 1).
// Docker를 부르지 않는다. 실제 빌드는 계획 docs/review/plans/F-04-19.md '잔여 2026-12-03'에 적은 docker build로 따로 본다.
// 실행(저장소 뿌리): node --test tools/ci/inv-forensics-image.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { DEMO_NODE_IMAGE, DEMO_TOOL_IMAGES, dockerfileProblems } from '../local/demo-images.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const DOCKERFILE = 'services/inv-forensics/Dockerfile';
/** 실행 단계(마지막 FROM 뒤) */
const runStage = (text) => text.slice(text.lastIndexOf('\nFROM '));

test('F-04-19 이미지 ① inv-forensics Dockerfile은 고정 Node·잠금 파일 설치·비루트·원본 없음·dist/main.js 진입점이다', () => {
  assert.ok(existsSync(join(REPO, DOCKERFILE)), `${DOCKERFILE}이 없다`);
  const text = read(DOCKERFILE);
  assert.deepEqual(dockerfileProblems(DOCKERFILE, { user: 'node' }), [], '다이제스트·latest·비루트 정적 점검');
  const froms = [...text.matchAll(/^FROM\s+(\S+)/gim)].map((m) => m[1]);
  assert.ok(froms.length >= 2, '빌드 단계와 실행 단계가 나뉜다');
  for (const ref of froms) assert.equal(ref, DEMO_NODE_IMAGE, `기본 이미지가 다른 서비스와 같은 고정 Node가 아니다: ${ref}`);
  assert.match(text, /pnpm install --frozen-lockfile --filter @peaket\/inv-forensics\.\.\./, '잠금 파일대로 그 패키지와 의존만 설치');
  assert.match(text, /pnpm --filter @peaket\/inv-forensics deploy --prod --legacy \/out/, '운영 의존만 담은 배포 폴더');
  assert.match(text, /verify-native-binding\.mjs \/out --expect/, '네이티브 바인딩 대조(devops §4.4)');
  assert.match(text, /rm -rf src test test-int/, '원본·시험 파일을 실행 이미지에서 뺀다');
  const run = runStage(text);
  assert.match(run, /^USER\s+node$/m, '실행 사용자 node');
  assert.match(run, /COPY --from=build --chown=node:node \/out \/app/);
  assert.match(run, /^CMD\s+\["node",\s*"dist\/main\.js"\]$/m, 'CLI 기본 명령');
  // CI 이미지 스모크(image-build.mjs smokeRunArgs)는 `node /smoke.mjs <아키텍처>`를 명령으로 넘긴다. ENTRYPOINT가 있으면 그 명령이 CLI 인자가 된다
  assert.doesNotMatch(text, /^ENTRYPOINT/m, 'ENTRYPOINT를 두지 않는다');
  assert.doesNotMatch(run, /^EXPOSE/m, 'CLI라 듣는 포트가 없다');
  assert.doesNotMatch(text, /^(ARG|ENV)\s+\S*(SECRET|TOKEN|PASSWORD|KEY)/im, '비밀을 빌드 인자·환경 값으로 굽지 않는다');
});

test('F-04-19 이미지 ② ops-svc 이미지가 inv-forensics를 함께 빌드해 /opt/inv-forensics에 굽고 CLI 경로 환경 값은 굽지 않는다', () => {
  const text = read('services/ops-svc/Dockerfile');
  assert.match(text, /COPY services\/inv-forensics\/package\.json services\/inv-forensics\//, 'inv-forensics 의존 설치');
  assert.match(text, /--filter @peaket\/inv-forensics\.\.\./, '잠금 파일 설치에 inv-forensics 포함');
  assert.match(text, /pnpm --filter @peaket\/inv-forensics build/);
  assert.match(text, /pnpm --filter @peaket\/inv-forensics deploy --prod --legacy \/out-inv-forensics/);
  const run = runStage(text);
  assert.match(run, /COPY --from=build --chown=node:node \/out-inv-forensics \/opt\/inv-forensics/, '실행 이미지의 /opt/inv-forensics');
  assert.match(run, /^USER\s+node$/m);
  // 스케줄러를 켜는 값은 배포 값(T4)이 넣는다. 이미지에 구우면 ClickHouse 자격 없이 스케줄러가 저절로 켜진다(ADR-0403 결정 1)
  assert.doesNotMatch(text, /PEAKET_INV_FORENSICS_CLI/, '이미지에 CLI 경로 환경 값을 굽지 않는다');
  assert.match(read('deploy/jobs/README.md'), /\/opt\/inv-forensics\/dist\/main\.js/, 'README가 운영 CLI 경로를 적는다');
});

test('F-04-19 이미지 ③ 빌드 맥락·CI 이미지 행렬·변경 범위가 inv-forensics를 안다', () => {
  const ignore = new Set(read('.dockerignore').split(/\r?\n/).map((s) => s.trim()));
  assert.ok(ignore.has('!services/inv-forensics'), '.dockerignore가 services/inv-forensics를 다시 연다');
  const ci = parseYaml(read('.github/workflows/ci.yml'));
  const include = ci.jobs.image.strategy.matrix.include;
  assert.ok(include.some((e) => e.dockerfile === DOCKERFILE && e.image === 'inv-forensics'), 'ci.yml 이미지 행렬');
  assert.match(read('tools/ci/changes.mjs'), /inv-forensics/, 'changes.mjs 이미지 범위');
});

test('F-04-19 이미지 ④ 데모 도구 이미지 목록과 cluster.mjs demo 빌드가 inv-forensics를 담는다', () => {
  const tool = DEMO_TOOL_IMAGES.find((i) => i.workload === 'inv-forensics');
  assert.ok(tool, 'demo-images의 도구 이미지 목록');
  assert.equal(tool.image, 'peaket/inv-forensics:demo');
  assert.equal(tool.dockerfile, DOCKERFILE);
  assert.equal(tool.user, 'node');
  const cluster = read('tools/local/cluster.mjs');
  assert.match(cluster, /DEMO_TOOL_IMAGES/, 'cluster.mjs demo가 도구 이미지를 빌드·적재한다');
});
