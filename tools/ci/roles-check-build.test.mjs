// 새 절차(구현 build → 플랫폼 QA qa, ADR-0523)의 roles-check.mjs 시험(계획 docs/review/plans/CHORE-dev-process-qa-2026-12-23.md §2·§3).
// 실행(저장소 뿌리): node --test tools/ci/roles-check-build.test.mjs. 시험 이름의 RB-<번호>는 계획의 수용 기준 번호다.
// 지난 절차의 시험은 roles-check.test.mjs에 있다. 이 PC에서는 git 실행 하나가 0.1초를 넘기도 해서, 사건마다 커밋을 fast-import 한 번으로
// 만들고(작업 트리는 쓰지 않는다) 한 범위에 묶음 여럿을 넣어 roles-check를 돌리는 횟수를 줄이고,
// 사건끼리는 나란히 돌린다(사건마다 가지가 따로이고 roles-check는 저장소를 읽기만 한다).
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repo, commit } from './git-fixture.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'roles-check.mjs');
const planPath = (id) => `docs/review/plans/${id}.md`;
const qaPath = (id) => `docs/review/qa/${id}.md`;

let dir;
let base;
let branches = 0;

before(() => {
  dir = repo('roles-check-build-');
  // 바탕에 이미 있는 것: 지난 절차로 진행 중인 BAT-300·BAT-1001의 계획 파일, BAT-709의 QA 문서
  base = commit(dir, { 'README.md': '처음\n', [planPath('BAT-300')]: oldPlan('BAT-300', '아직 없음'), [planPath('BAT-1001')]: oldPlan('BAT-1001', '높음 0'), [qaPath('BAT-709')]: '통과\n' }, 'base');
});

// ---- 커밋 만들기 ----

// 커밋 하나의 사양. 세션은 따로 주지 않으면 묶음·역할마다 다르다. files의 값 null은 지우기다.
// omit은 뺄 꼬리말 이름, more는 더할 꼬리말 줄, merge는 합칠 사양(그 커밋의 앞 커밋에서 갈라진 것)이다
function c(role, batch, files, { session = `s-${batch}-${role}`, omit, more = [], merge } = {}) {
  const trailers = [`Role: ${role}`, `Agent-Session: ${session}`, 'Agent-Model: fixture-model', `Batch: ${batch}`, ...more].filter((l) => !omit || !l.startsWith(`${omit}:`));
  return { files, merge, message: `chore: ${role} (${batch})\n\n바꾼 까닭을 적는다.\n\n${trailers.join('\n')}\n` };
}
const src = (id, text = '1') => ({ [`services/${id.toLowerCase()}/src/x.ts`]: `export const x = ${text};\n` });
const tst = (id, text = '시험') => ({ [`services/${id.toLowerCase()}/test/x.test.ts`]: `${text}\n` });
const qaDoc = (id, text = '판정: 통과\n') => ({ [qaPath(id)]: text });

// 사양 목록을 base 위에 쌓고 커밋 해시를 차례대로 돌려준다
function build(list) {
  const ref = `refs/heads/case-${++branches}`;
  const data = (t) => `data ${Buffer.byteLength(t)}\n${t}\n`;
  let mark = 0;
  const one = (at, s, from, side) => {
    const ops = Object.entries(s.files).map(([p, t]) => (t === null ? `D ${p}\n` : `M 100644 inline ${p}\n${data(t)}`));
    mark += 1;
    return `commit ${at}\nmark :${mark}\ncommitter ci <ci@example.invalid> ${1798000000 + mark} +0900\n${data(s.message)}from ${from}\n${side ? `merge ${side}\n` : ''}${ops.join('')}\n`;
  };
  let input = '';
  let from = base;
  const own = [];
  for (const s of list) {
    let side;
    if (s.merge) {
      input += one(`${ref}-side`, s.merge, from);
      side = `:${mark}`;
    }
    input += one(ref, s, from, side);
    from = `:${mark}`;
    own.push(mark);
  }
  input += own.map((m) => `get-mark :${m}\n`).join('');
  const r = spawnSync('git', ['fast-import', '--quiet'], { cwd: dir, input, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const shas = r.stdout.trim().split('\n');
  assert.equal(shas.length, list.length, `시험 사건이 틀렸다: ${r.stdout}`);
  return shas;
}

// ---- 돌리기와 단언 ----

async function check(list) {
  const shas = build(list);
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS; // 켜져 있으면 실패 줄의 앞머리가 바뀐다
  const p = spawn(process.execPath, [script, '--base', base, '--head', shas.at(-1)], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  p.stdout.setEncoding('utf8').on('data', (t) => (stdout += t));
  p.stderr.setEncoding('utf8').on('data', (t) => (stderr += t));
  const [code] = await once(p, 'close');
  const lines = stdout.split(/\r?\n/).filter(Boolean);
  const fails = lines
    .filter((l) => l.startsWith('실패:'))
    .map((l) => {
      const m = l.match(/^실패: \[([^\]]+)\] (\S+) ([0-9a-f]{7,40}|-) (.+)$/);
      assert.ok(m, `실패 줄의 꼴이 틀렸다: ${l}`);
      return { check: m[1], batch: m[2], sha: m[3], reason: m[4] };
    });
  return { code, lines, fails, shas, summaries: lines.filter((l) => l.startsWith('묶음 ')), all: `끝 코드 ${code}\n${stdout}\n${stderr}` };
}

// 출력 전체가 묶음 줄들과 통과 줄이다
async function passes(list, summaries) {
  const r = await check(list);
  assert.deepEqual(r.lines, [...summaries, `통과: 묶음 ${summaries.length}개, 커밋 ${list.length}개`], r.all);
  assert.equal(r.code, 0, r.all);
  return r;
}

// 역할 이름은 다른 낱말의 일부가 아니어야 한다(review와 review-fix를 가른다)
const word = (w) => new RegExp(`(?<![A-Za-z0-9-])${w}(?![A-Za-z0-9-])`);

// 끝 코드 1, 묶음 줄 전체, 실패 줄이 want와 하나씩 짝이다. want: { check, batch, words, at }
// (at은 실패한 커밋의 차례, null이면 해시 자리가 '-')
async function fails(list, summaries, want) {
  const r = await check(list);
  assert.equal(r.code, 1, r.all);
  if (summaries) assert.deepEqual(r.summaries, summaries, r.all);
  const left = [...r.fails];
  for (const w of want) {
    const i = left.findIndex(
      (f) => f.check === w.check && f.batch === w.batch && (w.at === undefined || (w.at === null ? f.sha === '-' : r.shas[w.at].startsWith(f.sha))) && w.words.every((x) => (x instanceof RegExp ? x.test(f.reason) : f.reason.includes(x))),
    );
    assert.ok(i >= 0, `실패 [${w.check}] ${w.batch} (${w.words.join(', ')})가 없다\n${r.all}`);
    left.splice(i, 1);
  }
  assert.deepEqual(left, [], `바라지 않은 실패가 있다\n${r.all}`);
  assert.deepEqual(r.lines.filter((l) => l.startsWith('통과:')), [], r.all);
  return r;
}

const buildLine = (id, k, b, q, rec) => `묶음 ${id}: 구현 커밋 ${k}개(build ${b}·qa ${q}·record ${rec})`;
const qaLine = (id, k, b, q, rec) => `묶음 ${id}: QA 커밋 ${k}개(build ${b}·qa ${q}·record ${rec})`;

// ---- 지난 절차 묶음 ----

function oldPlan(id, review) {
  return [
    `# 작업 계획: ${id}`, '', '## 실패 확인', '', '시험 1개가 실패했다.', '', '## 리뷰', '', review, '', '## 담당 표', '',
    '| 역할 | 세션 ID | 모델 | 시작 | 끝 |', '| --- | --- | --- | --- | --- |',
    ...['plan', 'test', 'review', 'impl'].map((r) => `| ${r} | s-${id}-${r} | fixture-model | 2026-12-22T18:00+09:00 | 2026-12-22T18:10+09:00 |`), '',
  ].join('\n');
}
const oldBatch = (id) => [
  c('plan', id, { [planPath(id)]: oldPlan(id, '아직 없음') }),
  c('test', id, tst(id)),
  c('review', id, { [planPath(id)]: oldPlan(id, '높음 0') }),
  c('impl', id, src(id)),
];
const oldLine = (id) => `묶음 ${id}: 코드 커밋 4개(plan 1·test 1·impl 1·review 1·review-fix 0·verify 0·record 0·doc 0)`;

describe('새 절차의 역할 확인(ADR-0523)', { concurrency: 6 }, () => {
  // ---- RB-01 ----

  test('RB-01 build 커밋 하나가 제품 코드·시험·문서를 함께 바꿔도 계획 파일 없이 통과한다', async () => {
    const id = 'BAT-101';
    await passes(
      [c('build', id, { ...src(id), ...tst(id), 'docs/data.md': '문서\n', 'README.md': '바꿈\n', 'package.json': '{}\n', 'tools/ci/x.mjs': '1;\n' })],
      [buildLine(id, 1, 1, 0, 0)],
    );
  });

  test('RB-01 build 여럿과 record를 세고, 묶음마다 줄이 따로다', async () => {
    await passes(
      [c('build', 'BAT-102', src('BAT-102')), c('build', 'BAT-103', tst('BAT-103')), c('build', 'BAT-102', src('BAT-102', '2')), c('record', 'BAT-102', { 'docs/PROGRESS.md': '구현됨\n' })],
      [buildLine('BAT-102', 3, 2, 0, 1), buildLine('BAT-103', 1, 1, 0, 0)],
    );
  });

  // ---- RB-02 ----

  // 묶음 줄의 <k>는 섞인 지난 역할 커밋도 센다(계획 §4의 4)
  test('RB-02 지난 절차의 역할 일곱은 하나만 섞여도 저마다 [구성] 실패 하나다', async () => {
    const others = {
      plan: { files: { 'docs/n-plan.md': '글\n' } },
      test: { files: tst('BAT-MIX') },
      impl: { files: src('BAT-MIX') },
      review: { files: { 'docs/n-review.md': '글\n' } },
      'review-fix': { files: { 'services/mix/test/fix.test.ts': '시험\n' }, more: ['Fix-By: test', 'Finding: RV-01'] },
      verify: { files: { 'docs/n-verify.md': '글\n' } },
      doc: { files: { 'docs/n-doc.md': '글\n' } },
    };
    const id = (role) => `BAT-2-${role}`;
    const roles = Object.keys(others);
    const r = await fails(
      roles.flatMap((role) => [c('build', id(role), src(id(role))), c(role, id(role), others[role].files, { more: others[role].more })]),
      roles.map((role) => buildLine(id(role), 2, 1, 0, 0)),
      roles.map((role) => ({ check: '구성', batch: id(role), at: null, words: [word(role), 'ADR-0523'] })),
    );
    // 늘 같은 글을 내면 어느 역할이 섞였는지 알 수 없다
    assert.equal(new Set(r.fails.map((f) => f.reason)).size, roles.length, r.all);
  });

  test('RB-02 여러 역할이 섞여도 실패는 하나이고 섞인 이름이 모두 든다(qa 묶음도 같다)', async () => {
    const a = 'BAT-201';
    const b = 'BAT-202';
    await fails(
      [
        c('impl', a, src(a)), c('plan', a, { 'docs/a.md': '글\n' }), c('build', a, src(a, '2')), c('record', a, { 'docs/PROGRESS.md': '글\n' }),
        c('doc', b, { 'docs/b.md': '글\n' }), c('qa', b, qaDoc(b)),
      ],
      [buildLine(a, 4, 1, 0, 1), qaLine(b, 2, 0, 1, 0)],
      [
        { check: '구성', batch: a, at: null, words: [word('plan'), word('impl'), 'ADR-0523'] },
        { check: '구성', batch: b, at: null, words: [word('doc'), 'ADR-0523'] },
      ],
    );
  });

  test('RB-02 RB-03 [구성]에 걸린 묶음에는 QA 문서와 차례 실패를 덧붙이지 않는다', async () => {
    const mixed = 'BAT-203';
    const going = 'BAT-300';
    // 두 묶음 모두 QA 문서가 없고, qa 뒤에 코드 build가 온다
    await fails(
      [
        c('plan', mixed, { 'docs/m.md': '글\n' }), c('qa', mixed, tst(mixed)), c('build', mixed, src(mixed)),
        c('qa', going, tst(going)), c('build', going, src(going)),
      ],
      [qaLine(mixed, 3, 1, 1, 0), qaLine(going, 2, 1, 1, 0)],
      [
        { check: '구성', batch: mixed, at: null, words: [word('plan'), 'ADR-0523'] },
        { check: '구성', batch: going, at: null, words: [planPath(going), '지난 절차'] },
      ],
    );
  });

  test('RB-02 RB-03 두 기준에 함께 걸리면 [구성] 실패가 기준마다 하나씩이다', async () => {
    const id = 'BAT-300';
    await fails([c('impl', id, src(id)), c('build', id, src(id, '2'))], [buildLine(id, 2, 1, 0, 0)], [
      { check: '구성', batch: id, at: null, words: [word('impl'), 'ADR-0523'] },
      { check: '구성', batch: id, at: null, words: [planPath(id), '지난 절차'] },
    ]);
  });

  test('RB-02 섞인 묶음에서도 커밋 하나로 보는 검사와 세션 검사는 그대로 한다', async () => {
    const id = 'BAT-204';
    const product = 'services/z/src/z.ts';
    await fails(
      [c('impl', id, tst(id)), c('build', id, src(id), { session: 's-both' }), c('qa', id, { ...qaDoc(id), [product]: '1;\n' }, { session: 's-both' })],
      [qaLine(id, 3, 1, 1, 0)],
      [
        { check: '구성', batch: id, at: null, words: [word('impl'), 'ADR-0523'] },
        { check: '시험 파일', batch: id, at: 0, words: Object.keys(tst(id)) },
        { check: '코드 경로', batch: id, at: 2, words: [product] },
        { check: '세션', batch: id, at: 2, words: ['s-both', word('build'), word('qa')] },
      ],
    );
  });

  // ---- RB-03 ----

  test('RB-03 바탕에 계획 파일이 있는 묶음에 build나 qa를 달면 [구성] 실패다', async () => {
    for (const [commitOf, line] of [
      [c('build', 'BAT-300', src('BAT-300')), buildLine('BAT-300', 1, 1, 0, 0)],
      [c('qa', 'BAT-300', qaDoc('BAT-300')), qaLine('BAT-300', 1, 0, 1, 0)],
    ]) {
      await fails([commitOf], [line], [{ check: '구성', batch: 'BAT-300', at: null, words: [planPath('BAT-300'), '지난 절차'] }]);
    }
  });

  test('RB-03 바탕의 계획 파일을 범위 안에서 지워도 막는다', async () => {
    await fails([c('build', 'BAT-300', { ...src('BAT-300'), [planPath('BAT-300')]: null })], [buildLine('BAT-300', 1, 1, 0, 0)], [
      { check: '구성', batch: 'BAT-300', at: null, words: [planPath('BAT-300'), '지난 절차'] },
    ]);
  });

  test('RB-03 범위 안에서 build가 더한 계획 파일과 이름이 비슷한 다른 묶음의 계획 파일은 막지 않는다', async () => {
    await passes(
      [c('build', 'BAT-301', { ...src('BAT-301'), [planPath('BAT-301')]: '# 계획\n' }), c('build', 'BAT-301', src('BAT-301', '2')), c('build', 'BAT-30', src('BAT-30'))],
      [buildLine('BAT-301', 2, 2, 0, 0), buildLine('BAT-30', 1, 1, 0, 0)],
    );
  });

  // ---- RB-04 ----

  test('RB-04 한 세션이 build와 qa를 함께 맡으면 [세션] 실패다', async () => {
    const id = 'BAT-401';
    await fails([c('build', id, src(id), { session: 's-both' }), c('qa', id, qaDoc(id), { session: 's-both' })], [qaLine(id, 2, 1, 1, 0)], [
      { check: '세션', batch: id, at: 1, words: ['s-both', word('build'), word('qa')] },
    ]);
  });

  test('RB-04 묶음이 다르고 qa가 먼저여도 [세션] 실패다', async () => {
    // 겹침을 만든 나중 커밋의 묶음과 해시에 적는다(계획 §4의 7)
    await fails(
      [c('qa', 'BAT-402', qaDoc('BAT-402'), { session: 's-both' }), c('build', 'BAT-403', src('BAT-403'), { session: 's-both' })],
      [qaLine('BAT-402', 1, 0, 1, 0), buildLine('BAT-403', 1, 1, 0, 0)],
      [{ check: '세션', batch: 'BAT-403', at: 1, words: ['s-both', word('build'), word('qa')] }],
    );
  });

  test('RB-04 여러 번 겹쳐도 실패는 세션마다 하나다', async () => {
    const [a, b] = ['BAT-405', 'BAT-406'];
    await fails(
      [
        c('build', a, src(a), { session: 's-p' }), c('qa', a, qaDoc(a), { session: 's-p' }), c('build', a, { 'docs/a.md': '글\n' }, { session: 's-p' }), c('qa', a, tst(a), { session: 's-p' }),
        c('build', b, src(b), { session: 's-q' }), c('qa', b, qaDoc(b), { session: 's-q' }),
      ],
      [qaLine(a, 4, 2, 2, 0), qaLine(b, 2, 1, 1, 0)],
      [
        { check: '세션', batch: a, at: 1, words: ['s-p', word('build'), word('qa')] },
        { check: '세션', batch: b, at: 5, words: ['s-q', word('build'), word('qa')] },
      ],
    );
  });

  test('RB-04 build와 qa의 세션이 다르면 통과한다', async () => {
    const id = 'BAT-404';
    await passes([c('build', id, src(id), { session: 's-one' }), c('qa', id, qaDoc(id), { session: 's-two' })], [qaLine(id, 2, 1, 1, 0)]);
  });

  // ---- RB-05 ----

  test('RB-05 같은 세션이 build와 record를, qa와 record를 함께 맡아도 통과한다', async () => {
    const a = 'BAT-501';
    const b = 'BAT-502';
    await passes(
      [
        c('build', a, src(a), { session: 's-a' }), c('record', a, { 'docs/a.md': '글\n' }, { session: 's-a' }),
        c('record', b, { 'docs/b.md': '글\n' }, { session: 's-b' }), c('qa', b, qaDoc(b), { session: 's-b' }),
      ],
      [buildLine(a, 2, 1, 0, 1), qaLine(b, 2, 0, 1, 1)],
    );
  });

  test('RB-05 지난 절차 묶음의 역할 하나와 다른 새 묶음의 build를 한 세션이 맡아도 통과한다', async () => {
    const old = 'BAT-503';
    await passes(
      [
        c('build', 'BAT-504', src('BAT-504'), { session: `s-${old}-plan` }),
        ...oldBatch(old),
        c('build', 'BAT-505', src('BAT-505'), { session: `s-${old}-impl` }),
      ],
      [buildLine('BAT-504', 1, 1, 0, 0), oldLine(old), buildLine('BAT-505', 1, 1, 0, 0)],
    );
  });

  test('RB-05 지난 절차 묶음의 역할과 새 묶음의 qa·record를 한 세션이 맡아도 통과한다', async () => {
    const old = 'BAT-506';
    const [first, later] = ['BAT-507', 'BAT-508'];
    // 새 묶음이 지난 묶음의 앞에 있을 때와 뒤에 있을 때를 모두 본다
    const checked = (id, qa, record) => [
      c('build', id, src(id)),
      c('qa', id, qaDoc(id), { session: `s-${old}-${qa}` }),
      c('record', id, { [`docs/${id}.md`]: '글\n' }, { session: `s-${old}-${record}` }),
    ];
    await passes(
      [...checked(first, 'plan', 'test'), ...oldBatch(old), ...checked(later, 'review', 'impl')],
      [qaLine(first, 3, 1, 1, 1), oldLine(old), qaLine(later, 3, 1, 1, 1)],
    );
  });

  // ---- RB-06 ----

  test('RB-06 qa 커밋은 시험 파일·문서·loadtest/·tools/web-checks/를 바꿀 수 있다', async () => {
    const id = 'BAT-601';
    await passes(
      [
        c('qa', id, {
          ...qaDoc(id), ...tst(id), 'services/a/test-int/y.int.test.ts': '1\n', 'apps/web/src/z.spec.mjs': '1\n', 'tools/ci/test_q.py': '1\n',
          'README.md': '글\n', 'loadtest/scenarios/q.js': '1\n', 'tools/web-checks/playwright.config.mjs': '1\n',
        }),
      ],
      [qaLine(id, 1, 0, 1, 0)],
    );
  });

  test('RB-06 그 밖의 경로는 경로마다 [코드 경로] 실패다', async () => {
    const id = 'BAT-602';
    const bad = ['services/a/src/x.ts', 'services/a/README.md', 'package.json', 'deploy/values.yaml', 'loadtest-old/q.js', 'tools/web-checks-old/q.mjs', 'tools/ci/loadtest/q.mjs'];
    await fails(
      [c('build', id, src(id)), c('qa', id, { ...qaDoc(id), ...tst(id), ...Object.fromEntries(bad.map((p) => [p, '1\n'])) })],
      [qaLine(id, 2, 1, 1, 0)],
      bad.map((p) => ({ check: '코드 경로', batch: id, at: 1, words: [p] })),
    );
  });

  // ---- RB-07 ----

  test('RB-07 QA 문서가 없거나, 비었거나, 다른 묶음 것이거나, 지워졌으면 [QA 문서] 실패다', async () => {
    const [none, blank, gone] = ['BAT-701', 'BAT-702', 'BAT-703'];
    await fails(
      [
        c('build', none, src(none)), c('qa', none, tst(none)),
        c('qa', blank, qaDoc(blank, ' \n\t\n\n')),
        c('qa', gone, qaDoc(gone)), c('qa', gone, { [qaPath(gone)]: null, ...tst(gone) }),
      ],
      [qaLine(none, 2, 1, 1, 0), qaLine(blank, 1, 0, 1, 0), qaLine(gone, 2, 0, 2, 0)],
      [none, blank, gone].map((id) => ({ check: 'QA 문서', batch: id, at: null, words: [qaPath(id)] })),
    );
  });

  test('RB-07 머리 커밋에 QA 문서가 있으면 통과하고, build만 있는 묶음에는 요구하지 않는다', async () => {
    const id = 'BAT-704';
    await passes(
      [c('build', id, src(id)), c('qa', id, tst(id)), c('qa', id, qaDoc(id)), c('build', 'BAT-705', src('BAT-705')), c('qa', 'BAT-709', tst('BAT-709'))],
      [qaLine(id, 3, 1, 2, 0), buildLine('BAT-705', 1, 1, 0, 0), qaLine('BAT-709', 1, 0, 1, 0)],
    );
  });

  // ---- RB-08 ----

  test('RB-08 마지막 코드 build 뒤에 같은 묶음의 qa가 없으면 [차례] 실패다', async () => {
    const [a, b, other] = ['BAT-801', 'BAT-802', 'BAT-803'];
    await fails(
      [
        c('build', a, src(a)), c('qa', a, qaDoc(a)), c('build', a, { ...src(a, '2'), 'docs/a.md': '글\n' }),
        // 시험 파일도 .md가 아니다
        c('qa', b, qaDoc(b)), c('build', b, tst(b)),
        // 다른 묶음의 qa는 a·b를 채우지 못한다
        c('qa', other, qaDoc(other)),
      ],
      [qaLine(a, 3, 2, 1, 0), qaLine(b, 2, 1, 1, 0), qaLine(other, 1, 0, 1, 0)],
      [[a, 2], [b, 4]].map(([id, at]) => ({ check: '차례', batch: id, at, words: [word('qa')] })),
    );
  });

  test('RB-08 고친 뒤 qa가 다시 있거나 뒤의 build가 .md만 바꾸면 통과한다', async () => {
    const [a, b] = ['BAT-804', 'BAT-805'];
    await passes(
      [
        c('build', a, src(a)), c('qa', a, qaDoc(a)), c('build', a, src(a, '2')), c('qa', a, tst(a)),
        c('build', b, src(b)), c('qa', b, qaDoc(b)), c('build', b, { 'docs/b.md': '글\n', 'services/b/README.md': '글\n' }),
      ],
      [qaLine(a, 4, 2, 2, 0), qaLine(b, 3, 2, 1, 0)],
    );
  });

  // ---- RB-09 ----

  test('RB-09 build·qa 커밋에 지난 절차의 꼬리말을 달면 [꼬리말] 실패다', async () => {
    const extra = ['Batch-Grade: A', 'Review-Of: impl', 'Batch-Kind: test-only', 'Batch-Order: impl-first', 'Fix-By: impl', 'Finding: RV-01'];
    const cases = ['build', 'qa'].flatMap((role) => extra.map((line) => ({ role, line, key: line.split(':')[0], id: `BAT-9-${role}-${line.split(':')[0]}` })));
    await fails(
      cases.map(({ role, line, id }) => c(role, id, role === 'build' ? src(id) : qaDoc(id), { more: [line] })),
      cases.map(({ role, id }) => (role === 'build' ? buildLine(id, 1, 1, 0, 0) : qaLine(id, 1, 0, 1, 0))),
      cases.map(({ key, id }, at) => ({ check: '꼬리말', batch: id, at, words: [word(key)] })),
    );
  });

  test('RB-09 새 절차 묶음에도 Batch·Agent-Session 꼬리말, 합치기 금지, record의 문서만 규칙이 그대로다', async () => {
    const [noSession, noBatch, merged, rec] = ['BAT-901', 'BAT-902', 'BAT-903', 'BAT-904'];
    await fails(
      [
        c('build', noSession, src(noSession), { omit: 'Agent-Session' }),
        c('qa', noBatch, tst(noBatch), { omit: 'Batch' }),
        c('build', merged, src(merged), { merge: c('build', merged, tst(merged)) }),
        c('build', rec, src(rec)), c('record', rec, { 'docs/PROGRESS.md': '글\n', 'services/rec/src/y.ts': '1;\n' }),
      ],
      [buildLine(noSession, 1, 1, 0, 0), buildLine(merged, 2, 2, 0, 0), buildLine(rec, 2, 1, 0, 1)],
      [
        { check: '꼬리말', batch: noSession, at: 0, words: [word('Agent-Session')] },
        { check: '꼬리말', batch: '-', at: 1, words: [word('Batch')] },
        { check: '범위', batch: merged, at: 2, words: ['합치기 커밋'] },
        { check: '코드 경로', batch: rec, at: 4, words: ['services/rec/src/y.ts'] },
      ],
    );
  });

  // ---- RB-10 ----

  // 그 묶음의 묶음 줄과 실패 줄. 앞에 다른 커밋이 끼면 해시가 달라지므로 해시는 그 묶음 안의 몇 번째 커밋인지로 바꾼다
  function linesOf(r, id, list) {
    const own = r.shas.filter((_, i) => list[i].message.includes(`\nBatch: ${id}\n`));
    const summary = r.summaries.filter((l) => l.startsWith(`묶음 ${id}: `));
    return [...summary, ...r.fails.filter((f) => f.batch === id).map((f) => `[${f.check}] ${f.sha === '-' ? '-' : `커밋 ${own.findIndex((s) => s.startsWith(f.sha))}`} ${f.reason}`)];
  }

  test('RB-10 맞는 지난 절차 묶음은 새 묶음과 섞여도 같은 줄로 통과하고, record만 있는 묶음은 기록만이다', async () => {
    const old = 'BAT-1002';
    await passes(oldBatch(old), [oldLine(old)]);
    const [plan, tests, review, impl] = oldBatch(old);
    await passes(
      [
        plan, c('build', 'BAT-1003', src('BAT-1003')), tests, review, c('qa', 'BAT-1003', qaDoc('BAT-1003')), impl,
        c('record', 'BAT-1004', { 'docs/PROGRESS.md': '글\n' }),
      ],
      [oldLine(old), qaLine('BAT-1003', 2, 1, 1, 0), '묶음 BAT-1004: 기록만 커밋 1개(plan 0·test 0·impl 0·review 0·review-fix 0·verify 0·record 1·doc 0)'],
    );
  });

  test('RB-10 틀린 지난 절차 묶음의 줄과 실패는 새 묶음이 섞여도 같다', async () => {
    const bad = 'BAT-1005';
    // 한 세션이 plan과 impl을 맡고, 구현이 시험보다 먼저이며 시험 파일을 바꾸고, 리뷰가 없다
    const badBatch = [
      c('plan', bad, { [planPath(bad)]: oldPlan(bad, '아직 없음') }, { session: 's-dup' }),
      c('impl', bad, { ...src(bad), ...tst(bad) }, { session: 's-dup' }),
      c('test', bad, tst(bad, '시험 2')),
    ];
    // 계획 파일이 바탕에 있는 진행 중 작업의 나머지 커밋
    const going = [c('test', 'BAT-1001', tst('BAT-1001')), c('impl', 'BAT-1001', src('BAT-1001'))];
    const alone = [...badBatch, ...going];
    const only = await check(alone);
    assert.equal(only.code, 1, only.all);
    assert.deepEqual([...new Set(only.fails.filter((f) => f.batch === bad).map((f) => f.check))].sort(), ['구성', '담당 표', '세션', '시험 파일', '차례'], only.all);
    assert.deepEqual([...new Set(only.fails.filter((f) => f.batch === 'BAT-1001').map((f) => f.check))], ['차례', '구성'], only.all);

    const mixed = [
      // 겹친 세션이 새 묶음의 build를 먼저 맡아도 지난 묶음의 [세션] 실패는 그대로다
      c('build', 'BAT-1006', src('BAT-1006'), { session: 's-dup' }),
      badBatch[0], c('build', 'BAT-1006', src('BAT-1006', '2')), badBatch[1], c('qa', 'BAT-1006', qaDoc('BAT-1006')), badBatch[2], ...going,
    ];
    const after = await check(mixed);
    assert.equal(after.code, 1, after.all);
    for (const id of [bad, 'BAT-1001']) assert.deepEqual(linesOf(after, id, mixed), linesOf(only, id, alone), after.all);
    assert.deepEqual(linesOf(after, 'BAT-1006', mixed), [qaLine('BAT-1006', 3, 2, 1, 0)], after.all);
  });

  // ---- RB-11 ----

  test('RB-11 목록 밖 Role 값의 까닭에 build와 qa가 든다', async () => {
    // Build는 대소문자가 달라 목록 밖이다
    const r = await check([c('deploy', 'BAT-1101', src('BAT-1101')), c('Build', 'BAT-1102', src('BAT-1102'))]);
    assert.equal(r.code, 1, r.all);
    const bad = r.fails.filter((f) => f.check === '꼬리말');
    assert.deepEqual(bad.map((f) => f.batch), ['BAT-1101', 'BAT-1102'], r.all);
    for (const [i, value] of ['deploy', 'Build'].entries()) {
      for (const w of [word(value), word('build'), word('qa')]) assert.match(bad[i].reason, w, r.all);
      assert.ok(r.shas[i].startsWith(bad[i].sha), r.all);
    }
  });
});
