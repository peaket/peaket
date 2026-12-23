// SCR-021 새 공연 등록의 시각 자동 채움과 두 이미지 칸을 실제 위저드에서 넣어 본다(ADR-0507, 계획 WI-09·WI-10·WI-12·WI-13).
// 규칙의 경계 값은 model/의 시험이 본다. 여기서는 그 값이 칸과 임시저장, 서버로 간 요청에 닿는지를 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodies, byId, CREATE, describe, draftOf, group, hasRow, ID, IMAGES, ok, openNew, pick, png, press, roundOf, rowOf, sameWidthRule, savedDraft, textOf, type, uploads, valueOf } from './wizard.test.screen.mjs';

const cell = (i, name) => `r-${i}-${name}`;
/** 회차의 [종료 예정, 입장 시작] 칸에 보이는 값 */
const auto = (s, i = 0) => [valueOf(s, cell(i, 'endsAt')), valueOf(s, cell(i, 'entryOpensAt'))];
const savedTimes = async (s) => (await savedDraft(s)).rounds.map((r) => [r.endsAt, r.entryOpensAt]);
/** 1단계가 다 찬 임시저장으로 열어 2단계(회차)로 간다 */
async function atRounds(t, rounds = [roundOf()], o = {}) {
  const s = await openNew(t, { draft: draftOf({ rounds, ...o }) });
  await press(s, '다음');
  byId(s, cell(0, 'startsAt'));
  return s;
}
/** 1단계로 돌아가 러닝타임을 바꾸고 다시 2단계로 온다 */
async function changeRunning(s, value) {
  await press(s, '이전');
  await type(s, 'w-run', value);
  await press(s, '다음');
}
const FILLED = roundOf({ startsAt: '2099-12-24T19:00', endsAt: '2099-12-24T21:00', entryOpensAt: '2099-12-24T18:00' });

test('WI-13 ⑧ 공연 시작을 넣으면 종료 예정과 입장 시작 칸이 차고 임시저장에도 들어간다', async (t) => {
  const s = await atRounds(t);
  await type(s, cell(0, 'startsAt'), '2099-12-24T19:00');
  assert.deepEqual(auto(s), ['2099-12-24T21:00', '2099-12-24T18:00']);
  assert.deepEqual(await savedTimes(s), [['2099-12-24T21:00', '2099-12-24T18:00']]);
});

test('WI-13 ⑫ 1단계에서 러닝타임을 바꾸면 모든 회차의 손대지 않은 종료 예정만 따라간다', async (t) => {
  const s = await atRounds(t, [roundOf(), roundOf({ key: 'r2' })]);
  await type(s, cell(0, 'startsAt'), '2099-12-24T19:00');
  await type(s, cell(1, 'startsAt'), '2099-12-25T19:00');
  await type(s, cell(1, 'endsAt'), '2099-12-25T22:30');
  await changeRunning(s, '150');
  assert.deepEqual([auto(s, 0), auto(s, 1)], [['2099-12-24T21:30', '2099-12-24T18:00'], ['2099-12-25T22:30', '2099-12-25T18:00']]);
  assert.deepEqual(await savedTimes(s), [['2099-12-24T21:30', '2099-12-24T18:00'], ['2099-12-25T22:30', '2099-12-25T18:00']]);
});

test('WI-13 ⑬ 임시저장을 되돌린 뒤에도 손대지 않은 칸은 공연 시작과 러닝타임을 따라가고, 사람이 고쳤던 칸은 남는다', async (t) => {
  const s = await atRounds(t, [FILLED, { ...FILLED, key: 'r2', endsAt: '2099-12-24T22:00' }]);
  await type(s, cell(0, 'startsAt'), '2099-12-26T20:00');
  await type(s, cell(1, 'startsAt'), '2099-12-26T20:00');
  assert.deepEqual([auto(s, 0), auto(s, 1)], [['2099-12-26T22:00', '2099-12-26T19:00'], ['2099-12-24T22:00', '2099-12-26T19:00']]);
  const again = await atRounds(t, [FILLED]);
  await changeRunning(again, '90');
  assert.deepEqual(auto(again), ['2099-12-24T20:30', '2099-12-24T18:00']);
});

test('WI-13 ⑭ 사람이 지운 칸은 그 순간에도 다른 칸을 고칠 때도 다시 채우지 않고, 공연 시작을 바꾸면 그때 채운다', async (t) => {
  const s = await atRounds(t, [FILLED]);
  await type(s, cell(0, 'endsAt'), '');
  assert.deepEqual(auto(s), ['', '2099-12-24T18:00']);
  await type(s, cell(0, 'entryOpensAt'), '');
  assert.deepEqual(auto(s), ['', '']);
  await type(s, cell(0, 'openAt'), '2099-12-01T20:00');
  assert.deepEqual(auto(s), ['', '']);
  await type(s, cell(0, 'startsAt'), '2099-12-26T20:00');
  assert.deepEqual(auto(s), ['2099-12-26T22:00', '2099-12-26T19:00']);
});

test('WI-13 ⑮ 공연 시작을 지운 채 앞 회차를 빼고 다시 적어도 손대지 않은 칸은 제 회차의 값으로 따라간다', async (t) => {
  const s = await atRounds(t, [{ ...FILLED, startsAt: '2099-12-20T10:00', endsAt: '2099-12-20T12:00', entryOpensAt: '2099-12-20T09:00' }, { ...FILLED, key: 'r2' }]);
  await type(s, cell(0, 'startsAt'), '2099-12-21T10:00');
  assert.deepEqual(auto(s), ['2099-12-21T12:00', '2099-12-21T09:00']);
  await type(s, cell(1, 'startsAt'), '');
  await press(s, '1회차 빼기');
  assert.deepEqual(auto(s), ['2099-12-24T21:00', '2099-12-24T18:00']);
  await type(s, cell(0, 'startsAt'), '2099-12-26T20:00');
  assert.deepEqual(auto(s), ['2099-12-26T22:00', '2099-12-26T19:00']);
});

test('WI-12 ② 시각 칸 넷은 저마다 최소 260px이고, 자리가 모자라면 줄을 바꾸며 열 수를 못 박지 않는다', async (t) => {
  // 선언만 본다. 본문 폭 768·1024·1280·1440px에서 실제로 잘리지 않는지는 구현 뒤 브라우저로 잰다(계획 §5)
  sameWidthRule(await atRounds(t), ['startsAt', 'endsAt', 'entryOpensAt', 'openAt'].map((name) => cell(0, name)));
});

/* ---------- 이미지 ---------- */

const WIDE = () => png('wide.png', 1200, 800);
const TALL = (name = 'tall.png') => png(name, 800, 1000);
const kinds = async (s) => (await savedDraft(s)).images.map((x) => [x.kind, x.alt]);
const onStep1 = (s) => s.all((n) => n.id === 'w-title').length === 1;

test('WI-09 ⑬ 두 칸에서 고른 파일은 저마다 그 칸의 줄이 되고, 상세를 먼저 골라도 포스터가 되지 않는다', async (t) => {
  const s = await openNew(t, { draft: draftOf() });
  await pick(s, '상세 이미지', WIDE());
  await describe(s, '상세 이미지', 'wide.png', '상세 글');
  assert.deepEqual(await kinds(s), [['DETAIL', '상세 글']]);
  assert.equal(hasRow(s, '포스터', 'wide.png'), false);
  await pick(s, '포스터', TALL());
  await describe(s, '포스터', 'tall.png', '포스터 글');
  assert.equal(hasRow(s, '상세 이미지', 'tall.png'), false);
  assert.deepEqual((await kinds(s)).sort(), [['DETAIL', '상세 글'], ['POSTER', '포스터 글']]);
});

test('WI-09 ⑭ [다음]은 줄 차례가 아니라 종류로 이미지를 본다. 가로형은 상세로는 넘어가고 포스터로는 막힌다', async (t) => {
  const s = await openNew(t, { draft: draftOf() });
  await pick(s, '상세 이미지', WIDE());
  await describe(s, '상세 이미지', 'wide.png', '상세 글');
  await press(s, '다음');
  assert.equal(onStep1(s), false, `상세만 고르면 넘어가야 한다: ${s.alerts()}`);
  await press(s, '이전');
  await pick(s, '포스터', TALL());
  await describe(s, '포스터', 'tall.png', '포스터 글');
  await press(s, '다음');
  assert.equal(onStep1(s), false, `상세를 먼저 고른 두 장이 맞으면 넘어가야 한다: ${s.alerts()}`);

  const bad = await openNew(t, { draft: draftOf() });
  await pick(bad, '상세 이미지', TALL('detail.png'));
  await describe(bad, '상세 이미지', 'detail.png', '상세 글');
  await pick(bad, '포스터', WIDE());
  await describe(bad, '포스터', 'wide.png', '포스터 글');
  const POSTER_RULE = /포스터는 가로 800px, 세로 1,000px 이상인 세로형/;
  assert.match(textOf(rowOf(bad, '포스터', 'wide.png')), POSTER_RULE);
  assert.doesNotMatch(textOf(rowOf(bad, '상세 이미지', 'detail.png')), POSTER_RULE);
  await press(bad, '다음');
  assert.equal(onStep1(bad), true);
  assert.match(bad.alerts(), POSTER_RULE);
});

test('WI-09 ⑯ 상세 이미지의 순서 버튼과 빼기가 임시저장에 닿는다', async (t) => {
  const s = await openNew(t, { draft: draftOf() });
  await pick(s, '상세 이미지', TALL('a.png'), TALL('b.png'));
  await describe(s, '상세 이미지', 'a.png', 'A');
  await describe(s, '상세 이미지', 'b.png', 'B');
  await press(s, 'b.png 위로 이동');
  assert.deepEqual(await kinds(s), [['DETAIL', 'B'], ['DETAIL', 'A']]);
  await press(s, 'b.png 빼기');
  assert.deepEqual(await kinds(s), [['DETAIL', 'A']]);
});

test('WI-09 ⑮ 상세 10장을 채워도 포스터는 고를 수 있고, 넘친 상세는 놓지 않고 알린다', async (t) => {
  const s = await openNew(t, { draft: draftOf() });
  await pick(s, '상세 이미지', ...Array.from({ length: 12 }, (_, i) => TALL(`d${i}.png`)));
  assert.equal((await kinds(s)).length, 10);
  assert.match(textOf(group(s, '상세 이미지')), /10장까지 올릴 수 있습니다/);
  await pick(s, '포스터', TALL());
  assert.equal((await kinds(s)).filter(([kind]) => kind === 'POSTER').length, 1);
});

test('WI-09 ③ 등록하면 포스터를 먼저 POSTER로, 상세를 고른 차례로 DETAIL로 올리고, 결과도 종류로 보인다', async (t) => {
  const round = roundOf({ openAt: '2099-12-01T20:00', startsAt: '2099-12-24T19:00', endsAt: '2099-12-24T21:00', entryOpensAt: '2099-12-24T18:00' });
  const s = await openNew(t, { draft: draftOf({ rounds: [round] }), routes: { [CREATE]: ok({ productionId: ID, eventIds: ['e1'], warnings: [] }), [IMAGES]: ok({}) } });
  await pick(s, '상세 이미지', TALL('a.png'), TALL('b.png'));
  await pick(s, '포스터', TALL('p.png'));
  for (const [slot, name] of [['상세 이미지', 'a.png'], ['상세 이미지', 'b.png'], ['포스터', 'p.png']]) await describe(s, slot, name, `${name} 글`);
  for (let step = 1; step < 4; step += 1) await press(s, '다음');
  await press(s, '공연 등록');
  assert.equal(bodies(s, CREATE).length, 1, `등록하지 못했다: ${s.alerts()}`);
  await s.until(() => (s.text().match(/올림 완료/g) ?? []).length === 3, '세 장을 모두 올림');
  assert.deepEqual(await uploads(s), [
    { file: 'p.png', kind: 'POSTER', order: null, alt: 'p.png 글' },
    { file: 'a.png', kind: 'DETAIL', order: 0, alt: 'a.png 글' },
    { file: 'b.png', kind: 'DETAIL', order: 1, alt: 'b.png 글' },
  ]);
  for (const [name, kind, other] of [['p.png', '포스터', '상세'], ['a.png', '상세', '포스터'], ['b.png', '상세', '포스터']]) {
    const row = s.all((n) => n.tag === 'li' && textOf(n).includes(name))[0];
    assert.ok(textOf(row).includes(kind) && !textOf(row).includes(other), textOf(row));
  }
  assert.doesNotMatch(s.text(), /포스터가 있어야 합니다/);
});

test('WI-10 ③ 상세만 올린 공연은 포스터가 모자란다고 알린다', async (t) => {
  const round = roundOf({ openAt: '2099-12-01T20:00', startsAt: '2099-12-24T19:00', endsAt: '2099-12-24T21:00', entryOpensAt: '2099-12-24T18:00' });
  const s = await openNew(t, { draft: draftOf({ rounds: [round] }), routes: { [CREATE]: ok({ productionId: ID, eventIds: ['e1'], warnings: [] }), [IMAGES]: ok({}) } });
  await pick(s, '상세 이미지', TALL('a.png'));
  await describe(s, '상세 이미지', 'a.png', '상세 글');
  for (let step = 1; step < 4; step += 1) await press(s, '다음');
  await press(s, '공연 등록');
  await s.until(() => /올림 완료/.test(s.text()), '올림');
  assert.deepEqual((await uploads(s)).map((x) => x.kind), ['DETAIL']);
  assert.match(s.text(), /판매 승인을 요청하려면[^.]*포스터/);
});
