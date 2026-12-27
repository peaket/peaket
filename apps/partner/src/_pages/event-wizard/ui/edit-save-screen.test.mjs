// 등록 정보 고치기의 저장을 눌러 본다(SCR-021 수정, d5 §6.4, ADR-0198 결정 1): 보낸 칸과 판, 거절된 뒤의 칸과 안내, 다시 불러오기.
// 이미지와 회차의 저장은 edit-keep-draft.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline } from '../../../shared/lib/render.test.harness.mjs';
import { bodies, buttonIn, byId, buttonsIn, describe, DETAIL, eventOf, group, hasRow, ID, imageOf, IMAGES, isOff, ok, openEdit, pick, png, press, readUpload, SAVE, SAVE_ROUND, sent, status, textOf, type, valueOf } from './wizard.test.screen.mjs';

const json = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
/** 저장 서버 흉내(openapi updatePartnerProduction): 판이 다르면 412, 같으면 바꾸고 새 판을 준다 */
const saveServer = (db) => ({
  [SAVE]: (req) => {
    if (req.headers['if-match'] !== `"${db.detail.version}"`) return status(412, 'precondition-failed')();
    db.detail = { ...db.detail, ...JSON.parse(req.body), version: db.detail.version + 1 };
    return json(db.detail, { etag: `"${db.detail.version}"` });
  },
});
const matches = (s) => sent(s, SAVE).map((c) => c.headers['if-match']);
const saveButton = (s) => buttonIn(s.tree(), /^저장(하는 중…)?$/);

test('SCR-021 수정 ⑭ 저장하면 바뀐 칸만 연 때의 판으로 보내고, 이어서 고치면 서버가 준 새 판으로 보낸다', async (t) => {
  const s = await openEdit(t, { routes: saveServer });
  await type(s, 'e-title', ' 고친 제목 ');
  await press(s, '저장');
  assert.match(s.text(), /저장했습니다바뀐 칸만 서버에 저장했습니다/);
  assert.equal(valueOf(s, 'e-title'), '고친 제목');
  assert.equal(isOff(saveButton(s)), true, '저장한 뒤에는 바뀐 칸이 없다');
  await type(s, 'e-runningMinutes', '90');
  assert.doesNotMatch(s.text(), /바뀐 칸만 서버에 저장했습니다/, '다시 고치면 앞 결과를 지운다');
  await press(s, '저장');
  assert.deepEqual(bodies(s, SAVE), [{ title: '고친 제목' }, { runningMinutes: 90 }]);
  assert.deepEqual(matches(s), ['"3"', '"4"']);
});

test('SCR-021 수정 ⑮ 다른 사람이 먼저 저장했으면(412) 적던 값을 두고 알리며, [다시 불러오기]를 눌러야 새 값과 새 판으로 바뀐다', async (t) => {
  const s = await openEdit(t, { routes: saveServer });
  s.db.detail = { ...s.db.detail, version: 5, title: '남의 제목', genre: '연극' };
  await type(s, 'e-title', '내 제목');
  await press(s, '저장');
  assert.match(s.alerts(), /다른 사람이 먼저 저장했습니다/);
  assert.deepEqual([valueOf(s, 'e-title'), valueOf(s, 'e-genre')], ['내 제목', '콘서트']);
  await press(s, '다시 불러오기');
  await s.until(() => s.all((n) => n.id === 'e-title').length === 1, '다시 연 폼');
  assert.deepEqual([valueOf(s, 'e-title'), valueOf(s, 'e-genre')], ['남의 제목', '연극']);
  assert.doesNotMatch(s.alerts(), /먼저 저장했습니다/);
  await type(s, 'e-title', '내 제목');
  await press(s, '저장');
  assert.deepEqual(matches(s), ['"3"', '"5"']);
});

test('SCR-021 수정 ⑯ 서버가 실패하면 문의 번호와 [다시 저장]을 보이고, 누르면 같은 칸을 같은 판으로 다시 보낸다', async (t) => {
  const s = await openEdit(t, { routes: { [SAVE]: status(500, 'about:blank', {}, { traceId: 'trace-1' }) } });
  await type(s, 'e-title', '고친 제목');
  await press(s, '저장');
  assert.match(s.alerts(), /문의 번호 trace-1/);
  await press(s, '다시 저장');
  assert.deepEqual(bodies(s, SAVE), [{ title: '고친 제목' }, { title: '고친 제목' }]);
  assert.deepEqual(matches(s), ['"3"', '"3"']);
  assert.equal(valueOf(s, 'e-title'), '고친 제목');
});

test('SCR-021 수정 ⑰ 서버가 받지 않은 값(400)은 바꾼 칸에만 표시하고, 그 칸을 고치면 그 표시만 지운다', async (t) => {
  const s = await openEdit(t, { routes: { [SAVE]: status(400, 'invalid-body') } });
  await type(s, 'e-title', '고친 제목');
  await type(s, 'e-runningMinutes', '90');
  await press(s, '저장');
  const wrong = () => s.all((n) => n.getAttribute('aria-invalid') === 'true').map((n) => n.id);
  assert.deepEqual(wrong(), ['e-title', 'e-runningMinutes']);
  await type(s, 'e-title', '또 고친 제목');
  assert.deepEqual(wrong(), ['e-runningMinutes']);
});

test('SCR-021 수정 ⑱ 보내는 동안 두 번 눌러도 한 번만 가고 칸이 잠긴다. 답을 받지 못해도 적은 값이 남는다', async (t) => {
  const answer = held(offline);
  const s = await openEdit(t, { routes: { [SAVE]: answer } });
  await type(s, 'e-title', '고친 제목');
  // 같은 틱의 두 번째 누름: 버튼이 꺼지기 전에 같은 처리기를 한 번 더 부른다
  const { onClick } = saveButton(s).props;
  onClick();
  onClick();
  await s.settle();
  assert.equal(sent(s, SAVE).length, 1);
  assert.deepEqual([isOff(saveButton(s)), isOff(byId(s, 'e-title'))], [true, true]);
  answer.release();
  await s.until(() => /이미 저장됐을 수 있습니다/.test(s.alerts()), '저장됐는지 모른다는 안내');
  assert.doesNotMatch(s.alerts(), /저장하지 못했습니다/);
  assert.equal(valueOf(s, 'e-title'), '고친 제목');
});

test('SCR-021 수정 ⑲ 공연장 찾기가 실패하면 한 번만 묻고 알린다. [되돌리기]는 적은 값과 안내를 함께 지운다', async (t) => {
  const PLACES = 'GET /v1/partner/places';
  const s = await openEdit(t, { detail: { place: null }, routes: { [PLACES]: status(403) } });
  await type(s, 'e-title', '고친 제목');
  await type(s, 'e-place', '피켓');
  await s.until(() => /찾지 못했습니다/.test(s.alerts()), '찾지 못했다는 안내');
  await new Promise((resolve) => setTimeout(resolve, 400));
  await s.settle();
  assert.equal(sent(s, PLACES).length, 1, '실패할 때마다 다시 찾는다');
  await press(s, '되돌리기');
  assert.equal(valueOf(s, 'e-title'), '서버 제목');
  assert.doesNotMatch(s.alerts(), /찾지 못했습니다/);
});

test('SCR-021 수정 ⑳ 회차를 저장한 뒤 공연을 다시 읽지 못해도 적던 값이 남고, [새 내용 불러오기]로 이어진다', async (t) => {
  const round = eventOf();
  const s = await openEdit(t, { routes: { [SAVE_ROUND(round.eventId)]: ok({ eventId: round.eventId, version: 8, pending: false, warnings: [] }) } });
  await type(s, 'e-title', '고치던 제목');
  const read = s.server.routes[DETAIL];
  s.server.routes[DETAIL] = status(404, 'not-found');
  const [openAt] = s.all((n) => n.getAttribute('type') === 'datetime-local').slice(-1);
  await s.change(openAt, '2099-12-11T20:00');
  await s.click(buttonIn(s.tree(), '1회차 시각 저장'));
  await s.until(() => buttonsIn(s.tree(), '새 내용 불러오기').length === 1, '새 내용을 받지 못했다는 안내');
  assert.equal(valueOf(s, 'e-title'), '고치던 제목');
  s.server.routes[DETAIL] = read;
  await press(s, '새 내용 불러오기');
  assert.equal(buttonsIn(s.tree(), '새 내용 불러오기').length, 0);
  assert.equal(valueOf(s, 'e-title'), '고치던 제목');
});

test('SCR-021 수정 ㉑ 400으로 거절되면 칸이 풀린 뒤 첫 틀린 칸으로 초점이 간다', async (t) => {
  const s = await openEdit(t, { routes: { [SAVE]: status(400, 'invalid-body') } });
  globalThis.document.getElementById = (id) => s.all((n) => n.id === id)[0] ?? null;
  await type(s, 'e-runningMinutes', '90');
  await press(s, '저장');
  assert.equal(s.focused()?.id, 'e-runningMinutes');
});

/** 바꾸고 새 판까지 올렸는데 첫 답만 잃는 서버 */
const losing = (db, change) => {
  let isLost = false;
  return (req) => {
    const answer = change(db, req);
    if (isLost || answer.status >= 400) return answer;
    isLost = true;
    return offline();
  };
};

test('SCR-021 수정 ㉒ 저장의 답을 잃은 뒤의 412는 앞서 보낸 저장이 들어갔을 수도 있다고 말하고, 적은 값은 [다시 불러오기]를 누를 때까지 남는다', async (t) => {
  const s = await openEdit(t, { routes: (db) => ({ [SAVE]: losing(db, (d, req) => saveServer(d)[SAVE](req)) }) });
  await type(s, 'e-title', '고친 제목');
  await press(s, '저장');
  assert.match(s.alerts(), /이미 저장됐을 수 있습니다/);
  await press(s, '다시 저장');
  assert.match(s.alerts(), /앞서 보낸 저장이 들어갔거나 다른 사람이 먼저 저장했습니다/);
  assert.equal(valueOf(s, 'e-title'), '고친 제목');
  await press(s, '다시 불러오기');
  assert.equal(valueOf(s, 'e-title'), '고친 제목');
  assert.equal(isOff(saveButton(s)), true, '서버 값과 같아 바뀐 칸이 없다');
  assert.equal(s.alerts(), '');
});

test('SCR-021 수정 ㉓ 회차 시각도 저장의 답을 잃은 뒤의 412를 남의 고침이라고 단정하지 않는다', async (t) => {
  const { eventId } = eventOf();
  const s = await openEdit(t, {
    routes: (db) => ({
      [SAVE_ROUND(eventId)]: losing(db, (d, req) => {
        const [now] = d.detail.events;
        if (req.headers['if-match'] !== `"${now.version}"`) return status(412, 'precondition-failed')();
        d.detail = { ...d.detail, events: [{ ...now, version: now.version + 1, openAt: new Date(JSON.parse(req.body).openAt).toISOString() }] };
        return json({ eventId, version: now.version + 1, pending: false, warnings: [] });
      }),
    }),
  });
  const openAt = () => s.all((n) => n.getAttribute('type') === 'datetime-local').at(-1);
  await s.change(openAt(), '2099-12-11T20:00');
  await press(s, '1회차 시각 저장');
  assert.match(s.alerts(), /이미 저장됐을 수 있습니다/);
  await press(s, '1회차 시각 저장');
  assert.match(s.alerts(), /앞서 보낸 저장이 들어갔거나 다른 사람이 먼저/);
  assert.equal(openAt().value, '2099-12-11T20:00');
});

test('SCR-021 수정 ㉔ 등록 정보를 다시 불러와도 따로 저장하는 회차 시각과 올리지 않은 이미지는 남는다', async (t) => {
  const s = await openEdit(t, { routes: saveServer });
  const openAt = () => s.all((n) => n.getAttribute('type') === 'datetime-local').at(-1);
  await s.change(openAt(), '2099-12-12T20:00');
  await pick(s, '상세 이미지', png('a.png', 800, 1000));
  await describe(s, '상세 이미지', 'a.png', '글');
  s.db.detail = { ...s.db.detail, version: 5, title: '남의 제목' };
  await type(s, 'e-title', '내 제목');
  await press(s, '저장');
  await press(s, '다시 불러오기');
  assert.equal(valueOf(s, 'e-title'), '남의 제목');
  assert.equal(openAt().value, '2099-12-12T20:00');
  assert.equal(hasRow(s, '상세 이미지', 'a.png'), true);
});

test('SCR-021 수정 ㉕ 다시 불러오지 못하면 적던 값과 [다시 불러오기]가 남고, 불러오는 동안에는 칸이 잠긴다', async (t) => {
  const s = await openEdit(t, { routes: { [SAVE]: status(412, 'precondition-failed') } });
  await type(s, 'e-title', '내 제목');
  await press(s, '저장');
  const answer = held(status(403));
  s.server.routes[DETAIL] = answer;
  await press(s, '다시 불러오기');
  assert.deepEqual([valueOf(s, 'e-title'), isOff(byId(s, 'e-title'))], ['내 제목', true]);
  answer.release();
  await s.until(() => !isOff(byId(s, 'e-title')), '풀린 칸');
  assert.equal(valueOf(s, 'e-title'), '내 제목');
  assert.match(s.alerts(), /새 내용을 불러오지 못했습니다/);
  assert.equal(buttonsIn(s.tree(), '다시 불러오기').length, 1);
});

/** 상세 이미지 서버 흉내. lost에 든 파일은 올려 두고 답만 잃는다 */
/** 진짜 서버처럼 같은 멱등 키로 다시 온 이미지는 하나 더 만들지 않는다. lost에 있는 파일은 만들고도 답을 보내지 않는다 */
const imageServer = (db, lost, made = new Set()) => ({
  [IMAGES]: async (req) => {
    const key = req.headers['idempotency-key'];
    const { file, order } = await readUpload(req);
    if (!made.has(key)) {
      const images = [...db.detail.images];
      images.splice(Math.min(order, images.length), 0, imageOf('DETAIL', order, file));
      db.detail = { ...db.detail, images: images.map((x, i) => ({ ...x, order: i })) };
      made.add(key);
    }
    return lost.has(file) ? offline() : json({}, {});
  },
});

test('SCR-021 수정 ㉖ 이미지 올리기의 답을 잃으면 이미 올라갔을 수 있다고 알리고 공연을 다시 읽어 올라간 것을 보이며, 다시 보내도 같은 멱등 키다(ADR-0616)', async (t) => {
  const lost = new Set(['a.png']);
  const s = await openEdit(t, { routes: (db) => imageServer(db, lost) });
  await pick(s, '상세 이미지', png('a.png', 800, 1000), png('b.png', 800, 1000));
  for (const f of ['a.png', 'b.png']) await describe(s, '상세 이미지', f, f);
  await press(s, '이미지 올리기');
  await s.until(() => /올라간 상세 이미지 2장/.test(s.all((n) => n.tag === 'ul').map((n) => n.getAttribute('aria-label')).join()), '다시 읽은 이미지');
  assert.match(textOf(group(s, '상세 이미지')), /이미 올라갔을 수 있습니다/);
  assert.deepEqual(s.db.detail.images.map((x) => x.alt), ['a.png', 'b.png'], '답을 잃은 장 뒤에 놓인다');
  assert.match(textOf(group(s, '상세 이미지')), /두 장이 되지 않습니다/);
  assert.equal(isOff(buttonIn(s.tree(), '이미지 올리기')), false);
  assert.equal(buttonsIn(s.tree(), '다시 올리기').length, 1);
  lost.clear();
  await press(s, '이미지 올리기');
  await s.until(() => /이미지 1장을 올렸습니다/.test(s.text()), '다시 올림');
  assert.equal(s.db.detail.images.length, 2, '두 장이 됐다');
  const keys = s.server.calls.filter((c) => `${c.method} ${c.path}` === IMAGES).map((c) => c.headers['idempotency-key']);
  assert.equal(new Set(keys).size, 2, '한 장에 키 하나');
  await pick(s, '상세 이미지', png('c.png', 800, 1000));
  await describe(s, '상세 이미지', 'c.png', 'c.png');
  await press(s, '이미지 올리기');
  await s.until(() => s.db.detail.images.length === 3, '새 장');
  assert.deepEqual(s.db.detail.images.map((x) => x.alt), ['a.png', 'b.png', 'c.png']);
});
