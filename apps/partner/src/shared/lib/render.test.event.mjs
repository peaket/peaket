// 실제 공연 화면(/events, /events/[id]/…)을 그려 보는 시험의 공용 도우미(시험 전용, 계획 FEAT-partner-event-truth-2026-12-23 §5).
// 콘솔 레이아웃 아래에 경로 파일(app/)의 페이지를 그대로 얹어 연다. 칸과 버튼은 사람이 읽는 이름으로 찾는다.
// 서버 대역의 답은 core-svc modules/catalog와 ops-svc realtime-table의 처리기가 내는 꼴이고, 꼴은 event-fixtures.test.mjs가 계약 스키마로 확인한다.
import assert from 'node:assert/strict';
import { createElement, Fragment, useState } from 'react';
import { flat, isOff, nameOf, ok, open, optionsOf, status, textOf } from './render.test.harness.mjs';
import { consoleServer, TOUCHED_KEY } from './render.test.console.mjs';
import { alertsShown, dialogs, fieldName, press, squash } from './render.test.auth.mjs';

export const PRODUCTION = '0190f3a1-7c2e-7a00-8000-00000000a001';
export const TITLE = '바다의 노래';
export const [R1, R2, R3] = [1, 2, 3].map((n) => `0190f3a1-7c2e-7a00-8000-00000000e00${n}`);
const BASE = `/v1/partner/productions/${PRODUCTION}`;
export const DETAIL = `GET ${BASE}`;
export const SEATMAP = `GET ${BASE}/seatmap`;
export const POLICY = `GET ${BASE}/sale-policy`;
export const SAVE = `PUT ${BASE}/sale-policy`;
export const LISTS = `GET ${BASE}/sale-eligibility-lists`;
export const UPLOAD = `POST ${BASE}/sale-eligibility-lists`;
export const REMOVE = (key) => `DELETE ${BASE}/sale-eligibility-lists/${key}`;
export const DAILY_SALES = (eventId) => `GET /v1/partner/events/${eventId}/daily-sales`;
export const salesCountsOf = (soldCount = 0, soldAmount = 0, canceledCount = 0, canceledAmount = 0, invitationIssuedCount = 0, invitationEndedCount = 0) => ({ soldCount, soldAmount, canceledCount, canceledAmount, invitationIssuedCount, invitationEndedCount });
/** 아직 판 것이 없는 회차의 날짜별 판매표. 판매 현황을 여는 시험의 바탕 답이다 */
const noSalesYet = (eventId) => ok({ eventId, asOf: '2027-01-02T03:00:00.000Z', days: [], total: salesCountsOf(), allTime: salesCountsOf() });
export const LIVE = (eventId) => `GET /v1/partner/events/${eventId}/live-snapshot`;
export const CANCELLATION = (eventId) => `GET /v1/partner/events/${eventId}/cancellation`;
/** 이 서버 요청이 몇 번 갔는가 */
export const asked = (s, route) => s.server.count(...route.split(' '));

export const NOT_FOUND = status(404, 'not-found');
/** 대상은 있는데 아직 없는 것(ADR-0617) */
export const NOT_REQUESTED = status(404, 'event-cancellation-not-requested');
export const SEATMAP_NOT_CREATED = status(404, 'seatmap-not-created');

export const eventOf = (eventId, startsAt, over = {}) => ({
  eventId, version: 1, pending: false, openAt: '2027-01-10T11:00:00.000Z', lobbyMinutes: 30, entryOpensAt: null, startsAt,
  endsAt: new Date(Date.parse(startsAt) + 7_200_000).toISOString(), reentryAllowed: false, lobbyShuffle: true, openBatch: false,
  seatAssignment: 'PICK', perPersonLimit: 4, status: 'SCHEDULED', saleStatus: 'UPCOMING', soldPercent: null, entryClosedAt: null, ...over,
});
/** 회차마다 1인 한도가 다르다(4매·2매) */
export const EVENTS = [eventOf(R1, '2027-02-06T09:00:00.000Z'), eventOf(R2, '2027-02-07T08:00:00.000Z', { perPersonLimit: 2 })];
export const detailOf = (over = {}) => ({
  productionId: PRODUCTION, version: 3, title: TITLE, genre: '연극', ageRating: null, runningMinutes: 120, place: { placeId: '0190f3a1-7c2e-7a00-8000-00000000b001', name: '바닷가 극장' }, requestedPlace: null,
  artists: [], aliases: [], saleReview: 'APPROVED', hasApprovalHistory: true, saleApprovedAt: '2026-11-20T01:00:00.000Z', rejectionReason: null, suspensionReasonCode: null,
  hasPendingRevision: false, pendingRevisionFields: [], progressStage: 'OPEN', images: [], events: EVENTS, ...over,
});
/** 판매 승인을 받은 적 없는 공연. 회차의 판매 상태는 null이다 */
export const draftOf = (over = {}) => detailOf({ saleReview: 'DRAFT', hasApprovalHistory: false, saleApprovedAt: null, progressStage: 'REGISTRATION', events: EVENTS.map((e) => ({ ...e, saleStatus: null })), ...over });

/** 등급 ID는 이름과 다르다. 템플릿에서 온 것은 R·S·A이고 에디터에서 더한 것은 t1, t2…다(seatmap-editor/model/price-tiers.ts newTierId) */
export const TIERS = [{ tierId: 'R', name: '바다석', price: 150_000 }, { tierId: 't1', name: '모래석', price: 110_000 }];
export const layoutOf = (priceTiers = TIERS) => ({
  layoutVersion: 4, priceTiers, geometryLocked: false, warnings: [], canvas: { width: 4000, height: 3000 }, stage: [],
  sections: [{ sectionId: 's1', name: '1층', shape: { kind: 'RECT', points: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]] }, tierId: priceTiers[0]?.tierId, seats: [{ seatId: 'a1', row: '1', number: 1, x: 100, y: 100 }] }],
});

const PAGES = {
  overview: ['', 'page.tsx'], policy: ['/policy', 'policy/page.tsx'], seatmap: ['/seatmap', 'seatmap/page.tsx'], live: ['/live', 'live/page.tsx'], cancellation: ['/cancellation', 'cancellation/page.tsx'],
};
/** 한 화면을 콘솔 안에서 연다. s.go(search)는 같은 화면에서 주소의 검색 값만 바뀐 이동이다(서버 부품이 새 값으로 다시 그려진다) */
export async function openPage(t, { pathname, file, params = {}, search = '', routes = {}, ...rest }) {
  let make;
  let replace;
  let load;
  const s = await open(t, {
    ...rest,
    pathname,
    search,
    server: consoleServer(routes),
    storage: { [TOUCHED_KEY]: String(Date.now()) },
    screen: async (loadHere) => {
      load = loadHere;
      const { default: Console } = await load('_app/layouts/ConsoleLayout.tsx');
      const { default: Page } = await load(`../app/(console)/${file}`);
      make = (query) => Page({ params: Promise.resolve(params), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(query))) });
      const first = await make(search);
      const Current = () => {
        const [page, setPage] = useState(first);
        replace = setPage;
        return page;
      };
      return createElement(Console, null, createElement(Current));
    },
  });
  s.go = async (query) => {
    Object.assign(globalThis.testNext, { search: query });
    replace(await make(query));
    await s.settle();
  };
  /** 같은 문서에서 다른 경로로 옮긴다(라우터의 push·replace와 링크). 콘솔은 남고 본문은 새로 만들어진다 */
  s.visit = async (to) => {
    const { default: Page } = await load(`../app/(console)/${to.file}`);
    const query = to.search ?? '';
    const show = (q) => Page({ params: Promise.resolve(to.params ?? {}), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(q))) });
    make = async (q) => createElement(Fragment, { key: to.pathname }, await show(q));
    Object.assign(globalThis.testNext, { pathname: to.pathname, search: query, params: to.params ?? {} });
    Object.assign(s.window.location, { pathname: to.pathname, search: query, href: `${s.window.location.origin}${to.pathname}${query}` });
    replace(await make(query));
    await s.settle();
  };
  return s;
}
export function openEvent(t, tab, { id = PRODUCTION, routes = {}, ...rest } = {}) {
  const [path, file] = PAGES[tab];
  const dailySales = tab === 'live' ? { [DAILY_SALES(R1)]: noSalesYet(R1), [DAILY_SALES(R2)]: noSalesYet(R2) } : {};
  return openPage(t, { pathname: `/events/${id}${path}`, file: `events/[id]/${file}`, params: { id }, routes: { ...dailySales, ...routes }, ...rest });
}

/* ---------- 찾기 ---------- */

const hit = (name, wanted) => (wanted instanceof RegExp ? wanted.test(name) : name === wanted);
/** 셸(메뉴·위 바)을 뺀 본문의 보이는 요소 */
export const inMain = (s, pick) => s.shown((n) => n.closest('main') !== null && pick(n));
export const selects = (s, name, box) => s.shown((n) => n.tag === 'select' && (!box || box.contains(n)) && hit(fieldName(s, n), name));
export function select(s, name, box) {
  const found = selects(s, name, box);
  assert.equal(found.length, 1, `'${name}' 고르기 칸이 하나가 아니다(${found.length}개). 있는 것: ${s.shown((n) => n.tag === 'select').map((n) => fieldName(s, n)).join(' | ')}`);
  return found[0];
}
/** 사람이 보는 글로 고른다 */
export async function choose(s, node, text) {
  const found = optionsOf(node).filter((o) => o.text === text || (text instanceof RegExp ? text.test(o.text) : o.text.includes(text)));
  assert.equal(found.length, 1, `'${text}' 선택지가 하나가 아니다: ${optionsOf(node).map((o) => o.text).join(' | ')}`);
  assert.equal(found[0].disabled, false, `'${text}'을(를) 고를 수 없다`);
  await s.change(node, found[0].value);
}
/** 고르기 칸이 지금 보이는 글. 선택지에 없는 값을 들고 있으면(브라우저에서는 다른 것이 보인다) 실패한다 */
export function shownChoice(node) {
  const found = optionsOf(node).find((o) => o.value === node.value);
  assert.ok(found, `고른 값 '${node.value}'이(가) 선택지에 없다: ${optionsOf(node).map((o) => o.value).join(' | ')}`);
  return found.text;
}
export const chosenValue = (node) => (shownChoice(node), node.value);
/** 제목이 있는 구역. 제목을 담은 가장 가까운 section·region이다 */
export function area(s, heading) {
  const found = s.shown((n) => /^h[1-6]$/.test(n.tag) && hit(squash(textOf(n)), heading)).map((n) => n.closest('section,[role="region"]') ?? n.parent);
  assert.equal(found.length, 1, `'${heading}' 구역이 하나가 아니다(${found.length}개): ${s.shownText()}`);
  return found[0];
}
/** 이 글과, 이 이름의 버튼을 함께 담은 가장 작은 자리(표의 줄이든 카드든) */
export function rowWith(s, text, buttonName) {
  const has = (n) => textOf(n).includes(text) && flat(n).some((b) => b.tag === 'button' && hit(nameOf(b), buttonName));
  const [row] = inMain(s, has).sort((a, b) => textOf(a).length - textOf(b).length);
  assert.ok(row, `'${text}'의 줄에 ${buttonName} 버튼이 없다: ${s.shownText()}`);
  return row;
}
export const buttonIn = (row, name) => flat(row).find((n) => n.tag === 'button' && hit(nameOf(n), name));
/** 이 자리에서 정확히 이 글들 가운데 하나만 담은 가장 안쪽 요소의 글(배지) */
export const badgesIn = (box, words, pick = () => true) => flat(box).filter((n) => pick(n) && words.includes(squash(textOf(n))) && !flat(n).some((c) => squash(textOf(c)) === squash(textOf(n)))).map((n) => squash(textOf(n)));

/** 눌러도 되지 않는 버튼인가. aria-disabled면 눌러 보고 아무 요청도 가지 않는지까지 본다 */
export async function isDead(s, node) {
  if (!isOff(node)) return false;
  const before = s.server.calls.length;
  await s.click(node);
  assert.equal(s.server.calls.length, before, `꺼진 [${nameOf(node)}]이(가) 요청을 보냈다`);
  assert.equal(dialogs(s).length, 0, `꺼진 [${nameOf(node)}]이(가) 대화상자를 열었다`);
  return true;
}
/** 누르면 먼저 묻는 버튼을 누른다. 아직 아무것도 보내지 않아야 하고, 열린 대화상자를 돌려준다 */
export async function askedFirst(s, node) {
  const before = s.server.writes().length;
  await s.click(node);
  assert.equal(s.server.writes().length, before, `[${nameOf(node)}]이(가) 묻지 않고 보냈다`);
  const [box] = dialogs(s);
  assert.ok(box, `[${nameOf(node)}]이(가) 묻는 대화상자를 열지 않았다`);
  return box;
}
export const waitAlert = (s, words, what = '알림') => s.until(() => hit(alertsShown(s), words), what);
export const cancelDialog = (s) => press(s, /취소|닫기|그대로|돌아가/, dialogs(s)[0]);

/* ---------- 공연 머리 ---------- */

export const TAB_NAMES = ['개요', '등록 정보', '좌석맵', '판매 정책', '유보석·초대권', '판매 현황', '현장', '정산·명단', '회차 취소'];
const TAB_PATHS = ['', '/edit', '/seatmap', '/policy', '/reserved-seats', '/live', '/staff', '/settlement', '/cancellation'];
export const eventTabs = (s) => s.shown((n) => n.tag === 'a' && n.closest('nav[aria-label="공연 메뉴"]') !== null);
/** 아홉 탭이 있고 지금 탭 하나만 표시됐다 */
export function sameTabs(s, current) {
  const found = eventTabs(s);
  assert.deepEqual(found.map((n) => [nameOf(n), n.getAttribute('href').split('?')[0]]), TAB_NAMES.map((name, i) => [name, `/events/${PRODUCTION}${TAB_PATHS[i]}`]));
  assert.deepEqual(found.filter((n) => n.getAttribute('aria-current') === 'page').map(nameOf), [current]);
}
