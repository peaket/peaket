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
const homeOf = (over = {}) => ({ version: 7, updatedBy: '민호(operator)', updatedAt: '2026-12-20T00:00:00.000Z', banners: [banner('a'), banner('b')], themes: [{ themeId: 'th-1', name: '재즈', productionIds: ['p-a'], ...PERIOD }], ...over });

function noticesServer(routes = {}, role = 'commander') {
  let issued = 0;
  return serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '민호', designations: [] }),
    [`GET ${HOME}`]: ok(homeOf()),
    'GET /v1/ops/sale-reviews': ok({ items: ['p-a', 'p-b'].map((productionId) => ({ productionId })), nextCursor: null }),
    [`GET ${TEMPLATES}`]: ok({ items: [template()], nextCursor: null }),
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
  await goTab(s, /홈 구성/);
  await goTab(s, /템플릿/);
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
  await s.click(s.all((n) => n.getAttribute('aria-label') === '1번 배너 위로')[0]);
  await s.change(named(s, 'banner-title-0'), '고친 배너');
  await s.change(named(s, 'banner-from-0'), '2026-01-02T09:00');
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

test('C-T29 게시하는 동안 다시 누르면 보내지 않고, 412면 새로 읽은 구성에서 다시 시작하되 사유는 남는다', async (t) => {
  const answer = held(status(412, 'precondition-failed'));
  const s = await openTab(t, noticesServer({ [`PUT ${HOME}`]: answer }), 'home');
  await s.change(named(s, 'banner-title-0'), '내가 고친 배너');
  await s.change(named(s, 'home-reason'), '사유');
  await s.click(publish(s));
  await s.click(publish(s));
  s.server.routes[`GET ${HOME}`] = ok(homeOf({ version: 9, banners: [banner('b')] }));
  answer.release();
  await s.until(() => s.alerts().includes('다른 운영자가 먼저 저장했습니다'), '까닭');
  await s.until(() => named(s, 'banner-title-1') === undefined, '새 구성');
  assert.equal(calls(s, 'PUT', HOME).length, 1);
  assert.deepEqual([named(s, 'banner-title-0').value, named(s, 'home-reason').value], ['배너 b', '사유']);
  await s.click(s.button('새로 읽기'));
  assert.equal(s.server.count('GET', HOME), 3);
});

test('C-T29 공연 ID를 승인 전 공연으로 고치면 그 줄을 다시 판정해 게시를 막고, 되돌리면 풀린다', async (t) => {
  const s = await openTab(t, noticesServer(), 'home');
  await s.change(named(s, 'home-reason'), '사유');
  assert.equal(isOff(publish(s)), false);
  for (const [name, good] of [['banner-production-0', 'p-a'], ['theme-productions-0', 'p-a, p-b']]) {
    await s.change(named(s, name), 'p-unknown');
    assert.ok(s.text().includes('노출 안 됨'));
    assert.equal(isOff(publish(s)), true);
    await s.change(named(s, name), good);
    assert.equal(isOff(publish(s)), false);
  }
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
  const s = await openTab(t, noticesServer({ [IMAGES]: done(201, { imageId: 'img-new' }), [`PUT ${HOME}`]: ok(homeOf({ version: 8 })) }), 'home');
  await s.attach(named(s, 'banner-image-1'), image('image/gif'));
  assert.ok(s.alerts().includes('이미지 형식을 확인해 주세요'));
  assert.deepEqual(s.server.writes(), []);
  await s.attach(named(s, 'banner-image-1'), image());
  await s.until(() => s.text().includes('배너 이미지를 올렸습니다'), '올림');
  await s.change(named(s, 'home-reason'), '사유');
  await s.click(publish(s));
  await s.until(() => calls(s, 'PUT', HOME).length === 1, '게시');
  assert.deepEqual(JSON.parse(calls(s, 'PUT', HOME)[0].body).banners.map((b) => b.imageId), ['img-a', 'img-new']);
});

test('F-03-5 템플릿을 저장하는 동안에는 홈 구성을 게시하지 않고, 적은 게시 사유는 탭을 옮겨도 남는다', async (t) => {
  const answer = held(ok(template({ version: 4 })));
  const s = await openTab(t, noticesServer({ [`PATCH ${TEMPLATES}/entry-delay`]: answer, [`PUT ${HOME}`]: ok(homeOf({ version: 8 })) }), 'home');
  await s.change(named(s, 'home-reason'), '사유');
  await goTab(s, /템플릿/);
  await s.click(s.button('편집'));
  await s.click(s.button('저장하고 승인 요청하기'));
  await goTab(s, /홈 구성/);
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

test('OPS-410 테마의 공연 ID 칸에 쉼표를 칠 수 있다', async (t) => {
  const s = await openTab(t, noticesServer(), 'home');
  const box = () => named(s, 'theme-productions-0');
  for (const ch of ',p-b') await s.change(box(), box().value + ch);
  assert.equal(box().value.replace(/ /g, ''), 'p-a,p-b');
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
