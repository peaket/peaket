// release-scope.mjs를 바깥에서 돌려 보는 시험. 실행: node --test "tools/ci/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './git-fixture.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'release-scope.mjs');
const repoRoot = join(here, '..', '..');

// 시험 무대는 기능 116개를 만든다. 도구가 기능 표의 116개(release-scope.mjs FEATURE_COUNT)를 요구하므로 작은 무대로는 검사기를 시험할 수 없다.
// 앞 32개 release, 다음 6개 gate, 나머지 78개 frozen-local이다.
// 116은 2026-12-04 다시 나눔(ADR-0418 결정 8)이 더한 행 넷(계획 docs/review/plans/RECLASS-ROWS.md §1.1)과
// 2026-12-05 소유자 결정으로 더한 F-03-8(계획 docs/review/plans/F-03-8-extract.md §2)·F-03-9(계획 docs/review/plans/F-03-9.md §2)를 넣은 기능 표의 행 수다.
const IDS = Array.from({ length: 116 }, (_, i) => `F-01-${i + 1}`);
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

function writeFixture(mutate = () => {}) {
  const dir = tempDir('release-scope-');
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

test('RECLASS-ROWS ① ⓐ 맞는 무대(기능 116개)는 --check를 통과한다', () => {
  const r = run(writeFixture(), '--check');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /기능 116개\(release 32, gate 6, frozen-local 78\), gates 6개, frozen 78개/);
});

test('RECLASS-ROWS ① ⓑ 기능 하나를 함께 뺀 무대(115개)는 개수 검사에 막힌다', () => {
  const last = 'F-01-116';
  assert.equal(IDS.at(-1), last);
  const dir = writeFixture((d) => {
    d.build = d.build.filter((row) => !row.startsWith(`| ${last} |`));
    d.table = d.table.filter((row) => !row.startsWith(`| ${last} |`));
    delete d.manifest.features[last];
    d.manifest.frozen = d.manifest.frozen.filter((id) => id !== last);
  });
  const r = run(dir, '--check');
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/BUILD_ORDER\.md: 기능이 115개다\(116개여야 한다\)/);
  assert.match(r.stderr, /docs\/release\/v1-scope\.md: 분류 표 줄이 115개다\(116개여야 한다\)/);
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
  assert.match(r.stdout, /release 32, gate 6, frozen-local 78/);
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
  assert.match(r.stdout, /한계: 마이그레이션/);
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

test('RECLASS-ROWS ② 저장소의 v1 범위는 39·0·77이고 gate가 없다', () => {
  const r = spawnSync(process.execPath, [script, '--check'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const manifest = JSON.parse(readFileSync(join(repoRoot, 'docs/release/v1-scope.json'), 'utf8'));
  assert.deepEqual(manifest.gates, []);
  const counts = { release: 0, gate: 0, 'frozen-local': 0 };
  for (const value of Object.values(manifest.features)) counts[value.class] += 1;
  assert.deepEqual(counts, { release: 39, gate: 0, 'frozen-local': 77 });
  assert.match(r.stdout, /기능 116개\(release 39, gate 0, frozen-local 77\)/);
});

// 저장소의 표를 읽는 시험(RECLASS-ROWS ③·④, F-03-8-rows ③·④, F-03-9-rows ③·④)의 도우미. 칸 나누기는 release-scope.mjs의 splitRow와 같은 셈이다:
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

test('--help는 사용법을 찍고 통과한다', () => {
  const r = spawnSync(process.execPath, [script, '--help'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /사용법/);
});
