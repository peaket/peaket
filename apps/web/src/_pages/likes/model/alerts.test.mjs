// SCR-054 알림 신청 탭이 실제 구독 API(listSubscriptions·createEventSubscription·deleteEventSubscriptions)에
// 이어졌는지 확인한다. ① 목록 매핑·해제 ② 다시 신청 ③ 실패 원복 ④ 401 ⑤ 빈 목록 ⑥ 미리보기 유지.
// 순수 모델은 직접 부르고, 화면 배선은 소스로 확인한다(앱의 node --test 방식).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { activeAlertCount, alertCards, alertFailureScreen, alertId, alertRollback, alertUpdate, eventInfoOf, traceIdOf } from './alerts.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const EVENTS = new Map([
  ['evt-lumen-1025', { title: 'LUMEN 콘서트', startsAt: '2026-10-25T09:00:00.000Z' }], // 10/25(일) 18:00 KST
  ['evt-lumen-1026', { title: 'LUMEN 콘서트', startsAt: '2026-10-26T08:00:00.000Z' }], // 10/26(월) 17:00 KST
  ['evt-musical-1101', { title: '뮤지컬 밤', startsAt: '2026-11-01T10:00:00.000Z' }],
]);

const ROWS = [
  // 같은 회차에 오픈 알림과 취소표 알림이 함께 있다
  { eventId: 'evt-lumen-1025', open: true, cancellation: true, nightPush: false, cancellationStatus: 'ACTIVE', endReason: null },
  // 다섯 번 보내 끝난 취소표 알림은 [다시 신청]을 보인다
  { eventId: 'evt-lumen-1026', open: false, cancellation: true, nightPush: true, cancellationStatus: 'ENDED', endReason: 'SENT_MAX' },
  // 판매 종료로 끝난 신청은 [다시 신청]이 없다
  { eventId: 'evt-musical-1101', open: false, cancellation: true, nightPush: false, cancellationStatus: 'ENDED', endReason: 'SALE_ENDED' },
];

test('SCR-054 ① GET /v1/subscriptions 목록을 공연·회차·종류·상태 카드로 매핑하고 끄기는 카드를 뺀다', () => {
  const cards = alertCards(ROWS, EVENTS);
  assert.equal(cards.length, 4, '한 회차의 오픈 알림·취소표 알림은 서로 다른 카드다');

  const open = cards.find((c) => c.id === alertId('evt-lumen-1025', 'open'));
  assert.equal(open?.title, 'LUMEN 콘서트');
  assert.equal(open?.when, '10/25(일) 18:00');
  assert.equal(open?.kindLabel, '오픈 알림');
  assert.equal(open?.nightPush, false);
  assert.equal(open?.endedText, undefined);

  const cancel = cards.find((c) => c.id === alertId('evt-lumen-1025', 'cancel'));
  assert.equal(cancel?.kindLabel, '취소표 알림');
  assert.equal(cancel?.endedText, undefined);
  assert.equal(cancel?.eventId, 'evt-lumen-1025');

  const ended = cards.find((c) => c.id === alertId('evt-lumen-1026', 'cancel'));
  assert.equal(ended?.endedText, '취소표 알림을 5번 보내 신청을 마쳤습니다');
  assert.equal(ended?.resubscribe, true);

  const saleEnded = cards.find((c) => c.id === alertId('evt-musical-1101', 'cancel'));
  assert.equal(saleEnded?.endedText, '판매가 끝나 신청을 마쳤습니다');
  assert.equal(saleEnded?.resubscribe, false, '판매 종료로 끝난 신청에는 [다시 신청]이 없다');

  assert.equal(activeAlertCount(cards), 2);
  const update = alertUpdate(cards, { type: 'off', id: open.id });
  assert.equal(update.after.length, 3);
  assert.equal(update.after.some((c) => c.id === open.id), false);
  assert.equal(activeAlertCount(update.after), 1);
});

test('SCR-054 ② 끝난 취소표 알림의 다시 신청은 카드를 살아 있는 상태로 바꾼다', () => {
  const cards = alertCards(ROWS, EVENTS);
  const ended = cards.find((c) => c.id === alertId('evt-lumen-1026', 'cancel'));
  const update = alertUpdate(cards, { type: 'resubscribe', id: ended.id });
  const again = update.after.find((c) => c.id === ended.id);
  assert.equal(again?.endedText, undefined);
  assert.equal(again?.resubscribe, false);
  assert.equal(again?.nightPush, true, '다시 신청해도 밤 웹 푸시 설정은 그대로다');
  assert.equal(activeAlertCount(update.after), 3);
});

test('SCR-054 ③ 실패하면 낙관적 갱신 전 목록으로 되돌리고, 밤 설정은 같은 회차 두 카드를 함께 바꾼다', () => {
  const cards = alertCards(ROWS, EVENTS);
  const cancel = cards.find((c) => c.id === alertId('evt-lumen-1025', 'cancel'));
  const night = alertUpdate(cards, { type: 'night', id: cancel.id, nightPush: true });
  assert.equal(night.after.find((c) => c.id === alertId('evt-lumen-1025', 'open'))?.nightPush, true);
  assert.equal(night.after.find((c) => c.id === alertId('evt-lumen-1025', 'cancel'))?.nightPush, true);
  assert.equal(night.after.find((c) => c.id === alertId('evt-musical-1101', 'cancel'))?.nightPush, false, '다른 회차는 그대로다');

  const off = alertUpdate(cards, { type: 'off', id: cancel.id });
  assert.deepEqual(alertRollback(off), cards, '실패 원복은 누르기 전 목록 그대로다');
  assert.deepEqual(alertRollback(night), cards);
});

test('SCR-054 ④ 401은 로그인 안내로, 5xx는 문의 번호·다시 시도로 보인다', () => {
  assert.equal(alertFailureScreen({ status: 401 }), 'guest');
  assert.equal(alertFailureScreen({ status: 500, traceId: 'tr-054' }), 'error');
  assert.equal(traceIdOf({ status: 500, traceId: 'tr-054' }), 'tr-054');
  assert.equal(traceIdOf({ status: 500 }), undefined);

  const feed = read('../ui/use-alert-feed.ts');
  assert.match(feed, /alertFailureScreen\(failure\)/);
  assert.ok(feed.includes('traceIdOf'), '5xx 문의 번호를 읽는다');

  const live = read('../ui/AlertsLive.tsx');
  assert.ok(live.includes('로그인하면 신청한 알림을 볼 수 있습니다'));
  assert.ok(live.includes("href=\"/login\""));
  assert.ok(live.includes('문의 번호'));
  assert.ok(live.includes('다시 시도'));
});

test('SCR-054 ⑤ 신청이 0건이면 빈 목록이다', () => {
  assert.deepEqual(alertCards([], EVENTS), []);
  assert.equal(activeAlertCount([]), 0);
  const panel = read('../ui/AlertsPanel.tsx');
  assert.ok(panel.includes('신청한 알림이 없습니다'));
});

test('SCR-054 ⑥ ?state= 미리보기 보드는 목업 그대로 남고, 실제 경로는 목업을 쓰지 않는다', () => {
  const page = read('../ui/LikesPage.tsx');
  assert.ok(page.includes('alertItems(v.endedSample)'), '미리보기 보드는 목업 카드를 쓴다');
  assert.match(page, /live \|\| v\.empty \? \[\] : alertItems\(v\.endedSample\)/, '실서버 모드에서는 목업을 만들지 않는다');
  assert.ok(page.includes('PreviewSwitcher'));
  assert.ok(page.includes('<AlertsPanel items={alerts} />'));

  // 읽기는 질의 파일에, 회차 공개 요약은 여러 화면이 나눠 쓰는 질의에 있다(ADR-0600)
  const feed = read('../ui/use-alert-feed.ts') + read('../api/alert-feed-query.ts') + read('../../../shared/api/public-event.ts');
  const live = read('../ui/AlertsLive.tsx');
  const likesLive = read('../ui/LikesLive.tsx');
  for (const [name, source] of [
    ['use-alert-feed', feed],
    ['AlertsLive', live],
    ['LikesLive', likesLive],
  ]) {
    assert.doesNotMatch(source, /\balertItems\b|\bALERT_SUBSCRIPTIONS\b|\bENDED_ALERT_SUBSCRIPTIONS\b/, `${name}에 목업 알림 상수가 남았다`);
  }
  assert.match(feed, /listSubscriptions\(/);
  assert.match(feed, /deleteEventSubscriptions\(/);
  assert.match(feed, /createEventSubscription\(/);
  assert.match(feed, /getEvent\(/);
});

test('공개 회차 요약에서 공연명·회차 시각만 읽고, 모양이 틀리면 null이다', () => {
  assert.deepEqual(eventInfoOf({ title: 'LUMEN 콘서트', startsAt: '2026-10-25T09:00:00.000Z' }), {
    title: 'LUMEN 콘서트',
    startsAt: '2026-10-25T09:00:00.000Z',
  });
  assert.equal(eventInfoOf({ title: '', startsAt: '언제' }), null);
  assert.equal(eventInfoOf(null), null);
});
