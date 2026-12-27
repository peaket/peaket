// 회차 취소 화면이 ?round=의 회차를 고른 채 열리고(PS-17), 취소된 회차를 글로 알린다(PS-18)( SCR-044, d5 §6.12, ADR-0517). 계획 docs/review/plans/FEAT-partner-inbox-settle-2026-12-22.md §2.
// 콘솔 레이아웃 아래에 경로 파일의 페이지를 그대로 얹어 열고, 고른 회차와 서버에 간 읽기를 본다(정산 화면의 SL-03과 같은 꼴).
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { flat, nameOf, ok, open, status, textOf } from '../../../shared/lib/render.test.harness.mjs';
import { consoleServer, TOUCHED_KEY } from '../../../shared/lib/render.test.console.mjs';

const PRODUCTION = '0190f3a1-7c2e-7a00-8000-00000000a001';
const DETAIL = `GET /v1/partner/productions/${PRODUCTION}`;
const [R1, R2, R3, R4] = [1, 2, 3, 4].map((n) => `0190f3a1-7c2e-7a00-8000-00000000e00${n}`);
const statusOf = (eventId) => `/v1/partner/events/${eventId}/cancellation`;

const eventOf = (eventId, startsAt, over = {}) => ({
  eventId, version: 1, pending: false, openAt: '2026-12-01T11:00:00.000Z', lobbyMinutes: 30, entryOpensAt: null, startsAt,
  endsAt: new Date(Date.parse(startsAt) + 7_200_000).toISOString(), reentryAllowed: false, lobbyShuffle: true, openBatch: false,
  seatAssignment: 'PICK', perPersonLimit: 4, status: 'SCHEDULED', saleStatus: 'ENDED', soldPercent: null, entryClosedAt: null, ...over,
});
// 시작 시각 순은 R1 → R2 → R3 → R4이고 응답의 차례는 뒤섞는다. ?round=가 없으면 지금처럼 둘째 회차(R2)다
const EVENTS = [eventOf(R4, '2027-01-04T10:00:00.000Z'), eventOf(R3, '2027-01-03T10:00:00.000Z'), eventOf(R1, '2027-01-01T10:00:00.000Z'), eventOf(R2, '2027-01-02T10:00:00.000Z')];
const detailOf = (events = EVENTS) => ({
  productionId: PRODUCTION, version: 3, title: '바다의 노래', genre: '연극', ageRating: null, runningMinutes: 120, place: { placeId: '0190f3a1-7c2e-7a00-8000-00000000b001', name: '바닷가 극장' }, requestedPlace: null,
  artists: [], aliases: [], saleReview: 'APPROVED', hasApprovalHistory: true, saleApprovedAt: '2026-11-20T01:00:00.000Z', rejectionReason: null, suspensionReasonCode: null,
  hasPendingRevision: false, pendingRevisionFields: [], progressStage: 'ON_SALE', images: [], events,
});
/** 반려된 요청의 상태(openapi PartnerEventCancellationStatus) */
const rejected = (eventId, rejectionReason) => ({
  requestId: '0190f3a1-7c2e-7a00-8000-00000000c001', eventId, kind: 'CANCEL', status: 'REJECTED', requestedAt: '2026-12-20T01:00:00.000Z', reason: '출연진 부상', evidenceRef: null, faultOpinion: null, newStartsAt: null,
  judgementDueAt: null, fault: null, judgementSummary: null, rejectionReason, refundProgress: null, pausedBy: null, postponement: null, compensation: null,
});
const serverWith = (routes = {}) => consoleServer({ [DETAIL]: ok(detailOf()), ...Object.fromEntries([R1, R2, R3, R4].map((id) => [`GET ${statusOf(id)}`, status(404, 'event-cancellation-not-requested')])), ...routes });

/** 화면을 연다. s.go(search)는 같은 화면에서 주소의 ?round=만 바뀐 이동이다(서버 부품이 새 값으로 다시 그려진다) */
async function openCancellation(t, { search = '', server = serverWith() } = {}) {
  let make;
  let replace;
  const s = await open(t, {
    pathname: `/events/${PRODUCTION}/cancellation`,
    search,
    server,
    storage: { [TOUCHED_KEY]: String(Date.now()) },
    screen: async (load) => {
      const { default: Console } = await load('_app/layouts/ConsoleLayout.tsx');
      const { default: Page } = await load('../app/(console)/events/[id]/cancellation/page.tsx');
      make = (query) => Page({ params: Promise.resolve({ id: PRODUCTION }), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(query))) });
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
    replace(await make(query));
    await s.settle();
  };
  await s.until(() => s.all((n) => n.tag === 'select').length > 0, '회차 고르기');
  await s.settle();
  return s;
}
const roundSelect = (s) => {
  const ids = s.all((n) => n.tag === 'label' && nameOf(n).startsWith('회차')).map((n) => n.getAttribute('htmlFor'));
  const found = s.all((n) => n.tag === 'select' && ids.includes(n.getAttribute('id')));
  assert.equal(found.length, 1, '회차 고르기가 하나가 아니다');
  return found[0];
};
const chosen = (s) => roundSelect(s).getAttribute('value');
const statusReads = (s) => [...new Set(s.server.calls.filter((c) => c.path.startsWith('/v1/partner/events/')).map((c) => c.path))];

test('PS-17 ① ?round=가 이 공연의 회차면 그 회차를 고른 채 열리고, 그 회차의 판정만 읽어 보인다', async (t) => {
  const s = await openCancellation(t, { search: `?round=${R3}`, server: serverWith({ [`GET ${statusOf(R3)}`]: ok(rejected(R3, '증빙이 모자랍니다')) }) });
  assert.equal(chosen(s), R3);
  assert.deepEqual(statusReads(s), [statusOf(R3)], '주소가 가리키지 않은 회차를 읽었다');
  assert.ok(s.text().includes('증빙이 모자랍니다'), s.text());
  assert.equal(flat(roundSelect(s)).filter((n) => n.tag === 'option').length, 4);
});

for (const [n, why, search] of [
  ['②', '없음', ''],
  ['③', '다른 공연의 회차', '?round=0190f3a1-7c2e-7a00-8000-00000000ffff'],
  ['④', '회차 ID가 아님', '?round=perf-lumen-1026'],
  ['⑤', '빈 값', '?round='],
]) {
  test(`PS-17 ${n} ?round=가 이 공연의 회차가 아니면 지금처럼 둘째 회차를 고른다(${why})`, async (t) => {
    const s = await openCancellation(t, { search });
    assert.equal(chosen(s), R2);
    assert.deepEqual(statusReads(s), [statusOf(R2)]);
    assert.equal(s.alerts(), '');
  });
}

test('PS-17 ⑥ 회차가 하나뿐이고 ?round=가 없으면 지금처럼 그 회차를 고른다', async (t) => {
  const s = await openCancellation(t, { server: serverWith({ [DETAIL]: ok(detailOf([EVENTS[2]])) }) });
  assert.equal(chosen(s), R1);
});

test('PS-17 ⑦ 취소가 확정된 회차도 ?round=로 고른 채 열린다', async (t) => {
  const events = EVENTS.map((e) => (e.eventId === R3 ? { ...e, status: 'CANCELLED' } : e));
  const s = await openCancellation(t, { search: `?round=${R3}`, server: serverWith({ [DETAIL]: ok(detailOf(events)) }) });
  assert.equal(chosen(s), R3);
});

test('PS-18 ① 회차 고르기에서 취소된 회차에만 "· 취소됨"이 붙고, 예정된 회차와 연기된 회차에는 붙지 않는다', async (t) => {
  const over = { [R3]: 'CANCELLED', [R4]: 'POSTPONED' };
  const events = EVENTS.map((e) => ({ ...e, status: over[e.eventId] ?? 'SCHEDULED' }));
  const s = await openCancellation(t, { server: serverWith({ [DETAIL]: ok(detailOf(events)) }) });
  const options = flat(roundSelect(s)).filter((n) => n.tag === 'option');
  assert.deepEqual(options.map((n) => [n.getAttribute('value'), / · 취소됨$/.test(nameOf(n)), /취소/.test(nameOf(n))]), [[R1, false, false], [R2, false, false], [R3, true, true], [R4, false, false]]);
});

test('PS-17 ⑧ ?round=로 연 뒤 다른 회차를 고르면 그 회차에 머문다', async (t) => {
  const s = await openCancellation(t, { search: `?round=${R3}` });
  await s.change(roundSelect(s), R1);
  assert.equal(chosen(s), R1);
  assert.deepEqual(statusReads(s), [statusOf(R3), statusOf(R1)]);
});

test('PS-17 ⑨ 이 화면에서 다른 회차의 알림을 눌러 ?round=가 바뀌면 그 회차로 바뀐다', async (t) => {
  const s = await openCancellation(t, { search: `?round=${R3}`, server: serverWith({ [`GET ${statusOf(R4)}`]: ok(rejected(R4, '대관이 확정되지 않았습니다')) }) });
  await s.go(`?round=${R4}`);
  await s.until(() => s.all((n) => n.tag === 'select').length > 0 && chosen(s) === R4, '새 회차');
  await s.until(() => textOf(s.tree()).includes('대관이 확정되지 않았습니다'), '새 회차의 판정');
});
