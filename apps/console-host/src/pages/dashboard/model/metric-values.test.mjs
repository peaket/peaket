// 지표 위젯 값 → 화면 줄(SCR-029, model/metric-values.ts). 0건·받지 못함·처리한 것이 없음을 가르는 규칙을 본다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../ui/board.test.resolve.mjs', import.meta.url);
const { cdnEdgeView, entryThroughputView, paymentBudgetView, providersView, queueFileView, queueOrderView, seatHoldView, verificationView } = await import('./metric-values.ts');

const row = (view, label) => view.rows.find((r) => r.label === label);

test('SCR-029 요청이 0건이면 p99는 요청 없음이고, 요청 수도 모르면 받지 못함이다', () => {
  const idle = seatHoldView({ perSecond: 0, p99Seconds: null, errorRatio: null });
  assert.equal(row(idle, '초당 홀드 요청').text, '0건');
  assert.equal(row(idle, '홀드 응답 p99').text, '요청 없음');
  assert.equal(row(idle, '홀드 응답 p99').tone, undefined);
  const unknown = seatHoldView({ perSecond: null, p99Seconds: null, errorRatio: null });
  assert.deepEqual(unknown.rows.map((r) => r.text), [null, null, null]);
});

test('SCR-029 p99가 기준을 넘으면 위험, 기준과 같으면 정상이다', () => {
  const p99 = (p99Seconds) => row(entryThroughputView({ perSecond: 10, p99Seconds, errorRatio: 0, admittedPerMinute: 5 }), '진입 응답 p99');
  assert.deepEqual([p99(0.2).tone, p99(0.201).tone], ['ok', 'danger']);
  assert.equal(p99(0.12).text, '120ms');
});

test('SCR-029 남은 허용 실패는 쓴 만큼 줄고, 결제가 없던 때의 0건을 다 쓴 것으로 보이지 않는다', () => {
  const budget = (allowed, used) => row(paymentBudgetView({ confirmedCount: 10, confirmP99Seconds: 1, allowed, used }), '남은 허용 실패');
  assert.deepEqual(budget(12, 3), { label: '남은 허용 실패', text: '9건', note: '12건 중 3건 사용 · 최근 70분', tone: 'ok', meter: { ratio: 0.25 } });
  assert.equal(budget(12, 6).tone, 'warn');
  assert.equal(budget(12, 13).text, '0건');
  assert.equal(budget(12, 13).tone, 'danger');
  assert.equal(budget(0, 0).text, '아직 결제 없음');
  assert.equal(budget(null, null).text, null);
});

test('SCR-029 추가 검증 통과율은 통과·실패가 갈린 제출로만 나눈다', () => {
  const view = (over) => verificationView({ challengeCount: 50, judgedCount: 40, passedCount: 30, unavailableCount: 5, appealCount: 0, ...over });
  assert.equal(row(view(), '통과율').text, '75%');
  assert.equal(row(view({ judgedCount: 0, passedCount: 0 }), '통과율').text, '제출 없음');
  assert.equal(row(view({ judgedCount: null, passedCount: null }), '통과율').text, null);
});

test('SCR-029 차례 전 입장은 한 건이라도 있으면 위험이다', () => {
  const before = (beforeTurnCount) => row(queueOrderView({ beforeTurnCount, systemFailedCount: 0, userExpiredCount: 0, etaRatioP90: 1.2 }), '차례 전 입장');
  assert.deepEqual([before(0).tone, before(1).tone, before(null).tone], ['ok', 'danger', undefined]);
  assert.equal(before(null).text, null);
});

test('SCR-029 CDN이 없는 환경은 받지 못함이 아니라 이 환경에 없음이고, 서버까지 온 조회는 그대로 보인다', () => {
  const value = { hasCdn: false, cdnPerSecond: null, hitRatio: null, edgeErrorRatio: null, quotaRatio: null, originPerSecond: 12, originErrorRatio: 0, mirrorFailedCount: 0 };
  const local = cdnEdgeView(value);
  assert.equal(row(local, 'CDN').text, '이 환경에 없음');
  assert.equal(row(local, '서버까지 온 초당 상태 조회').text, '12건');
  const cloud = cdnEdgeView({ ...value, hasCdn: true, hitRatio: 0.9, edgeErrorRatio: 0.011 });
  assert.equal(row(cloud, 'CDN'), undefined);
  assert.deepEqual([row(cloud, 'CDN 적중률').tone, row(cloud, 'CDN 오류(502·504)').tone, row(cloud, 'CDN이 받은 초당 요청').text], ['ok', 'danger', null]);
});

test('SCR-029 제공자 성공률은 부른 것이 없으면 요청 없음이고, 실패가 1%를 넘으면 위험이다', () => {
  const view = (over) => providersView({ providers: [{ provider: 'human-check', callCount: 200, failedCount: 2, p99Seconds: 0.3, ...over }] });
  assert.deepEqual(row(view(), '사람 확인 성공률'), { label: '사람 확인 성공률', text: '99%', note: '200건 중 실패 2건', tone: 'ok', meter: { ratio: 0.99 } });
  assert.equal(row(view({ failedCount: 3 }), '사람 확인 성공률').tone, 'danger');
  assert.equal(row(view({ callCount: 0, failedCount: 0, p99Seconds: null }), '사람 확인 성공률').text, '요청 없음');
  assert.equal(row(view({ callCount: null, failedCount: null, p99Seconds: null }), '사람 확인 응답 p99').text, null);
});

test('SCR-029 순번 섞기가 한 번이라도 멈추면 위험이고, 기다리는지는 수가 아니라 말로 보인다', () => {
  const view = (over) => queueFileView({ publishedCount: 4, waitingCount: 0, stoppedCount: 0, rootDiscloseP99Seconds: 2.1, revealFailedCount: 0, ...over });
  assert.equal(row(view(), '지금 게시를 기다리는가').text, '아니요');
  assert.equal(row(view({ waitingCount: 7 }), '지금 게시를 기다리는가').text, '기다리는 중');
  assert.deepEqual([row(view(), '순번 섞기가 멈춤').tone, row(view({ stoppedCount: 1 }), '순번 섞기가 멈춤').tone], ['ok', 'danger']);
});
