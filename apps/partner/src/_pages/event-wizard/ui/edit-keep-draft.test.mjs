// 등록 정보 고치기의 이미지 올리기와 회차 시각 고치기를 실제 화면에서 눌러 본다(ADR-0507 결정 4, 계획 WI-12·WI-18·WI-19).
// 서버로 간 요청(본문·If-Match·order)과, 하나를 저장할 때 저장하지 않은 다른 칸이 남는지를 본다. 바꾼 경계는 네트워크와 브라우저뿐이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PartnerEventUpdate } from '../../../../../../packages/contracts/src/gen/openapi/model/partnerEventUpdate.zod.ts';
import { bodies, buttonIn, buttonsIn, DETAIL, describe, eventOf, flat, group, hasRow, imageOf, IMAGES, isOff, openEdit, pick, png, press, readUpload, rowOf, sameWidthRule, SAVE, SAVE_ROUND, sent, status, textOf, type, uploads, valueOf } from './wizard.test.screen.mjs';

const json = (body, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } });
const reads = (s) => sent(s, DETAIL).length;

/* ---------- 회차 시각 ---------- */

/** 회차 고치기 서버 흉내: 보낸 칸을 바꾸고 판을 올린다(openapi updatePartnerEvent). 판이 다르면 412다 */
const roundServer = (db) =>
  Object.fromEntries(
    db.detail.events.map(({ eventId }) => [
      SAVE_ROUND(eventId),
      (req) => {
        const now = db.detail.events.find((e) => e.eventId === eventId);
        if (req.headers['if-match'] !== `"${now.version}"`) return status(412, 'precondition-failed')();
        const changes = Object.fromEntries(Object.entries(JSON.parse(req.body)).map(([k, v]) => [k, new Date(v).toISOString()]));
        const next = { ...now, ...changes, version: now.version + 1 };
        db.detail = { ...db.detail, events: db.detail.events.map((e) => (e.eventId === eventId ? next : e)) };
        return json({ eventId, version: next.version, pending: false, warnings: [] });
      },
    ]),
  );
const TIMES = ['startsAt', 'endsAt', 'entryOpensAt', 'openAt'];
const cells = (s, no) => flat(group(s, `${no}회차`)).filter((n) => n.tag === 'input' && n.getAttribute('type') === 'datetime-local');
const cell = (s, no, name) => cells(s, no)[TIMES.indexOf(name)];
const change = (s, no, name, value) => s.change(cell(s, no, name), value);
const saveRound = (s, no) => s.click(buttonIn(group(s, `${no}회차`), /저장/));
const roundCalls = (s, n) => sent(s, SAVE_ROUND(eventOf(n).eventId)).map((c) => [PartnerEventUpdate.parse(JSON.parse(c.body)), c.headers['if-match']]);

test('WI-19 ⑩ 회차의 시각을 고쳐 저장하면 바뀐 칸만 그 회차의 판으로 보내고, 다시 고치면 새 판으로 보낸다', async (t) => {
  const s = await openEdit(t, { detail: { events: [eventOf(1), eventOf(2, { version: 9 })] }, routes: roundServer });
  await change(s, 2, 'openAt', '2099-12-11T20:00');
  await saveRound(s, 2);
  assert.deepEqual(roundCalls(s, 2), [[{ openAt: '2099-12-11T20:00:00+09:00' }, '"9"']]);
  assert.equal(cell(s, 2, 'openAt').value, '2099-12-11T20:00');
  await change(s, 2, 'endsAt', '2099-12-24T22:00');
  await saveRound(s, 2);
  assert.deepEqual(roundCalls(s, 2)[1], [{ endsAt: '2099-12-24T22:00:00+09:00' }, '"10"']);
  assert.deepEqual(roundCalls(s, 1), []);
});

test('WI-19 ⑫ 규칙을 어긴 시각은 보내지 않고 그 칸에 까닭을 보인다. 러닝타임은 폼에 적던 값이 아니라 서버 값으로 본다', async (t) => {
  const s = await openEdit(t, { routes: roundServer });
  await type(s, 'e-runningMinutes', '10');
  await change(s, 1, 'endsAt', '2099-12-24T20:59');
  await saveRound(s, 1);
  assert.deepEqual(roundCalls(s, 1), []);
  const bad = cell(s, 1, 'endsAt');
  assert.equal(bad.getAttribute('aria-invalid'), 'true');
  assert.match(s.described(bad), /러닝타임/);
  assert.notEqual(cell(s, 1, 'startsAt').getAttribute('aria-invalid'), 'true');
  await change(s, 1, 'endsAt', '2099-12-24T21:30');
  await saveRound(s, 1);
  assert.deepEqual(roundCalls(s, 1), [[{ endsAt: '2099-12-24T21:30:00+09:00' }, '"7"']]);

  const free = await openEdit(t, { detail: { runningMinutes: null }, routes: roundServer });
  await change(free, 1, 'endsAt', '2099-12-24T19:01');
  await saveRound(free, 1);
  assert.equal(roundCalls(free, 1).length, 1);
});

test('WI-19 ⑬ 바꾼 것이 없으면 저장을 눌러도 보내지 않고, 공연 시작을 고쳐도 다른 칸을 자동으로 바꾸지 않는다', async (t) => {
  const s = await openEdit(t, { routes: roundServer });
  await saveRound(s, 1);
  assert.deepEqual(roundCalls(s, 1), []);
  await change(s, 1, 'startsAt', '2099-12-24T18:30');
  assert.deepEqual(cells(s, 1).map((n) => n.value), ['2099-12-24T18:30', '2099-12-24T21:00', '2099-12-24T18:00', '2099-12-10T20:00']);
  await saveRound(s, 1);
  assert.deepEqual(roundCalls(s, 1), [[{ startsAt: '2099-12-24T18:30:00+09:00' }, '"7"']]);
});

test('WI-19 ⑭ 승인 이력이 있으면 재승인을 기다리거나 변경이 반려된 공연도 회차를 고칠 수 없다', async (t) => {
  for (const saleReview of ['SUBMITTED', 'REJECTED', 'APPROVED']) {
    const s = await openEdit(t, { detail: { hasApprovalHistory: true, saleReview } });
    assert.deepEqual(s.all((n) => n.getAttribute('type') === 'datetime-local'), [], saleReview);
  }
  const first = await openEdit(t, { detail: { hasApprovalHistory: false, saleReview: 'REJECTED' } });
  assert.equal(cells(first, 1).length, 4, '처음 승인이 반려된 공연은 고칠 수 있어야 한다');
});

test('WI-19 ⑪ 회차 하나를 저장하면 저장하지 않은 등록 정보 칸과 다른 회차의 시각이 남는다', async (t) => {
  const s = await openEdit(t, { detail: { events: [eventOf(1), eventOf(2)] }, routes: roundServer });
  await type(s, 'e-title', '고치던 제목');
  await change(s, 2, 'openAt', '2099-12-12T20:00');
  await change(s, 1, 'openAt', '2099-12-11T20:00');
  const before = reads(s);
  await saveRound(s, 1);
  assert.ok(reads(s) > before, '저장한 뒤 새로 읽지 않았다');
  assert.equal(valueOf(s, 'e-title'), '고치던 제목');
  assert.equal(cell(s, 2, 'openAt').value, '2099-12-12T20:00');
  await saveRound(s, 2);
  assert.deepEqual(roundCalls(s, 2), [[{ openAt: '2099-12-12T20:00:00+09:00' }, '"7"']]);
});

test('WI-19 ⑱ 서버가 회차 저장을 거절하면 까닭을 보이고 적던 값이 남는다', async (t) => {
  for (const [answer, seen] of [
    [status(409, 'open-too-close', {}, { suggestedOpenAt: '2099-12-11T11:05:00Z' }), /5분/],
    [status(422, 'event-schedule-invalid'), /회차 시각을 다시 확인해 주세요/],
    [status(500), /./],
  ]) {
    const s = await openEdit(t, { routes: { [SAVE_ROUND(eventOf().eventId)]: answer } });
    await change(s, 1, 'openAt', '2099-12-11T20:00');
    const said = () => `${s.alerts()} ${s.described(cell(s, 1, 'openAt'))}`.trim();
    const before = said();
    await saveRound(s, 1);
    assert.equal(roundCalls(s, 1).length, 1);
    assert.notEqual(said(), before, '거절된 까닭을 보이지 않았다');
    assert.match(said(), seen);
    assert.equal(cell(s, 1, 'openAt').value, '2099-12-11T20:00');
  }
});

test('WI-19 ⑰ 다른 회차를 저장해 새로 읽은 사이에 다른 사람이 고친 칸은, 적던 회차를 저장해도 되돌리지 않는다', async (t) => {
  const s = await openEdit(t, { detail: { events: [eventOf(1), eventOf(2)] }, routes: roundServer });
  await change(s, 2, 'openAt', '2099-12-12T20:00');
  await change(s, 1, 'openAt', '2099-12-11T20:00');
  s.db.detail = { ...s.db.detail, events: s.db.detail.events.map((e) => (e.eventId === eventOf(2).eventId ? { ...e, version: 8, endsAt: '2099-12-24T13:00:00.000Z' } : e)) };
  await saveRound(s, 1);
  await saveRound(s, 2);
  assert.deepEqual(roundCalls(s, 2).map(([body]) => body), [{ openAt: '2099-12-12T20:00:00+09:00' }]);
  assert.equal(s.db.detail.events[1].endsAt, '2099-12-24T13:00:00.000Z');
});

test('WI-19 ⑮ 다른 사람이 먼저 고친 회차(412)는 까닭을 알리고, [다시 불러오기]를 누르면 새 값과 새 판으로 이어진다', async (t) => {
  const s = await openEdit(t, { routes: roundServer });
  s.db.detail = { ...s.db.detail, events: [eventOf(1, { version: 8, endsAt: '2099-12-24T13:00:00.000Z' })] };
  await change(s, 1, 'openAt', '2099-12-11T20:00');
  await saveRound(s, 1);
  assert.match(s.alerts(), /다른 사람이 먼저/);
  await press(s, '다시 불러오기');
  assert.equal(cell(s, 1, 'endsAt').value, '2099-12-24T22:00');
  await change(s, 1, 'openAt', '2099-12-13T20:00');
  await saveRound(s, 1);
  assert.deepEqual(roundCalls(s, 1).at(-1), [{ openAt: '2099-12-13T20:00:00+09:00' }, '"8"']);
});

test('WI-12 ③ 고치기 화면의 시각 칸도 최소 260px이고 자리가 모자라면 줄을 바꾼다', async (t) => {
  const s = await openEdit(t);
  sameWidthRule(s, cells(s, 1).map((n) => n.id));
});

/* ---------- 이미지 ---------- */

const TALL = (name) => png(name, 800, 1000);
/** 이미지 서버 흉내(openapi createPartnerProductionImage): 상세는 order 자리에 넣고 포스터는 바꾼다. fail에 든 파일은 받지 않는다 */
const imageServer = (fail) => (db) => ({
  [IMAGES]: async (req) => {
    const { file, kind, order } = await readUpload(req);
    if (fail.has(file)) return status(422, 'image-spec-invalid', {}, { reason: 'DETAIL_SPEC' })();
    const details = db.detail.images.filter((x) => x.kind === 'DETAIL');
    const posters = db.detail.images.filter((x) => x.kind === 'POSTER');
    if (kind === 'DETAIL') details.splice(order, 0, imageOf('DETAIL', order, file));
    const images = [...(kind === 'POSTER' ? [imageOf('POSTER', 0, file)] : posters), ...details.map((x, i) => ({ ...x, order: i }))];
    db.detail = { ...db.detail, images };
    return json(images[0], 201);
  },
});
const onServer = (s) => s.db.detail.images.map((x) => x.alt);
const details = (n) => Array.from({ length: n }, (_, i) => imageOf('DETAIL', i, `s${i}`));
async function add(s, slot, ...names) {
  await pick(s, slot, ...names.map(TALL));
  for (const name of names) await describe(s, slot, name, `${name} 글`);
}
/** 아직 올리지 않은 줄로 남아 있는가(대체 텍스트 칸이 있는 줄) */
const waiting = (s, name) => flat(group(s, '상세 이미지')).some((n) => n.tag === 'li' && textOf(n).includes(name) && flat(n).some((x) => x.tag === 'input'));
const send = (s) => press(s, '이미지 올리기');
const settled = (s, n) => s.until(() => sent(s, IMAGES).length === n && buttonsIn(s.tree(), /올리는 중/).length === 0, `${n}번 보냄`);

test('WI-18 ⑨ 이미지를 올리면 새로 읽어 보이고, 저장하지 않은 등록 정보와 회차 시각은 남는다', async (t) => {
  const s = await openEdit(t, { routes: imageServer(new Set()) });
  await type(s, 'e-title', '고치던 제목');
  await change(s, 1, 'openAt', '2099-12-12T20:00');
  await add(s, '포스터', 'p.png');
  await add(s, '상세 이미지', 'a.png');
  await send(s);
  await settled(s, 2);
  assert.deepEqual(await uploads(s), [{ file: 'p.png', kind: 'POSTER', order: null, alt: 'p.png 글' }, { file: 'a.png', kind: 'DETAIL', order: 0, alt: 'a.png 글' }]);
  await s.until(() => /포스터 바꾸기/.test(s.text()), '올린 포스터');
  assert.equal(valueOf(s, 'e-title'), '고치던 제목');
  assert.equal(cell(s, 1, 'openAt').value, '2099-12-12T20:00');
});

test('WI-18 ⑩ 일부가 실패하면 그 줄만 까닭과 함께 남고, 줄마다의 [다시 올리기]는 그 장만 이미 있던 장 뒤의 제자리로 보낸다', async (t) => {
  const fail = new Set(['a.png', 'c.png']);
  const s = await openEdit(t, { detail: { images: details(2) }, routes: imageServer(fail) });
  const retries = () => buttonsIn(group(s, '상세 이미지'), '다시 올리기');
  const last = async (n) => {
    await settled(s, n);
    const all = await uploads(s);
    assert.equal(all.length, n);
    return [all[n - 1].file, all[n - 1].order];
  };
  await add(s, '상세 이미지', 'a.png', 'b.png', 'c.png');
  await send(s);
  await settled(s, 3);
  assert.deepEqual((await uploads(s)).map((x) => [x.file, x.order]), [['a.png', 2], ['b.png', 2], ['c.png', 3]]);
  await s.until(() => retries().length === 2 && !waiting(s, 'b.png'), '실패한 두 줄만 남음');
  for (const name of ['a.png', 'c.png']) assert.match(textOf(rowOf(s, '상세 이미지', name)), /상세 이미지는 가로 800px 이상이어야 합니다/);
  fail.clear();
  await s.click(retries()[1]);
  assert.deepEqual(await last(4), ['c.png', 3]);
  assert.ok(waiting(s, 'a.png'), '다시 올리지 않은 줄이 사라졌다');
  await s.click(retries()[0]);
  assert.deepEqual(await last(5), ['a.png', 2]);
  assert.deepEqual(onServer(s), ['s0', 's1', 'a.png', 'b.png', 'c.png']);
  // 다 올린 뒤에 새로 고른 장은 다섯 장 뒤에 붙고, 앞서 올린 장을 다시 보내지 않는다
  await s.until(() => retries().length === 0, '실패한 줄이 없음');
  await add(s, '상세 이미지', 'd.png');
  await send(s);
  assert.deepEqual(await last(6), ['d.png', 5]);
});

test('WI-18 ⑪ 남은 장수는 올라간 장과 아직 올리지 못한 장을 한 번씩만 센다', async (t) => {
  const s = await openEdit(t, { detail: { images: details(7) }, routes: imageServer(new Set(['a.png'])) });
  await add(s, '상세 이미지', 'a.png', 'b.png');
  await send(s);
  await settled(s, 2);
  // 서버 8장 + 실패한 1장: 한 장만 더 고를 수 있다
  await pick(s, '상세 이미지', TALL('c.png'), TALL('d.png'));
  assert.deepEqual(['c.png', 'd.png'].map((name) => hasRow(s, '상세 이미지', name)), [true, false]);
  assert.equal(isOff(buttonIn(group(s, '상세 이미지'), '파일 선택')), true);
});

test('WI-18 ⑫ 대체 텍스트가 비었거나 크기가 맞지 않는 이미지는 보내지 않고 까닭을 보인다', async (t) => {
  const s = await openEdit(t, { routes: imageServer(new Set()) });
  await pick(s, '포스터', TALL('p.png'));
  await send(s);
  assert.match(textOf(group(s, '포스터')), /대체 텍스트를 적어 주세요/);
  const wide = await openEdit(t, { routes: imageServer(new Set()) });
  await pick(wide, '포스터', png('wide.png', 1200, 800));
  await describe(wide, '포스터', 'wide.png', '글');
  await send(wide);
  assert.match(textOf(group(wide, '포스터')), /세로형 이미지여야 합니다/);
  assert.deepEqual([sent(s, IMAGES).length, sent(wide, IMAGES).length], [0, 0]);
});

/* ---------- 다른 사람이 함께 고칠 때 ---------- */

for (const [id, name, act] of [
  ['WI-18 ⑨-1', '이미지', async (s) => { await add(s, '포스터', 'p.png'); await send(s); await settled(s, 1); }],
  ['WI-19 ⑪-1', '회차 시각', async (s) => { await change(s, 1, 'openAt', '2099-12-11T20:00'); await saveRound(s, 1); }],
]) {
  test(`${id} ${name} 저장 사이에 다른 사람이 등록 정보를 고쳤으면, 남은 칸 저장은 처음 읽은 판으로 보내 말없이 덮지 않는다`, async (t) => {
    const s = await openEdit(t, { routes: (db) => ({ ...roundServer(db), ...imageServer(new Set())(db) }) });
    await type(s, 'e-title', '고치던 제목');
    s.db.detail = { ...s.db.detail, version: 4, title: '다른 사람의 제목' };
    const before = reads(s);
    await act(s);
    await s.until(() => reads(s) > before, '새로 읽음');
    await press(s, '저장');
    assert.deepEqual(bodies(s, SAVE), [{ title: '고치던 제목' }]);
    assert.equal(sent(s, SAVE)[0].headers['if-match'], '"3"');
  });
}
