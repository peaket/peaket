// SCR-068 템플릿 저장·승인과 홈 구성 고치기·게시를 눌러 보는 시험(F-03-5, C-T29, OPS-410). 진짜 연결 화면을 열고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, isOff, ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';

const TEMPLATES = '/v1/ops/notice-templates';
const HOME = '/v1/ops/home-layout';
const IMAGES = `POST ${HOME}/banner-images`;
const APPROVAL = `POST ${TEMPLATES}/entry-delay/approvals`;
const TEXTS = { ko: '안내', en: 'Notice', ja: '案内', zh: '通知' };
const template = (over = {}) => ({ templateId: 'entry-delay', title: '입장 지연', texts: TEXTS, status: 'IN_REVIEW', version: 3, ...over });
const PERIOD = { displayFrom: '2020-01-01T00:00:00.000Z', displayUntil: '2090-01-01T00:00:00.000Z' };
const banner = (id, over = {}) => ({ bannerId: `bn-${id}`, productionId: `p-${id}`, imageId: `img-${id}`, alt: `대체 ${id}`, title: `배너 ${id}`, subtitle: `부제 ${id}`, ...PERIOD, ...over });
const NAMES = { 'p-a': 'LUMEN 콘서트', 'p-b': '별밤 재즈', 'p-c': '달빛 뮤지컬' };
const homeOf = (over = {}) => ({ version: 7, updatedBy: '민호(운영자)', updatedAt: '2026-12-20T00:00:00.000Z', banners: [banner('a'), banner('b')], themes: [{ themeId: 'th-1', name: '재즈', productionIds: ['p-a'], ...PERIOD }], ...over });

function noticesServer(routes = {}, role = 'commander') {
  let issued = 0;
  return serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '민호', designations: [] }),
    [`GET ${HOME}`]: ok(homeOf()),
    'GET /v1/ops/sale-reviews': ok({ items: Object.entries(NAMES).map(([productionId, title]) => ({ productionId, title, promoterName: '별밤컴퍼니' })), nextCursor: null }),
    [`GET ${TEMPLATES}`]: ok({ items: [template()], nextCursor: null }),
    'GET /v1/ops/commands': ok({ items: [], nextCursor: null }),
    'POST /v1/ops/auth/reauthentications': () => ok({ next: 'DONE', reauthToken: `token-${(issued += 1)}`, factors: ['password', 'totp', 'passkey'], expiresInSeconds: 60 })(),
    ...routes,
  });
}
async function openTab(t, server, tab, wide = true) {
  const s = await openConsolePage(t, { server, module: 'pages/notices/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/notices?tab=${tab}`, wide });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  await s.settle();
  return s;
}
const named = (s, name) => s.all((n) => n.getAttribute('name') === name)[0];
const goTab = (s, name) => s.click(s.all((n) => n.getAttribute('role') === 'tab').find((n) => name.test(n.children.join(''))));
const calls = (s, method, path) => s.server.calls.filter((c) => c.method === method && c.path === path);
const publish = (s) => s.button('홈에 게시하기');
async function reauth(s) {
  await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'test-password');
  await s.change(s.all((n) => n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
  await s.settle();
}
const image = (type = 'image/png') => new File(['x'], 'banner', { type });

test('F-03-5 T3 승인은 재인증 뒤 읽은 판을 If-Match로 싣고, 창을 닫으면 보내지 않고 단추를 다시 켠다', async (t) => {
  const s = await openTab(t, noticesServer({ [APPROVAL]: ok(template({ status: 'APPROVED', version: 4 })) }), 'templates');
  await s.click(s.button('승인'));
  assert.equal(s.button('편집').props.disabled, true);
  await s.click(s.button('취소'));
  assert.equal(s.button('편집').props.disabled, false);
  assert.deepEqual(s.server.writes(), []);
  await s.click(s.button('승인'));
  await reauth(s);
  await s.until(() => s.text().includes('승인했습니다'), '알림');
  const [call] = calls(s, 'POST', `${TEMPLATES}/entry-delay/approvals`);
  assert.deepEqual([call.headers['if-match'], call.headers['x-reauth-token']], ['"3"', 'token-1']);
  assert.equal(s.server.count('GET', TEMPLATES), 2);
});

test('F-03-5 T2 템플릿 고치기가 412면 까닭을 알리고 목록을 다시 읽으며 쓰던 글은 남는다', async (t) => {
  const s = await openTab(t, noticesServer({ [`PATCH ${TEMPLATES}/entry-delay`]: status(412, 'precondition-failed') }), 'templates');
  await s.click(s.button('편집'));
  await s.change(named(s, 'template-title'), '고친 제목');
  await s.click(s.button('저장하고 승인 요청하기'));
  await s.until(() => s.alerts().includes('다른 운영자가 먼저 저장했습니다'), '까닭');
  assert.equal(calls(s, 'PATCH', `${TEMPLATES}/entry-delay`)[0].headers['if-match'], '"3"');
  assert.equal(s.server.count('GET', TEMPLATES), 2);
  assert.equal(named(s, 'template-title').value, '고친 제목');
  await goTab(s, /팬 첫 화면/);
  await goTab(s, /대기실 공지/);
  assert.deepEqual([named(s, 'template-title'), s.alerts()], [undefined, '']);
});

test('F-03-5 T5 새 템플릿을 저장하면 만들고 편집기를 닫는다', async (t) => {
  const s = await openTab(t, noticesServer({ [`POST ${TEMPLATES}`]: done(201, template({ templateId: 'new-one' })) }, 'operator'), 'templates');
  await s.click(s.button('새 템플릿 작성'));
  assert.equal(isOff(s.button('저장하고 승인 요청하기')), true);
  assert.ok(s.text().includes('네 언어(ko·en·ja·zh)가 모두 있어야'));
  await s.change(named(s, 'template-title'), '새 안내');
  await s.change(named(s, 'template-id'), 'new-one');
  for (const [lang, text] of Object.entries(TEXTS)) await s.change(named(s, `template-${lang}`), text);
  await s.click(s.button('저장하고 승인 요청하기'));
  await s.until(() => s.text().includes('저장했습니다'), '알림');
  const [call] = calls(s, 'POST', TEMPLATES);
  assert.deepEqual(JSON.parse(call.body), { templateId: 'new-one', title: '새 안내', texts: TEXTS });
  assert.ok(call.headers['idempotency-key']);
  assert.equal(named(s, 'template-title'), undefined);
});

test('C-T29 고치고 차례를 바꾼 홈 구성을 읽은 판(If-Match)과 사유로 게시하고, 답의 새 판으로 다음 게시를 보낸다', async (t) => {
  const answers = [8, 9];
  const s = await openTab(t, noticesServer({ [`PUT ${HOME}`]: (req) => ok({ ...homeOf(), ...JSON.parse(req.body), version: answers.shift() })() }), 'home');
  assert.match(s.described(publish(s)), /게시 사유를 적어 주세요/);
  await s.click(publish(s));
  assert.deepEqual(s.server.writes(), []);
  await s.click(s.all((n) => n.getAttribute('aria-label') === '2번 배너 위로')[0]);
  assert.equal(s.all((n) => n.getAttribute('aria-label') === '1번 배너 위로')[0].props.disabled, true);
  await s.change(named(s, 'banner-title-0'), '고친 배너');
  await s.change(named(s, 'banner-0-from'), '2026-01-02T09:00');
  await s.change(named(s, 'theme-name-0'), '겨울 재즈');
  await s.change(named(s, 'home-reason'), ' 겨울 시즌 ');
  await s.click(publish(s));
  await s.until(() => s.text().includes('홈에 게시했습니다'), '알림');
  const [first] = calls(s, 'PUT', HOME);
  assert.equal(first.headers['if-match'], '"7"');
  const body = JSON.parse(first.body);
  assert.deepEqual([body.version, body.reason, body.themes[0].name], [7, '겨울 시즌', '겨울 재즈']);
  assert.deepEqual(body.banners.map((b) => [b.bannerId, b.title, b.displayFrom]), [['bn-b', '고친 배너', '2026-01-02T00:00:00.000Z'], ['bn-a', '배너 a', PERIOD.displayFrom]]);
  assert.equal(named(s, 'home-reason').value, '');
  await s.change(named(s, 'home-reason'), '한 번 더');
  await s.click(publish(s));
  await s.until(() => calls(s, 'PUT', HOME).length === 2, '두 번째');
  assert.equal(calls(s, 'PUT', HOME)[1].headers['if-match'], '"8"');
  assert.equal(s.server.count('GET', HOME), 1);
});

const labelled = (s, label) => s.all((n) => n.getAttribute('aria-label') === label)[0];
/** 고르기 창에서 이름으로 공연을 고른다 */
const pick = (s, name) => s.click(s.button(new RegExp(`^${name}`)));

test('C-T29 게시하는 동안 다시 누르면 보내지 않고, 412면 저장된 구성을 알리되 고치던 내용과 사유를 지우지 않는다', async (t) => {
  const answer = held(status(412, 'precondition-failed'));
  const s = await openTab(t, noticesServer({ [`PUT ${HOME}`]: answer }), 'home');
  await s.change(named(s, 'banner-title-0'), '내가 고친 배너');
  await s.change(named(s, 'home-reason'), '사유');
  await s.click(publish(s));
  await s.click(publish(s));
  s.server.routes[`GET ${HOME}`] = ok(homeOf({ version: 9, banners: [banner('b')] }));
  answer.release();
  await s.until(() => s.alerts().includes('다른 운영자가 먼저 저장했습니다'), '까닭');
  assert.equal(calls(s, 'PUT', HOME).length, 1);
  assert.ok(s.alerts().includes('배너 1장(배너 b)'), '저장된 구성을 알리지 않았다');
  assert.deepEqual([named(s, 'banner-title-0').value, named(s, 'home-reason').value], ['내가 고친 배너', '사유']);
  // 지금 판을 보고도 이어 가겠다고 고르기 전에는 옛 판으로만 나가 남의 저장을 덮지 않는다
  await s.click(s.button(/고치던 내용으로 이어 가기/));
  s.server.routes[`PUT ${HOME}`] = (req) => ok({ ...homeOf(), ...JSON.parse(req.body), version: 10 })();
  await s.click(publish(s));
  await s.until(() => calls(s, 'PUT', HOME).length === 2, '다시 게시');
  const last = calls(s, 'PUT', HOME)[1];
  assert.deepEqual([last.headers['if-match'], JSON.parse(last.body).banners[0].title], ['"9"', '내가 고친 배너']);
});

test('C-T29 412 뒤 저장된 구성을 고르면 고치던 내용을 버리고 거기서 다시 시작한다', async (t) => {
  const s = await openTab(t, noticesServer({ [`PUT ${HOME}`]: status(412, 'precondition-failed') }), 'home');
  await s.change(named(s, 'banner-title-0'), '내가 고친 배너');
  await s.change(named(s, 'home-reason'), '사유');
  s.server.routes[`GET ${HOME}`] = ok(homeOf({ version: 9, banners: [banner('b')] }));
  await s.click(publish(s));
  await s.until(() => s.buttons(/저장된 구성으로 바꾸기/).length === 1, '고르기');
  await s.click(s.button(/저장된 구성으로 바꾸기/));
  await s.until(() => named(s, 'banner-title-1') === undefined, '새 구성');
  assert.deepEqual([named(s, 'banner-title-0').value, named(s, 'home-reason').value, s.alerts()], ['배너 b', '사유', '']);
});

test('C-T29 공연은 판매 승인된 공연 가운데 이름으로 고르고, 승인이 풀린 공연이 든 줄은 바꾸기 전에는 게시할 수 없다', async (t) => {
  const s = await openTab(t, noticesServer({ [`GET ${HOME}`]: ok(homeOf({ banners: [banner('a', { productionId: 'p-gone' })] })), [`PUT ${HOME}`]: ok(homeOf({ version: 8 })) }), 'home');
  await s.change(named(s, 'home-reason'), '사유');
  assert.equal(isOff(publish(s)), true);
  assert.match(s.described(publish(s)), /1번 배너: 판매 승인된 공연만/);
  await s.click(s.button(/판매 승인되지 않은 공연/));
  await pick(s, '별밤 재즈');
  assert.equal(isOff(publish(s)), false);
  await s.click(labelled(s, '1번 테마에 공연 더하기'));
  await pick(s, '달빛 뮤지컬');
  await s.click(labelled(s, '달빛 뮤지컬 앞으로'));
  await s.click(labelled(s, 'LUMEN 콘서트 빼기'));
  await s.click(publish(s));
  await s.until(() => calls(s, 'PUT', HOME).length === 1, '게시');
  const body = JSON.parse(calls(s, 'PUT', HOME)[0].body);
  assert.deepEqual([body.banners[0].productionId, body.themes[0].productionIds], ['p-b', ['p-c']]);
});

test('SCR-068 배너와 테마를 지우고 테마의 노출 기간을 고쳐 게시한다', async (t) => {
  const s = await openTab(t, noticesServer({ [`PUT ${HOME}`]: ok(homeOf({ version: 8 })) }), 'home');
  await s.click(s.button('배너 추가'));
  await s.change(named(s, 'home-reason'), '사유');
  assert.match(s.described(publish(s)), /3번 배너/);
  await s.click(labelled(s, '3번 배너 지우기'));
  await s.click(labelled(s, '1번 배너 지우기'));
  await s.change(named(s, 'theme-0-from'), '2030-03-01T10:00');
  assert.ok(s.text().includes('예정'));
  await s.change(named(s, 'theme-0-until'), '2030-02-01T10:00');
  assert.match(s.described(publish(s)), /1번 테마: 노출 끝은 시작 뒤여야/);
  await s.change(named(s, 'theme-0-until'), '2030-04-01T10:00');
  await s.click(publish(s));
  await s.until(() => calls(s, 'PUT', HOME).length === 1, '게시');
  const body = JSON.parse(calls(s, 'PUT', HOME)[0].body);
  assert.deepEqual(body.banners.map((b) => b.bannerId), ['bn-b']);
  assert.deepEqual([body.themes[0].displayFrom, body.themes[0].displayUntil], ['2030-03-01T01:00:00.000Z', '2030-04-01T01:00:00.000Z']);
  assert.ok(!('draftKey' in body.banners[0]));
});

test('SCR-068 판매 승인된 공연이 100개를 넘어도 끝까지 읽어 뒤쪽 공연을 승인되지 않았다고 막지 않는다', async (t) => {
  const pages = (req) => ok(req.query.includes('cursor=c2') ? { items: [{ productionId: 'p-b', title: '별밤 재즈' }], nextCursor: null } : { items: [{ productionId: 'p-a', title: 'LUMEN 콘서트' }], nextCursor: 'c2' })();
  const s = await openTab(t, noticesServer({ 'GET /v1/ops/sale-reviews': pages }), 'home');
  await s.change(named(s, 'home-reason'), '사유');
  assert.equal(s.server.count('GET', '/v1/ops/sale-reviews'), 2);
  assert.equal(isOff(publish(s)), false, s.described(publish(s)));
});

test('F-03-5 배너와 테마는 상한까지만 더하고, 새 줄은 채우기 전에는 게시할 수 없다', async (t) => {
  const s = await openTab(t, noticesServer({ [`GET ${HOME}`]: ok(homeOf({ banners: [], themes: [] })) }), 'home');
  await s.change(named(s, 'home-reason'), '사유');
  assert.ok(s.text().includes('배너가 없습니다') && s.text().includes('테마가 없습니다'));
  for (let i = 0; i < 11; i += 1) await s.click(s.button('배너 추가'));
  for (let i = 0; i < 6; i += 1) await s.click(s.button('테마 추가'));
  assert.deepEqual([named(s, 'banner-alt-9') !== undefined, named(s, 'banner-alt-10')], [true, undefined]);
  assert.deepEqual([named(s, 'theme-name-4') !== undefined, named(s, 'theme-name-5')], [true, undefined]);
  assert.deepEqual([isOff(s.button('배너 추가')), isOff(s.button('테마 추가')), isOff(publish(s))], [true, true, true]);
});

test('F-03-5 배너 이미지를 올리면 그 배너에 새 이미지를 달아 게시하고, 형식이 틀리면 보내지 않는다', async (t) => {
  const s = await openTab(t, noticesServer({ [IMAGES]: done(201, { imageId: 'img-new', previewUrl: 'https://img.peaket.example/new.webp' }), [`PUT ${HOME}`]: ok(homeOf({ version: 8 })) }), 'home');
  await s.attach(named(s, 'banner-image-1'), image('image/gif'));
  assert.ok(s.alerts().includes('이미지 형식을 확인해 주세요'));
  assert.deepEqual(s.server.writes(), []);
  await s.attach(named(s, 'banner-image-1'), image());
  await s.until(() => s.text().includes('배너 이미지를 올렸습니다'), '올림');
  assert.ok(s.all((n) => n.tag === 'img' && n.getAttribute('src') === 'https://img.peaket.example/new.webp').length >= 1, '올린 그림을 보이지 않는다');
  await s.change(named(s, 'home-reason'), '사유');
  await s.click(publish(s));
  await s.until(() => calls(s, 'PUT', HOME).length === 1, '게시');
  assert.deepEqual(JSON.parse(calls(s, 'PUT', HOME)[0].body).banners.map((b) => b.imageId), ['img-a', 'img-new']);
});

test('F-03-5 템플릿을 저장하는 동안에는 홈 구성을 게시하지 않고, 적은 게시 사유는 탭을 옮겨도 남는다', async (t) => {
  const answer = held(ok(template({ version: 4 })));
  const s = await openTab(t, noticesServer({ [`PATCH ${TEMPLATES}/entry-delay`]: answer, [`PUT ${HOME}`]: ok(homeOf({ version: 8 })) }), 'home');
  await s.change(named(s, 'home-reason'), '사유');
  await goTab(s, /대기실 공지/);
  await s.click(s.button('편집'));
  await s.click(s.button('저장하고 승인 요청하기'));
  await goTab(s, /팬 첫 화면/);
  assert.equal(named(s, 'home-reason').value, '사유');
  await s.click(publish(s));
  assert.equal(calls(s, 'PUT', HOME).length, 0);
  answer.release();
  await s.until(() => s.text().includes('저장했습니다'), '저장');
  await s.click(publish(s));
  await s.until(() => calls(s, 'PUT', HOME).length === 1, '게시');
});

test('F-03-5 T10 viewer와 휴대폰은 홈 구성을 보기만 한다', async (t) => {
  for (const [role, wide] of [['viewer', true], ['commander', false]]) {
    const s = await openTab(t, noticesServer({}, role), 'home', wide);
    assert.ok(s.text().includes('배너 a') && s.text().includes('재즈'));
    assert.deepEqual([s.all((n) => n.tag === 'input' || n.tag === 'textarea').length, s.buttons(/게시|추가/).length], [0, 0]);
    await s.leave();
  }
});

test('OPS-410 배너 이미지를 올리는 동안 고친 제목이 남는다', async (t) => {
  const answer = held(done(201, { imageId: 'img-new' }));
  const s = await openTab(t, noticesServer({ [IMAGES]: answer }), 'home');
  await s.attach(named(s, 'banner-image-0'), image());
  await s.change(named(s, 'banner-title-0'), '올리는 동안 고침');
  answer.release();
  await s.until(() => s.text().includes('배너 이미지를 올렸습니다'), '올림');
  assert.equal(named(s, 'banner-title-0').value, '올리는 동안 고침');
});

test('F-03-5 T2 새 템플릿의 id가 이미 있는 것과 같으면 있는 템플릿을 덮지 않는다', async (t) => {
  const s = await openTab(t, noticesServer({ [`PATCH ${TEMPLATES}/entry-delay`]: ok(template()) }), 'templates');
  await s.click(s.button('새 템플릿 작성'));
  await s.change(named(s, 'template-title'), '새 안내');
  await s.change(named(s, 'template-id'), 'entry-delay');
  for (const [lang, text] of Object.entries(TEXTS)) await s.change(named(s, `template-${lang}`), text);
  await s.click(s.button('저장하고 승인 요청하기'));
  assert.deepEqual(s.server.writes(), []);
  assert.ok(s.alerts().includes('이미 있는 템플릿 id입니다'));
});

test('F-03-5 T2 412 뒤 다시 누르면 남이 저장한 판을 보지 않고 덮지 않는다', async (t) => {
  const s = await openTab(t, noticesServer({ [`PATCH ${TEMPLATES}/entry-delay`]: status(412, 'precondition-failed') }), 'templates');
  await s.click(s.button('편집'));
  s.server.routes[`GET ${TEMPLATES}`] = ok({ items: [template({ version: 4, title: '남이 고친 제목' })], nextCursor: null });
  await s.click(s.button('저장하고 승인 요청하기'));
  await s.until(() => s.server.count('GET', TEMPLATES) === 2, '다시 읽기');
  await s.click(s.button('저장하고 승인 요청하기'));
  assert.deepEqual(calls(s, 'PATCH', `${TEMPLATES}/entry-delay`).map((c) => c.headers['if-match']), ['"3"', '"3"']);
});

test('SCR-068 ③ 템플릿 표에서 편집을 열지 않고 네 언어 문구를 읽고, 목록을 읽지 못하면 다시 시도할 수 있다', async (t) => {
  const s = await openTab(t, noticesServer({ [`GET ${TEMPLATES}`]: status(404, 'not-found') }), 'templates');
  assert.ok(s.alerts().includes('불러오지 못했습니다'));
  s.server.routes[`GET ${TEMPLATES}`] = ok({ items: [template()], nextCursor: null });
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('입장 지연'), '다시 읽기');
  for (const text of Object.values(TEXTS)) assert.ok(s.text().includes(text), text);
});

test('SCR-068 CS 역할이 주소로 열면 읽기 실패가 아니라 권한 안내를 보이고 아무것도 묻지 않는다', async (t) => {
  const s = await openTab(t, noticesServer({}, 'cs_agent'), 'home');
  assert.match(s.text(), /공지 관리 화면은 .*메뉴에 없습니다/);
  assert.equal(s.server.count('GET', HOME), 0);
});

test('SCR-068 ⑥ 지금 떠 있는 대기실 공지를 회차와 문구 이름으로 보이고, 승인된 문구는 회차에 띄우는 길을 준다', async (t) => {
  const COMMANDS = '/v1/ops/commands';
  const s = await openTab(t, noticesServer({
    [`GET ${TEMPLATES}`]: ok({ items: [template({ status: 'APPROVED' })], nextCursor: null }),
    [`GET ${COMMANDS}`]: ok({ items: [{ commandId: 'cmd-1', type: 'LOBBY_BANNER', state: 'ACKED', eventId: null, createdAt: '2026-12-29T01:00:00.000Z' }], nextCursor: null }),
    [`GET ${COMMANDS}/cmd-1`]: ok({ commandId: 'cmd-1', type: 'LOBBY_BANNER', state: 'ACKED', params: { templateId: 'entry-delay' } }),
  }), 'templates');
  await s.until(() => s.server.count('GET', `${COMMANDS}/cmd-1`) === 1, '띄운 문구');
  assert.match(s.server.calls.find((c) => c.path === COMMANDS).query, /type=LOBBY_BANNER/);
  assert.match(s.text(), /지금 떠 있는 대기실 공지1건.*전체 회차/s);
  const hrefs = s.all((n) => n.tag === 'a').map((n) => n.getAttribute('href'));
  assert.ok(hrefs.includes('/commands/cmd-1'), '내리러 가는 길');
  assert.ok(hrefs.includes('/commands?lobbyTemplate=entry-delay'), '회차에 띄우는 길');
});
