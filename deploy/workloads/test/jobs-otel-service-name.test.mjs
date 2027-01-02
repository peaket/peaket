// FIX-OTEL-CRON 텔레메트리를 켜는 정적 CronJob의 OTEL_SERVICE_NAME 시험(동결 로컬).
// 정본: docs/lanes/handoff-2026-12-09.md §3 lane-sec ②,
// packages/platform/src/telemetry-register.ts 7~8행(서비스 이름 없이는 OTel SDK를 켜지 않는다),
// deploy/charts/peaket-service/templates/_helpers.tpl 130~131행(Deployment가 차트에서 받는 이름),
// 이름은 그 잡이 쓰는 이미지의 이름과 같다. 어느 서비스의 이미지인지는 아래 목록이 잡마다 정한다(적지 않으면 ops-svc).
// deploy/jobs/*.yaml을 YAML로 해석해 command 배열에 @peaket/platform/telemetry/register가 든
// CronJob 컨테이너를 찾고, 각 컨테이너의 OTEL_SERVICE_NAME 존재·값·중복을 본다.
// Helm·Docker 없이 저장소 뿌리에서 돈다:
//   node --test deploy/workloads/test/jobs-otel-service-name.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const JOBS_DIR = resolve(HERE, '..', '..', 'jobs');
const TELEMETRY_PRELOAD = '@peaket/platform/telemetry/register';
const ENV_NAME = 'OTEL_SERVICE_NAME';
const DEFAULT_SERVICE = 'ops-svc';

// 계획 §1·§3.1의 대상 목록. 새 텔레메트리 잡이 생기거나 잡이 사라지면 ①이 먼저 실패해
// 시험 범위가 바뀌었음을 알린다(0개를 찾고 조용히 통과하는 거짓 통과 방지).
const EXPECTED = [
  // 표를 쓰는 쪽은 trust-svc라 그 이미지로 돈다(ADR-0726 결정 5)
  { file: 'asn-table-build.yaml', cronJob: 'asn-table-build', container: 'build', service: 'trust-svc' },
  { file: 'bot-review-assign.yaml', cronJob: 'bot-review-assign', container: 'assign' },
  { file: 'access-review.yaml', cronJob: 'access-review-sweep', container: 'access-review-sweep' },
  { file: 'access-log-purge.yaml', cronJob: 'access-log-purge', container: 'access-log-purge' },
  { file: 'inv-partition-purge.yaml', cronJob: 'inv-partition-purge', container: 'inv-partition-purge' },
  { file: 'erasure-reapply.yaml', cronJob: 'erasure-reapply', container: 'erasure-reapply' },
  { file: 'alert-hygiene-report.yaml', cronJob: 'alert-hygiene-report', container: 'alert-hygiene-report' },
  { file: 'security-log-scan.yaml', cronJob: 'waf-log-scan', container: 'waf-log-scan' },
  { file: 'security-log-scan.yaml', cronJob: 'cloudtrail-audit-scan', container: 'cloudtrail-audit-scan' },
  { file: 'fraud-summary-export.yaml', cronJob: 'fraud-summary-export', container: 'export' },
  { file: 'ops-record-export.yaml', cronJob: 'ops-record-export', container: 'export' },
  { file: 'ci-signal-scan.yaml', cronJob: 'ci-signal-scan', container: 'ci-signal-scan' },
  { file: 'audit-anchor.yaml', cronJob: 'audit-anchor', container: 'audit-anchor' },
  { file: 'verify-audit-chain.yaml', cronJob: 'verify-audit-chain', container: 'verify-audit-chain' },
  { file: 'waf-block-expirer.yaml', cronJob: 'waf-block-expirer', container: 'waf-block-expirer' },
];

let cached;

function scan() {
  cached ??= scanTelemetryContainers();
  return cached;
}

// command에 텔레메트리 선행 모듈이 든 CronJob 컨테이너만 모은다. 문자열 정규식으로 env를 찾지 않고
// YAML을 해석해 구조로 판단한다(주석·다른 문서의 글자에 걸린 거짓 통과 방지).
function scanTelemetryContainers() {
  const files = readdirSync(JOBS_DIR)
    .filter((name) => name.endsWith('.yaml'))
    .sort();
  assert.ok(files.length > 0, `${JOBS_DIR}에서 YAML 파일을 찾지 못했다`);

  const found = [];
  for (const file of files) {
    const docs = parseAllDocuments(readFileSync(resolve(JOBS_DIR, file), 'utf8'));
    for (const doc of docs) {
      const yamlErrors = doc.errors.map((error) => error.message);
      assert.equal(yamlErrors.length, 0, `${file} YAML 해석 오류: ${yamlErrors.join(' / ')}`);

      const manifest = doc.toJS();
      if (!manifest || manifest.kind !== 'CronJob') continue;

      const containers = manifest.spec?.jobTemplate?.spec?.template?.spec?.containers ?? [];
      for (const container of containers) {
        if (!Array.isArray(container.command) || !container.command.includes(TELEMETRY_PRELOAD)) continue;
        found.push({
          file,
          cronJob: manifest.metadata.name,
          container,
          where: `${file} / ${manifest.metadata.name} / ${container.name}`,
        });
      }
    }
  }
  return found.sort((a, b) => a.where.localeCompare(b.where));
}

// ②③④가 0개를 돌고 통과하는 거짓 통과를 막는다. 범위가 바뀌면 ①과 함께 빨간불이 된다.
function requireScope() {
  const found = scan();
  assert.equal(
    found.length,
    EXPECTED.length,
    `텔레메트리 CronJob 컨테이너가 ${found.length}개다(기대 ${EXPECTED.length}개). 스캔 경로·YAML 해석을 먼저 확인한다`,
  );
  return found;
}

function entriesNamed(container, name) {
  return (container.env ?? []).filter((entry) => entry?.name === name);
}

// 이미지 이름은 태그(:0.1.0)와 다이제스트(@sha256:…) 어느 쪽이어도 저장소의 마지막 마디를 읽는다.
function imageRepository(image) {
  return String(image ?? '')
    .split('@')[0]
    .split('/')
    .pop()
    .split(':')[0];
}

test('FIX-OTEL-CRON ① 텔레메트리를 켜는 CronJob 컨테이너는 열네 파일 열다섯 개다', () => {
  const found = scan();
  const expected = EXPECTED.map((item) => `${item.file} / ${item.cronJob} / ${item.container}`).sort();
  assert.deepEqual(
    found.map((item) => item.where),
    expected,
    'deploy/jobs의 텔레메트리 CronJob 컨테이너 목록이 계획의 대상과 다르다',
  );
  assert.equal(
    new Set(found.map((item) => item.file)).size,
    14,
    `텔레메트리 컨테이너가 있는 파일이 열넷이 아니다: ${[...new Set(found.map((item) => item.file))].join(', ')}`,
  );
  assert.equal(
    new Set(found.map((item) => item.cronJob)).size,
    15,
    `텔레메트리 CronJob이 열다섯이 아니다: ${[...new Set(found.map((item) => item.cronJob))].join(', ')}`,
  );
});

test('FIX-OTEL-CRON ② 열다섯 컨테이너 모두 OTEL_SERVICE_NAME을 갖는다', () => {
  const found = requireScope();
  const missing = found
    .filter((item) => entriesNamed(item.container, ENV_NAME).length === 0)
    .map((item) => item.where);
  assert.deepEqual(missing, [], `OTEL_SERVICE_NAME이 없는 컨테이너 ${missing.length}개:\n${missing.join('\n')}`);
});

test('FIX-OTEL-CRON ③ OTEL_SERVICE_NAME 값은 그 잡의 서비스 이름이고 이미지 이름과 같다', () => {
  const found = requireScope();
  const problems = [];
  const serviceOf = new Map(EXPECTED.map((e) => [`${e.file} / ${e.cronJob} / ${e.container}`, e.service ?? DEFAULT_SERVICE]));
  for (const { container, where } of found) {
    const service = serviceOf.get(where);
    const [entry] = entriesNamed(container, ENV_NAME);
    if (!entry) {
      problems.push(`${where}: OTEL_SERVICE_NAME 항목이 없어 값이 undefined다`);
    } else {
      if (entry.valueFrom !== undefined) problems.push(`${where}: valueFrom을 쓴다(value 값이 없다)`);
      if (entry.value !== service) {
        problems.push(`${where}: value가 ${JSON.stringify(entry.value)}다(기대 ${service})`);
      }
    }
    const repository = imageRepository(container.image);
    if (repository !== service) {
      problems.push(`${where}: 이미지 저장소 이름이 ${JSON.stringify(repository)}다(기대 ${service})`);
    }
  }
  assert.deepEqual(problems, [], `OTEL_SERVICE_NAME 값이 규칙과 다른 컨테이너 ${problems.length}건:\n${problems.join('\n')}`);
});

test('FIX-OTEL-CRON ④ OTEL_SERVICE_NAME은 컨테이너마다 하나이고 valueFrom이 아니다', () => {
  const found = requireScope();
  const problems = [];
  for (const { container, where } of found) {
    const entries = entriesNamed(container, ENV_NAME);
    if (entries.length > 1) problems.push(`${where}: OTEL_SERVICE_NAME이 ${entries.length}개다`);
    for (const entry of entries) {
      if (entry.valueFrom !== undefined) problems.push(`${where}: valueFrom을 쓴다`);
      if (typeof entry.value !== 'string' || entry.value === '') {
        problems.push(`${where}: value가 비어 있지 않은 문자열이 아니다`);
      }
    }
  }
  assert.deepEqual(
    problems,
    [],
    `OTEL_SERVICE_NAME 항목이 중복이거나 valueFrom인 컨테이너 ${problems.length}건:\n${problems.join('\n')}`,
  );
});
