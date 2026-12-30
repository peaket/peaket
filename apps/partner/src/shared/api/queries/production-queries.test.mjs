// 공연 문맥의 화면들이 공연 상세를 한 캐시로 읽는지 본다(FE-T50 파트너 9~㊾, docs/frontend.md §3.1.1, ADR-0600). 요청은 서버 대역이 받은 것을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asked, DETAIL, detailOf, eventOf, EVENTS, layoutOf, LISTS, LIVE, openEvent, openPage, POLICY, PRODUCTION, R1, SEATMAP, TITLE } from '../../lib/render.test.event.mjs';
import { press, says } from '../../lib/render.test.auth.mjs';
import { ok, status } from '../../lib/render.test.harness.mjs';

const BASE = `/v1/partner/productions/${PRODUCTION}`;
const LIST = 'GET /v1/partner/productions';
const TODO = 'GET /v1/partner/todo-summary';
const REVIEW = `GET ${BASE}/sale-review`;
const CREATE_REVIEW = `DELETE ${BASE}/sale-review`;
const params = { id: PRODUCTION };
const to = (path) => ({ pathname: `/events/${PRODUCTION}${path}`, file: `events/[id]${path}/page.tsx`, params });
const READS = { [DETAIL]: ok(detailOf()), [SEATMAP]: ok(layoutOf()), [POLICY]: ok({ rules: [], version: 1, pending: false }), [LISTS]: ok({ items: [] }), [LIVE(R1)]: status(404, 'not-found') };
const summary = (title) => ({ productionId: PRODUCTION, title, eventCount: 2, saleReview: 'APPROVED', hasApprovalHistory: true, rejectionReason: null, suspensionReasonCode: null, saleStatus: 'UPCOMING', pgPrimary: 'TOSS', payoutHoldReason: null });

test('FE-T50 파트너 9 공연의 탭을 옮겨 다니는 동안 공연 상세를 한 번만 읽는다(전에는 화면마다 1번)', async (t) => {
  const s = await openEvent(t, 'overview', { routes: READS });
  await says(s, TITLE);
  for (const path of ['/policy', '/live', '/cancellation']) {
    await s.visit(to(path));
    await says(s, TITLE);
  }
  assert.equal(asked(s, DETAIL), 1);
});

test('FE-T50 파트너 10 30초가 지나 다시 열면 받은 값을 보인 채 한 번 새로 읽는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T02:00:00.000Z') });
  const s = await openEvent(t, 'overview', { routes: READS });
  await says(s, TITLE);
  t.mock.timers.setTime(Date.parse('2026-12-25T02:00:31.000Z'));
  s.server.routes[DETAIL] = ok(detailOf({ title: '바뀐 제목' }));
  await s.visit(to('/policy'));
  await says(s, '바뀐 제목');
  assert.equal(asked(s, DETAIL), 2);
});

test('FE-T50 파트너 11 등록 정보 고치기는 받아 둔 값이 있어도 새로 읽은 값과 판으로 폼을 시작한다', async (t) => {
  const s = await openEvent(t, 'overview', { routes: READS });
  await says(s, TITLE);
  s.server.routes[DETAIL] = ok(detailOf({ title: '새 제목', version: 9, ageRating: '만 7세 이상', artists: [{ artistId: '0190f3a1-7c2e-7a00-8000-00000000a009', name: '가수' }] }));
  s.server.routes[`PATCH ${BASE}`] = status(412, 'precondition-failed');
  await s.visit(to('/edit'));
  const titles = () => s.all((n) => n.tag === 'input' && n.value === '새 제목');
  await s.until(() => titles().length === 1, '새로 읽은 제목');
  assert.equal(s.frames.some((f) => f.querySelectorAll('input').some((n) => n.value === TITLE)), false, '옛 값이 폼에 잠깐이라도 들어갔다');
  assert.equal(asked(s, DETAIL), 2);
  await s.change(titles()[0], '고친 제목');
  await press(s, '저장');
  const [sent] = s.server.calls.filter((c) => c.method === 'PATCH');
  assert.equal(sent.headers['if-match'], '"9"');
});

test('FE-T50 파트너 12 판매 승인의 변경을 취소하면 그 공연의 상세를 다음 화면이 새로 읽는다', async (t) => {
  const review = { title: TITLE, saleReview: 'REJECTED', rejectionReason: '연락처 확인', hasApprovalHistory: true, submittedAt: null, seller: null, events: [] };
  const s = await openEvent(t, 'overview', { routes: { ...READS, [REVIEW]: ok(review), [CREATE_REVIEW]: status(204) } });
  await says(s, TITLE);
  await s.visit(to('/sale-review'));
  await press(s, '변경 취소');
  await press(s, '변경 취소', s.all((n) => n.getAttribute('aria-modal') === 'true')[0]);
  await says(s, '변경 요청을 취소했습니다');
  assert.equal(asked(s, REVIEW), 2, '현황을 다시 읽지 않았다');
  s.server.routes[DETAIL] = ok(detailOf({ title: '되돌아간 제목' }));
  await s.visit(to('/policy'));
  await says(s, '되돌아간 제목');
  assert.equal(asked(s, DETAIL), 2);
});

test('FE-T50 파트너 13 공연 목록에서 공연을 보고 돌아오면 목록과 할 일을 다시 읽지 않는다(전에는 2번)', async (t) => {
  const s = await openPage(t, { pathname: '/events', file: 'events/page.tsx', routes: { ...READS, [LIST]: ok({ items: [summary(TITLE)], nextCursor: null }), [TODO]: status(500) } });
  await says(s, TITLE);
  s.server.routes[TODO] = status(500);
  const todoAsked = asked(s, TODO);
  await s.visit(to(''));
  await s.visit({ pathname: '/events', file: 'events/page.tsx' });
  await says(s, TITLE);
  assert.equal(asked(s, LIST), 1);
  assert.equal(asked(s, TODO), todoAsked + 1, '읽지 못한 할 일은 다시 열 때 묻는다');
});

test('FE-T50 파트너 14 회차 하나의 재입장 정책을 바꾸면 새로 읽은 공연을 다른 탭도 쓴다', async (t) => {
  const HOUR = 3_600_000;
  const at = (offset) => new Date(Date.now() + offset).toISOString();
  const round = (over) => eventOf(R1, at(26 * HOUR), { version: 7, openAt: at(-HOUR), entryOpensAt: at(24 * HOUR), ...over });
  const s = await openPage(t, {
    ...to('/staff'),
    routes: { ...READS, [DETAIL]: ok(detailOf({ events: [round(), EVENTS[1]] })), [`GET /v1/partner/events/${R1}/gate-status`]: ok({ devices: [] }), [`GET /v1/partner/events/${R1}/flags`]: ok({ items: [], nextCursor: null }), [`PUT /v1/partner/events/${R1}/entry-policy`]: ok({}) },
  });
  await says(s, '재입장 불허');
  s.server.routes[DETAIL] = ok(detailOf({ title: '새로 읽은 제목', events: [round({ reentryAllowed: true, version: 8 }), EVENTS[1]] }));
  await press(s, '재입장 정책 바꾸기');
  await press(s, '재입장 허용으로 바꾸기', s.all((n) => n.getAttribute('aria-modal') === 'true')[0]);
  await says(s, '새로 읽은 제목');
  await s.visit(to('/policy'));
  await says(s, '새로 읽은 제목');
  assert.equal(asked(s, DETAIL), 2);
});
