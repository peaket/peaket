// 날짜별 판매표(SCR-026, ADR-0720 결정 3)를 실제 화면에서 본다. 서버 대역의 답은 계약의 꼴이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertsShown, buttons, contractOf, fill, press, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, DAILY_SALES, DETAIL, detailOf, EVENTS, LIVE, openEvent, R1, salesCountsOf as counts } from '../../shared/lib/render.test.event.mjs';
import { nameOf, ok, status } from '../../shared/lib/render.test.harness.mjs';

const DAILY = DAILY_SALES(R1);
const sales = (over = {}) => ({
  eventId: R1, asOf: '2027-01-02T03:00:00.000Z',
  days: [{ date: '2027-01-01', ...counts(30, 4_500_000) }, { date: '2027-01-02', ...counts(5, 500_000, 2, 300_000) }],
  total: counts(35, 5_000_000, 2, 300_000), allTime: counts(35, 5_000_000, 2, 300_000), ...over,
});
const snapshot = ok({ asOf: new Date().toISOString(), nextUpdateAt: new Date(Date.now() + 60_000).toISOString(), sold: 33, remaining: 1200, projectedSoldOutAt: null, sections: [], soldPerMinute: [] });
const open = (t, routes = {}, events = EVENTS.map((e) => ({ ...e, saleStatus: 'ON_SALE' }))) => openEvent(t, 'live', { search: `?round=${R1}`, routes: { [DETAIL]: ok(detailOf({ events })), [LIVE(R1)]: snapshot, [DAILY]: ok(sales()), ...routes } });
/** 표의 줄마다 칸의 글 */
const table = (s) => s.shown((n) => n.tag === 'tr' && n.closest('table[aria-labelledby="ds-h"]') !== null).map((tr) => s.shown((n) => ['td', 'th'].includes(n.tag) && n.closest('tr') === tr).map(nameOf));
const queries = (s) => s.server.calls.filter((c) => c.path.endsWith('/daily-sales')).map((c) => c.query);

test('C-T83 ⑯ 대역의 답은 계약의 꼴이다', async () => {
  const contract = await contractOf('PartnerDailySales');
  assert.deepEqual(contract.parse(sales()), sales());
});

test('C-T83 ⑰ 날짜마다 판매와 취소의 수와 금액, 취소를 뺀 값을 보이고 합계를 낸다', async (t) => {
  const s = await open(t);
  await says(s, '날짜별 판매');
  await says(s, '1/2(토)');
  assert.deepEqual(table(s), [
    ['날짜', '판매', '판매 금액', '취소', '취소 금액', '취소를 뺀 판매', '취소를 뺀 금액'],
    ['1/1(금)', '30매', '₩4,500,000', '0매', '₩0', '30매', '₩4,500,000'],
    ['1/2(토)', '5매', '₩500,000', '2매', '₩300,000', '3매', '₩200,000'],
    ['합계', '35매', '₩5,000,000', '2매', '₩300,000', '33매', '₩4,700,000'],
  ]);
  assert.deepEqual(queries(s), ['']);
  assert.doesNotMatch(s.shownText(), /초대권은/);
});

test('C-T83 ⑱ 기간을 고르면 그 기간을 묻고, [전체 기간]으로 되돌린다. 거꾸로 된 기간은 묻지 않는다', async (t) => {
  const s = await open(t);
  await says(s, '1/2(토)');
  s.server.routes[DAILY] = ok(sales({ days: sales().days.slice(1), total: counts(5, 500_000, 2, 300_000) }));
  await fill(s, /^첫날/, '2027-01-02');
  await s.until(() => !s.shownText().includes('1/1(금)'), '고른 기간');
  assert.deepEqual(queries(s), ['', '?from=2027-01-02']);
  await fill(s, /^마지막 날/, '2027-01-01');
  await says(s, '마지막 날은 첫날과 같거나 뒤여야 합니다');
  assert.equal(queries(s).length, 2);
  assert.deepEqual(table(s), [], '거꾸로 고른 기간 아래에 앞 기간의 숫자가 남는다');
  // 방금 받은 전체 기간은 다시 묻지 않고 보인다
  await press(s, '전체 기간');
  await says(s, '1/1(금)');
  assert.equal(queries(s).length, 2);
});

test('C-T83 ⑲ 초대권이 있으면 판매와 나눠 따로 알린다', async (t) => {
  const s = await open(t, { [DAILY]: ok(sales({ total: counts(35, 5_000_000, 2, 300_000, 7, 1) })) });
  await says(s, '초대권은 7장이 나가고 1장을 거뒀습니다. 판매에는 들지 않습니다');
});

test('C-T83 ⑳ 판 것이 없으면 그렇게 적는다', async (t) => {
  await says(await open(t, { [DAILY]: ok(sales({ days: [], total: counts(0, 0), allTime: counts(0, 0) })) }), '이 기간에는 판매와 취소가 없습니다');
});

test('C-T83 ㉓ 실시간 집계를 읽지 못해도 날짜별 판매표는 보인다', async (t) => {
  const s = await open(t, { [LIVE(R1)]: status(503, 'dependency-unavailable') });
  await says(s, '실시간 집계를 불러오지 못했습니다');
  await says(s, '1/2(토)');
});

test('C-T83 ㉒ 읽지 못했으면 실패로 알린다. 다른 카드는 그대로다', async (t) => {
  const failed = await open(t, { [DAILY]: status(503, 'dependency-unavailable') });
  await failed.until(() => /날짜별 판매를 불러오지 못했습니다/.test(alertsShown(failed)), '실패');
  assert.doesNotMatch(failed.shownText(), /이 기간에는 판매와 취소가 없습니다/);
  assert.match(failed.shownText(), /분당 판매/);
});

test('C-T83 ㉑ 판매를 시작하지 않은 회차는 묻지 않는다', async (t) => {
  const s = await open(t, {}, EVENTS.map((e) => ({ ...e, openAt: '2099-01-01T00:00:00.000Z', saleStatus: 'UPCOMING' })));
  await s.settle();
  assert.equal(asked(s, DAILY), 0);
  assert.equal(buttons(s, '전체 기간').length, 0);
});
