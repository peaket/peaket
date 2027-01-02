// 정산·명단을 실제 공연에서 여는 화면(SCR-027, FR-062, d5 §6.10). 계획 FEAT-partner-settlement-live-2026-12-22 SL-01~SL-10.
// 콘솔 레이아웃 아래에 경로 파일(app/)의 레이아웃과 페이지를 그대로 얹어 열고, 눌러서 서버에 간 요청과 보이는 글을 본다.
// 서버 대역의 답은 docs/api/openapi.yaml과 처리기의 오류 꼴을 따른다(계획 §6.3의 표).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { register } from 'node:module';
import { createElement } from 'react';
import { test } from 'node:test';
import { flat, held, nameOf, offline, ok, open, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { blocked, consoleServer, everyFrame, MEMBER, MOCK_WORDS, SESSION, sessionOf, TOUCHED_KEY } from '../../shared/lib/render.test.console.mjs';

// 시험 실행부에는 캔버스와 화면 관찰 도구가 없다. 그래프 라이브러리만 빈 것으로 바꾸고, 그린 값은 요약 글로 본다
globalThis.MutationObserver ??= class {
  observe() {}
  disconnect() {}
};
globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec !== 'chart.js') return next(spec, ctx);
  return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(\`
export class Chart { static register() {} destroy() {} }
export const LineController = 0, BarController = 0, LineElement = 0, BarElement = 0, PointElement = 0, LinearScale = 0, CategoryScale = 0, Filler = 0, Tooltip = 0, Decimation = 0;
\`) };
}`)}`);

// 실행 환경의 시간대로 회차 시각을 그리면 드러나게, UTC보다 늦은 곳에 고정한다(KST PC에서 우연히 맞는 일을 막는다)
process.env.TZ = 'America/New_York';

const PRODUCTION = '0190f3a1-7c2e-7a00-8000-00000000a001';
const DETAIL = `/v1/partner/productions/${PRODUCTION}`;
const [R1, R2, R3] = [1, 2, 3].map((n) => `0190f3a1-7c2e-7a00-8000-00000000e00${n}`);
const TITLE = '바다의 노래';

const eventOf = (eventId, startsAt, over = {}) => ({
  eventId, version: 1, pending: false, openAt: '2026-12-01T11:00:00.000Z', lobbyMinutes: 30, entryOpensAt: null, startsAt,
  endsAt: new Date(Date.parse(startsAt) + 7_200_000).toISOString(), reentryAllowed: false, lobbyShuffle: true, openBatch: false,
  seatAssignment: 'PICK', perPersonLimit: 4, status: 'SCHEDULED', saleStatus: 'ENDED', soldPercent: null, entryClosedAt: null, ...over,
});
// 시작 시각 순은 R1 → R2 → R3이다. 계약은 응답의 차례를 정하지 않아 뒤섞어 준다.
// R1은 한국에서만 25일이고, R3은 해를 넘겨 '1/2'라 글자 순으로는 맨 앞이다
const EVENTS = [eventOf(R3, '2027-01-02T10:00:00.000Z'), eventOf(R1, '2026-12-24T15:30:00.000Z'), eventOf(R2, '2026-12-26T05:00:00.000Z')];
const KST_LABEL = { [R1]: '12/25(금) 00:30', [R2]: '12/26(토) 14:00', [R3]: '1/2(토) 19:00' };
const detailOf = (over = {}) => ({
  productionId: PRODUCTION, version: 3, title: TITLE, genre: '연극', ageRating: null, runningMinutes: 120, place: { placeId: '0190f3a1-7c2e-7a00-8000-00000000b001', name: '바닷가 극장' }, requestedPlace: null,
  artists: [], aliases: [], saleReview: 'APPROVED', hasApprovalHistory: true, saleApprovedAt: '2026-11-20T01:00:00.000Z', rejectionReason: null, suspensionReasonCode: null,
  hasPendingRevision: false, pendingRevisionFields: [], progressStage: 'SETTLEMENT', images: [], events: EVENTS, ...over,
});

const statementOf = (eventId, over = {}) => ({
  kind: 'EVENT', eventId, statementId: eventId.replace('-7a00-', '-7b00-'), pg: 'TOSS', pgStore: 'STANDARD', grossAmount: 100_000, refundAmount: 0, commissionAmount: 5_000, commissionVat: 500, offsetAmount: 0,
  payoutAmount: 94_500, revision: 1, status: 'NOTIFIED', disputeDueAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), payoutDate: '2027-01-08', kycNotice: false, ...over,
});

/** 하위 탭 다섯: 이름, 회차마다 읽는 경로의 끝, 답, 회차가 없을 때의 안내 */
const TABS = [
  { tab: '정산서', path: 'settlements', answer: ok([]), none: '정산서를 볼 회차가 아직 없습니다' },
  { tab: '공연 결과', path: 'report', answer: status(404, 'sales-report-not-ready'), none: '공연 결과를 볼 회차가 아직 없습니다' },
  { tab: '예매자 명단', path: 'attendees', answer: ok({ items: [], nextCursor: null, bookingCount: 0, ticketCount: 0, asOf: '2026-12-22T00:00:00.000Z' }), none: '명단을 볼 회차가 아직 없습니다' },
  { tab: '다운로드 이력', path: 'attendee-exports', answer: ok({ items: [], nextCursor: null }), none: '다운로드 이력을 볼 회차가 아직 없습니다' },
  { tab: '부정 예매 조치', path: 'fraud-report', answer: status(404, 'fraud-report-not-ready'), none: '부정 예매 조치 집계를 볼 회차가 아직 없습니다' },
];
const readOf = (eventId, path) => `/v1/partner/events/${eventId}/${path}`;
/** 다섯 탭을 차례로 열었을 때 회차 하나에 나가는 읽기. 정산서 탭은 배상 요약도 함께 읽는다 */
const readsOfAllTabs = (id) => TABS.flatMap((x) => (x.path === 'settlements' ? [readOf(id, x.path), readOf(id, 'settlement-compensation')] : [readOf(id, x.path)]));
const NO_COMPENSATION = { count: 0, totalAmount: 0, offsetAmount: 0, guaranteeAmount: 0, collectedAmount: 0, billedAmount: 0, remainingAmount: 0 };
const compensationOf = (eventId) => `GET ${readOf(eventId, 'settlement-compensation')}`;
const eventRoutes = (ids) => Object.fromEntries(ids.flatMap((id) => [...TABS.map((x) => [`GET ${readOf(id, x.path)}`, x.answer]), [compensationOf(id), ok(NO_COMPENSATION)]]));
const serverWith = (routes = {}) => consoleServer({ ...eventRoutes([R1, R2, R3]), [`GET ${DETAIL}`]: ok(detailOf()), ...routes });

const APP = '../app/(console)/';
const hasFile = (path) => existsSync(new URL(`../../${path}`, import.meta.url));
/** Next처럼 notFound()를 가장 가까운 not-found 화면으로 받는다. [id] 레이아웃이 부른 것은 그 레이아웃의 바깥이 받는다 */
async function orNotFound(load, segments, make) {
  try {
    return await make();
  } catch (e) {
    if (!/notFound\(\)를 불렀다/.test(e?.message ?? '')) throw e;
    const file = segments.map((x) => `${APP}${x}not-found.tsx`).find(hasFile);
    return createElement((await load(file)).default);
  }
}

function openSettlement(t, { id = PRODUCTION, search = '', server = serverWith(), wide = false, width = null } = {}) {
  return open(t, {
    pathname: `/events/${id}/settlement`,
    search,
    server,
    wide,
    width,
    storage: { [TOUCHED_KEY]: String(Date.now()) },
    screen: async (load) => {
      const { default: Console } = await load('_app/layouts/ConsoleLayout.tsx');
      const { default: EventLayout } = await load(`${APP}events/[id]/layout.tsx`);
      const { default: Page } = await load(`${APP}events/[id]/settlement/page.tsx`);
      const params = Promise.resolve({ id });
      const searchParams = Promise.resolve(Object.fromEntries(new URLSearchParams(search)));
      const page = await orNotFound(load, ['events/[id]/settlement/', 'events/[id]/', 'events/', ''], () => Page({ params, searchParams }));
      return createElement(Console, null, await orNotFound(load, ['events/', ''], () => EventLayout({ children: page, params })));
    },
  });
}

const one = (nodes, what) => {
  assert.equal(nodes.length, 1, `${what}가 하나가 아니다(${nodes.length}개)`);
  return nodes[0];
};
/** 셸(메뉴·위 바)을 뺀 화면 본문 */
const main = (s) => one(s.all((n) => n.tag === 'main'), '본문');
const words = (s) => textOf(main(s)).replace(/\s+/g, ' ');
const subTabs = (s) => s.all((n) => n.getAttribute('role') === 'tab').map(nameOf);
const selectedTab = (s) => nameOf(one(s.all((n) => n.getAttribute('role') === 'tab' && n.getAttribute('aria-selected') === 'true'), '고른 하위 탭'));
async function openTab(s, name) {
  await s.click(one(s.all((n) => n.getAttribute('role') === 'tab' && nameOf(n) === name), `[${name}] 탭`));
  assert.equal(selectedTab(s), name);
}
/** 지금 하위 탭의 '회차' 고르기. 탭마다 제 회차를 따로 갖는다(SL-03) */
const roundSelect = (s) => {
  const ids = s.all((n) => n.tag === 'label' && nameOf(n) === '회차').map((n) => n.getAttribute('htmlFor'));
  return one(s.all((n) => n.tag === 'select' && ids.includes(n.getAttribute('id'))), '회차 고르기');
};
const rounds = (s) => flat(roundSelect(s)).filter((n) => n.tag === 'option').map((n) => ({ id: n.getAttribute('value'), label: nameOf(n) }));
const chosen = (s) => roundSelect(s).getAttribute('value');
/** 회차 하나를 읽은 요청들. path를 주면 그 읽기만 */
const eventReads = (s, path) => s.server.calls.filter((c) => c.path.startsWith('/v1/partner/events/') && (!path || c.path.endsWith(`/${path}`))).map((c) => c.path);
const opened = (s) => s.until(() => subTabs(s).length > 0, '하위 탭');
const NOT_FOUND = '공연을 찾을 수 없습니다';
const NO_ROUNDS = /회차가 (아직 )?없습니다/;
const frameTexts = (s) => everyFrame(s).map((f) => f.text);
function neverSaid(s, pattern, why) {
  for (const [i, text] of frameTexts(s).entries()) assert.doesNotMatch(text, pattern, `${why}(${i === 0 ? '서버가 내려 준 첫 HTML' : `${i}번째 그림`})`);
}
/** 시안 공연의 이름·회차 시각·정산 숫자가 첫 HTML부터 지금까지 어느 그림에도 없다 */
async function noMock(s) {
  const { productions } = await s.load('entities/production/index.ts');
  const mocks = [...MOCK_WORDS, ...productions.flatMap((p) => [p.name, ...p.rounds.map((r) => r.startsAt)]), '10/25(일)', '10/26(월)', '312,884,000', '290,004,000', '251,105,800', '김*민'].filter((w) => w !== '팬미팅');
  assert.ok(mocks.includes('LUMEN 콘서트 2026 서울') && mocks.includes('10/25(일) 18:00 KST'), '시안 값 목록이 비었다');
  for (const [i, text] of frameTexts(s).entries()) for (const w of mocks) assert.ok(!text.includes(w), `${i === 0 ? '서버가 내려 준 첫 HTML' : `${i}번째 그림`}에 시안 값 '${w}'가 있다`);
}

test('SL 준비: 시험은 한국이 아닌 시간대에서 돈다', () => {
  assert.equal(new Date('2026-12-24T15:30:00.000Z').getTimezoneOffset(), 300);
});

/* ---------- SL-01 열린다 ---------- */

test('SL-01 ① 실제 공연의 정산·명단이 열린다: 공연 이름, 공연 탭, 하위 탭 다섯. 공연은 한 번만 읽는다', async (t) => {
  const s = await openSettlement(t);
  await opened(s);
  assert.equal(textOf(one(s.all((n) => n.tag === 'h1'), '제목')).trim(), TITLE);
  const nav = one(s.all((n) => n.tag === 'nav' && n.getAttribute('aria-label') === '공연 메뉴'), '공연 탭');
  const links = flat(nav).filter((n) => n.tag === 'a');
  assert.deepEqual(links.map(nameOf), ['개요', '등록 정보', '좌석맵', '판매 정책', '유보석·초대권', '판매 현황', '현장', '정산·명단', '회차 취소']);
  assert.deepEqual(links.filter((n) => n.getAttribute('aria-current') === 'page').map(nameOf), ['정산·명단']);
  assert.deepEqual(links.map((a) => a.getAttribute('href')), ['', '/edit', '/seatmap', '/policy', '/reserved-seats', '/live', '/staff', '/settlement', '/cancellation'].map((x) => `/events/${PRODUCTION}${x}`));
  assert.deepEqual(subTabs(s), TABS.map((x) => x.tab));
  assert.equal(selectedTab(s), '정산서');
  for (const x of TABS) await openTab(s, x.tab);
  assert.equal(s.server.count('GET', DETAIL), 1, '하위 탭을 옮기는 동안 공연을 다시 읽었다');
});

for (const [n, over, badge] of [
  ['②', {}, /^(판매 )?승인(됨)?$/],
  ['③', { saleReview: 'SUBMITTED' }, /^재승인 대기$/],
  ['④', { saleReview: 'SUBMITTED', hasApprovalHistory: false, saleApprovedAt: null }, /^(판매 )?승인 대기$/],
  ['⑤', { saleReview: 'SUSPENDED', suspensionReasonCode: 'OTHER' }, /^판매 중지$/],
  ['⑥', { saleReview: 'REJECTED', hasApprovalHistory: false, saleApprovedAt: null, rejectionReason: '사유' }, /^반려$/],
  ['⑦', { saleReview: 'REJECTED', rejectionReason: '사유' }, /^변경 반려$/],
  ['⑧', { saleReview: 'DRAFT', hasApprovalHistory: false, saleApprovedAt: null }, /^초안$/],
]) {
  test(`SL-01 ${n} 판매 승인 배지는 서버 값이다(${over.saleReview ?? 'APPROVED'}, 승인 이력 ${over.hasApprovalHistory ?? true})`, async (t) => {
    const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: ok(detailOf(over)) }) });
    await opened(s);
    const title = one(s.all((x) => x.tag === 'h1'), '제목');
    const badges = flat(title.parent).filter((x) => (x.getAttribute('class') ?? '').split(' ').includes('badge')).map((x) => textOf(x).trim());
    assert.equal(badges.filter((b) => badge.test(b)).length, 1, `제목 옆 배지: ${badges.join(' | ')}`);
  });
}

/* ---------- SL-02 회차 ---------- */

for (const [i, x] of TABS.entries()) {
  test(`SL-02 ${i + 1} ${x.tab}: 회차가 시작 시각 순으로 요일까지 KST로 나오고, 고른 회차의 ID로 읽는다`, async (t) => {
    // 세 회차가 모두 끝난 뒤다. 끝나기 전에는 묻지 않는 탭이 있다(SL-11)
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-05T00:00:00.000Z') });
    const s = await openSettlement(t);
    await opened(s);
    await openTab(s, x.tab);
    assert.deepEqual(rounds(s).map((r) => r.id), [R1, R2, R3]);
    for (const r of rounds(s)) assert.ok(r.label.includes(KST_LABEL[r.id]), `'${r.label}'에 '${KST_LABEL[r.id]}'가 없다`);
    await s.until(() => eventReads(s, x.path).length === 1, '첫 회차 읽기');
    await s.change(roundSelect(s), R3);
    await s.until(() => eventReads(s, x.path).length === 2, '고른 회차 읽기');
    await s.settle();
    assert.deepEqual(eventReads(s, x.path), [readOf(R1, x.path), readOf(R3, x.path)]);
    assert.equal(chosen(s), R3);
    await noMock(s);
  });
}

test('SL-02 6 공연을 읽는 동안에도 시안 공연과 회차를 보이지 않고, 회차가 없다고도 하지 않는다', async (t) => {
  const answer = held(ok(detailOf()));
  const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: answer }) });
  await s.until(() => s.server.count('GET', DETAIL) === 1, '공연 읽기의 요청');
  await noMock(s);
  answer.release();
  await opened(s);
  await noMock(s);
  neverSaid(s, NO_ROUNDS, '회차가 있는데 없다고 했다');
});

test('SL-02 7 고른 회차의 정산서로 바뀐다', async (t) => {
  const s = await openSettlement(t, { server: serverWith({ [`GET ${readOf(R1, 'settlements')}`]: ok([statementOf(R1, { grossAmount: 111_000 })]), [`GET ${readOf(R2, 'settlements')}`]: ok([statementOf(R2, { grossAmount: 222_000 })]) }) });
  await opened(s);
  await s.until(() => words(s).includes('111,000'), '첫 회차의 정산서');
  await s.change(roundSelect(s), R2);
  await s.until(() => words(s).includes('222,000'), '고른 회차의 정산서');
  assert.ok(!words(s).includes('111,000'));
});

test('SL-02 8 [명단 내려받기] 창도 이 공연의 이름을 보인다', async (t) => {
  const s = await openSettlement(t, { width: 1280 });
  await opened(s);
  await openTab(s, '예매자 명단');
  await s.until(() => s.buttons('명단 내려받기').length > 0, '[명단 내려받기]');
  await s.click(s.button('명단 내려받기'));
  const dialog = one(s.all((n) => n.getAttribute('role') === 'dialog' && textOf(n).includes('다운로드 사유')), '내려받기 창');
  assert.ok(textOf(dialog).includes(TITLE), textOf(dialog));
  await noMock(s);
});

/* ---------- SL-03 처음 고른 회차 ---------- */

for (const [i, x] of TABS.entries()) {
  test(`SL-03 ${i + 1} ${x.tab}: ?round=가 이 공연의 회차면 그 회차로 시작하고 다른 회차는 읽지 않는다`, async (t) => {
    const s = await openSettlement(t, { search: `?round=${R2}` });
    await opened(s);
    await openTab(s, x.tab);
    await s.until(() => eventReads(s, x.path).length > 0, `${x.tab} 읽기`);
    await s.settle();
    assert.equal(chosen(s), R2);
    assert.deepEqual([...new Set(eventReads(s).map((p) => p.split('/')[4]))], [R2], '주소가 가리키지 않은 회차를 읽었다');
  });
}

for (const [n, why, search] of [
  ['6', '없음', ''],
  ['7', '다른 공연의 회차', '?round=0190f3a1-7c2e-7a00-8000-00000000ffff'],
  ['8', '시안 회차', '?round=perf-lumen-1026'],
  ['9', '빈 값', '?round='],
]) {
  test(`SL-03 ${n} ?round=가 이 공연의 회차가 아니면 하위 탭마다 첫 회차다(${why})`, async (t) => {
    const s = await openSettlement(t, { search });
    await opened(s);
    for (const x of TABS) {
      await openTab(s, x.tab);
      await s.until(() => eventReads(s, x.path).length > 0, `${x.tab} 읽기`);
      assert.equal(chosen(s), R1);
    }
    await s.settle();
    assert.deepEqual(eventReads(s), readsOfAllTabs(R1));
  });
}

/** 회차 하나를 취소한 공연 */
const cancelled = (id) => ok(detailOf({ events: EVENTS.map((e) => (e.eventId === id ? { ...e, status: 'CANCELLED' } : e)) }));
for (const [n, why, search, id] of [['10', '가장 이른 회차가 취소됐으면 그 회차', '', R1], ['11', '?round=가 취소된 회차면 그 회차', `?round=${R2}`, R2]]) {
  test(`SL-03 ${n} 취소된 회차도 처음 회차가 된다: ${why}`, async (t) => {
    const s = await openSettlement(t, { search, server: serverWith({ [`GET ${DETAIL}`]: cancelled(id) }) });
    await opened(s);
    for (const x of TABS) {
      await openTab(s, x.tab);
      await s.until(() => eventReads(s, x.path).length > 0, `${x.tab} 읽기`);
      assert.equal(chosen(s), id, x.tab);
    }
    await s.settle();
    assert.deepEqual(eventReads(s), readsOfAllTabs(id));
  });
}

for (const [i, from] of TABS.entries()) {
  test(`SL-03 ${12 + i} [${from.tab}]에서 바꾼 회차를 다른 탭으로 옮기지 않는다`, async (t) => {
    for (const [search, first] of [['', R1], [`?round=${R2}`, R2]]) {
      await t.test(search || '?round= 없음', async (inner) => {
        const s = await openSettlement(inner, { search });
        await opened(s);
        await openTab(s, from.tab);
        await s.change(roundSelect(s), R3);
        assert.equal(chosen(s), R3);
        for (const x of TABS.filter((y) => y !== from)) {
          await openTab(s, x.tab);
          await s.until(() => eventReads(s, x.path).length > 0, `${x.tab} 읽기`);
          assert.equal(chosen(s), first, x.tab);
          await s.settle();
          // 다시 연 탭이 또 읽는지는 정하지 않는다. 다른 회차를 읽지 않는 것만 본다
          assert.deepEqual([...new Set(eventReads(s, x.path))], [readOf(first, x.path)]);
        }
      });
    }
  });
}

/* ---------- SL-04 읽는 중 · 실패 · 없는 공연 ---------- */

test('SL-04 ① 읽는 중에는 읽는 중이라고만 한다', async (t) => {
  const answer = held(ok(detailOf()));
  const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: answer }) });
  await s.until(() => s.server.count('GET', DETAIL) === 1, '공연 읽기의 요청');
  await s.settle();
  const waiting = () => flat(main(s)).some((n) => n.getAttribute('aria-busy') === 'true' || (n.getAttribute('role') === 'status' && /불러오/.test(textOf(n))));
  assert.ok(waiting(), `읽는 중 표시(role="status"의 '불러오…' 글이나 aria-busy)가 없다: ${words(s)}`);
  neverSaid(s, /찾을 수 없|못했습니다|회차가 (아직 )?없습니다/, '읽는 중에 없거나 실패했다고 했다');
  assert.equal(s.buttons('다시 시도').length, 0);
  assert.deepEqual(eventReads(s), [], '회차를 알기 전에 회차 읽기를 보냈다');
  answer.release();
  await opened(s);
  await s.settle();
  assert.ok(!waiting(), '다 읽었는데 읽는 중 표시가 남았다');
});

for (const [n, answer, why] of [['②', status(500), '500'], ['③', status(403), '역할 거절 403'], ['④', status(429), '429'], ['⑨', status(503), '503'], ['⑩', status(504), '504'], ['⑪', offline, '연결 끊김']]) {
  test(`SL-04 ${n} 공연을 읽지 못하면 실패라고 하고, [다시 시도]로 다시 읽는다(${why})`, async (t) => {
    const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: answer }) });
    await s.until(() => s.buttons('다시 시도').length > 0, '[다시 시도]');
    assert.match(s.alerts(), /못했습니다/);
    neverSaid(s, /찾을 수 없|회차가 (아직 )?없습니다/, '실패를 없는 공연이나 없는 회차로 말했다');
    await noMock(s);
    assert.deepEqual(eventReads(s), []);
    // 연결이 끊기면 클라이언트가 스스로 몇 번 더 보낸다. 그 수는 이 화면의 일이 아니다
    const reads = s.server.count('GET', DETAIL);
    if (answer !== offline) assert.equal(reads, 1);
    s.server.routes[`GET ${DETAIL}`] = ok(detailOf());
    await s.click(s.button('다시 시도'));
    await opened(s);
    assert.equal(s.server.count('GET', DETAIL), reads + 1);
    assert.ok(words(s).includes(TITLE));
    assert.equal(s.alerts(), '');
  });
}

test('SL-04 ⑫ [다시 시도]는 또 실패해도 누를 때마다 다시 읽는다', async (t) => {
  const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: status(500) }) });
  for (const times of [1, 2, 3]) {
    await s.until(() => s.server.count('GET', DETAIL) === times && s.buttons('다시 시도').length > 0, `${times}번째 실패와 [다시 시도]`);
    if (times < 3) await s.click(s.button('다시 시도'));
  }
  await s.settle();
  assert.equal(s.server.count('GET', DETAIL), 3);
  neverSaid(s, /찾을 수 없|회차가 (아직 )?없습니다/, '실패를 없는 공연이나 없는 회차로 말했다');
});

/** '공연을 찾을 수 없습니다'와 공연 관리로 가는 길. 실패나 회차 이야기는 하지 않는다 */
async function saysNotFound(s) {
  await s.until(() => words(s).includes(NOT_FOUND), `'${NOT_FOUND}'`);
  const back = flat(main(s)).filter((n) => n.tag === 'a' && n.getAttribute('href') === '/events');
  assert.ok(back.some((n) => nameOf(n).includes('공연 관리')), '본문에 공연 관리로 가는 링크가 없다');
  assert.doesNotMatch(words(s), /못했습니다|회차가 (아직 )?없습니다/);
  assert.equal(s.buttons('다시 시도').length, 0);
  assert.deepEqual(subTabs(s), []);
  assert.deepEqual(eventReads(s), []);
  await noMock(s);
  return words(s);
}

test('SL-04 ⑤ 없는 공연과 다른 판매자의 공연(서버가 같은 404로 답한다)은 공연을 찾을 수 없다고 하고 공연 관리로 가는 길을 준다', async (t) => {
  const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: status(404, 'not-found') }) });
  await saysNotFound(s);
  assert.equal(s.server.count('GET', DETAIL), 1);
});

for (const [n, id] of [['⑥', 'abc'], ['⑦', PRODUCTION.slice(0, -1)], ['⑧', 'evt-없는-공연']]) {
  test(`SL-04 ${n} 꼴이 틀린 ID도 없는 공연과 같은 글이다(${id})`, async (t) => {
    let same;
    // 화면은 한 번에 하나만 연다. 안쪽 시험이 끝나면 먼저 연 화면이 닫힌다
    await t.test('없는 공연', async (inner) => {
      same = await saysNotFound(await openSettlement(inner, { server: serverWith({ [`GET ${DETAIL}`]: status(404, 'not-found') }) }));
    });
    // 서버 대역도 실제 서버처럼 꼴이 틀린 ID에 404 not-found로 답한다. 묻지 않고 닫아도 된다
    const s = await openSettlement(t, { id, server: consoleServer() });
    assert.equal(await saysNotFound(s), same);
  });
}

/* ---------- SL-05 회차가 없는 공연 ---------- */

for (const [n, who, session] of [['①', '관리자', sessionOf()], ['②', '실무자', MEMBER]]) {
  test(`SL-05 ${n} 회차가 하나도 없으면 하위 탭마다 저마다의 안내를 보이고 회차 읽기를 보내지 않는다(${who})`, async (t) => {
    const s = await openSettlement(t, { search: `?round=${R1}`, server: serverWith({ [SESSION]: ok(session), [`GET ${DETAIL}`]: ok(detailOf({ events: [] })) }) });
    await opened(s);
    for (const x of TABS) {
      await openTab(s, x.tab);
      // 실무자의 명단·이력은 잠금 카드가 먼저여도 된다
      const locked = session === MEMBER && /파트너 관리자만 볼 수 있습니다/.test(words(s));
      assert.ok(words(s).includes(x.none) || locked, `${x.tab}: ${words(s)}`);
    }
    await s.settle();
    assert.deepEqual(eventReads(s), []);
    assert.equal(s.alerts(), '');
    await noMock(s);
  });
}

/* ---------- SL-06 역할 ---------- */

const LOCKED = [
  { n: '①', tab: '예매자 명단', path: 'attendees', lock: '예매자 명단은 파트너 관리자만 볼 수 있습니다' },
  { n: '②', tab: '다운로드 이력', path: 'attendee-exports', lock: '다운로드 이력은 파트너 관리자만 볼 수 있습니다' },
];
for (const x of LOCKED) {
  test(`SL-06 ${x.n} 실무자는 [${x.tab}]에서 잠금 카드를 보고 그 읽기는 나가지 않는다`, async (t) => {
    const s = await openSettlement(t, { search: `?round=${R2}`, server: serverWith({ [SESSION]: ok(MEMBER) }) });
    await opened(s);
    await openTab(s, x.tab);
    await s.until(() => words(s).includes(x.lock), '잠금 카드');
    await s.settle();
    assert.deepEqual(eventReads(s, x.path), []);
  });

  test(`SL-06 ${x.n}-2 역할을 읽는 중에는 [${x.tab}]의 읽기를 미루고, 관리자로 밝혀지면 고른 회차를 한 번 읽는다`, async (t) => {
    const session = held(ok(sessionOf()));
    const s = await openSettlement(t, { search: `?round=${R2}`, server: serverWith({ [SESSION]: session }) });
    await opened(s);
    await openTab(s, x.tab);
    await s.settle();
    assert.deepEqual(eventReads(s, x.path), [], '역할을 알기 전에 관리자 전용 읽기를 보냈다');
    session.release();
    await s.until(() => eventReads(s, x.path).length > 0, '관리자 전용 읽기');
    await s.settle();
    assert.deepEqual(eventReads(s, x.path), [readOf(R2, x.path)]);
  });
}

for (const [n, who, session] of [['③', '실무자', MEMBER], ['④', '관리자', sessionOf()]]) {
  test(`SL-06 ${n} [이의 제기]는 실무자에게만 꺼지고 이유가 있다(${who})`, async (t) => {
    const s = await openSettlement(t, { server: serverWith({ [SESSION]: ok(session), [`GET ${readOf(R1, 'settlements')}`]: ok([statementOf(R1)]) }) });
    await opened(s);
    await s.until(() => s.buttons('이의 제기').length > 0, '[이의 제기]');
    const buttons = s.buttons('이의 제기');
    if (session === MEMBER) {
      assert.deepEqual(buttons.map(blocked), buttons.map(() => true));
      for (const b of buttons) assert.match(s.described(b), /파트너 관리자만/);
      await s.click(buttons[0]);
      assert.ok(!words(s).includes('정산서 이의 제기'), '실무자에게 이의 대화상자가 열렸다');
    } else {
      assert.deepEqual(buttons.map(blocked), buttons.map(() => false));
      await s.click(buttons[0]);
      assert.ok(s.text().includes('정산서 이의 제기'), '관리자에게 이의 대화상자가 열리지 않았다');
    }
  });
}

/* ---------- SL-07 열지 않은 명단 ---------- */

test('SL-07 ① 명단을 열지 않으면 예매자 명단과 다운로드 이력을 읽지 않는다(다른 탭을 모두 보고 회차를 바꿔도)', async (t) => {
  const s = await openSettlement(t);
  await opened(s);
  for (const name of ['정산서', '공연 결과', '부정 예매 조치', '정산서']) {
    await openTab(s, name);
    await s.change(roundSelect(s), R2);
  }
  await s.settle();
  assert.deepEqual([...eventReads(s, 'attendees'), ...eventReads(s, 'attendee-exports')], []);
});

test('SL-07 ② [예매자 명단]을 열면 고른 회차의 명단만 한 번 읽는다', async (t) => {
  const s = await openSettlement(t);
  await opened(s);
  await s.settle();
  assert.deepEqual(eventReads(s, 'attendees'), []);
  await openTab(s, '예매자 명단');
  await s.until(() => eventReads(s, 'attendees').length > 0, '명단 읽기');
  await s.settle();
  assert.deepEqual(eventReads(s, 'attendees'), [readOf(R1, 'attendees')], '고르지 않은 회차의 명단까지 읽었다');
  assert.deepEqual(eventReads(s, 'attendee-exports'), []);
});

/* ---------- SL-08 · SL-09 ---------- */

test('SL-08 정산서가 아직 없는 회차는 오류가 아니라 안내다', async (t) => {
  const s = await openSettlement(t);
  await opened(s);
  await s.until(() => words(s).includes('아직 정산서가 없습니다'), '정산서가 없다는 안내');
  assert.equal(s.alerts(), '');
  assert.equal(s.buttons(/다시 (시도|불러오기)/).length, 0);
});

test('SL-09 ① 취소된 회차도 목록에 있고 취소된 것을 글로 알 수 있으며, 고르면 그 회차를 읽는다', async (t) => {
  const events = EVENTS.map((e) => (e.eventId === R2 ? { ...e, status: 'CANCELLED', saleStatus: 'ENDED' } : e));
  const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: ok(detailOf({ events })) }) });
  await opened(s);
  for (const x of TABS) {
    await openTab(s, x.tab);
    assert.deepEqual(rounds(s).map((r) => [r.id, r.label.includes('취소')]), [[R1, false], [R2, true], [R3, false]], x.tab);
    assert.ok(rounds(s)[1].label.includes(KST_LABEL[R2]));
  }
  await openTab(s, '정산서');
  await s.change(roundSelect(s), R2);
  assert.equal(eventReads(s, 'settlements').at(-1), readOf(R2, 'settlements'));
});

test('SL-09 ② 연기된 회차를 취소됐다고 하지 않는다', async (t) => {
  const events = EVENTS.map((e) => (e.eventId === R2 ? { ...e, status: 'POSTPONED' } : e));
  const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: ok(detailOf({ events })) }) });
  await opened(s);
  assert.deepEqual(rounds(s).map((r) => [r.id, r.label.includes('취소')]), [[R1, false], [R2, false], [R3, false]]);
});

/* ---------- SL-10 시안은 그대로 ---------- */

const MOCK_ID = 'evt-lumen-2026';
const MOCK_ROUNDS = ['10/25(일) 18:00 KST', '10/26(월) 17:00 KST'];
const LOCK_ROSTER = '예매자 명단은 파트너 관리자만 볼 수 있습니다';
const REASON_ERROR = '다운로드 사유가 비어 있어 내려받지 않았습니다';
const DOWNLOAD = '예매자 명단 내려받기';
/** 상태 → 고른 하위 탭, 보이는 글, 보이지 않는 글 */
const STATES = {
  정산: ['정산서', ['₩312,884,000', '₩271,273,200', '토스페이먼츠 고객확인(KYC)이 필요합니다'], ['이의 사유 (필수)', '이의 기간이 끝났습니다', '이의를 반영해']],
  'KYC 예고': ['정산서', ['7일 동안 1천만 원 이상이 될 수 있어', '₩312,884,000'], ['고객확인(KYC)이 필요합니다']],
  '이의 제기 대화상자': ['정산서', ['정산서 이의 제기', '이의 사유 (필수)', '₩251,105,800'], []],
  '이의 기간 끝': ['정산서', ['이의 기간이 끝났습니다'], []],
  '재통지(조정)': ['정산서', ['이의를 반영해 조정한 정산서를 다시 알렸습니다'], []],
  '재통지(기각)': ['정산서', ['이의를 받아들이지 않았습니다'], []],
  '공연 결과': ['공연 결과', ['2,288매', '확정 10/26(월) 10:00 KST'], ['확정 전입니다']],
  '공연 결과 확정 전': ['공연 결과', ['확정 전입니다'], ['2,288매']],
  '예매자 명단': ['예매자 명단', ['김*민', '예매 1,031건 · 2,330매'], [REASON_ERROR, '명단 파일을 만드는 중입니다']],
  '다운로드 대화상자': ['예매자 명단', [DOWNLOAD, '다운로드 사유 (필수)'], [REASON_ERROR]],
  '사유 없음 오류': ['예매자 명단', [DOWNLOAD, REASON_ERROR], []],
  '내려받는 중': ['예매자 명단', ['명단 파일을 만드는 중입니다 · XLSX', '536 / 1,031건'], []],
  '명단 실무자 보기': ['예매자 명단', [LOCK_ROSTER], ['김*민']],
  '보유 기간 끝': ['예매자 명단', ['회차가 끝나고 1개월이 지나 명단을 볼 수 없습니다'], ['김*민']],
  '다운로드 이력': ['다운로드 이력', ['10/24(토) 15:02', '스텔라 관리자'], ['내려받은 기록이 없습니다']],
  '다운로드 이력 없음': ['다운로드 이력', ['내려받은 기록이 없습니다'], ['스텔라 관리자']],
  '다운로드 이력 실무자 보기': ['다운로드 이력', ['다운로드 이력은 파트너 관리자만 볼 수 있습니다'], ['스텔라 관리자']],
  '부정 예매 집계': ['부정 예매 조치', ['끝난 사건14건', '소명 인정 비율40%'], []],
  '부정 예매 집계 전': ['부정 예매 조치', ['판매가 시작되고 1시간 뒤부터 집계합니다'], ['끝난 사건14건']],
  '부정 예매 끝난 사건 없음': ['부정 예매 조치', ['끝난 사건0건', '5건 미만이라 보이지 않습니다'], []],
};
const NO_ROUND_PICKER = ['명단 실무자 보기', '다운로드 이력', '다운로드 이력 없음', '다운로드 이력 실무자 보기'];

test('SL-10 ① 시안 표가 화면의 상태 목록을 빠짐없이 덮는다', async () => {
  const { SETTLEMENT_STATES } = await import('../../shared/config/states/scr027.ts');
  assert.deepEqual(Object.keys(STATES), [...SETTLEMENT_STATES]);
});

for (const [state, [tab, shown, hidden]] of Object.entries(STATES)) {
  test(`SL-10 ② 시안 ?state=${state}은 그대로이고 서버를 부르지 않는다`, async (t) => {
    const s = await openSettlement(t, { id: MOCK_ID, search: `?state=${encodeURIComponent(state)}`, server: consoleServer(), wide: true });
    assert.equal(textOf(one(s.all((n) => n.tag === 'h1'), '제목')).trim(), 'LUMEN 콘서트 2026 서울');
    assert.ok(words(s).includes('판매 승인됨'));
    assert.deepEqual(subTabs(s), TABS.map((x) => x.tab));
    assert.equal(selectedTab(s), tab);
    for (const w of shown) assert.ok(s.text().includes(w), `'${w}'가 없다`);
    for (const w of hidden) assert.ok(!s.text().includes(w), `'${w}'가 있다`);
    if (!NO_ROUND_PICKER.includes(state)) assert.deepEqual(rounds(s).map((r) => r.label), MOCK_ROUNDS);
    assert.deepEqual(s.server.calls, []);
  });
}

test('SL-10 ③ 시안 공연을 ?state= 없이 열면 지금처럼 시안의 머리와 회차로 다섯 탭을 그리고, 공연은 서버에서 읽지 않는다', async (t) => {
  const ids = ['perf-lumen-1025', 'perf-lumen-1026'];
  const s = await openSettlement(t, { id: MOCK_ID, server: consoleServer(eventRoutes(ids)) });
  await opened(s);
  assert.equal(textOf(one(s.all((n) => n.tag === 'h1'), '제목')).trim(), 'LUMEN 콘서트 2026 서울');
  for (const x of TABS) {
    await openTab(s, x.tab);
    assert.deepEqual(rounds(s), ids.map((id, i) => ({ id, label: MOCK_ROUNDS[i] })));
    await s.until(() => eventReads(s, x.path).length > 0, `${x.tab} 읽기`);
  }
  assert.deepEqual(eventReads(s), readsOfAllTabs(ids[0]));
  assert.equal(s.server.calls.filter((c) => c.path.startsWith('/v1/partner/productions')).length, 0);
});

test('SL-10 ④ 회차를 그리지 않은 시안 공연도 지금처럼 빈 안내다', async (t) => {
  const s = await openSettlement(t, { id: 'evt-small-musical', server: consoleServer() });
  await opened(s);
  for (const x of TABS) {
    await openTab(s, x.tab);
    assert.ok(words(s).includes(x.none));
  }
  assert.deepEqual(eventReads(s), []);
});

for (const [n, state, lock] of [['⑤', '예매자 명단', LOCK_ROSTER], ['⑥', '다운로드 이력', '다운로드 이력은 파트너 관리자만 볼 수 있습니다']]) {
  test(`SL-10 ${n} 시안의 실무자 보기(?role=member)도 그대로다(${state})`, async (t) => {
    const s = await openSettlement(t, { id: MOCK_ID, search: `?state=${encodeURIComponent(state)}&role=member`, server: consoleServer(), wide: true });
    assert.equal(selectedTab(s), state);
    assert.ok(words(s).includes(lock));
    assert.doesNotMatch(words(s), /김\*민|스텔라 관리자/);
    assert.deepEqual(s.server.calls, []);
  });
}

/* ---------- SL-11 아직 볼 때가 아닌 회차 ---------- */

const SALE_OPEN = '2026-12-31T09:41:00.000Z';
const [CALC_NOTE, OPEN_NOTE] = ['회차가 끝나고, 다음 영업일', '2026년 12월 31일(목) 18:41에 시작합니다.'];
const waitingRound = (over) => detailOf({ events: [eventOf(R1, '2027-01-15T09:00:00.000Z', { openAt: SALE_OPEN, ...over })] });
/** tabs의 줄: 이름, 읽는 경로의 끝, 보여야 하는 글, 서버에 묻는가 */
for (const { n, what, now, saleStatus, tabs } of [
  {
    n: '①', what: '오픈 전', now: '2026-12-28T09:00:00.000Z', saleStatus: 'UPCOMING',
    tabs: [
      ['정산서', 'settlements', ['아직 정산서가 없습니다', '2027년 1월 15일(금) 20:00에 ' + CALC_NOTE], true],
      ['공연 결과', 'report', ['아직 판매를 시작하지 않았습니다', OPEN_NOTE, '판매를 시작한 다음 영업일'], false],
      ['예매자 명단', 'attendees', ['아직 판매를 시작하지 않았습니다', OPEN_NOTE], false],
      ['다운로드 이력', 'attendee-exports', ['내려받은 기록이 없습니다'], true],
      ['부정 예매 조치', 'fraud-report', ['아직 판매를 시작하지 않았습니다', OPEN_NOTE], false],
    ],
  },
  {
    n: '②', what: '오픈하고 30분 뒤', now: '2026-12-31T10:11:00.000Z', saleStatus: 'ON_SALE',
    tabs: [
      ['공연 결과', 'report', ['아직 공연 결과가 없습니다', '2027년 1월 1일(금) 10:00에 오픈 결과를 엽니다', '주말과 공휴일이면 다음 영업일'], false],
      ['예매자 명단', 'attendees', ['예매자가 없습니다'], true],
      ['부정 예매 조치', 'fraud-report', ['판매가 시작되고 1시간 뒤부터 집계합니다', '2026년 12월 31일(목) 19:41부터 볼 수 있습니다.'], false],
    ],
  },
]) {
  test(`SL-11 ${n} ${what}: 볼 때가 되지 않은 탭은 언제부터인지 알리고 실패할 요청을 보내지 않는다`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
    const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: ok(waitingRound({ saleStatus })) }) });
    await opened(s);
    for (const [tab, path, texts, asks] of tabs) {
      await openTab(s, tab);
      await s.until(() => texts.every((x) => words(s).includes(x)), `${tab}의 안내`);
      await s.settle();
      assert.equal(eventReads(s, path).length, asks ? 1 : 0, `${tab} 요청 수`);
      assert.equal(s.alerts(), '');
    }
  });
}

test('SL-11 ③ 취소된 회차는 시작이나 종료를 기다린다고 하지 않고 서버에 묻는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-28T09:00:00.000Z') });
  const s = await openSettlement(t, { server: serverWith({ [`GET ${DETAIL}`]: ok(waitingRound({ saleStatus: 'ENDED', status: 'CANCELLED' })) }) });
  await opened(s);
  for (const [tab, path] of [['공연 결과', 'report'], ['예매자 명단', 'attendees'], ['부정 예매 조치', 'fraud-report']]) {
    await openTab(s, tab);
    await s.until(() => eventReads(s, path).length === 1, `${tab} 읽기`);
    assert.doesNotMatch(words(s), /시작하지 않았습니다|회차가 끝나고, 다음 영업일/);
  }
});

/* ---------- LR-08 오래 걸리는 503(ADR-0515, 계획 FIX-api-client-long-retry-2026-12-22) ---------- */

const RETRY = /^다시 (시도|불러오기)$/;
const busy60 = status(503, 'dependency-unavailable', { 'retry-after': '60' });
const cell = (value) => ({ value, suppressed: false });
const LONG_WAIT = [
  {
    n: '①', tab: '공연 결과', path: 'report', wrong: /숫자를 확인하고|회차를 찾을 수 없|볼 권한이 없/, shown: '1,234매',
    answer: ok({ eventId: R1, edition: 'FINAL', soldSeats: 1_234, refunds: { count: 0, amount: 0 }, byTier: [], salesCurve: [], recommendations: [] }),
  },
  {
    n: '②', tab: '부정 예매 조치', path: 'fraud-report', wrong: /1시간 뒤부터 집계|회차를 찾을 수 없|볼 권한이 없/, shown: '4,321',
    answer: ok({ eventId: R1, asOf: '2026-12-25T21:00:00.000Z', closedCaseCount: cell(4_321), cancelActionCount: cell(0), restrictActionCount: cell(0), cancelledTicketCount: cell(0), resoldAtFaceValueCount: cell(0), byReasonCategory: [], appealAcceptedRatio: null }),
  },
];
for (const x of LONG_WAIT) {
  test(`FE-T4 LR-08 ${x.n} [${x.tab}]은 503(60초)이면 기다리지 않고 실패라고 하며, 누를 때마다 다시 읽는다`, async (t) => {
    const path = readOf(R1, x.path);
    const s = await openSettlement(t, { server: serverWith({ [`GET ${path}`]: busy60 }) });
    await opened(s);
    await openTab(s, x.tab);
    for (const times of [1, 2]) {
      await s.until(() => s.server.count('GET', path) === times && s.buttons(RETRY).length === 1, `${times}번째 실패와 다시 읽는 버튼`);
      assert.match(s.alerts(), /못했습니다/);
      assert.doesNotMatch(words(s), /불러오는 중/);
      neverSaid(s, x.wrong, '실패를 다른 까닭으로 말했다');
      await s.settle();
      assert.equal(s.server.count('GET', path), times, '누르지 않았는데 다시 읽었다');
      if (times === 1) await s.click(s.button(RETRY));
    }
    s.server.routes[`GET ${path}`] = x.answer;
    await s.click(s.button(RETRY));
    await s.until(() => words(s).includes(x.shown), '다시 읽은 값');
    assert.equal(s.server.count('GET', path), 3);
    assert.equal(s.alerts(), '');
  });
}

/* ---------- 정산서 내려받기·이의·명단 더 보기(ADR-0537, ADR-0520) ---------- */

const pressed = async (s, name) => s.click(one(s.buttons(name), `[${name}]`));
const openDialog = (s) => one(s.all((n) => n.getAttribute('role') === 'dialog' && n.getAttribute('aria-modal') === 'true'), '열린 창');

test('FR-062 이의 창은 사유를 고르지 않은 채 열리고, 고르지 않으면 보내지 않는다. 답을 잃고 다시 보내면 처음 멱등 키를 쓴다', async (t) => {
  const DISPUTE = `POST /v1/partner/settlements/${statementOf(R1).statementId}/disputes`;
  const s = await openSettlement(t, { server: serverWith({ [`GET ${readOf(R1, 'settlements')}`]: ok([statementOf(R1)]), [DISPUTE]: offline }) });
  await opened(s);
  await s.until(() => s.buttons('이의 제기').length > 0, '정산서');
  await s.click(s.buttons('이의 제기')[0]);
  const reasons = () => flat(openDialog(s)).filter((n) => n.getAttribute('type') === 'radio');
  assert.deepEqual(reasons().map((n) => n.props.checked), Array(5).fill(false));
  await pressed(s, '이의 제기하기');
  assert.match(textOf(openDialog(s)), /이의 사유를 골라 주세요/);
  assert.deepEqual(s.server.writes(), []);
  await s.check(reasons()[2]);
  await pressed(s, '이의 제기하기');
  await s.until(() => /이미 접수됐을 수 있습니다/.test(textOf(openDialog(s))), '답을 잃었다는 글');
  s.server.routes[DISPUTE] = status(204);
  await pressed(s, '이의 제기하기');
  await s.until(() => /이의를 접수했습니다/.test(words(s)), '접수');
  const sent = s.server.calls.filter((c) => `${c.method} ${c.path}` === DISPUTE);
  // 연결이 끊기면 클라이언트도 스스로 다시 보내므로 수는 세지 않는다
  assert.ok(sent.length >= 2);
  assert.deepEqual([...new Set(sent.map((c) => c.body))].map((body) => JSON.parse(body)), [{ reasonCode: 'COMMISSION' }]);
  assert.equal(new Set(sent.map((c) => c.headers['idempotency-key'])).size, 1);
});

test('FR-027 실무자도 고른 회차의 정산서를 고른 형식으로 내려받는다. 실패하면 창에 남아 까닭을 말한다', async (t) => {
  const EXPORT = `POST ${readOf(R1, 'settlement-exports')}`;
  const s = await openSettlement(t, { server: serverWith({ [SESSION]: ok(MEMBER), [`GET ${readOf(R1, 'settlements')}`]: ok([statementOf(R1)]), [EXPORT]: status(500) }) });
  await opened(s);
  await s.until(() => s.buttons(/정산서 내려받기$/).length > 0, '내려받기 버튼');
  await s.click(s.buttons(/정산서 내려받기$/)[0]);
  assert.match(textOf(openDialog(s)), /12\/25\(금\) 00:30/);
  await s.check(flat(openDialog(s)).filter((n) => n.getAttribute('type') === 'radio')[2]);
  await pressed(s, '파일 받기');
  await s.until(() => /서버가 응답하지 못했습니다/.test(textOf(openDialog(s))), '실패');
  s.server.routes[EXPORT] = () => new Response('%PDF-1.4', { headers: { 'content-type': 'application/pdf', 'content-disposition': "attachment; filename*=UTF-8''settle.pdf" } });
  await pressed(s, '파일 받기');
  await s.until(() => s.all((n) => n.getAttribute('aria-modal') === 'true').length === 0, '창이 닫힘');
  assert.deepEqual(s.server.calls.filter((c) => `${c.method} ${c.path}` === EXPORT).map((c) => JSON.parse(c.body)), Array(2).fill({ format: 'PDF' }));
});

test('FR-027 예매자 명단은 [ 더 보기 ]로 끝까지 잇고 회차를 일시로 적으며, 내려받기는 엑셀·CSV·PDF를 고른다', async (t) => {
  const rowOf = (n) => ({ orderId: `0190f3a1-7c2e-7a00-8000-0000000${String(n).padStart(5, '0')}`, buyerNameMasked: '이*름', buyerPhoneMasked: '010-****-0000', eventId: R1, seats: [{ seatLabel: `1열 ${n}번`, tier: 'R' }], ticketCount: 1 });
  const pageOf = (from, count, nextCursor) => ({ items: Array.from({ length: count }, (_, i) => rowOf(from + i)), nextCursor, bookingCount: 103, ticketCount: 103, asOf: '2026-12-22T00:00:00.000Z' });
  const s = await openSettlement(t, { server: serverWith({ [`GET ${readOf(R1, 'attendees')}`]: (req) => ok(req.query.includes('cursor=next') ? pageOf(101, 3, null) : pageOf(1, 100, 'next'))() }) });
  await opened(s);
  await openTab(s, '예매자 명단');
  await s.until(() => words(s).includes('1열 100번'), '첫 쪽');
  assert.ok(!words(s).includes('1열 101번'));
  await pressed(s, '더 보기');
  await s.until(() => words(s).includes('1열 103번'), '다음 쪽');
  assert.equal(s.buttons('더 보기').length, 0);
  assert.ok(words(s).includes(KST_LABEL[R1]) && !words(s).includes(R1), '회차를 ID로 적었다');
  await pressed(s, '명단 내려받기');
  assert.deepEqual(flat(openDialog(s)).filter((n) => n.tag === 'label' && /^(XLSX|CSV|PDF)$/.test(nameOf(n))).map(nameOf), ['XLSX', 'CSV', 'PDF']);
});

test('J-T42 ADR-0673 정산서 위에 합계를, 아래에 기각 까닭과 배상 요약을 보인다', async (t) => {
  const server = serverWith({
    [`GET ${readOf(R1, 'settlements')}`]: ok([statementOf(R1, { lastDispute: { reasonCode: 'COMMISSION', submittedAt: '2026-12-26T00:00:00.000Z', result: 'DISMISSED', resolutionNote: '계약의 수수료율과 같습니다', resolvedAt: '2026-12-27T00:00:00.000Z' }, offsets: [], excludedPayments: [] })]),
    [compensationOf(R1)]: ok({ ...NO_COMPENSATION, count: 312, totalAmount: 4_804_800, offsetAmount: 4_000_000, remainingAmount: 804_800 }),
  });
  const s = await openSettlement(t, { server });
  await s.until(() => /먼저 보낸 배상금 312건/.test(words(s)), '배상 요약');
  assert.match(words(s), /이의를 받아들이지 않았습니다: 계약의 수수료율과 같습니다/);
  assert.match(words(s), /중개수수료와 부가세 ?₩5,500/);
  assert.match(words(s), /남은 금액 ?₩804,800/);
});

test('J-T42 ADR-0673 배상 요약만 읽지 못해도 정산서는 그대로 보인다', async (t) => {
  const s = await openSettlement(t, { server: serverWith({ [`GET ${readOf(R1, 'settlements')}`]: ok([statementOf(R1)]), [compensationOf(R1)]: status(403) }) });
  await s.until(() => /배상 요약을 불러오지 못했습니다/.test(words(s)), '배상 실패 안내');
  assert.match(words(s), /₩94,500/);
});

/* ---------- A-T12·A-T29 공연 결과(F-07-17~19, ADR-0667·0705) ---------- */

const RESULT = {
  eventId: R1, edition: 'OPEN', closedAt: '2026-12-21T01:00:00.000Z', soldSeats: 90, seatCount: 100, wantedPeople: 480, soldOutAt: '2026-12-20T11:32:00.000Z', refunds: { count: 10, amount: 1_000_000 }, salesCurve: [], recommendations: [],
  byTier: [{ tier: 'R', tierName: 'R석', seatCount: 100, soldSeats: 100, refundedSeats: 10, salesAmount: 10_000_000 }],
  stages: [{ stage: 'WANTED', count: 480 }, { stage: 'ADMITTED', count: 240 }, { stage: 'FIRST_HOLD', count: 120 }, { stage: 'PAYMENT_ACCEPTED', count: 100 }, { stage: 'ISSUED', count: 90 }],
  tierPace: [{ tier: 'R', tierName: 'R석', seatCount: 100, points: [{ minuteTo: 10, soldSeats: 90 }] }], partnerRecommendations: [],
};
const RECOMMENDATION = { recommendationId: '019a0000-0000-7000-8000-0000000000f1', note: '다음에는 자동 배정을 켜 보세요', recommendedAt: '2026-12-22T01:00:00.000Z' };
const answerPath = `/v1/partner/events/${R1}/recommendations/${RECOMMENDATION.recommendationId}`;
async function openResult(t, result, routes = {}) {
  const s = await openSettlement(t, { search: `?round=${R1}`, server: serverWith({ [`GET ${readOf(R1, 'report')}`]: ok(result), ...routes }) });
  await opened(s);
  await openTab(s, '공연 결과');
  await s.until(() => /얼마나 원했나/.test(words(s)), '공연 결과');
  return s;
}

test('A-T12 F-07-17 오픈 결과는 수요·떠난 단계·판매 속도를 보이고, 확정하지 않은 환불과 매출은 보이지 않는다', async (t) => {
  const s = await openResult(t, RESULT);
  assert.match(words(s), /오픈 결과/);
  assert.match(words(s), /480명이 100석을 원했습니다\. 좌석 하나에 4\.8명/);
  assert.match(words(s), /입장\s*240\s*50%\s*240/);
  assert.doesNotMatch(words(s), /순 판매|환불 금액|PEAKET의 권고|봇/);
});

test('A-T34 ⑧ 등급마다 매진된 때를 보이고, 유보석 기록이 없는 회차는 셀 수 없다고 적는다', async (t) => {
  const tierPace = [
    { tier: 'R', tierName: 'R석', seatCount: 100, soldOutMinute: 75, points: [{ minuteTo: 10, soldSeats: 90 }] },
    { tier: 'S', tierName: 'S석', seatCount: 100, isSoldOutUnknown: false, points: [{ minuteTo: 10, soldSeats: 9 }] },
    { tier: 'A', tierName: 'A석', seatCount: 100, isSoldOutUnknown: true, points: [{ minuteTo: 10, soldSeats: 9 }] },
    { tier: 'B', tierName: 'B석', seatCount: 100, points: [{ minuteTo: 10, soldSeats: 9 }] },
  ];
  const s = await openResult(t, { ...RESULT, soldOutAt: undefined, tierPace });
  assert.match(words(s), /R석 오픈 1시간 15분 뒤 매진 · S석 매진되지 않음 · A석 셀 수 없음 · B석 셀 수 없음/);
  assert.match(words(s), /모두 매진되었는지 셀 수 없습니다/);
  assert.doesNotMatch(words(s), /매진되지 않았습니다/);
});

test('A-T12 F-07-17 [부정 예매 조치 보기]는 그 탭을 보던 회차로 연다', async (t) => {
  const s = await openResult(t, RESULT, { [`GET ${readOf(R2, 'report')}`]: ok({ ...RESULT, eventId: R2 }) });
  await s.change(roundSelect(s), R2);
  await s.until(() => /얼마나 원했나/.test(words(s)), '다른 회차의 결과');
  await s.click(s.button('부정 예매 조치 보기'));
  assert.equal(selectedTab(s), '부정 예매 조치');
  await s.until(() => s.server.count('GET', readOf(R2, 'fraud-report')) === 1, '그 회차의 집계');
  assert.equal(s.server.count('GET', readOf(R1, 'fraud-report')), 0);
});

test('A-T12 F-07-19 최종 결과는 환불을 뺀 판매와 매출을 오픈 결과의 내용과 함께 보인다', async (t) => {
  const s = await openResult(t, { ...RESULT, edition: 'FINAL' });
  assert.match(words(s), /최종 결과/);
  assert.match(words(s), /판매 100매 − 환불 10매/);
  assert.match(words(s), /₩10,000,000/);
  assert.match(words(s), /어디에서 떠났나/);
});

test('A-T29 F-07-18 관리자는 권고에 답하고, 답한 뒤에는 답과 날짜가 보인다', async (t) => {
  const s = await openResult(t, { ...RESULT, partnerRecommendations: [RECOMMENDATION] }, { [`PUT ${answerPath}`]: ok({ ...RECOMMENDATION, response: 'ACCEPTED', respondedAt: '2026-12-23T01:00:00.000Z' }) });
  assert.match(words(s), /다음에는 자동 배정을 켜 보세요/);
  s.server.routes[`GET ${readOf(R1, 'report')}`] = ok({ ...RESULT, partnerRecommendations: [{ ...RECOMMENDATION, response: 'ACCEPTED', respondedAt: '2026-12-23T01:00:00.000Z' }] });
  await s.click(s.button('받아들임'));
  await s.until(() => /받아들임 12\/23\(수\)/.test(words(s)), '남은 답');
  assert.deepEqual(JSON.parse(s.server.calls.find((c) => c.method === 'PUT').body), { response: 'ACCEPTED' });
});

test('A-T29 F-07-18 실무자는 권고를 읽기만 한다', async (t) => {
  const member = await openResult(t, { ...RESULT, partnerRecommendations: [RECOMMENDATION] }, { [SESSION]: ok(MEMBER) });
  await member.until(() => /답은 파트너 관리자가 합니다/.test(words(member)), '안내');
  assert.equal(member.buttons('받아들임').length, 0);
});

test('A-T29 F-07-18 확인이 끝난 권고에 답하면 까닭을 알린다', async (t) => {
  const admin = await openResult(t, { ...RESULT, partnerRecommendations: [RECOMMENDATION] }, { [`PUT ${answerPath}`]: status(409, 'decision-state-conflict') });
  await admin.click(admin.button('받아들이지 않음'));
  await admin.until(() => admin.alerts().includes('이미 확인이 끝난 권고'), '까닭');
});

test('A-T12 F-07-17 지난 회차를 고르기 전에는 다른 회차를 읽지 않고, 고르면 그 회차의 속도만 읽는다', async (t) => {
  const pace = readOf(R2, 'report-pace');
  const s = await openResult(t, RESULT, {
    'GET /v1/partner/productions': ok({ items: [], nextCursor: null }),
    [`GET ${pace}`]: ok({ eventId: R2, seatCount: 50, tierPace: [{ tier: 'S', seatCount: 50, points: [{ minuteTo: 20, soldSeats: 25 }] }] }),
  });
  assert.equal(s.server.count('GET', '/v1/partner/productions'), 0);
  await s.click(s.button('지난 회차와 겹쳐 보기'));
  const picker = () => s.all((n) => n.tag === 'label' && /겹쳐 볼 지난 회차/.test(textOf(n)))[0]?.querySelectorAll('select')[0];
  await s.until(() => picker()?.querySelectorAll('option').length > 1, '회차 목록');
  await s.change(picker(), R2);
  await s.until(() => /그대로 견줄 수 없습니다/.test(words(s)), '겹친 그래프');
  assert.equal(s.server.count('GET', pace), 1);
  assert.equal(s.server.count('GET', readOf(R2, 'report')), 0);
});
