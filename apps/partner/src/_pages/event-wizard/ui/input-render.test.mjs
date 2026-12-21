// SCR-021 공연 등록 입력의 화면(ADR-0507, 계획 WI-01~WI-03·WI-06~WI-10·WI-12·WI-14). 실제 화면 부품을 서버 그리기로 그려 사람이 보는 글·칸을 본다.
// 여기서 볼 수 없는 것(화면 검사 몫): 시각 칸이 본문 폭 768·1024·1280·1440px에서 실제로 잘리지 않는지(WI-12는 최소 너비 선언만 본다),
// Enter·[더하기]로 아티스트가 실제로 더해지는지와 후보 실패 뒤 직접 입력(WI-06), 주소 검색 실패 뒤 다른 값이 남는지(WI-03).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('./render.test.resolve.mjs', import.meta.url);
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { blankRound, emptyDraft, problemToErrors } = await import('../model/form.ts');
const { LiveWizard } = await import('./live/LiveWizard.tsx');
const { LiveStepBasic } = await import('./live/LiveStepBasic.tsx');
const { LiveStepRounds } = await import('./live/LiveStepRounds.tsx');
const { ErrorSummary } = await import('./live/fields.tsx');
const { EditProductionForm } = await import('./live/EditProductionForm.tsx');

const noop = () => undefined;
const errorOf = () => undefined;
const media = (files = new Map()) => ({ files, attach: noop, drop: noop, overflow: 0, onOverflow: noop });
const basic = (o = {}, files) => renderToStaticMarkup(createElement(LiveStepBasic, { draft: { ...emptyDraft(), ...o }, update: noop, errorOf, onApiError: noop, editorKey: 0, media: media(files) }));
const rounds = (list, errors = []) =>
  renderToStaticMarkup(createElement(LiveStepRounds, { draft: { ...emptyDraft(), rounds: list }, update: noop, errorOf: (field) => errors.find((e) => e.field === field)?.message }));

const EDIT = { title: '겨울 콘서트', genre: '콘서트', ageRating: '만 7세 이상', runningMinutes: '120', place: null, artists: [], aliases: [] };
const edit = (o = {}) =>
  renderToStaticMarkup(
    createElement(EditProductionForm, {
      detail: { place: null, requestedPlace: null },
      draft: { ...EDIT, ...o },
      placeLocked: false,
      errors: [],
      changedCount: 0,
      dirty: false,
      busy: false,
      saved: false,
      onUpdate: noop,
      onSave: noop,
      onReset: noop,
      onSearchError: noop,
    }),
  );
/** 등록과 고치기 두 화면. 고칠 때 한쪽만 바뀌지 않게 같은 단언을 둘 다에 건다 */
const BOTH = [
  ['등록', basic],
  ['고치기', edit],
];

const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** 태그 하나의 속성(이름은 소문자) */
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/ ([\w-]+)="([^"]*)"/g)].map((m) => [m[1].toLowerCase(), m[2]]));
const inputs = (html) => [...html.matchAll(/<input\b[^>]*>/g)].map((m) => attrs(m[0]));
const buttons = (html) => [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({ ...attrs(`<b${m[1]}>`), text: textOf(m[2]) }));
/** from부터 다음 to 앞까지의 HTML */
function between(html, from, to) {
  const a = html.indexOf(from);
  assert.ok(a >= 0, `'${from}'이 없다`);
  const b = html.indexOf(to, a + from.length);
  assert.ok(b >= 0, `'${from}' 뒤에 '${to}'가 없다`);
  return html.slice(a, b);
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 실제 화면이 쓰는 .tsx(live·parts). 주석은 뺀다. SearchCombo는 ?state= 미리보기 보드(StepBasic)만 쓴다 */
const sources = () =>
  ['live', 'parts'].flatMap((dir) =>
    readdirSync(new URL(`./${dir}/`, import.meta.url))
      .filter((f) => f.endsWith('.tsx') && f !== 'SearchCombo.tsx')
      .map((f) => ({ name: `${dir}/${f}`, code: read(`./${dir}/${f}`).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$|\s\/\/ .*$/gm, '') })),
  );

test('WI-01 ① 저장한 적이 없는 하단 막대에는 저장 글이 없고, 저장 시각·저장 실패 문구는 남아 있다', () => {
  const html = renderToStaticMarkup(createElement(LiveWizard));
  assert.equal(textOf(between(html, '1단계라 이전 단계가 없습니다', '<button')), '1단계라 이전 단계가 없습니다');
  assert.doesNotMatch(html, /자동으로 임시저장합니다/);
  const src = read('./live/LiveWizard.tsx');
  assert.match(src, /자동 임시저장됨/);
  assert.match(src, /이 브라우저에 임시저장하지 못했습니다/);
});

test("WI-02 ① 공연장 찾기 옆 버튼은 '직접 입력하기'이고, '새 공연장 요청' 말은 두 화면에서 사라진다", () => {
  for (const [name, render] of BOTH) assert.ok(buttons(render()).some((b) => b.text === '직접 입력하기'), `${name}: 버튼이 없다`);
  const all = sources();
  for (const { name, code } of all) assert.doesNotMatch(code, /새 공연장(을)? 요청/, name);
  assert.ok(all.some(({ code }) => /찾는 공연장이 없으면 직접 입력해 주세요/.test(code)), '후보가 없을 때 안내');
});

test('WI-03 ③ 직접 입력의 주소 칸은 읽기 전용이고 [주소 찾기]가 있으며, 이름 칸은 그대로 적을 수 있다', () => {
  for (const [name, render] of BOTH) {
    for (const address of ['', '서울 강남구 테헤란로 1']) {
      const html = render({ place: { kind: 'new', name: '새 홀', address } });
      const fields = inputs(html);
      const addressFields = fields.filter((f) => /주소/.test(`${f['aria-label'] ?? ''} ${f.placeholder ?? ''}`) || (address !== '' && f.value === address));
      assert.equal(addressFields.length, 1, `${name}: 주소 칸 수`);
      assert.ok('readonly' in addressFields[0], `${name}: 주소를 손으로 칠 수 있다`);
      assert.equal(addressFields[0].value, address);
      const nameField = fields.find((f) => f.value === '새 홀');
      assert.ok(nameField && !('readonly' in nameField), `${name}: 이름 칸`);
      assert.ok(buttons(html).some((b) => b.text === '주소 찾기'), `${name}: [주소 찾기]`);
    }
  }
});

test('WI-03 ④_WI-04 ④ 주소 찾기 부품은 화면 안에 펼치고, 싣지 못하면 다시 시도를 보인다', () => {
  const src = read('./parts/AddressSearch.tsx');
  assert.match(src, /\.embed\(/);
  assert.match(src, /다시 시도/);
});

test("WI-06 ① 아티스트는 칸 하나와 [더하기]이고 '새 이름' 버튼이 없으며, 20명이면 더 더하지 못한다", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ name: `이름${i}` }));
  for (const [name, render, from, to] of [
    ['등록', basic, 'for="w-artist"', 'for="w-genre"'],
    ['고치기', edit, 'for="e-artists"', 'for="e-aliases"'],
  ]) {
    const part = (o) => between(render(o), from, to);
    assert.equal(inputs(part()).length, 1, `${name}: 칸 수`);
    const add = (html) => buttons(html).filter((b) => b.text === '더하기');
    assert.equal(add(part()).length, 1, `${name}: [더하기]`);
    assert.ok(!buttons(part()).some((b) => b.text === '새 이름'), `${name}: '새 이름' 버튼이 남았다`);
    assert.ok('disabled' in add(part({ artists: many }))[0], `${name}: 20명이면 [더하기]를 잠근다`);
  }
});

test('WI-06 ② Enter를 받는 부품은 한글 조합을 끝내는 Enter를 거른다', () => {
  const withEnter = sources().filter(({ code }) => /['"]Enter['"]/.test(code));
  assert.ok(withEnter.length > 0);
  for (const { name, code } of withEnter) assert.match(code, /isComposing/, name);
});

const AGES = ['전체 관람가', ...Array.from({ length: 19 }, (_, i) => `만 ${i + 1}세 이상`)];
/** 관람 연령 목록의 [글, 값이 있는가, 골랐는가] */
function ageOptions(html) {
  const part = between(html, '관람 연령', '러닝타임');
  assert.equal(part.match(/<select\b/g)?.length, 1, '목록은 하나다');
  assert.deepEqual(inputs(part), [], '목록 말고 다른 입력 칸은 없다');
  return [...part.matchAll(/<option\b([^>]*)>([^<]*)</g)].map(([, a, text]) => ({ text, blank: / value=""/.test(a), selected: / selected=""/.test(a) }));
}

test('WI-07 ④ 관람 연령은 목록 하나이고 전체 관람가와 만 1~19세 이상만 고를 수 있다', () => {
  for (const [name, render] of BOTH) {
    for (const ageRating of ['', '전체 관람가', '만 7세 이상', '만 19세 이상']) {
      const options = ageOptions(render({ ageRating }));
      assert.deepEqual(options.filter((o) => !o.blank).map((o) => o.text), AGES, `${name} '${ageRating}'`);
      const chosen = options.filter((o) => o.selected);
      assert.equal(chosen.length, 1, `${name} '${ageRating}': 고른 줄`);
      assert.ok(ageRating === '' ? chosen[0].blank : chosen[0].text === ageRating, `${name} '${ageRating}'`);
    }
  }
});

test('WI-07 ⑤ 등록 정보 고치기는 고를 수 있는 꼴이 아닌 옛 값을 고른 채로 보인다', () => {
  const old = '미취학 아동 입장 불가';
  const options = ageOptions(edit({ ageRating: old }));
  assert.deepEqual(options.filter((o) => o.selected).map((o) => o.text), [old]);
  assert.deepEqual(options.filter((o) => !o.blank && o.text !== old).map((o) => o.text), AGES);
});

test("WI-08 ① 러닝타임은 숫자 자판 칸이고 바로 뒤에 '분'이 붙는다", () => {
  for (const [name, render, id] of [
    ['등록', basic, 'w-run'],
    ['고치기', edit, 'e-runningMinutes'],
  ]) {
    const html = render({ runningMinutes: '120' });
    const field = inputs(html).find((f) => f.id === id);
    assert.equal(field?.value, '120', name);
    assert.ok(field.inputmode === 'numeric' || field.type === 'number', `${name}: 숫자 칸`);
    const after = html.slice(html.indexOf(`id="${id}"`));
    assert.match(textOf(after.slice(after.indexOf('>') + 1)), /^분/, name);
  }
});

/** 검사를 통과한 고른 파일 */
const file = (name, width, height) => ({ file: { name }, preview: `blob:${name}`, fileIssue: null, size: { width, height } });
const rowOf = (html, alt) => {
  const row = html.match(/<li\b[\s\S]*?<\/li>/g)?.find((li) => li.includes(`value="${alt}"`));
  assert.ok(row, `'${alt}' 줄이 없다`);
  return row;
};
const canMove = (row, label) => buttons(row).some((b) => b.text === label && !('disabled' in b));

test('WI-09 ① 상세만 고르거나 먼저 골라도 그 줄은 포스터가 아니고 포스터 크기 기준에 걸리지 않는다', () => {
  // 가로형 1,200×800은 상세로는 맞고 포스터로는 틀리다
  const detail = { key: 'd', kind: 'DETAIL', alt: '상세 글' };
  const files = new Map([
    ['d', file('d.png', 1200, 800)],
    ['p', file('p.png', 800, 1000)],
  ]);
  for (const images of [[detail], [detail, { key: 'p', kind: 'POSTER', alt: '포스터 글' }]]) {
    const html = basic({ images }, files);
    assert.doesNotMatch(textOf(rowOf(html, '상세 글')), /포스터/);
    assert.doesNotMatch(html, /첫 이미지가 포스터/);
  }
});

test('WI-09 ② 상세 이미지만 순서를 바꿀 수 있다', () => {
  const images = [
    { key: 'p', kind: 'POSTER', alt: '포스터 글' },
    { key: 'a', kind: 'DETAIL', alt: '상세 하나' },
    { key: 'b', kind: 'DETAIL', alt: '상세 둘' },
  ];
  const html = basic({ images }, new Map(images.map((x) => [x.key, file(`${x.key}.png`, 800, 1000)])));
  const moves = (alt) => [canMove(rowOf(html, alt), '위로'), canMove(rowOf(html, alt), '아래로')];
  assert.deepEqual(moves('포스터 글'), [false, false]);
  assert.deepEqual(moves('상세 하나'), [false, true]);
  assert.deepEqual(moves('상세 둘'), [true, false]);
});

test('WI-09 ③ 등록 뒤 결과 화면도 첫 줄이 아니라 종류로 포스터를 가른다', () => {
  assert.doesNotMatch(read('./live/LiveWizard.tsx'), /images\[0\]|\bi === 0/);
});

test("WI-10 ① 포스터 칸과 상세 이미지 칸이 저마다 '판매 승인 요청에 필요'라고 알린다", () => {
  assert.equal(textOf(basic()).match(/판매 승인 요청에 필요/g)?.length, 2);
});

test('WI-12 ① 시각 칸 차례는 공연 시작 → 공연 종료 예정 → 입장 시작 → 오픈 시각이다', () => {
  const ids = inputs(rounds([blankRound('r1')])).filter((f) => f.type === 'datetime-local').map((f) => f.id);
  assert.deepEqual(ids, ['r-0-startsAt', 'r-0-endsAt', 'r-0-entryOpensAt', 'r-0-openAt']);
});

test('WI-12 ② 시각 칸에 최소 너비 260px 이상을 선언한다(실제로 잘리지 않는지는 화면 검사가 본다)', () => {
  const m = /(?:min-w-\[|min-width:\s*|minmax\((?:min\()?)(\d+)px/.exec(rounds([blankRound('r1')]));
  assert.ok(m, '최소 너비 선언이 없다');
  assert.ok(Number(m[1]) >= 260, `최소 너비 ${m[1]}px`);
});

test('WI-13 ⑧ 실제 위저드가 자동 채움과 기준 함수를 부른다', () => {
  const live = sources().filter(({ name }) => name.startsWith('live/'));
  for (const re of [/fillRoundTimes\(/, /nextTimeBasis\(/]) assert.ok(live.some(({ code }) => re.test(code)), String(re));
});

test('WI-14 ③ 회차마다 판매 종료(공연 시작 24시간 전)를 한국 시각으로 보이고, 시작이 비면 깨진 값을 보이지 않는다', () => {
  const text = textOf(rounds([{ ...blankRound('r1'), startsAt: '2026-12-24T19:00' }, { ...blankRound('r2'), startsAt: '2027-01-01T00:30' }]));
  const second = text.indexOf('2회차');
  assert.ok(second > 0);
  assert.match(text.slice(0, second), /판매 종료.{0,30}12.{0,5}23.{0,12}(19:00|오후 0?7:00)/);
  assert.match(text.slice(second), /판매 종료.{0,30}12.{0,5}31.{0,12}(00:30|오전 (12|0?0):30)/);
  assert.doesNotMatch(textOf(rounds([blankRound('r1')])), /NaN|Invalid|undefined/);
});

test("WI-15 ⑥ 서버만 거절한 회차는 시각 칸이 아니라 그 회차 머리에 알리고, 오류 요약의 링크가 그 머리로 간다", () => {
  const errors = problemToErrors({ status: 422, type: 'event-schedule-invalid', extensions: { eventIndex: 1 } });
  const html = rounds([blankRound('r1'), blankRound('r2')], errors);
  const [, first, second] = html.split(/role="group"/);
  const MESSAGE = /회차 시각을 다시 확인해 주세요/;
  assert.doesNotMatch(first, MESSAGE);
  assert.match(second.slice(0, second.indexOf('<input')), MESSAGE);
  assert.doesNotMatch(second.slice(second.indexOf('<input')), MESSAGE);
  assert.doesNotMatch(html, /aria-invalid="true"/);
  const summary = renderToStaticMarkup(createElement(ErrorSummary, { errors, refCallback: noop }));
  assert.match(textOf(summary), /2회차: 회차 시각을 다시 확인해 주세요/);
  const target = /href="#([^"]+)"/.exec(summary)?.[1];
  assert.ok(target && second.slice(0, second.indexOf('<input')).includes(`id="${target}"`), `요약 링크 ${target}`);
});
