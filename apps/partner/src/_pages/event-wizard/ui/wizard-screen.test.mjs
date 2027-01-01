// SCR-021 새 공연 등록의 시각 자동 채움과 두 이미지 칸을 실제 위저드에서 넣어 본다(ADR-0507, 계획 WI-09·WI-10·WI-12·WI-13).
// 규칙의 경계 값은 model/의 시험이 본다. 여기서는 그 값이 칸과 임시저장, 서버로 간 요청에 닿는지를 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCOUNT_KEY, bodies, byId, CREATE, describe, draftDb, draftOf, emptyDraftDb, group, hasRow, ID, IMAGES, ok, openNew, pick, png, press, recordOf, roundOf, rowOf, openWizard, flat, sameWidthRule, savedDraft, status, textOf, type, uploads, valueOf } from './wizard.test.screen.mjs';
import { toAccountContent } from '../../../features/partner-draft/model/account-content.ts';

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

const barText = (s) => s.all((n) => n.getAttribute('role') === 'status').map(textOf).join(' ');

test('WI-01 ① ADR-0607 PD-10 저장한 적이 없는 하단 막대에는 저장 글이 없고, 저장하면 이 브라우저에 저장한 때를, 못 하면 못 했다고 말한다', async (t) => {
  const s = await openNew(t);
  assert.doesNotMatch(barText(s), /저장/);
  await type(s, 'w-title', '새 공연');
  assert.equal((await savedDraft(s)).title, '새 공연');
  assert.match(barText(s), /이 브라우저에 자동 저장됨 \d\d:\d\d/);

  // 계정을 읽지 못하면 누구 것인지 몰라 저장하지 않고, 저장하지 못했다고 말한다
  const unknown = await openNew(t, { routes: { 'GET /v1/partner/auth/sessions/me': new Response('{}', { status: 503 }) } });
  await type(unknown, 'w-title', '주인 없는 공연');
  await press(unknown, '임시저장');
  assert.match(barText(unknown), /이 브라우저에 자동 저장하지 못했습니다/);
  assert.deepEqual(await draftDb.list(''), []);
});

/** 다른 때 쓰던 초안이 있는 브라우저에서 새 탭으로 연다 */
async function openWithDrafts(t, records) {
  const s = await openNew(t);
  await s.leave();
  await emptyDraftDb();
  for (const r of records) await draftDb.put(r);
  const again = await openWizard(t, { pathname: '/events/new', props: { mode: 'new', path: '/events/new', searchParams: {} }, storage: { 'peaket.partner.wizard-draft.v1': '{"v":1}' } });
  await again.until(() => /저장하지 않은 작업이 있습니다/.test(again.text()) || again.all((n) => n.id === 'w-title').length === 1, '초안 고르기나 등록 화면');
  return again;
}
const button = (s, label) => s.all((n) => n.tag === 'button' && n.getAttribute('aria-label') === label)[0];

test('ADR-0607 PD-11 다른 때 쓰던 초안은 저절로 열지 않고 고르게 하며, 이어서 하면 그 내용이고 버리면 지워진다. 계정이 없던 옛 초안은 지운다', async (t) => {
  const mine = [recordOf(draftOf({ title: '첫 공연' }), { draftId: 'a', key: `${ACCOUNT_KEY}/a` }), recordOf(draftOf({ title: '둘째 공연' }), { draftId: 'b', key: `${ACCOUNT_KEY}/b` })];
  const s = await openWithDrafts(t, mine);
  assert.match(s.text(), /첫 공연/);
  assert.equal(s.localStorage.getItem('peaket.partner.wizard-draft.v1'), null);
  await s.click(button(s, '첫 공연 버리기'));
  await s.until(() => !/첫 공연/.test(s.text()), '버린 초안');
  assert.deepEqual((await draftDb.list(ACCOUNT_KEY)).map((r) => r.draftId), ['b']);
  await s.click(button(s, '둘째 공연 이어서 하기'));
  await s.until(() => s.all((n) => n.id === 'w-title').length === 1, '등록 화면');
  assert.equal(valueOf(s, 'w-title'), '둘째 공연');
});

test('ADR-0607 PD-12 다른 계정의 초안은 고르기에도 나오지 않는다', async (t) => {
  const theirs = 'B'.repeat(22);
  const s = await openWithDrafts(t, [recordOf(draftOf({ title: '남의 공연' }), { accountKey: theirs, key: `${theirs}/draft-1` })]);
  assert.equal(valueOf(s, 'w-title'), '');
  assert.doesNotMatch(s.text(), /남의 공연/);
});

test('ADR-0607 PD-13 고른 이미지도 새로고침 뒤 그대로 있고, 뺀 이미지는 저장에서도 빠진다', async (t) => {
  const s = await openNew(t);
  await pick(s, '포스터', png('poster.png', 1200, 1600));
  await savedDraft(s);
  const [saved] = await draftDb.list(ACCOUNT_KEY);
  assert.deepEqual([...(await draftDb.files(saved.key)).values()].map((f) => f.name), ['poster.png']);
  await s.leave();
  const again = await openWizard(t, { pathname: '/events/new', props: { mode: 'new', path: '/events/new', searchParams: {} }, tab: { 'peaket.partner.draft-session': saved.draftId } });
  await again.until(() => again.all((n) => n.id === 'w-title').length === 1, '등록 화면');
  await again.settle();
  assert.ok(hasRow(again, '포스터', 'poster.png'));
  await again.click(flat(rowOf(again, '포스터', 'poster.png')).find((n) => n.tag === 'button' && /빼기/.test(`${n.getAttribute('aria-label') ?? ''}${textOf(n)}`)));
  await again.settle();
  assert.equal((await draftDb.files(saved.key)).size, 0);
});

/* ---------- 등록하면서 좌석맵 저장(ADR-0607 결정 8) ---------- */

const SEATMAP = `PUT /v1/partner/productions/${ID}/seatmap`;
const READY_ROUND = roundOf({ openAt: '2099-12-01T20:00', startsAt: '2099-12-24T19:00', endsAt: '2099-12-24T21:00', entryOpensAt: '2099-12-24T18:00' });
const seatmapOf = (price = 1000) => ({
  version: 0,
  doc: {
    canvas: { width: 1000, height: 800 }, stage: [], order: ['s1'], priceTiers: [{ tierId: 't1', name: 'R석', price }],
    sections: { s1: { sectionId: 's1', name: 'A', tierId: 't1', shape: { kind: 'RECT', points: [[0, 0], [500, 0], [500, 300], [0, 300]] }, seats: [{ seatId: 'new-1', row: '1', number: 1, x: 50, y: 50 }] } },
  },
});
const CREATED = ok({ productionId: ID, eventIds: ['e1'], warnings: [] });
/** 이 탭이 쓰던 초안에 좌석맵까지 있는 채로 연다 */
async function openRegistered(t, { seatmap = seatmapOf(), routes = {}, record = {} } = {}) {
  const first = await openNew(t);
  await first.leave();
  await emptyDraftDb();
  await draftDb.put(recordOf(draftOf({ rounds: [READY_ROUND] }), { ...(seatmap ? { seatmap } : {}), ...record }));
  return openWizard(t, { pathname: '/events/new', props: { mode: 'new', path: '/events/new', searchParams: {} }, tab: { 'peaket.partner.draft-session': 'draft-1' }, routes: { [CREATE]: CREATED, ...routes } });
}
async function submit(s) {
  await s.until(() => s.all((n) => n.id === 'w-title').length === 1, '등록 화면');
  // 3단계는 캔버스가 있어 이 도우미가 그리지 못한다. 거치기만 한다
  for (let step = 1; step < 4; step += 1) await press(s, '다음');
  await press(s, '공연 등록');
}
const emptied = async () => (await draftDb.list(ACCOUNT_KEY)).length === 0;

test('ADR-0637 PD-14 공연과 좌석맵을 한 요청으로 등록하고, 모두 끝나면 초안을 지운다', async (t) => {
  const s = await openRegistered(t);
  await submit(s);
  await s.until(() => /좌석맵과 가격 등급을 저장했습니다/.test(s.text()), '등록');
  const writes = s.server.calls.filter((c) => /productions/.test(c.path) && c.method !== 'GET');
  assert.deepEqual(writes.map((c) => c.method), ['POST']);
  const { seatmap } = JSON.parse(writes[0].body);
  assert.deepEqual([seatmap.layoutVersion, seatmap.sections[0].seats.length], [0, 1]);
  await s.settle();
  assert.ok(await emptied());
});

test('ADR-0637 PD-15 좌석맵 때문에 거절되면 등록했다고 말하지 않고 3단계에서 까닭을 알리며, 초안은 그대로 남는다', async (t) => {
  const invalid = { result: { ok: false, errors: [{ line: 0, field: 'sections[0].seats[0]', code: 'DUPLICATE_SEAT' }], warnings: [] } };
  for (const [answer, why] of [
    [status(422, 'seatmap-invalid', {}, invalid), /고칠 곳이 있어 공연도 등록하지 않았습니다.*좌석 번호가 겹칩니다/],
    [status(409, 'feature-off'), /아직 열지 않은 기능이라 공연도 등록하지 않았습니다/],
    [status(413), /너무 커서 공연도 등록하지 않았습니다/],
  ]) {
    const s = await openRegistered(t, { routes: { [CREATE]: answer } });
    await submit(s);
    await s.until(() => why.test(s.text()), String(why));
    assert.doesNotMatch(s.text(), /초안으로 등록했습니다/);
    assert.equal(s.all((n) => n.id === 'h-seat').length, 1);
    assert.equal(await emptied(), false);
    await s.leave();
  }
});

test('ADR-0607 PD-16 등록만 끝난 초안을 다시 열면 남은 일만 보이고, 앞서 닿은 저장(412)은 저장된 것으로 본다', async (t) => {
  const s = await openRegistered(t, { record: { registered: { productionId: ID, eventIds: ['e1'], hasSeatmap: false, imageKeys: [] } }, routes: { [SEATMAP]: status(412) } });
  await s.until(() => /공연을 초안으로 등록했습니다/.test(s.text()), '남은 일');
  assert.equal(s.all((n) => n.id === 'w-title').length, 0);
  await press(s, '좌석맵 다시 저장');
  await s.until(() => /좌석맵과 가격 등급을 저장했습니다/.test(s.text()), '저장된 것으로 봄');
  assert.equal(s.server.count('POST', '/v1/partner/productions'), 0);
  // 끝난 초안은 화면이 뒤에서 지운다. 기다리지 않으면 늦은 지우기가 다음 시험의 같은 초안을 지운다
  await s.settle();
  assert.ok(await emptied());
});

test('ADR-0607 PD-17 가격이 빈 등급처럼 저장할 수 없는 좌석맵이면 공연을 만들기 전에 3단계에서 막는다', async (t) => {
  const s = await openRegistered(t, { seatmap: seatmapOf(null) });
  await submit(s);
  await s.until(() => s.alerts() !== '' || /가격/.test(s.text()), '좌석맵 오류');
  assert.equal(s.server.count('POST', '/v1/partner/productions'), 0);
  assert.equal(await emptied(), false);
});

test('ADR-0607 PD-18 좌석맵을 만들지 않고도 등록되고, 뒤에 만들라고 알린다', async (t) => {
  const s = await openRegistered(t, { seatmap: null });
  await submit(s);
  await s.until(() => /판매 승인을 요청하려면 좌석맵이 있어야 합니다/.test(s.text()), '안내');
  assert.equal(s.server.calls.some((c) => c.method === 'PUT'), false);
});

/* ---------- 내 계정에 임시저장(ADR-0607 결정 3~6) ---------- */

const SERVER_DRAFT = '0190f3a1-7c2e-7a00-8000-000000000901';
const DRAFT = `/v1/partner/drafts/${SERVER_DRAFT}`;
const SAVED_AT = '2026-12-27T05:20:00.000Z';
const headOf = (o = {}) => ({ draftId: SERVER_DRAFT, title: '회사에서 쓴 공연', step: 4, productionId: null, hasSeatmap: false, version: 3, updatedAt: SAVED_AT, expiresAt: '2027-03-27T05:20:00.000Z', images: [], ...o });
const accountDraftOf = (draft, o = {}) => ok({ ...headOf(o), content: { wizard: { v: 1, draft } } });
/** 공연 관리의 '작성 중'에서 이어서 하기를 눌러 온다 */
async function openAccount(t, { local, routes = {} } = {}) {
  const first = await openNew(t);
  await first.leave();
  await emptyDraftDb();
  if (local) await draftDb.put({ ...local, draftId: SERVER_DRAFT, key: `${ACCOUNT_KEY}/${SERVER_DRAFT}` });
  return openWizard(t, { pathname: '/events/new', props: { mode: 'new', path: '/events/new', searchParams: { draft: SERVER_DRAFT } }, routes });
}

test('ADR-0607 PD-56 [임시저장]을 누르면 내 계정에 저장한 때를 말하고, 더 고치면 저장하지 않은 변경이 있다고 한다', async (t) => {
  const s = await openNew(t);
  await type(s, 'w-title', '새 공연');
  const { draftId } = (await draftDb.list(ACCOUNT_KEY))[0] ?? (await savedDraft(s), (await draftDb.list(ACCOUNT_KEY))[0]);
  s.server.routes[`PUT /v1/partner/drafts/${draftId}`] = ok({ draftId, version: 1, updatedAt: SAVED_AT, expiresAt: SAVED_AT, images: [] });
  await press(s, '임시저장');
  await s.until(() => /내 계정에 임시저장됨 14:20/.test(barText(s)), '계정 저장');
  const [put] = s.server.calls.filter((c) => c.method === 'PUT');
  assert.equal(put.headers['if-match'], '"0"');
  assert.equal(JSON.parse(put.body).content.wizard.draft.title, '새 공연');
  await type(s, 'w-title', '새 공연 2');
  assert.match(barText(s), /계정에 저장하지 않은 변경이 있습니다/);
});

test('ADR-0607 PD-57 다른 컴퓨터에서 저장한 초안을 보던 단계에서 이어서 하고, 등록하면 이미지를 다시 올리지 않고 옮긴 뒤 계정의 초안도 지운다', async (t) => {
  const images = [{ key: 'k1', kind: 'POSTER', alt: '포스터' }];
  const MOVE = `POST /v1/partner/productions/${ID}/draft-images`;
  const s = await openAccount(t, {
    routes: {
      [`GET ${DRAFT}`]: accountDraftOf(draftOf({ title: '회사에서 쓴 공연', rounds: [READY_ROUND], images }), { images: [{ imageKey: 'k1', kind: 'POSTER', width: 1280, height: 1600 }] }),
      [`GET ${DRAFT}/images/k1`]: () => new Response(new Blob(['x']), { headers: { 'content-type': 'image/webp' } }),
      [`PUT ${DRAFT}`]: ok({ draftId: SERVER_DRAFT, version: 4, updatedAt: SAVED_AT, expiresAt: SAVED_AT, images: [{ imageKey: 'k1', kind: 'POSTER', width: 1280, height: 1600 }] }),
      [`DELETE ${DRAFT}`]: () => new Response(null, { status: 204 }),
      [CREATE]: CREATED,
      [MOVE]: ok({}),
    },
  });
  // 4단계를 보던 초안이라 바로 등록할 수 있다
  await s.until(() => s.all((n) => n.tag === 'button' && textOf(n).trim() === '공연 등록').length === 1, '보던 단계');
  await press(s, '공연 등록');
  await s.until(() => s.server.count('DELETE', DRAFT) === 1, '계정 초안 지우기');
  const [moved] = s.server.calls.filter((c) => c.path.endsWith('/draft-images'));
  assert.deepEqual(JSON.parse(moved.body), { draftId: SERVER_DRAFT, imageKey: 'k1', alt: '포스터' });
  assert.equal(s.server.calls.some((c) => c.path.endsWith(`${ID}/images`)), false);
  // 등록한 것을 계정에도 먼저 적어, 여기서 끊겨도 다른 컴퓨터가 공연을 또 만들지 않는다
  assert.equal(JSON.parse(s.server.calls.find((c) => c.method === 'PUT').body).content.registered.productionId, ID);
  await s.settle();
  assert.ok(await emptied());
});

test('ADR-0607 PD-63 등록 뒤 이미지 하나가 실패하면 이미 끝낸 일을 계정의 초안에도 적어, 다른 컴퓨터가 남은 일만 이어서 한다', async (t) => {
  const stored = [{ imageKey: 'k1', kind: 'POSTER', width: 1280, height: 1600 }, { imageKey: 'k2', kind: 'DETAIL', width: 800, height: 1000 }];
  const draft = draftOf({ title: '회사에서 쓴 공연', rounds: [READY_ROUND], images: [{ key: 'k1', kind: 'POSTER', alt: '포스터' }, { key: 'k2', kind: 'DETAIL', alt: '상세' }] });
  const image = () => new Response(new Blob(['x']), { headers: { 'content-type': 'image/webp' } });
  const moved = [ok({}), status(422, 'image-spec-invalid', {}, { reason: 'DETAIL_SPEC' })];
  const s = await openAccount(t, {
    routes: {
      [`GET ${DRAFT}`]: ok({ ...headOf({ images: stored }), content: toAccountContent({ wizard: { v: 1, draft }, seatmap: seatmapOf() }) }),
      [`GET ${DRAFT}/images/k1`]: image,
      [`GET ${DRAFT}/images/k2`]: image,
      [`PUT ${DRAFT}`]: ok({ draftId: SERVER_DRAFT, version: 4, updatedAt: SAVED_AT, expiresAt: SAVED_AT, images: stored }),
      [CREATE]: CREATED,
      [`POST /v1/partner/productions/${ID}/draft-images`]: (...args) => moved.shift()(...args),
    },
  });
  await s.until(() => s.all((n) => n.tag === 'button' && textOf(n).trim() === '공연 등록').length === 1, '보던 단계');
  await press(s, '공연 등록');
  // 등록한 때와 할 일이 멈춘 때, 두 번만 적는다
  await s.until(() => s.server.count('PUT', DRAFT) === 2, '끝난 일 적기');
  await s.settle();
  const puts = s.server.calls.filter((c) => c.method === 'PUT' && c.path === DRAFT);
  assert.equal(puts.length, 2);
  const { registered } = JSON.parse(puts[1].body).content;
  assert.deepEqual([registered.hasSeatmap, registered.imageKeys], [true, ['k1']]);
});

test('ADR-0607 PD-58 이 브라우저에만 있는 변경과 계정의 내용이 다르면 고르게 하고, 고른 쪽만 연다', async (t) => {
  const local = recordOf(draftOf({ title: '집에서 고친 공연' }), { account: { version: 2, savedAt: SAVED_AT, hasChanges: true, imageKeys: [] } });
  const routes = { [`GET ${DRAFT}`]: accountDraftOf(draftOf({ title: '회사에서 쓴 공연' }), { step: 1 }) };
  for (const [name, title, version] of [['이 브라우저의 내용으로', '집에서 고친 공연', 2], ['계정에 저장한 내용으로', '회사에서 쓴 공연', 3]]) {
    const s = await openAccount(t, { local, routes });
    await s.until(() => /어느 내용으로 이어서 할까요/.test(s.text()), '고르기');
    await press(s, name);
    await s.until(() => s.all((n) => n.id === 'w-title').length === 1, '등록 화면');
    assert.equal(valueOf(s, 'w-title'), title);
    await s.settle();
    assert.equal((await draftDb.list(ACCOUNT_KEY))[0].account.version, version);
  }
});

test('ADR-0607 PD-59 지워진 초안은 지워졌다고, 불러오지 못한 초안은 다시 시도하게 한다', async (t) => {
  const gone = await openAccount(t);
  await gone.until(() => /이 임시저장은 지워졌습니다/.test(gone.text()), '지워짐');
  const s = await openAccount(t, { routes: { [`GET ${DRAFT}`]: status(400) } });
  await s.until(() => /임시저장을 불러오지 못했습니다/.test(s.text()), '실패');
  s.server.routes[`GET ${DRAFT}`] = accountDraftOf(draftOf({ title: '회사에서 쓴 공연' }), { step: 1 });
  await press(s, '다시 시도');
  await s.until(() => s.all((n) => n.id === 'w-title').length === 1, '등록 화면');
  assert.equal(valueOf(s, 'w-title'), '회사에서 쓴 공연');
});

test('ADR-0607 PD-61 다른 곳에서 먼저 저장했으면 묻고, 새 초안으로 저장하면 앞 초안은 그대로 두고 다른 ID로 만든다', async (t) => {
  const s = await openAccount(t, {
    routes: { [`GET ${DRAFT}`]: accountDraftOf(draftOf({ title: '회사에서 쓴 공연' }), { step: 1 }), [`PUT ${DRAFT}`]: status(412, 'precondition-failed'), 'GET /v1/partner/drafts': ok({ items: [headOf({ version: 4 })] }) },
  });
  await s.until(() => s.all((n) => n.id === 'w-title').length === 1, '등록 화면');
  const fetchBefore = s.server.fetch.bind(s.server);
  s.server.fetch = (url, init) => {
    const id = /drafts\/([0-9a-f-]{36})$/.exec(String(url))?.[1];
    if (init?.method === 'PUT' && id !== SERVER_DRAFT) s.server.routes[`PUT /v1/partner/drafts/${id}`] = ok({ draftId: id, version: 1, updatedAt: SAVED_AT, expiresAt: SAVED_AT, images: [] });
    return fetchBefore(url, init);
  };
  await type(s, 'w-title', '집에서 고친 공연');
  await press(s, '임시저장');
  await s.until(() => /먼저 임시저장했습니다/.test(s.text()), '충돌');
  await press(s, '새 초안으로 저장');
  await s.until(() => /내 계정에 임시저장됨/.test(barText(s)), '새 초안');
  const puts = s.server.calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 2);
  assert.notEqual(puts[1].path, DRAFT);
  assert.equal(puts[1].headers['if-match'], '"0"');
  assert.equal(JSON.parse(puts[1].body).title, '집에서 고친 공연');
  assert.equal((await draftDb.list(ACCOUNT_KEY)).length, 1);
});
