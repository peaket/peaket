// SCR-032 법정 조치의 쓰기(F-03-7, control-tower §9, ASVS 3.3.4). 진짜 연결 화면에서 누르고 서버 대역이 받은 요청을 본다: 몇 번, 어떤 키와 토큰으로 나가는지, 실패한 뒤 무엇이 남는지.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const BASE = '/v1/ops/compliance';
const REAUTH = 'POST /v1/ops/auth/reauthentications';
const TAKEDOWN = `POST ${BASE}/notices/n-1/takedown`;
const EXTRACT = `POST ${BASE}/data-requests/d-1/extraction-requests`;
const APPROVE = `POST ${BASE}/data-requests/d-1/approvals`;
const UNKNOWN = '처리되었는지 알 수 없습니다';

const noticeOf = (id, over = {}) => ({ noticeId: id, agencyName: `기관 ${id}`, status: 'OPEN', view: 'FULL', reviewIds: [], documents: [], ...over });
const requestOf = (over = {}) => ({ requestId: 'd-1', agencyName: '경찰서 d-1', status: 'RECEIVED', view: 'FULL', dataItems: ['BOOKINGS'], subjects: [], documents: [], ...over });
const incident = { incidentId: 'i-1', kind: 'INTRUSION', status: 'OPEN', view: 'FULL', duties: [], filings: [], decidedAt: null };
const review = { reviewId: 'rv-1', period: '2026-11', completedAt: null, items: [{ findingId: 'f-1', rule: 'BULK_DOWNLOAD', subjectAccountId: 'admin-9', closedAt: null, detectedAt: '2026-12-01T00:00:00.000Z' }] };
const page = (items) => ok({ items, nextCursor: null });

async function openCompliance(t, { tab = 'requests', role = 'commander', request = requestOf(), routes = {} } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '민호', designations: [] }),
    [`GET ${BASE}/notices`]: page([noticeOf('n-1'), noticeOf('n-2')]),
    [`GET ${BASE}/notices/n-1`]: ok(noticeOf('n-1')),
    [`GET ${BASE}/notices/n-2`]: ok(noticeOf('n-2')),
    [`GET ${BASE}/data-requests`]: page([request]),
    [`GET ${BASE}/data-requests/d-1`]: ok(request),
    [`GET ${BASE}/incidents`]: page([incident]),
    [`GET ${BASE}/incidents/i-1`]: ok(incident),
    [`GET ${BASE}/access-reviews`]: page([review]),
    [REAUTH]: ok({ next: 'DONE', reauthToken: 'tok-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/compliance/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/compliance?tab=${tab}` });
  await s.until(() => !s.text().includes('목록을 불러오는 중'), '목록');
  return s;
}
const sent = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route);
const keysOf = (s, route) => new Set(sent(s, route).map((c) => c.headers['idempotency-key']));
/** 이름표(.label)가 이 글로 시작하는 칸 */
const field = (s, label) => {
  const [found] = s.all((n) => n.tag === 'label' && n.children[0]?.props?.className === 'label' && n.children[0].children.join('').startsWith(label));
  assert.ok(found, `[${label}] 칸이 없다`);
  return found.children.find((c) => ['input', 'textarea', 'select'].includes(c.tag));
};
async function choose(s, name) {
  await s.click(s.button(name));
  await s.until(() => !s.text().includes('상세를 불러오는 중'), '상세');
}
async function reauthenticate(s) {
  await s.change(s.all((n) => n.tag === 'input' && n.props.type === 'password')[0], 'pw');
  await s.change(s.all((n) => n.tag === 'input' && n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
}
const isReauthOpen = (s) => s.text().includes('수사기관 자료 재인증');

test('F-03-7 T30-1 노출 차단은 사유가 있어야 나가고, 503 뒤 다시 누르면 같은 키, 성공한 뒤에는 새 키를 쓴다', async (t) => {
  const s = await openCompliance(t, { routes: { [TAKEDOWN]: status(503) } });
  await choose(s, /기관 n-1/);
  await s.click(s.button('노출 차단'));
  await s.click(s.button('노출을 차단합니다'));
  assert.deepEqual(s.server.writes(), []);
  assert.ok(s.alerts().includes('사유는 1~2,000자입니다'));
  await s.change(field(s, '차단 사유'), '암표 게시물');
  await s.click(s.button('노출을 차단합니다'));
  await s.until(() => s.alerts().includes('처리하지 못했습니다(503)'), '503');
  assert.equal(field(s, '차단 사유').value, '암표 게시물', '실패했는데 적은 사유가 지워졌다');
  s.server.routes[TAKEDOWN] = ok({});
  await s.click(s.button('노출을 차단합니다'));
  await s.until(() => s.text().includes('노출을 차단했습니다'), '성공');
  assert.equal(s.buttons('노출을 차단합니다').length, 0, '성공했는데 창이 남았다');
  assert.equal(keysOf(s, TAKEDOWN).size, 1, '다시 보내며 키가 바뀌었다');
  assert.deepEqual(JSON.parse(sent(s, TAKEDOWN).at(-1).body), { reason: '암표 게시물' });
  await s.click(s.button('노출 차단'));
  assert.equal(field(s, '차단 사유').value, '');
  await s.change(field(s, '차단 사유'), '암표 게시물');
  await s.click(s.button('노출을 차단합니다'));
  await s.until(() => keysOf(s, TAKEDOWN).size === 2, '새 키');
});

test('F-03-7 T30-2 보내는 동안 다시 눌러도 하나만 나가고, 그 사이 다른 건을 열면 늦은 답이 연 건을 바꾸지 않는다', async (t) => {
  const answer = held(ok({}));
  const s = await openCompliance(t, { routes: { [TAKEDOWN]: answer } });
  await choose(s, /기관 n-1/);
  await s.click(s.button('노출 차단'));
  await s.change(field(s, '차단 사유'), '암표 게시물');
  await s.click(s.button('노출을 차단합니다'));
  await s.until(() => sent(s, TAKEDOWN).length === 1, '요청');
  await s.click(s.button('처리하는 중…'));
  await s.key('Escape');
  assert.equal(s.buttons('처리하는 중…').length, 1, '답을 기다리는 창이 닫혔다');
  await choose(s, /기관 n-2/);
  assert.equal(s.button('노출 차단').props.disabled, true);
  answer.release();
  await s.until(() => s.text().includes('노출을 차단했습니다'), '답');
  await s.until(() => s.server.count('GET', `${BASE}/notices/n-2`) === 2, '연 건 다시 읽기');
  assert.equal(sent(s, TAKEDOWN).length, 1);
  assert.equal(s.all((n) => n.tag === 'h3').some((h) => h.children.join('') === '기관 n-2'), true);
  assert.equal(s.server.count('GET', `${BASE}/notices/n-1`), 1, '떠난 건을 다시 열람했다');
});

test('F-03-7 T30-3 추출 요청은 범위와 사유를 확인하고 재인증 토큰을 싣는다. 실패하면 재인증 창이 남고 성공하면 닫힌다', async (t) => {
  const s = await openCompliance(t, { routes: { [EXTRACT]: status(403, 'reauth-required') } });
  await choose(s, /경찰서 d-1/);
  await s.click(s.button('추출 요청'));
  assert.equal(isReauthOpen(s), false);
  assert.ok(s.alerts().includes('뽑을 자료 항목을 하나 이상 골라 주세요'));
  await s.check(s.all((n) => n.tag === 'input' && n.props.type === 'checkbox')[0]);
  await s.change(field(s, '이 범위가'), '예매 확인');
  await s.click(s.button('추출 요청'));
  assert.equal(isReauthOpen(s), true);
  assert.deepEqual(s.server.writes(), [], '재인증 전에 나갔다');
  await reauthenticate(s);
  await s.until(() => s.alerts().includes('다시 인증해 주세요'), '거절');
  assert.equal(isReauthOpen(s), true);
  assert.equal(JSON.parse(sent(s, REAUTH)[0].body).act, 'AUTHORITY_DATA');
  s.server.routes[EXTRACT] = ok({});
  await reauthenticate(s);
  await s.until(() => s.text().includes('추출을 요청했습니다'), '성공');
  assert.equal(isReauthOpen(s), false);
  assert.deepEqual(sent(s, EXTRACT).map((c) => [c.headers['x-reauth-token'], JSON.parse(c.body)]), Array(2).fill(['tok-1', { dataItems: ['BOOKINGS'], reason: '예매 확인' }]));
});

test('F-03-7 T30-4 추출 승인은 재인증 토큰을 한 번만 쓰고, 실패해도 재인증 창을 닫고 연 건을 다시 읽는다', async (t) => {
  const s = await openCompliance(t, { request: requestOf({ status: 'PENDING_APPROVAL' }), routes: { [APPROVE]: status(409, 'already') } });
  await choose(s, /경찰서 d-1/);
  await s.click(s.button('승인'));
  await reauthenticate(s);
  await s.until(() => s.alerts().includes('다른 곳에서 먼저 바뀌었습니다(409)'), '409');
  assert.equal(isReauthOpen(s), false);
  assert.deepEqual(sent(s, APPROVE).map((c) => c.headers['x-reauth-token']), ['tok-1']);
  assert.equal(s.server.count('GET', `${BASE}/data-requests/d-1`), 2);
});

test('F-03-7 T30-5 등록은 빈 칸을 짚고, 답을 듣지 못하면 적던 창을 둔 채 모른다고 적으며, 성공하면 닫고 다시 열 때 비운다', async (t) => {
  const s = await openCompliance(t, { role: 'operator', routes: { [`POST ${BASE}/notices`]: offline } });
  await s.click(s.button('통보·자료 요청 등록'));
  await s.click(s.button('등록'));
  assert.ok(s.alerts().includes('접수 기관 이름을 적어 주세요'));
  assert.deepEqual(s.server.writes(), []);
  await s.change(field(s, '기관 이름'), '진흥원');
  await s.change(field(s, '공문 접수 시각'), '2026-12-20T10:00');
  await s.change(field(s, '게시물 ID'), 'r-1, r-2\nr-3');
  await s.click(s.button('등록'));
  await s.until(() => s.alerts().includes(UNKNOWN), '모름');
  assert.equal(field(s, '기관 이름').value, '진흥원');
  s.server.routes[`POST ${BASE}/notices`] = ok({});
  await s.click(s.button('등록'));
  await s.until(() => s.text().includes('통보를 등록했습니다'), '성공');
  const body = JSON.parse(sent(s, `POST ${BASE}/notices`).at(-1).body);
  assert.deepEqual([body.requester, body.agencyName, body.deadline, body.reviewIds], ['AGENCY', '진흥원', 'H24', ['r-1', 'r-2', 'r-3']]);
  assert.equal(s.buttons('등록').length, 0);
  await s.click(s.button('통보·자료 요청 등록'));
  assert.equal(field(s, '기관 이름').value, '');
});

test('F-03-7 T30-6 등록 종류를 자료 요청으로 바꿔도 적은 기관은 남고, 점검표를 채우기 전에는 보내지 않는다', async (t) => {
  const s = await openCompliance(t, { role: 'operator', routes: { [`POST ${BASE}/data-requests`]: ok({}) } });
  await s.click(s.button('통보·자료 요청 등록'));
  await s.change(field(s, '기관 이름'), '서울경찰청');
  await s.change(field(s, '등록 종류'), 'data');
  assert.equal(field(s, '기관 이름').value, '서울경찰청');
  for (const [label, value] of [['접수 시각', '2026-12-20T10:00'], ['제출 기한', '2026-12-30T10:00'], ['법적 근거', '형사소송법 제215조 제2항'], ['요청 목적', '수사'], ['대상자', 'acc-1\nacc-2']]) await s.change(field(s, label), value);
  const box = (text) => s.all((n) => n.tag === 'label' && n.children.some((c) => typeof c === 'string' && c.startsWith(text)))[0].children[0];
  await s.check(box('예매 내역'));
  await s.click(s.button('등록'));
  assert.ok(s.alerts().includes('법적 근거가 정당한지 확인해 주세요'));
  assert.deepEqual(s.server.writes(), []);
  for (const text of ['법적 근거가', '요청 목적과', '대상 범위가', '제출 기한이', '영장이나']) await s.check(box(text));
  await s.click(s.button('등록'));
  await s.until(() => s.text().includes('자료 요청을 접수했습니다'), '성공');
  const body = JSON.parse(sent(s, `POST ${BASE}/data-requests`)[0].body);
  assert.deepEqual([body.dataItems, body.subjects.map((x) => x.value), body.checklist.courtWarrantAttached], [['BOOKINGS'], ['acc-1', 'acc-2'], true]);
  assert.equal('emergency' in body, false);
});

test('F-03-7 T30-7 보안 사고 판단은 사유가 있어야 나가고 멱등 키를 싣는다', async (t) => {
  const route = `POST ${BASE}/incidents/i-1/determination`;
  const s = await openCompliance(t, { tab: 'incidents', routes: { [route]: ok({}) } });
  await choose(s, /침해사고/);
  await s.click(s.button('판단을 기록합니다'));
  assert.ok(s.alerts().includes('판단 사유를 적어 주세요'));
  assert.deepEqual(s.server.writes(), []);
  await s.change(field(s, '판단 사유'), '외부 접근 확인');
  await s.click(s.button('판단을 기록합니다'));
  assert.deepEqual(s.server.writes(), [], '한 번만 적는 판단이 확인 없이 나갔다');
  await s.click(s.button('이대로 기록합니다'));
  await s.until(() => s.text().includes('해당 판단을 기록했습니다'), '성공');
  assert.deepEqual(JSON.parse(sent(s, route)[0].body), { outcome: 'APPLICABLE', reason: '외부 접근 확인' });
  assert.ok(sent(s, route)[0].headers['idempotency-key']);
});

test('F-03-7 T30-8 이상 건을 종결하면 펼친 근거를 접어, 근거를 저절로 다시 열람하지 않는다', async (t) => {
  const evidence = `${BASE}/access-findings/f-1/evidence`;
  const s = await openCompliance(t, { tab: 'access-reviews', routes: { [`GET ${evidence}`]: status(404, 'not-found'), [`POST ${BASE}/access-findings/f-1/resolution`]: ok({}) } });
  await s.click(s.button(/2026-11/));
  await s.click(s.button('근거 보기'));
  await s.until(() => s.server.count('GET', evidence) === 1, '근거');
  await s.change(field(s, '확인한 사유'), '업무 확인');
  await s.click(s.button('이상 건 종결'));
  await s.until(() => s.text().includes('이상 건을 종결했습니다'), '성공');
  assert.equal(s.buttons('근거 보기').length, 1);
  assert.equal(s.server.count('GET', evidence), 1);
});

test('F-03-7 자료 요청 등록은 화면에 보이는 기관 종류를 그대로 보낸다. 손대지 않은 칸이 다른 기관으로 나가지 않는다', async (t) => {
  const { dataRequestDraftOf, noticeDraftOf } = await import('../model/register-draft.ts');
  const s = await openCompliance(t, { role: 'operator' });
  await s.click(s.button(/등록/));
  await s.change(field(s, '등록 종류'), 'data');
  const shown = field(s, '기관 종류').value;
  assert.equal(dataRequestDraftOf({}, {}).requester, shown);
  assert.equal(noticeDraftOf({}).requester, shown);
});

test('F-03-7 보안 사고 종결의 답을 듣지 못해 다시 누르면 같은 멱등 키를 쓴다', async (t) => {
  const CLOSE = `POST ${BASE}/incidents/i-1/closure`;
  const s = await openCompliance(t, { tab: 'incidents', routes: { [`GET ${BASE}/incidents/i-1`]: ok({ ...incident, decidedAt: '2026-12-01T00:00:00.000Z', duties: [{ duty: 'KISA', doneAt: '2026-12-02T00:00:00.000Z' }] }), [CLOSE]: offline } });
  await choose(s, /^침해사고/);
  await s.click(s.button('보안 사고 종결하기'));
  await s.click(s.button('종결합니다'));
  await s.until(() => s.alerts().includes(UNKNOWN), '모름');
  const attempts = sent(s, CLOSE).length;
  await s.click(s.button('종결합니다'));
  await s.until(() => sent(s, CLOSE).length > attempts, '다시 보냄');
  assert.equal(keysOf(s, CLOSE).size, 1);
});

test('FR-064 이상 건마다 따로 적은 사유가 다른 건의 칸에 나타나지 않는다', async (t) => {
  const two = { ...review, items: [review.items[0], { ...review.items[0], findingId: 'f-2', subjectAccountId: 'admin-8' }] };
  const s = await openCompliance(t, { tab: 'access-reviews', routes: { [`GET ${BASE}/access-reviews`]: page([two]) } });
  await choose(s, /2026-11/);
  const reasons = () => s.all((n) => n.tag === 'label' && textOf(n).startsWith('확인한 사유')).map((n) => n.querySelector('input'));
  await s.change(reasons()[0], '첫 건의 소명');
  assert.deepEqual(reasons().map((n) => n.value), ['첫 건의 소명', '']);
});

test('FR-063 신고 기록은 답을 듣지 못해 다시 보내면 같은 멱등 키를 쓰고, 기록한 뒤에는 칸을 비워 같은 신고가 두 번 쌓이지 않는다', async (t) => {
  const FILE = `POST ${BASE}/incidents/i-1/filings`;
  const decided = { ...incident, decidedAt: '2026-12-01T00:00:00.000Z', decision: 'APPLICABLE', duties: [{ duty: 'ADDITIONAL_24H', dueAt: null, doneAt: null }, { duty: 'KISA_REPORT_24H', dueAt: '2026-12-02T00:00:00.000Z', doneAt: null }] };
  const s = await openCompliance(t, { tab: 'incidents', routes: { [`GET ${BASE}/incidents/i-1`]: ok(decided), [FILE]: offline } });
  await choose(s, /^침해사고/);
  assert.equal(field(s, '의무').value, 'KISA_REPORT_24H', '기한이 있는 남은 의무를 먼저 고른다');
  await s.change(field(s, '기관·방법'), 'KISA 전자민원');
  await s.change(field(s, '수행 시각'), '2026-12-01T10:00');
  await s.change(field(s, '내용 요약'), '신고');
  await s.click(s.button('신고·통지 기록 추가하기'));
  await s.until(() => s.alerts().includes(UNKNOWN), '모름');
  assert.equal(field(s, '내용 요약').value, '신고');
  s.server.routes[FILE] = ok({});
  await s.click(s.button('신고·통지 기록 추가하기'));
  await s.until(() => s.text().includes('신고·통지를 기록했습니다'), '성공');
  assert.equal(keysOf(s, FILE).size, 1);
  assert.deepEqual(JSON.parse(sent(s, FILE).at(-1).body), { duty: 'KISA_REPORT_24H', channel: 'KISA 전자민원', doneAt: '2026-12-01T01:00:00.000Z', summary: '신고' });
  assert.deepEqual(['기관·방법', '수행 시각', '내용 요약'].map((label) => field(s, label).value), ['', '', '']);
});

test('FR-064 이상 건을 보안 사고로 등록하면 이어서 종결하고, 종결만 실패하면 창을 닫아 같은 사고를 또 등록하지 않게 한다', async (t) => {
  const CREATE = `POST ${BASE}/incidents`;
  const RESOLVE = `POST ${BASE}/access-findings/f-1/resolution`;
  const s = await openCompliance(t, { tab: 'access-reviews', routes: { [CREATE]: ok({ incidentId: 'i-9' }), [RESOLVE]: status(503) } });
  await choose(s, /2026-11/);
  await s.click(s.button('보안 사고로 등록'));
  assert.match(s.alerts(), /확인한 사유\(소명\)를 적어 주세요/);
  await s.change(field(s, '확인한 사유'), '외부 반출 의심');
  await s.click(s.button('보안 사고로 등록'));
  assert.match(field(s, '사고 요약').value, /2026-11.*대량 다운로드/);
  await s.change(field(s, '인지 시각'), '2026-12-01T10:00');
  await s.click(s.button('등록'));
  await s.until(() => s.alerts().includes('이상 건은 종결하지 못했습니다'), '종결 실패');
  assert.equal(s.buttons('등록').length, 0);
  assert.equal(sent(s, CREATE).length, 1);
  assert.deepEqual(JSON.parse(sent(s, RESOLVE)[0].body), { reason: '외부 반출 의심', action: 'INCIDENT' });
});

test('FR-034 자료 요청에 원본을 올리고, 검사 중인 파일을 받지 못해도 콘솔에 남아 까닭을 보인다', async (t) => {
  const UPLOAD = `POST ${BASE}/data-requests/d-1/documents`;
  const letter = { documentId: 'doc-1', kind: 'OFFICIAL_LETTER', mediaType: 'application/pdf', sizeBytes: 5, sha256: '', scanStatus: 'CLEAN', uploadedAt: '2026-12-01T00:00:00.000Z' };
  const s = await openCompliance(t, { request: requestOf({ documents: [letter] }), routes: { [UPLOAD]: ok({}), [`GET ${BASE}/documents/doc-1`]: status(409, 'compliance-document-not-clean') } });
  await choose(s, /경찰서 d-1/);
  const picker = s.all((n) => n.tag === 'input' && n.props.type === 'file')[0];
  await s.attach(picker, new File(['x'], '허가서.hwp'));
  assert.match(s.alerts(), /PDF만 받습니다/);
  await s.change(field(s, '올릴 문서'), 'COURT_WARRANT');
  await s.attach(picker, new File(['%PDF-'], '허가서.pdf', { type: 'application/pdf' }));
  await s.until(() => s.text().includes('원본을 올렸습니다'), '올림');
  assert.equal(sent(s, UPLOAD).length, 1);
  await s.click(s.all((n) => n.tag === 'button' && n.getAttribute('aria-label') === '자료 요청서 원본 내려받기')[0]);
  await s.until(() => s.alerts().includes('아직 내려받을 수 없는 파일입니다'), '검사 중');
  assert.deepEqual(s.downloads, []);
  assert.deepEqual(s.moves, []);
});
