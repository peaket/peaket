// SCR-026 실시간 판매 현황 화면 값(openapi LiveSnapshot, d5 §6.9, docs/frontend.md §4.4.3).
// 응답 → 타일·그래프·구역 값 매핑과 오픈 전/판매 중/종료 판정, 응답에 없는 값(매출)을 지어내지 않는지 본다.
// 기준 트리에는 model/live.ts에 목업 상수만 있어 각 시험이 실패한다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const load = () => import('./live.ts');

const ROUND = { eventId: 'e1', startsAt: '2026-10-25T18:00:00+09:00', startsAtText: '10/25(일) 18:00 KST', openAtText: '10/14(수) 20:00 KST', phase: 'onSale' };

const SNAPSHOT = {
  asOf: '2026-10-25T11:22:00+09:00',
  nextUpdateAt: '2026-10-25T11:23:00+09:00',
  sold: 1204,
  remaining: 1196,
  projectedSoldOutAt: '2026-10-25T12:12:00+09:00',
  waiting: 9214,
  queueEntries: 48000,
  sections: [
    { sectionId: 'R1', name: 'R1구역', total: 240, remaining: 120 },
    { sectionId: 'S1', remaining: 300 },
    { sectionId: 'A1' },
    { remaining: 10 },
  ],
  soldPerMinute: [
    { minute: '2026-10-25T11:02:00+09:00', sold: 105 },
    { minute: '2026-10-25T11:00:00+09:00', sold: 35 },
    { minute: '2026-10-25T11:01:00+09:00', sold: 97 },
    { sold: 10 },
    { minute: 'not-a-time', sold: 1 },
  ],
};

test('SCR-026 ⑧ 구역 색은 남은 비율 50%와 10%에서 갈리고, 판매 대상을 모르면 칠하지 않는다', async () => {
  const { liveValuesOf } = await load();
  const levelOf = (remaining, total) => liveValuesOf({ ...SNAPSHOT, sections: [{ sectionId: 'R1', total, remaining }] }, 'onSale', ROUND).sections[0].level;
  assert.deepEqual([levelOf(100, 100), levelOf(50, 100), levelOf(49, 100), levelOf(10, 100), levelOf(9, 100), levelOf(0, 100)], ['h1', 'h1', 'h2', 'h2', 'h3', 'h3']);
  assert.deepEqual([levelOf(10, undefined), levelOf(0, 0)], [null, null]);
});

test('SCR-026 ⑨ 잔여 옆에 뺀 유보석 수를 적고, 아직 모르면 섞여 있을 수 있다고 적는다', async () => {
  const { liveValuesOf } = await load();
  const metaOf = (reserved) => liveValuesOf({ ...SNAPSHOT, reserved }, 'onSale', ROUND).tiles.find((t) => t.label === '잔여').meta;
  assert.deepEqual([300, 0, null].map(metaOf), [
    '다른 분이 홀드·결제 중인 좌석 포함 · 유보석 300석 제외',
    '다른 분이 홀드·결제 중인 좌석 포함 · 유보석 없음',
    '다른 분이 홀드·결제 중인 좌석 포함 · 유보석이 섞여 있을 수 있음',
  ]);
});

test('SCR-026 ① 응답의 판매·잔여·대기·구역·분당 판매를 화면 값으로 바꾼다', async () => {
  const { liveValuesOf } = await load();
  const v = liveValuesOf(SNAPSHOT, 'onSale', ROUND);

  assert.equal(v.asOf, SNAPSHOT.asOf);
  assert.equal(v.asOfText, '11:22 KST');
  assert.equal(v.sold, 1204);
  assert.equal(v.remaining, 1196);
  assert.equal(v.saleTarget, 2400, '판매 대상은 판매 + 잔여로만 센다');
  assert.equal(v.percentText, '50.2%');
  assert.equal(v.waiting, 9214);
  assert.equal(v.queueEntries, 48000);
  assert.equal(v.projectedSoldOutText, '12:12 KST');
  assert.match(v.projectedReason, /최근 5분/);

  // 분당 판매는 시각 순으로 세우고, 시각·매수가 빠진 줄과 180개를 넘는 줄은 버린다
  assert.deepEqual(v.minutes, [
    { at: '11:00', sold: 35 },
    { at: '11:01', sold: 97 },
    { at: '11:02', sold: 105 },
  ]);
  assert.equal(v.average, (35 + 97 + 105) / 3);
  assert.deepEqual(v.peak, { at: '11:02', sold: 105 });
  assert.deepEqual(v.last, { at: '11:02', sold: 105 });
  assert.match(v.chartSummary, /11:02/);
  assert.match(v.chartSummary, /105석/);
  assert.match(v.chartSummary, /79석/);

  // 구역은 이름과 남은 좌석이 다 있는 줄만 쓴다
  assert.deepEqual(v.sections, [
    { id: 'R1', name: 'R1구역', remaining: 120, total: 240, level: 'h1' },
    { id: 'S1', name: 'S1', remaining: 300, total: null, level: null },
  ]);
  assert.equal(v.sectionsTotal, 420);

  // 타일: 판매·잔여·예상 매진·지금 대기, xl은 판매율·대기열 진입이 더 있다
  assert.deepEqual(
    v.tiles.map((t) => [t.label, t.value]),
    [
      ['판매', '1,204석'],
      ['잔여', '1,196석'],
      ['예상 매진', '12:12 KST'],
      ['지금 대기', '9,214명'],
    ],
  );
  assert.match(v.tiles[0].meta, /2,400석/);
  assert.match(v.tiles[0].meta, /50\.2%/);
  assert.deepEqual(
    v.tilesXl.map((t) => t.label),
    ['판매', '판매율', '잔여', '예상 매진', '대기열 진입(누적)', '지금 대기'],
  );
  assert.equal(v.tilesXl[1].value, '50.2%');
  assert.equal(v.tilesXl[4].value, '48,000명');

  // 금액은 계약에 없다. 0원 같은 값을 만들지 않는다
  assert.equal(v.revenue, null);
});

test('SCR-026 ① 응답에 없는 값은 —와 이유로 남기고 지어내지 않는다', async () => {
  const { liveValuesOf } = await load();
  const v = liveValuesOf({ asOf: '2026-10-25T11:22:00+09:00', nextUpdateAt: '2026-10-25T11:23:00+09:00', sold: 0, remaining: 2400 }, 'onSale', ROUND);
  assert.equal(v.waiting, null);
  assert.equal(v.queueEntries, null);
  assert.deepEqual(v.sections, []);
  assert.equal(v.sectionsTotal, null);
  assert.deepEqual(v.minutes, []);
  assert.equal(v.average, null);
  assert.equal(v.peak, null);
  assert.equal(v.last, null);
  assert.equal(v.chartSummary, '아직 분당 판매 기록이 없습니다.');
  assert.equal(v.projectedSoldOutText, '—');
  assert.equal(v.projectedReason, '최근 5분 판매가 없습니다');
  assert.equal(v.tiles[3].value, '—');
  assert.equal(v.revenue, null);

  // 첫 집계 전(오픈 전)에는 숫자 대신 오픈 전이라는 이유를 둔다
  const before = liveValuesOf(null, 'before', { ...ROUND, phase: 'before' });
  assert.equal(before.sold, null);
  assert.equal(before.remaining, null);
  assert.equal(before.saleTarget, null);
  assert.equal(before.percentText, '—');
  assert.equal(before.asOfText, '—');
  assert.equal(before.projectedReason, '오픈 전입니다');
  assert.equal(before.tiles[0].value, '—');
  assert.equal(before.tiles[0].meta, '오픈 전입니다');
});

test('SCR-026 ② 회차 saleStatus로 오픈 전·판매 중·종료를 가른다', async () => {
  const { phaseOfSaleStatus, roundsOf } = await load();
  assert.equal(phaseOfSaleStatus('UPCOMING'), 'before');
  for (const s of ['ON_SALE', 'ALL_HELD', 'SOLD_OUT']) assert.equal(phaseOfSaleStatus(s), 'onSale', s);
  assert.equal(phaseOfSaleStatus('ENDED'), 'ended');
  assert.equal(phaseOfSaleStatus(null), 'unknown');
  assert.equal(phaseOfSaleStatus(undefined), 'unknown');

  const detail = {
    saleReview: 'APPROVED',
    hasApprovalHistory: true,
    events: [
      { eventId: 'e1', status: 'SCHEDULED', pending: false, startsAt: '2026-10-25T09:00:00Z', openAt: '2026-10-14T11:00:00Z', saleStatus: 'UPCOMING' },
      { eventId: 'e2', status: 'SCHEDULED', pending: false, startsAt: '2026-10-26T09:00:00Z', openAt: '2026-10-15T11:00:00Z', saleStatus: 'ENDED' },
    ],
  };
  const rounds = roundsOf(detail, Date.parse('2026-10-14T10:59:59Z'));
  assert.deepEqual(rounds.map((r) => [r.eventId, r.phase, r.openAtText, r.notStarted?.reason ?? null]), [
    ['e1', 'before', '10/14(수) 20:00 KST', 'SCHEDULED'],
    ['e2', 'ended', '10/15(목) 20:00 KST', null],
  ]);
});

test('SCR-026-sellout 예상 매진이 오늘이 아니면 날짜까지 적고, 공연 시작보다 늦으면 매진된다고 하지 않는다', async () => {
  const { liveValuesOf } = await load();
  const shownAt = (projectedSoldOutAt, startsAt) => {
    const v = liveValuesOf({ ...SNAPSHOT, projectedSoldOutAt }, 'onSale', { ...ROUND, startsAt });
    return [v.projectedSoldOutText, v.projectedReason];
  };
  assert.equal(shownAt('2026-10-28T12:12:00+09:00', '2026-10-30T18:00:00+09:00')[0], '10/28(수) 12:12 KST');
  assert.equal(shownAt('2026-10-25T18:00:00+09:00', '2026-10-25T18:00:00+09:00')[0], '18:00 KST');
  assert.deepEqual(shownAt('2026-10-25T18:01:00+09:00', '2026-10-25T18:00:00+09:00'), ['—', '지금 속도로는 공연 전에 매진되지 않습니다']);
  assert.equal(shownAt('2026-10-25T12:12:00+09:00', null)[0], '12:12 KST');
});

test('SCR-026 ② 종료 회차의 예상 매진은 —와 종료 이유다', async () => {
  const { liveValuesOf } = await load();
  const v = liveValuesOf({ asOf: '2026-10-25T11:22:00+09:00', nextUpdateAt: '2026-10-25T11:23:00+09:00', sold: 2400, remaining: 0 }, 'ended', { ...ROUND, phase: 'ended' });
  assert.equal(v.projectedSoldOutText, '—');
  assert.equal(v.projectedReason, '판매가 끝났습니다');
});

test('SCR-026 ?state=가 없고 소문자 UUID일 때만 실제 API 경로다', async () => {
  const { salesLiveModeOf } = await load();
  const UUID = '0190f3a1-7c2e-7a00-8000-000000000301';
  assert.equal(salesLiveModeOf(UUID, {}), 'live');
  assert.equal(salesLiveModeOf(UUID, { state: undefined }), 'live');
  assert.equal(salesLiveModeOf(UUID, { state: '기본' }), 'preview');
  assert.equal(salesLiveModeOf('evt-lumen-2026', {}), 'preview');
});

test('SCR-026 갱신 경과는 초·분으로 적는다', async () => {
  const { ageTextOf } = await load();
  assert.equal(ageTextOf(12), '12초 전');
  assert.equal(ageTextOf(125), '2분 전');
  assert.equal(ageTextOf(null), '—');
});
