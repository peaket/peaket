// release-scope.mjs(ADR-0386, REL-010)를 바깥에서 돌려 보는 시험. 실행: node --test "tools/ci/*.test.mjs"
// 임시 폴더에 기능 118개의 BUILD_ORDER 기능 표·분류 표·manifest를 만들고 한 곳씩 어긋나게 해 --check가 막는지 본다.
// --release(릴리스 가지·플래그·마이그레이션 주석)는 임시 폴더에서, --base는 임시 git 저장소에서 본다.
// 정본: docs/release/v1-scope.md·json, docs/BUILD_ORDER.md, ADR-0386·0410·0418. 실제 저장소의 표와 118·78 수도 대조한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commit, repo, tempDir } from './git-fixture.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'release-scope.mjs');
const repoRoot = join(here, '..', '..');

// 시험 무대는 기능 118개를 만든다. 도구가 기능 표의 118개(release-scope.mjs FEATURE_COUNT)를 요구하므로 작은 무대로는 검사기를 시험할 수 없다.
// 앞 32개 release, 다음 6개 gate, 나머지 80개 frozen-local이다.
// 118은 2026-12-04 다시 나눔(ADR-0418 결정 8)이 더한 행 넷(계획 docs/review/plans/RECLASS-ROWS.md §1.1),
// 2026-12-05 소유자 결정으로 더한 F-03-8(계획 docs/review/plans/F-03-8-extract.md §2)·F-03-9(계획 docs/review/plans/F-03-9.md §2),
// 2026-12-08 소유자 결정으로 더한 F-02-8·F-04-22(계획 docs/review/plans/RECLASS-ROWS2-2026-12-08.md §2)를 넣은 기능 표의 행 수다.
const IDS = Array.from({ length: 118 }, (_, i) => `F-01-${i + 1}`);
const RELEASE = IDS.slice(0, 32);
const GATE = IDS.slice(32, 38);
const FROZEN = IDS.slice(38);
const STATUS = new Map([
  ...RELEASE.map((id) => [id, '완료']),
  ...GATE.map((id) => [id, '진행']),
  ...FROZEN.map((id) => [id, '동결']),
]);
const CLASS = new Map([
  ...RELEASE.map((id) => [id, 'release']),
  ...GATE.map((id) => [id, 'gate']),
  ...FROZEN.map((id) => [id, 'frozen-local']),
]);

function buildOrderRows() {
  return IDS.map((id) => `| ${id} | 시험 | B | T-1 | 1.00 | - | 한다 | - | ${STATUS.get(id)} | - |`);
}

function tableRows() {
  return IDS.map((id) => `| ${id} | 시험 | 기능 ${id} | ${STATUS.get(id)} | ${CLASS.get(id)} | ${id} 근거 | - | 없음 | - | 없음 |`);
}

function manifest() {
  return {
    version: 'v1',
    features: Object.fromEntries(IDS.map((id) => [id, { class: CLASS.get(id), reason: `${id} 근거` }])),
    gates: [...GATE],
    frozen: [...FROZEN],
  };
}

function writeFixture(mutate = () => {}, dir = tempDir('release-scope-')) {
  const data = {
    build: buildOrderRows(),
    table: tableRows(),
    manifest: manifest(),
  };
  mutate(data, dir);
  mkdirSync(join(dir, 'docs/release'), { recursive: true });
  writeFileSync(join(dir, 'docs/BUILD_ORDER.md'), ['# 빌드 순서', '', '| 묶음 | 영역 | 등급 | 단계 | WBS 일 | 장부 범위 | 완료 정의 | 선행 | 상태 | 비고 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |', ...data.build, ''].join('\n'));
  writeFileSync(join(dir, 'docs/release/v1-scope.md'), ['# v1 범위', '', '| ID | 영역 | 기능 | BUILD_ORDER 상태 | 분류 | 출시 근거·게이트 | 배포 단위 | 플래그 | 마이그레이션 | 남은 일 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |', ...data.table, ''].join('\n'));
  writeFileSync(join(dir, 'docs/release/v1-scope.json'), typeof data.manifest === 'string' ? data.manifest : JSON.stringify(data.manifest, null, 2));
  return dir;
}

function run(dir, ...args) {
  return spawnSync(process.execPath, [script, '--root', dir, ...args], { encoding: 'utf8' });
}

test('RECLASS-ROWS ① ⓐ 맞는 무대(기능 118개)는 --check를 통과한다', () => {
  const r = run(writeFixture(), '--check');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /기능 118개\(release 32, gate 6, frozen-local 80\), gates 6개, frozen 80개/);
});

test('RECLASS-ROWS ① ⓑ 기능 하나를 함께 뺀 무대(117개)는 개수 검사에 막힌다', () => {
  const last = 'F-01-118';
  assert.equal(IDS.at(-1), last);
  const dir = writeFixture((d) => {
    d.build = d.build.filter((row) => !row.startsWith(`| ${last} |`));
    d.table = d.table.filter((row) => !row.startsWith(`| ${last} |`));
    delete d.manifest.features[last];
    d.manifest.frozen = d.manifest.frozen.filter((id) => id !== last);
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/BUILD_ORDER\.md: 기능이 117개다\(118개여야 한다\)/);
  assert.match(r.stderr, /docs\/release\/v1-scope\.md: 분류 표 줄이 117개다\(118개여야 한다\)/);
  // 세 파일에서 함께 뺐으므로 남는 오류는 개수 두 건뿐이다(다른 검사가 대신 막은 것이 아니다).
  assert.match(r.stderr, /v1 릴리스 범위 검사 실패: 2건/);
});

test('manifest에 없는 기능은 실패한다', () => {
  const dir = writeFixture((d) => {
    delete d.manifest.features['F-01-5'];
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /F-01-5가 빠졌다/);
});

test('manifest에만 있는 기능은 실패한다', () => {
  const dir = writeFixture((d) => {
    d.manifest.features['F-09-99'] = { class: 'release', reason: '없는 기능' };
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /F-09-99/);
});

test('manifest의 중복 키는 실패한다', () => {
  const dir = writeFixture((d) => {
    d.manifest = JSON.stringify(d.manifest, null, 2).replace('"F-01-1": {', '"F-01-1": {},\n    "F-01-1": {');
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /F-01-1가 2번 나온다/);
});

test('분류 표의 중복 줄은 실패한다', () => {
  const dir = writeFixture((d) => {
    d.table.push(d.table[0]);
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /줄에도 있다/);
});

test('표와 manifest의 분류가 다르면 실패한다', () => {
  const dir = writeFixture((d) => {
    d.table[0] = d.table[0].replace('| release |', '| gate |');
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /분류 'gate'가 manifest 'release'와 다르다/);
});

test('표의 근거 칸이 manifest와 다르면 실패한다', () => {
  const dir = writeFixture((d) => {
    d.table[0] = d.table[0].replace('| F-01-1 근거 |', '| 다른 근거 |');
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /출시 근거·게이트 칸이 manifest와 다르다/);
});

test('gates 배열이 분류와 다르면 실패한다', () => {
  const dir = writeFixture((d) => {
    d.manifest.gates = d.manifest.gates.slice(1);
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /gates:.*빠졌다/);
});

test('frozen 배열에 분류가 다른 기능이 있으면 실패한다', () => {
  const dir = writeFixture((d) => {
    d.manifest.frozen.push('F-01-1');
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /frozen:.*F-01-1/);
});

test('동결 기능을 release로 분류하면 실패한다', () => {
  const dir = writeFixture((d) => {
    d.manifest.features['F-01-40'].class = 'release';
    d.manifest.frozen = d.manifest.frozen.filter((id) => id !== 'F-01-40');
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /F-01-40는 release인데 BUILD_ORDER 상태 '동결'는 쓸 수 없다/);
});

test('frozen-local 기능도 BUILD_ORDER 상태가 완료면 통과한다(ADR-0410 결정 8)', () => {
  const dir = writeFixture((d) => {
    d.build[40] = d.build[40].replace('| 동결 |', '| 완료 |');
    d.table[40] = d.table[40].replace('| 동결 | frozen-local |', '| 완료 | frozen-local |');
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /release 32, gate 6, frozen-local 80/);
});

test('표의 BUILD_ORDER 상태가 실제와 다르면 실패한다', () => {
  const dir = writeFixture((d) => {
    d.table[0] = d.table[0].replace('| 완료 | release |', '| 진행 | release |');
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /BUILD_ORDER 상태 '진행'가 실제 '완료'와 다르다/);
});

test('--release는 릴리스 가지에서 맞는 무대를 통과한다', () => {
  const r = run(writeFixture(), '--release', '--branch', 'release/1.0.0');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /플래그 0개/);
  assert.match(r.stdout, /한계: --base는 기준 뒤 바뀐 파일만 고른다/);
});

test('--release는 릴리스 가지가 아니면 실패한다', () => {
  const r = run(writeFixture(), '--release', '--branch', 'feature/x');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /release\/\* 또는 main이 아니다/);
});

test('--release는 릴리스 플래그에 섞인 동결 기능을 잡는다', () => {
  const dir = writeFixture((d, dir) => {
    mkdirSync(join(dir, 'deploy/envs/demo/flags'), { recursive: true });
    writeFileSync(join(dir, 'deploy/envs/demo/flags/demo.yaml'), 'flags:\n  someFlag:\n    feature: F-01-40\n');
  });
  const r = run(dir, '--release', '--branch', 'release/1.0.0');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /동결 기능 F-01-40가 릴리스 플래그에 있다/);
});

test('--release는 마이그레이션 주석에 섞인 동결 기능을 잡는다', () => {
  const dir = writeFixture((d, dir) => {
    mkdirSync(join(dir, 'services/ticket-svc/migrations'), { recursive: true });
    writeFileSync(join(dir, 'services/ticket-svc/migrations/0001_test.sql'), '-- F-01-40 동결 몫\nCREATE TABLE x (id int);\n');
  });
  const r = run(dir, '--release', '--branch', 'release/1.0.0');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /동결 기능 F-01-40가 마이그레이션에 있다/);
});

// --base 시험 무대: 기준 커밋에 역사 마이그레이션(동결 ID 주석)을 넣고, 그 뒤 릴리스 메타데이터만 더한 저장소를 만든다.
// 마이그레이션은 `git diff --name-only <base> HEAD`가 볼 수 있게 커밋해야 한다.
function baseFixture() {
  const dir = repo('release-scope-base-');
  writeFixture(() => {}, dir);
  const base = commit(
    dir,
    { 'services/core-svc/migrations/0048_history.sql': '-- F-01-40 동결 기능에서 나온 역사 스키마\nCREATE TABLE hist (id int);\n' },
    'base',
  );
  return { dir, base };
}

test('RELEASE-1.0.0 --release --base는 기준 커밋의 역사 마이그레이션 주석을 막지 않는다', () => {
  const { dir, base } = baseFixture();
  commit(dir, { 'docs/release/release-note.md': 'release metadata\n' }, 'release metadata');
  const r = run(dir, '--release', '--branch', 'release/1.0.0', '--base', base);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /기준 .* 뒤 바뀐 마이그레이션 0개/);
});

test('RELEASE-1.0.0 --release --base는 기준 뒤에 생긴 마이그레이션의 동결 ID를 막는다', () => {
  const { dir, base } = baseFixture();
  commit(
    dir,
    { 'services/core-svc/migrations/0049_new.sql': '-- F-01-40 새 변경\nCREATE TABLE new_table (id int);\n' },
    'new migration',
  );
  const r = run(dir, '--release', '--branch', 'release/1.0.0', '--base', base);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /0049_new\.sql: 동결 기능 F-01-40가 마이그레이션에 있다/);
});

test('RELEASE-1.0.0 --release --base도 릴리스 플래그 검사는 그대로 한다', () => {
  const { dir, base } = baseFixture();
  mkdirSync(join(dir, 'deploy/envs/demo/flags'), { recursive: true });
  writeFileSync(join(dir, 'deploy/envs/demo/flags/demo.yaml'), 'flags:\n  someFlag:\n    feature: F-01-40\n');
  const r = run(dir, '--release', '--branch', 'release/1.0.0', '--base', base);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /동결 기능 F-01-40가 릴리스 플래그에 있다/);
});

test('RELEASE-1.0.0 ② 저장소의 v1 범위는 40·0·78이고 gate가 없다', () => {
  const r = spawnSync(process.execPath, [script, '--check'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const manifest = JSON.parse(readFileSync(join(repoRoot, 'docs/release/v1-scope.json'), 'utf8'));
  assert.deepEqual(manifest.gates, []);
  const counts = { release: 0, gate: 0, 'frozen-local': 0 };
  for (const value of Object.values(manifest.features)) counts[value.class] += 1;
  assert.deepEqual(counts, { release: 40, gate: 0, 'frozen-local': 78 });
  assert.match(r.stdout, /기능 118개\(release 40, gate 0, frozen-local 78\)/);
});

// 저장소의 표를 읽는 시험(RECLASS-ROWS ③·④, F-03-8-rows ③·④, F-03-9-rows ③·④, RR2 ①·③·④·⑤)의 도우미. 칸 나누기는 release-scope.mjs의 splitRow와 같은 셈이다:
// `\|`는 칸 안의 글자이고, 줄 앞뒤 `|` 바깥은 버린다.
const FEATURE_ROW = /^\| F-\d{2}-\d+ \|/;
const KNOWN_STATUSES = ['대기', '진행', '완료', '일부 완료', '일부 구현 있음', '막힘', '동결'];
const SCOPE_HEADER = '| ID | 영역 | 기능 | BUILD_ORDER 상태 | 분류 | 출시 근거·게이트 | 배포 단위 | 플래그 | 마이그레이션 | 남은 일 |';

function cells(line) {
  return line
    .replace(/\\\|/g, '\u0000')
    .split('|')
    .slice(1, -1)
    .map((s) => s.replace(/\u0000/g, '|').trim());
}

function readRepo(rel) {
  return readFileSync(join(repoRoot, rel), 'utf8');
}

// docs/BUILD_ORDER.md 기능 표의 행(도구처럼 `| F-..-.. |`로 시작하는 줄)을 차례대로 칸 배열로 돌려준다.
function buildOrderTable() {
  return readRepo('docs/BUILD_ORDER.md').split(/\r?\n/).filter((line) => FEATURE_ROW.test(line)).map(cells);
}

// docs/release/v1-scope.md §2 기능 분류 표의 행을 차례대로 칸 배열로 돌려준다(머리 줄 뒤 구분 줄 다음부터 `|` 줄이 끊길 때까지).
function scopeTable() {
  const lines = readRepo('docs/release/v1-scope.md').split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === SCOPE_HEADER);
  assert.ok(start >= 0, 'docs/release/v1-scope.md에서 기능 분류 표 머리를 찾지 못했다');
  const rows = [];
  for (let i = start + 2; i < lines.length && lines[i].startsWith('|'); i += 1) {
    if (FEATURE_ROW.test(lines[i])) rows.push(cells(lines[i]));
  }
  return rows;
}

// 새 행 넷: 기능 ID, 영역, 단계 칸에 들어 있어야 할 단계 ID, 바로 앞 기능 행 ID(계획 RECLASS-ROWS §2).
const NEW_ROWS = [
  { id: 'F-01-11', area: '관측·경보', step: 'OPS-140', prev: 'F-01-10' },
  { id: 'F-01-12', area: '관측·경보', step: 'OPS-070', prev: 'F-01-11' },
  { id: 'F-04-21', area: '분석·포렌식', step: 'OPS-250', prev: 'F-04-20' },
  { id: 'F-07-16', area: '정산·커머스·파트너', step: 'LCH-170', prev: 'F-07-15' },
];

test('RECLASS-ROWS ③ 기능 표·분류 표·manifest에 새 행 넷(F-01-11·F-01-12·F-04-21·F-07-16)이 제자리에 한 번씩 있다', () => {
  const build = buildOrderTable();
  const scope = scopeTable();
  const manifest = JSON.parse(readRepo('docs/release/v1-scope.json'));
  for (const { id, area, step, prev } of NEW_ROWS) {
    const at = build.map((c) => c[0]).flatMap((rowId, i) => (rowId === id ? [i] : []));
    assert.equal(at.length, 1, `docs/BUILD_ORDER.md 기능 표에 ${id} 행이 ${at.length}개다(1개여야 한다)`);
    const row = build[at[0]];
    // 도구의 기능 표 읽기는 칸 수를 보지 않으므로 여기서 본다(묶음·영역·등급·단계·WBS 일·장부 범위·완료 정의·선행·상태·비고).
    assert.equal(row.length, 10, `${id} 행의 칸이 ${row.length}개다`);
    assert.equal(row[1], area, `${id} 행의 영역`);
    // 단계 칸은 '같음'이 아니라 '들어 있음'으로 본다. 그 행을 맡은 담당이 단계를 더할 수 있다.
    assert.ok(row[3].split('·').map((s) => s.trim()).includes(step), `${id} 행의 단계 칸 '${row[3]}'에 ${step}이 없다`);
    // 상태 글자는 고정하지 않는다. 다른 갈래가 행을 시작해 '진행'으로 바꿀 수 있다.
    assert.ok(KNOWN_STATUSES.includes(row[8]), `${id} 행의 상태 '${row[8]}'를 모른다`);
    assert.equal(at[0] > 0 ? build[at[0] - 1][0] : null, prev, `docs/BUILD_ORDER.md 기능 표에서 ${id} 바로 앞 행`);

    const sat = scope.map((c) => c[0]).flatMap((rowId, i) => (rowId === id ? [i] : []));
    assert.equal(sat.length, 1, `docs/release/v1-scope.md 분류 표에 ${id} 행이 ${sat.length}개다(1개여야 한다)`);
    assert.equal(sat[0] > 0 ? scope[sat[0] - 1][0] : null, prev, `docs/release/v1-scope.md 분류 표에서 ${id} 바로 앞 행`);
    assert.equal(scope[sat[0]][4], 'frozen-local', `docs/release/v1-scope.md ${id}의 분류`);

    assert.equal(manifest.features[id]?.class, 'frozen-local', `docs/release/v1-scope.json features의 ${id} class`);
    assert.ok(manifest.frozen.includes(id), `docs/release/v1-scope.json frozen 배열에 ${id}가 없다`);
  }
});

test('RECLASS-ROWS ④ 임시 문구가 사라지고 단계 줄 OPS-140·OPS-070·OPS-250·LCH-170이 맡을 행을 가리킨다', () => {
  const lines = readRepo('docs/BUILD_ORDER.md').split(/\r?\n/);
  const leftover = lines.flatMap((line, i) => (line.includes('RECLASS-ROWS가 더할') ? [i + 1] : []));
  assert.deepEqual(leftover, [], `docs/BUILD_ORDER.md에 'RECLASS-ROWS가 더할'이 남은 줄: ${leftover.join(', ')}`);
  for (const { id, step } of NEW_ROWS) {
    // 단계 줄 머리는 들여 쓰지 않은 `- [ ] <ID> ` 또는 `- [x] <ID> `다(ADR-0418 결정 2).
    const found = lines.filter((line) => line.startsWith(`- [ ] ${step} `) || line.startsWith(`- [x] ${step} `));
    assert.equal(found.length, 1, `docs/BUILD_ORDER.md에 단계 줄 ${step}이 ${found.length}개다(1개여야 한다)`);
    const [line] = found;
    // 체크한 줄은 원문을 docs/progress-archive.md로 옮기고 첫 구절만 남기므로(ADR-0190 결정 3) 꼬리를 보지 않는다.
    if (line.startsWith('- [x] ')) continue;
    assert.match(line, new RegExp(`맡을 행:?\\s*${id}(?!\\d)`), `단계 줄 ${step}의 꼬리가 맡을 행 ${id}를 가리키지 않는다`);
    if (step === 'LCH-170') assert.ok(!line.includes('맡을 기능 행도 없다'), '단계 줄 LCH-170에 \'맡을 기능 행도 없다\'가 남았다');
  }
});

// 2026-12-05 소유자 결정으로 더한 행(계획 docs/review/plans/F-03-8-extract.md §2.1·§2.2, 결정 D-3·D-4).
const F038 = { id: 'F-03-8', area: '관제 콘솔', grade: 'B', step: 'OPS-400', prev: 'F-03-7' };

test('F-03-8-rows ③ 기능 표·분류 표·manifest에 F-03-8(관제 콘솔·B·OPS-400)이 F-03-7 바로 뒤에 한 번 있다', () => {
  const { id, area, grade, step, prev } = F038;
  const build = buildOrderTable();
  const at = build.map((c) => c[0]).flatMap((rowId, i) => (rowId === id ? [i] : []));
  assert.equal(at.length, 1, `docs/BUILD_ORDER.md 기능 표에 ${id} 행이 ${at.length}개다(1개여야 한다)`);
  const row = build[at[0]];
  // 칸: 묶음·영역·등급·단계·WBS 일·장부 범위·완료 정의·선행·상태·비고. 도구의 기능 표 읽기는 칸 수를 보지 않으므로 여기서 본다.
  assert.equal(row.length, 10, `${id} 행의 칸이 ${row.length}개다`);
  assert.equal(row[1], area, `${id} 행의 영역`);
  assert.equal(row[2], grade, `${id} 행의 등급`);
  // 단계 칸은 '같음'이 아니라 '들어 있음'으로 본다. 그 행을 맡은 담당이 단계를 더할 수 있다.
  assert.ok(row[3].split('·').map((s) => s.trim()).includes(step), `${id} 행의 단계 칸 '${row[3]}'에 ${step}이 없다`);
  // 상태 글자는 고정하지 않는다. 묶음이 시작되면 '진행'으로 바뀐다.
  assert.ok(KNOWN_STATUSES.includes(row[8]), `${id} 행의 상태 '${row[8]}'를 모른다`);
  assert.equal(at[0] > 0 ? build[at[0] - 1][0] : null, prev, `docs/BUILD_ORDER.md 기능 표에서 ${id} 바로 앞 행`);

  const scope = scopeTable();
  const sat = scope.map((c) => c[0]).flatMap((rowId, i) => (rowId === id ? [i] : []));
  assert.equal(sat.length, 1, `docs/release/v1-scope.md 분류 표에 ${id} 행이 ${sat.length}개다(1개여야 한다)`);
  assert.equal(sat[0] > 0 ? scope[sat[0] - 1][0] : null, prev, `docs/release/v1-scope.md 분류 표에서 ${id} 바로 앞 행`);
  assert.equal(scope[sat[0]][4], 'frozen-local', `docs/release/v1-scope.md ${id}의 분류`);

  const manifest = JSON.parse(readRepo('docs/release/v1-scope.json'));
  assert.equal(manifest.features[id]?.class, 'frozen-local', `docs/release/v1-scope.json features의 ${id} class`);
  assert.ok(manifest.frozen.includes(id), `docs/release/v1-scope.json frozen 배열에 ${id}가 없다`);
});

test('F-03-8-rows ④ 단계 줄 OPS-400 꼬리가 F-03-8을 가리키고 \'맡을 행 없음 — 새 기능 행으로\'·\'(새 행 예정)\'이 사라진다', () => {
  const { id, step } = F038;
  const lines = readRepo('docs/BUILD_ORDER.md').split(/\r?\n/);
  const leftover = lines.flatMap((line, i) => (line.includes('맡을 행 없음 — 새 기능 행으로') ? [i + 1] : []));
  assert.deepEqual(leftover, [], `docs/BUILD_ORDER.md에 '맡을 행 없음 — 새 기능 행으로'가 남은 줄: ${leftover.join(', ')}`);
  // 단계 줄 머리는 들여 쓰지 않은 `- [ ] <ID> ` 또는 `- [x] <ID> `다(ADR-0418 결정 2).
  const found = lines.filter((line) => line.startsWith(`- [ ] ${step} `) || line.startsWith(`- [x] ${step} `));
  assert.equal(found.length, 1, `docs/BUILD_ORDER.md에 단계 줄 ${step}이 ${found.length}개다(1개여야 한다)`);
  const [line] = found;
  // 체크한 줄은 원문을 docs/progress-archive.md로 옮기고 첫 구절만 남기므로(ADR-0190 결정 3) 꼬리를 보지 않는다.
  if (line.startsWith('- [ ] ')) {
    assert.match(line, new RegExp(`맡을 행:?\\s*${id}(?!\\d)`), `단계 줄 ${step}의 꼬리가 맡을 행 ${id}를 가리키지 않는다`);
  }
  const prevRows = lines.filter((l) => l.startsWith(`| ${F038.prev} |`));
  assert.equal(prevRows.length, 1, `docs/BUILD_ORDER.md에 ${F038.prev} 행이 ${prevRows.length}개다(1개여야 한다)`);
  // 계획은 비고 칸 한 곳을 고치지만, 칸 나누기에 기대지 않도록 행 전체에서 본다.
  assert.ok(!prevRows[0].includes('(새 행 예정)'), `${F038.prev} 행에 '(새 행 예정)'이 남았다`);
});

// 2026-12-05 소유자 결정('작은 새 행으로 만든다')으로 더한 행(계획 docs/review/plans/F-03-9.md §2.1~§2.4, 감독 결정 G-1·G-6).
const F039 = { id: 'F-03-9', area: '관제 콘솔', grade: 'B', step: 'OPS-400', prev: 'F-03-8' };

test('F-03-9-rows ③ 기능 표·분류 표·manifest에 F-03-9(관제 콘솔·B·OPS-400)가 F-03-8 바로 뒤에 한 번 있다', () => {
  const { id, area, grade, step, prev } = F039;
  const build = buildOrderTable();
  const at = build.map((c) => c[0]).flatMap((rowId, i) => (rowId === id ? [i] : []));
  assert.equal(at.length, 1, `docs/BUILD_ORDER.md 기능 표에 ${id} 행이 ${at.length}개다(1개여야 한다)`);
  const row = build[at[0]];
  // 칸: 묶음·영역·등급·단계·WBS 일·장부 범위·완료 정의·선행·상태·비고. 도구의 기능 표 읽기는 칸 수를 보지 않으므로 여기서 본다.
  assert.equal(row.length, 10, `${id} 행의 칸이 ${row.length}개다`);
  assert.equal(row[1], area, `${id} 행의 영역`);
  assert.equal(row[2], grade, `${id} 행의 등급`);
  // 단계 칸은 '같음'이 아니라 '들어 있음'으로 본다.
  assert.ok(row[3].split('·').map((s) => s.trim()).includes(step), `${id} 행의 단계 칸 '${row[3]}'에 ${step}이 없다`);
  // 상태 글자는 고정하지 않는다. 넣을 때 '대기', 기록 커밋에서 '완료'(계획 §2.1).
  assert.ok(KNOWN_STATUSES.includes(row[8]), `${id} 행의 상태 '${row[8]}'를 모른다`);
  assert.equal(at[0] > 0 ? build[at[0] - 1][0] : null, prev, `docs/BUILD_ORDER.md 기능 표에서 ${id} 바로 앞 행`);

  const scope = scopeTable();
  const sat = scope.map((c) => c[0]).flatMap((rowId, i) => (rowId === id ? [i] : []));
  assert.equal(sat.length, 1, `docs/release/v1-scope.md 분류 표에 ${id} 행이 ${sat.length}개다(1개여야 한다)`);
  assert.equal(sat[0] > 0 ? scope[sat[0] - 1][0] : null, prev, `docs/release/v1-scope.md 분류 표에서 ${id} 바로 앞 행`);
  assert.equal(scope[sat[0]][4], 'frozen-local', `docs/release/v1-scope.md ${id}의 분류`);

  const manifest = JSON.parse(readRepo('docs/release/v1-scope.json'));
  assert.equal(manifest.features[id]?.class, 'frozen-local', `docs/release/v1-scope.json features의 ${id} class`);
  assert.ok(manifest.frozen.includes(id), `docs/release/v1-scope.json frozen 배열에 ${id}가 없다`);
});

test('F-03-9-rows ④ 단계 줄 OPS-400 꼬리가 맡을 행 F-03-9를 가리키고 \'행은 아직 없음\'·F-03-7 비고의 \'점검 보고 요약 T1이다\'가 사라진다', () => {
  const { id, step } = F039;
  const lines = readRepo('docs/BUILD_ORDER.md').split(/\r?\n/);
  const leftover = lines.flatMap((line, i) => (line.includes('행은 아직 없음') ? [i + 1] : []));
  assert.deepEqual(leftover, [], `docs/BUILD_ORDER.md에 '행은 아직 없음'이 남은 줄: ${leftover.join(', ')}`);
  // 단계 줄 머리는 들여 쓰지 않은 `- [ ] <ID> ` 또는 `- [x] <ID> `다(ADR-0418 결정 2).
  const found = lines.filter((line) => line.startsWith(`- [ ] ${step} `) || line.startsWith(`- [x] ${step} `));
  assert.equal(found.length, 1, `docs/BUILD_ORDER.md에 단계 줄 ${step}이 ${found.length}개다(1개여야 한다)`);
  const [line] = found;
  // 체크한 줄은 원문을 docs/progress-archive.md로 옮기고 첫 구절만 남기므로(ADR-0190 결정 3) 꼬리를 보지 않는다.
  if (line.startsWith('- [ ] ')) {
    assert.match(line, new RegExp(`맡을 행:?\\s*${id}(?!\\d)`), `단계 줄 ${step}의 꼬리가 맡을 행 ${id}를 가리키지 않는다`);
  }
  const f037 = lines.filter((l) => l.startsWith('| F-03-7 |'));
  assert.equal(f037.length, 1, `docs/BUILD_ORDER.md에 F-03-7 행이 ${f037.length}개다(1개여야 한다)`);
  // 계획 §2.3 [3]: 비고의 '점검 보고 요약 T1이다.'가 '점검 보고 요약 T1(F-03-9)이다.'로 바뀐다. 칸 나누기에 기대지 않도록 행 전체에서 본다.
  assert.ok(!f037[0].includes('점검 보고 요약 T1이다'), `F-03-7 행에 '점검 보고 요약 T1이다'가 남았다(맡을 행 ${id}를 적지 않았다)`);
});

// 2026-12-08 소유자 결정("네, 더해 주세요")으로 더한 행 둘(계획 docs/review/plans/RECLASS-ROWS2-2026-12-08.md §2.1·§3).
// 기능 수는 116 + 2 = 118, frozen-local은 77 + 2 = 79였다. 2026-12-11 RELEASE-1.0.0이 F-02-8 gate를 닫아 78이다.
const RR2_FEATURES = 118;
const RR2_FROZEN = 78;
const RR2_ROWS = [
  { id: 'F-02-8', area: '관제 명령·감사', grade: 'A', step: 'OPS-300', prev: 'F-02-7', cls: 'release' },
  { id: 'F-04-22', area: '분석·포렌식', grade: 'B', step: 'OPS-190', prev: 'F-04-21', cls: 'frozen-local' },
];

// 글에서 무늬가 꼭 한 번 나오는지 보고 그 수를 돌려준다. 같은 문장이 둘이면 어느 쪽을 고쳤는지 모르므로 막는다.
function onlyCount(text, pattern, where) {
  const found = [...text.matchAll(new RegExp(pattern.source, 'gm'))];
  assert.equal(found.length, 1, `${where}: '${pattern.source}' 꼴이 ${found.length}번 나온다(1번이어야 한다)`);
  return Number(found[0][1]);
}

function stepsOf(row) {
  return row[3].split('·').map((s) => s.trim());
}

test('RR2 ① 기능 수 118과 frozen-local 수 78이 도구·기능 표·분류 표·manifest·v1-scope 문장에서 한 값이다', () => {
  const tool = readRepo('tools/ci/release-scope.mjs');
  assert.equal(onlyCount(tool, /^const FEATURE_COUNT = (\d+);$/, 'tools/ci/release-scope.mjs'), RR2_FEATURES, 'release-scope.mjs의 FEATURE_COUNT');
  assert.equal(buildOrderTable().length, RR2_FEATURES, 'docs/BUILD_ORDER.md 기능 표의 행 수');
  assert.equal(scopeTable().length, RR2_FEATURES, 'docs/release/v1-scope.md §2 분류 표의 행 수');
  const manifest = JSON.parse(readRepo('docs/release/v1-scope.json'));
  assert.equal(Object.keys(manifest.features).length, RR2_FEATURES, 'docs/release/v1-scope.json features 열쇠 수');

  const doc = readRepo('docs/release/v1-scope.md');
  const where = 'docs/release/v1-scope.md';
  assert.equal(onlyCount(doc, /기능 (\d+)개가 출시에/, where), RR2_FEATURES, "머리 '독자와 용도'의 기능 수");
  assert.equal(onlyCount(doc, /합계 (\d+)개\./, where), RR2_FEATURES, "머리 '요약'의 합계");
  assert.equal(onlyCount(doc, /^## 2\. 기능 분류 표\((\d+)개\)$/, where), RR2_FEATURES, '§2 제목의 기능 수');
  assert.equal(onlyCount(doc, /(\d+)개\(`tools\/ci\/release-scope\.mjs`의 `FEATURE_COUNT`\)/, where), RR2_FEATURES, '§7의 FEATURE_COUNT 문장');

  const frozenClass = Object.values(manifest.features).filter((v) => v.class === 'frozen-local').length;
  assert.equal(frozenClass, RR2_FROZEN, 'docs/release/v1-scope.json features의 frozen-local 수');
  assert.equal(manifest.frozen.length, RR2_FROZEN, 'docs/release/v1-scope.json frozen 배열 길이');
  assert.equal(onlyCount(doc, /동결·로컬 전용 \*\*(\d+)개\*\*/, where), RR2_FROZEN, "머리 '요약'의 동결·로컬 전용 수");
  assert.equal(onlyCount(doc, /^- \*\*frozen-local (\d+)개\*\*:/, where), RR2_FROZEN, "§1 'frozen-local' 줄의 수");

  // frozen-local 줄의 상태별 수(`<상태>` <수>개)는 그 줄의 합과 같아야 한다. 상태별 값 자체는 날짜가 붙은 한때의 값이라 보지 않는다.
  const line = doc.split(/\r?\n/).find((l) => l.startsWith('- **frozen-local '));
  const parts = [...line.matchAll(/`([^`]+)` (\d+)개/g)].map((m) => ({ status: m[1], n: Number(m[2]) }));
  assert.ok(parts.length > 0, "§1 'frozen-local' 줄에 상태별 수가 없다");
  for (const { status } of parts) assert.ok(KNOWN_STATUSES.includes(status), `§1 'frozen-local' 줄의 상태 '${status}'를 모른다`);
  assert.equal(new Set(parts.map((p) => p.status)).size, parts.length, `§1 'frozen-local' 줄에 같은 상태가 두 번 나온다: ${parts.map((p) => p.status).join(', ')}`);
  const sum = parts.reduce((a, p) => a + p.n, 0);
  assert.equal(sum, RR2_FROZEN, `§1 'frozen-local' 줄의 상태별 수 합(${parts.map((p) => `${p.status} ${p.n}`).join(' + ')})`);
});

test('RR2 ③ 기능 표·분류 표·manifest에 F-02-8(관제 명령·감사·A·OPS-300)과 F-04-22(분석·포렌식·B·OPS-190)가 제자리에 한 번씩 있다', () => {
  const build = buildOrderTable();
  const scope = scopeTable();
  const rawManifest = readRepo('docs/release/v1-scope.json');
  const manifest = JSON.parse(rawManifest);
  for (const { id, area, grade, step, prev, cls } of RR2_ROWS) {
    const at = build.map((c) => c[0]).flatMap((rowId, i) => (rowId === id ? [i] : []));
    assert.equal(at.length, 1, `docs/BUILD_ORDER.md 기능 표에 ${id} 행이 ${at.length}개다(1개여야 한다)`);
    const row = build[at[0]];
    // 칸: 묶음·영역·등급·단계·WBS 일·장부 범위·완료 정의·선행·상태·비고. 도구의 기능 표 읽기는 칸 수를 보지 않으므로 여기서 본다.
    assert.equal(row.length, 10, `${id} 행의 칸이 ${row.length}개다`);
    assert.equal(row[1], area, `${id} 행의 영역`);
    assert.equal(row[2], grade, `${id} 행의 등급`);
    // 단계 칸은 '같음'이 아니라 '들어 있음'으로 본다. 그 행을 맡은 담당이 단계를 더할 수 있다.
    assert.ok(stepsOf(row).includes(step), `${id} 행의 단계 칸 '${row[3]}'에 ${step}이 없다`);
    // 상태 글자는 고정하지 않는다. 넣을 때 '대기'이고, 그 행을 맡은 갈래가 바꾼다.
    assert.ok(KNOWN_STATUSES.includes(row[8]), `${id} 행의 상태 '${row[8]}'를 모른다`);
    assert.equal(at[0] > 0 ? build[at[0] - 1][0] : null, prev, `docs/BUILD_ORDER.md 기능 표에서 ${id} 바로 앞 행`);

    const sat = scope.map((c) => c[0]).flatMap((rowId, i) => (rowId === id ? [i] : []));
    assert.equal(sat.length, 1, `docs/release/v1-scope.md 분류 표에 ${id} 행이 ${sat.length}개다(1개여야 한다)`);
    assert.equal(sat[0] > 0 ? scope[sat[0] - 1][0] : null, prev, `docs/release/v1-scope.md 분류 표에서 ${id} 바로 앞 행`);
    assert.equal(scope[sat[0]][4], cls, `docs/release/v1-scope.md ${id}의 분류`);

    // JSON.parse는 같은 열쇠를 하나로 합치므로 원문에서 센다.
    const keys = [...rawManifest.matchAll(new RegExp(`"${id}"\\s*:`, 'g'))].length;
    assert.equal(keys, 1, `docs/release/v1-scope.json features에 ${id} 열쇠가 ${keys}번 나온다(1번이어야 한다)`);
    assert.equal(manifest.features[id]?.class, cls, `docs/release/v1-scope.json features의 ${id} class`);
    const inFrozen = manifest.frozen.filter((x) => x === id).length;
    const inGates = manifest.gates.filter((x) => x === id).length;
    if (cls === 'gate') {
      assert.equal(inGates, 1, `docs/release/v1-scope.json gates 배열에 ${id}가 ${inGates}번 있다(1번이어야 한다)`);
      assert.equal(inFrozen, 0, `docs/release/v1-scope.json frozen 배열에 ${id}가 ${inFrozen}번 있다(0번이어야 한다)`);
    } else if (cls === 'release') {
      assert.equal(inGates, 0, `docs/release/v1-scope.json gates 배열에 ${id}가 ${inGates}번 있다(0번이어야 한다)`);
      assert.equal(inFrozen, 0, `docs/release/v1-scope.json frozen 배열에 ${id}가 ${inFrozen}번 있다(0번이어야 한다)`);
    } else {
      assert.equal(inFrozen, 1, `docs/release/v1-scope.json frozen 배열에 ${id}가 ${inFrozen}번 있다(1번이어야 한다)`);
    }
  }
});

test('RR2 ④ 단계 줄 OPS-300·OPS-190이 맡을 행 F-02-8·F-04-22를 가리키고 OPS-300 꼬리에 F-09-8 몫 글이 남지 않는다', () => {
  const lines = readRepo('docs/BUILD_ORDER.md').split(/\r?\n/);
  const build = buildOrderTable();
  for (const { id, step } of RR2_ROWS) {
    // 단계 줄 머리는 들여 쓰지 않은 `- [ ] <ID> ` 또는 `- [x] <ID> `다(ADR-0418 결정 2).
    const found = lines.filter((line) => line.startsWith(`- [ ] ${step} `) || line.startsWith(`- [x] ${step} `));
    assert.equal(found.length, 1, `docs/BUILD_ORDER.md에 단계 줄 ${step}이 ${found.length}개다(1개여야 한다)`);
    const [line] = found;
    if (line.startsWith('- [x] ')) {
      // 체크한 줄은 원문을 docs/progress-archive.md로 옮기고 첫 구절만 남기므로(ADR-0190 결정 3) 꼬리를 보지 않는다.
      // 대신 맡을 행이 아직 '대기'면 막는다. 두 행 비고가 '이 행이 끝날 때 체크한다'고 정했고, 계획 §1.3은 이 기능에서 체크하지 않는다(리뷰 RR2-02).
      // 다른 상태는 막지 않는다(계획 §8.2 1의 기록 커밋은 F-04-22를 완료로 바꾸며 OPS-190을 체크한다).
      const owner = build.filter((c) => c[0] === id);
      assert.equal(owner.length, 1, `docs/BUILD_ORDER.md 기능 표에 ${id} 행이 ${owner.length}개다(1개여야 한다)`);
      assert.notEqual(owner[0][8], '대기', `단계 줄 ${step}을 체크했는데 맡을 행 ${id}가 아직 '대기'다`);
      continue;
    }
    assert.match(line, new RegExp(`맡을 행:?\\s*${id}(?!\\d)`), `단계 줄 ${step}의 꼬리가 맡을 행 ${id}를 가리키지 않는다`);
    if (step === 'OPS-300') {
      // 계획 §2.3: kind `/api/v1/rules`는 INF-040(F-09-8)에 남기고 T2 몫은 F-02-8로 옮긴다(§4 [4]·[5]).
      assert.ok(!line.includes('`/api/v1/rules`(F-09-8)'), "단계 줄 OPS-300에 '`/api/v1/rules`(F-09-8)'이 남았다");
      assert.ok(!line.includes('남은 T2가 F-09-8 몫이라'), "단계 줄 OPS-300에 '남은 T2가 F-09-8 몫이라'가 남았다");
      // 옮긴 근거는 꼬리에 남아야 한다(§4 [4] 바꿀 글, 리뷰 RR2-04).
      assert.ok(line.includes('근거 — kind `/api/v1/rules` 확인은 INF-040(F-09-8) 몫'), "단계 줄 OPS-300 꼬리에 '근거 — kind `/api/v1/rules` 확인은 INF-040(F-09-8) 몫'이 없다");
    }
  }
});

test('RR2 ⑤ OPS-300·OPS-190을 맡은 행이 겹치지 않고 F-09-8·F-02-1 비고에 옛 OPS-300 배포 몫 글이 남지 않는다', () => {
  const build = buildOrderTable();
  const owners = (step) => build.filter((row) => stepsOf(row).includes(step)).map((row) => row[0]).sort();
  assert.deepEqual(owners('OPS-300'), ['F-02-1', 'F-02-5', 'F-02-8'], '단계 칸에 OPS-300이 든 기능 행');
  assert.deepEqual(owners('OPS-190'), ['F-04-2', 'F-04-20', 'F-04-22'], '단계 칸에 OPS-190이 든 기능 행');

  const lines = readRepo('docs/BUILD_ORDER.md').split(/\r?\n/);
  const rowOf = (id) => {
    const rows = lines.filter((l) => l.startsWith(`| ${id} |`));
    assert.equal(rows.length, 1, `docs/BUILD_ORDER.md에 ${id} 행이 ${rows.length}개다(1개여야 한다)`);
    return rows[0];
  };
  const f098 = rowOf('F-09-8');
  assert.ok(!stepsOf(cells(f098)).includes('OPS-300'), `F-09-8 행의 단계 칸 '${cells(f098)[3]}'에 OPS-300이 있다`);
  // 계획 §4 [7]·[8]은 비고 칸을 고치지만, 칸 나누기에 기대지 않도록 행 전체에서 본다.
  assert.ok(f098.includes('F-02-8'), 'F-09-8 행이 OPS-300 배포 몫을 맡은 F-02-8을 가리키지 않는다');
  assert.ok(!f098.includes('`PEAKET_PROMETHEUS_URL`, kind Q-T12·G-09'), "F-09-8 행에 옛 'OPS-300 배포 몫' 목록('`PEAKET_PROMETHEUS_URL`, kind Q-T12·G-09')이 남았다");
  assert.ok(!rowOf('F-02-1').includes('kind·배포 차트 몫은 F-09-8'), "F-02-1 행에 'kind·배포 차트 몫은 F-09-8'이 남았다");
});

test('--help는 사용법을 찍고 통과한다', () => {
  const r = spawnSync(process.execPath, [script, '--help'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /사용법/);
});
