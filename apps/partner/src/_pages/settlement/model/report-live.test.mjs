// SCR-027 [판매 요약]·[부정 예매 조치] 실제 API 판의 화면 모델과 배선 시험(FR-068·FR-074, d5 §6.10, ADR-0171).
// 정본: openapi getPartnerEventReport·getPartnerEventFraudReport·PartnerSalesReport·PromoterFraudReport,
// docs/features/forensic-replay.md §6.7.7(칸 합치기), docs/features/analytics.md §8.4(R3 뒤 판매 요약).
// 앱에 화면 시험 도구가 없어 모델은 node:test로, 컴포넌트 배선은 소스 글 대조로 본다(settle-live.test.mjs와 같은 방식).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fraudReportErrorKind, kstDateTimeText, reportWonText, summaryReportErrorKind, summaryView } from './report-live.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const live = read('../ui/live/SummaryLive.tsx');
const fraudLive = read('../ui/live/FraudLive.tsx');
const fraudView = read('../ui/fraud-report-view.tsx');
const page = read('../ui/SettlementPage.tsx');
const fraudTab = read('../ui/FraudTab.tsx');
const api = read('../../../shared/api/partner-live.ts');

const report = {
  eventId: 'perf-lumen-1025',
  soldSeats: 2400,
  soldOutAt: '2026-10-24T12:09:00.000Z',
  byTier: [
    { tier: 'R', soldSeats: 600, refundedSeats: 24, salesAmount: 66_000_000, soldOutAt: '2026-10-24T12:00:00.000Z' },
    { tier: 'S', soldSeats: 900, refundedSeats: 41, salesAmount: 72_000_000 },
  ],
  salesCurve: [
    { section: 'R1', minuteFrom: 0, minuteTo: 9, soldSeats: 35, merged: false },
    { section: 'S1', minuteFrom: 10, minuteTo: 19, soldSeats: 4, merged: true },
  ],
  refunds: { count: 112, amount: 2_684_000 },
  recommendations: ['다음 회차는 오픈 10분 전에 공지를 더 일찍 올리세요'],
};

test('FR-068 판매 요약은 순 판매·판매 금액·환불·매진을 확정 집계 숫자로 만든다', () => {
  const v = summaryView(report);
  assert.deepEqual(
    v.stats.map((s) => [s.label, s.value]),
    [
      ['순 판매', '2,288매'],
      ['판매 금액', '₩138,000,000'],
      ['환불', '112매'],
      ['매진', '21:09 KST'],
    ],
  );
  assert.equal(v.totalAmount, 138_000_000);
  assert.match(v.stats[0].meta, /판매 2,400매 − 환불 112매/);
  assert.match(v.stats[2].meta, /₩2,684,000/);
  assert.match(v.stats[3].meta, /10\/24\(토\) · 확정 집계/);
});

test('FR-068 등급별 표는 판매·환불·순 판매·매출을 문자열로, 작은 곡선 칸은 합침으로 보인다', () => {
  const v = summaryView(report);
  assert.deepEqual(v.tiers, [
    { tier: 'R', sold: '600', refunded: '24', net: '576', amount: '₩66,000,000' },
    { tier: 'S', sold: '900', refunded: '41', net: '859', amount: '₩72,000,000' },
  ]);
  assert.deepEqual(v.curve.map((c) => [c.section, c.time, c.sold, c.merged]), [
    ['R1', '0~9분', '35매', false],
    ['S1', '10~19분', '4매', true],
  ]);
  assert.deepEqual(v.recommendations, report.recommendations);
});

test('FR-068 없는 시각·목록·금액은 화면이 읽을 수 있는 기본값으로 둔다(매진 전, 0)', () => {
  const v = summaryView({ eventId: 'e', soldSeats: 0, byTier: [], salesCurve: [], refunds: { count: 0, amount: 0 }, recommendations: [] });
  assert.equal(v.stats[3].value, '매진 전');
  assert.equal(v.stats[1].value, '₩0');
  assert.deepEqual(v.tiers, []);
  assert.deepEqual(v.curve, []);
  assert.equal(kstDateTimeText(undefined), null);
  assert.equal(kstDateTimeText('not-a-date'), null);
  assert.equal(reportWonText(0), '₩0');
});

test('FR-068/FR-074 404·403·5xx를 화면 상태로 가른다(부정 예매는 fraud-report-not-ready만 집계 전)', () => {
  assert.equal(summaryReportErrorKind({ status: 404, type: 'https://peaket.example/problems/not-found' }), 'not-ready');
  assert.equal(summaryReportErrorKind({ status: 403, type: 'https://peaket.example/problems/forbidden' }), 'forbidden');
  assert.equal(summaryReportErrorKind({ status: 503 }), 'error');
  assert.equal(summaryReportErrorKind(new TypeError('network')), 'error');

  assert.equal(fraudReportErrorKind({ status: 404, type: 'fraud-report-not-ready' }), 'not-ready');
  assert.equal(fraudReportErrorKind({ status: 404, type: 'not-found' }), 'not-found');
  assert.equal(fraudReportErrorKind({ status: 403 }), 'forbidden');
  assert.equal(fraudReportErrorKind({ status: 500 }), 'error');
});

test('FR-068 판매 요약 실제 판은 계약 함수 하나로 읽고 로딩·404·403·5xx 카드를 둔다', () => {
  assert.match(live, /\bgetPartnerEventReport\b/);
  assert.match(live, /\bsummaryReportErrorKind\(/);
  assert.match(live, /LoadingCard/);
  assert.match(live, /ErrorCard/);
  assert.match(live, /확정 전입니다/);
  assert.match(live, /이 회차를 볼 권한이 없습니다/);
  assert.doesNotMatch(live, /\bfetch\s*\(/);
  // 목업 값·목업 원천을 실제 판이 쓰지 않는다
  assert.doesNotMatch(live, /from '\.\.\/\.\.\/model\/settlement'|tierSales|cumulativeSales/);
  for (const mock of ['2,288매', '290,004,000', '10/25(일) 18:00 KST']) assert.equal(live.includes(mock), false, mock);
  assert.match(api, /OPERATIONS\.getPartnerEventReport/);
});

test('FR-074 부정 예매 실제 판은 계약 함수 하나로 읽고 집계 전·403·5xx·집계 본문을 둔다', () => {
  assert.match(fraudLive, /\bgetPartnerEventFraudReport\b/);
  assert.match(fraudLive, /\bfraudReportErrorKind\(/);
  assert.match(fraudLive, /FRAUD_REPORT_NOT_READY/);
  assert.match(fraudLive, /FraudReportBody/);
  assert.match(fraudLive, /LoadingCard/);
  assert.match(fraudLive, /ErrorCard/);
  assert.doesNotMatch(fraudLive, /\bfetch\s*\(/);
  assert.doesNotMatch(fraudLive, /accountId|ticketId|orderId|seatLabel/);
  // 목업 집계를 실제 판이 그대로 쓰지 않는다
  assert.doesNotMatch(fraudLive, /FRAUD_REPORT\b(?!_)/);
  assert.match(api, /OPERATIONS\.getPartnerEventFraudReport/);
});

test('FR-074 집계 본문은 계약의 여섯 범주·가림 칸을 그리고 사람 단위 칸을 만들지 않는다', () => {
  assert.match(fraudView, /FRAUD_TILES/);
  assert.match(fraudView, /reasonRows/);
  assert.match(fraudView, /appealAcceptedRatio/);
  assert.doesNotMatch(fraudView, /accountId|ticketId|orderId|seatLabel|investigator/);
  assert.match(fraudTab, /FraudReportBody/);
});

test('SCR-027 ?state= 미리보기는 목업을, 실제 판은 live 부품을 쓴다', () => {
  assert.match(page, /live \? <LiveSummaryPanel rounds=\{liveRounds\} \/> : <SummaryTab/);
  assert.match(page, /live \? <LiveFraudPanel rounds=\{liveRounds\} \/> : <FraudTab/);
  assert.match(page, /const live = readParam\(sp, 'state'\) === undefined/);
});
