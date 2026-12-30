// SCR-029 실제 값 대시보드(ui/live/LiveDashboard.tsx)를 그리고 누르는 시험.
// 견본 공연·숫자와 회차 ID·개발자 말이 실제 화면에 보이지 않는지, 회차를 고르지 않은 첫 화면, 단계 탭, 경보, 접은 위젯을 본다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { API, offline, ok, status } from '../../../../shared/lib/test-render.mjs';
import { E, gateStatus, OPENS, openPage, readiness, rtSales } from './dashboard.test.fakes.mjs';

const TABS = ['t30', 't0', 'live', 'after', 'entry'];
/** 보드에만 있는 것: 지어낸 공연·결제사 줄·판정 숫자·없는 도구 주소 */
const SAMPLE = [/LUMEN/, /피켓 아레나/, /2,400석/, /대체 포트원/, /3\.2×/, /6분 38초/, /61\.7%/, /20\.8%/, /4건 · 다음 업무일/, /16\.0%/, /4,812건/];
/** 화면에 나오면 안 되는 개발자 말 */
const JARGON = [/OPS-\d/, /F-\d\d-/, /\(F3\)/, /readiness/, /sourceKind/, /core-svc/, /HTTP \d/, /위젯 키/, /원천 없음/, /downstream_/, /\[가정\]/];

const tabHref = (tab) => `/dashboard?event=${E}&tab=${tab}`;
const link = (s, id) => s.all((n) => n.id === id)[0];

test('SCR-029 실제 화면은 모든 탭·두 화면 크기에서 견본, 회차 ID 전체, 개발자 말을 보이지 않고 경보 패널이 늘 있다', async (t) => {
  for (const wide of [true, false]) {
    for (const tab of TABS) {
      const s = await openPage(t, { url: tabHref(tab), wide });
      await s.until(() => link(s, `panel-${tab}`) && s.text().includes('겨울 밤 콘서트'), `${tab} 탭`);
      await s.settle();
      const text = s.text();
      for (const re of [...SAMPLE, ...JARGON]) assert.doesNotMatch(text, re, `${tab}(${wide ? '넓음' : '휴대폰'})에 ${re}가 보인다`);
      assert.equal(text.includes(E), false, `${tab}에 회차 ID가 통째로 보인다`);
      for (const a of s.all((n) => n.tag === 'a')) assert.doesNotMatch(String(a.getAttribute('href')), /peaket\.example/, `${tab}에 견본 도구 주소가 있다`);
      assert.ok(link(s, 'w-alert'), `${tab} 탭에 경보 패널(#w-alert)이 없다`);
    }
  }
});

test('SCR-029 회차를 고르지 않으면 빈 위젯 대신 고르기와 경보만 보이고, 고르면 그 회차의 값이 보인다', async (t) => {
  const s = await openPage(t, { url: '/dashboard' });
  await s.until(() => s.buttons(/겨울 밤 콘서트/).length === 1, '회차 목록');
  assert.equal(link(s, 'tab-t0'), undefined, '회차가 없는데 단계 탭이 있다');
  assert.ok(link(s, 'w-alert'));
  assert.equal(s.server.calls.some((c) => c.path.startsWith('/v1/ops/widgets')), false, '회차가 없는데 위젯 값을 불렀다');

  await s.click(s.buttons(/겨울 밤 콘서트/)[0]);
  await s.until(() => link(s, 'panel-live'), '고른 회차의 판매 중 탭');
});

test("SCR-029 ?tab=이 없으면 서버가 정한 단계의 탭을 열고 '지금'을 달며, 지켜볼 단계가 아니면 그렇다고 한다", async (t) => {
  const s = await openPage(t);
  await s.until(() => link(s, 'panel-live'), '판매 중 탭');
  const now = s.all((n) => n.getAttribute('role') === 'tab' && n.children.length > 1).map((n) => n.id);
  assert.deepEqual(now, ['tab-live']);

  const idle = await openPage(t, { [`GET /v1/ops/events/${E}/readiness`]: ok(readiness({ stage: 'none' })) });
  await idle.until(() => idle.text().includes('지금 지켜볼 단계가 아닙니다'), '대상 없음');

  const unknown = await openPage(t, { [`GET /v1/ops/events/${E}/readiness`]: status(503, 'readiness-source-unavailable') });
  await unknown.until(() => link(unknown, 'panel-t0'), '단계를 모를 때의 T=0 탭');
  assert.match(unknown.text(), /단계 받지 못함/);
});

test("SCR-029 경보 목록을 받지 못했으면 '울리는 경보 없음'이라고 하지 않고 [다시 시도]로 다시 읽는다", async (t) => {
  const s = await openPage(t, { url: tabHref('t0') });
  await s.until(() => link(s, 'panel-t0'), 'T=0 탭');
  assert.match(s.text(), /경보 목록을 받지 못했습니다/);
  assert.doesNotMatch(s.text(), /울리는 경보 없음/);
  await s.click(s.all((n) => n.id === 'w-alert')[0].querySelectorAll('button')[0]);
  await s.until(() => s.text().includes('울리는 경보 없음'), '다시 읽은 경보');
  assert.doesNotMatch(s.text(), /경보 목록을 받지 못했습니다/);
});

test("SCR-029 정한 위젯은 모두 카드로 보이고 '준비 중'이라고 적은 자리가 없다", async (t) => {
  const { widgetsOf } = await import('../../model/live-widgets.ts');
  for (const tab of ['t0', 'live', 'entry']) {
    const s = await openPage(t, { url: tabHref(tab) });
    await s.until(() => link(s, `panel-${tab}`), tab);
    if (tab === 'entry') {
      await s.until(() => s.text().includes('동문-01'), '입장 현황');
    } else {
      for (const { title, view } of widgetsOf(tab)) if (view === 'host') await s.until(() => s.text().includes(title), title);
    }
    assert.doesNotMatch(s.text(), /준비 중/, tab);
  }
});

test('SCR-029 새로 생긴 오류는 종류 수와 많이 난 오류를 보이고, 다 세지 못했으면 이상이라고 적는다', async (t) => {
  const errors = { widgetKey: 'errors.summary', source: 'sentry', at: OPENS, eventId: E, newCount: 100, hasMore: true, top: [{ id: 'WEB-1', title: 'TypeError: x is undefined', count: 1500 }] };
  const s = await openPage(t, { url: tabHref('live'), 'GET /v1/ops/widgets/errors.summary': ok(errors) });
  await s.until(() => card(s, 'errors.summary') && s.text(card(s, 'errors.summary')).includes('100종 이상'), '오류 값');
  assert.match(s.text(card(s, 'errors.summary')), /TypeError: x is undefined.*1,500건/);
});

test('SCR-029 탭 머리에 실시간 표가 얼마나 늦었는지 보이고, 구역별 잔여석을 표로도 볼 수 있다', async (t) => {
  const s = await openPage(t, { url: tabHref('live') });
  await s.until(() => s.text().includes('실시간 표 2.4초 전'), '실시간 표 신선도');
  assert.equal(s.all((n) => n.tag === 'table').length, 0);
  await s.click(s.button('표로 보기'));
  const cells = s.all((n) => n.tag === 'tbody')[0].querySelectorAll('td').map((td) => td.children.join(''));
  assert.deepEqual(cells, ['80석', '20석', '20%']);
});

test('SCR-029 [등급별로 보기]를 누르면 구역 대신 등급마다 판매와 남은 좌석을 보인다', async (t) => {
  const s = await openPage(t, { url: tabHref('live') });
  await s.until(() => s.text().includes('1층 R구역 20석'), '구역');
  await s.click(s.button('등급별로 보기'));
  assert.match(s.text(), /R석 20석/);
  assert.match(s.text(), /S석 50석/);
  assert.doesNotMatch(s.text(), /1층 R구역/);
});

test('SCR-029 실시간 표가 3분 넘게 늦으면 구역별 값을 감추고 전체 숫자만 보인다', async (t) => {
  const s = await openPage(t, { url: tabHref('live'), 'GET /v1/ops/widgets/rt-sales.summary': ok(rtSales({ degraded: true, freshnessSeconds: 200 })) });
  await s.until(() => s.text().includes('대체 표시'), '대체 표시');
  assert.doesNotMatch(s.text(), /R구역/);
  assert.match(s.text(), /20석/);
});

test('SCR-029 위젯 값을 못 읽으면 그 칸만 [다시 시도]로 다시 읽는다', async (t) => {
  const s = await openPage(t, { url: tabHref('live'), 'GET /v1/ops/widgets/ops-saturation.summary': offline });
  const card = () => s.all((n) => n.getAttribute('aria-label') === '포화도 요약')[0];
  await s.until(() => card()?.querySelectorAll('button').length === 1, '포화도 오류 카드');
  s.server.routes['GET /v1/ops/widgets/ops-saturation.summary'] = ok({
    widgetKey: 'ops-saturation.summary', source: 'prometheus', at: '2026-11-23T11:40:00.000Z', eventId: E, level: 'danger',
    cpu: { value: 0.93, level: 'danger' }, redisMemory: { value: 0.1, level: 'ok' }, kafkaLag: { value: 0, level: 'ok' }, eventLoop: { value: 0.005, level: 'ok' },
  });
  await s.click(card().querySelectorAll('button')[0]);
  await s.until(() => s.text().includes('93%'), '다시 읽은 포화도');
});

test('SCR-029 접은 위젯은 한 줄로 줄고 [모두 펼치기]로 한꺼번에 편다. 휴대폰은 처음부터 접힌 목록이다', async (t) => {
  const s = await openPage(t, { url: tabHref('live') });
  await s.until(() => s.buttons('구역별 잔여석 접기').length === 1, '접기 단추');
  await s.click(s.button('구역별 잔여석 접기'));
  assert.match(s.text(), /접은 위젯 1개/);
  assert.match(s.text(), /남은 20석/);
  await s.click(s.button('모두 펼치기'));
  assert.equal(s.buttons('구역별 잔여석 접기').length, 1);

  const phone = await openPage(t, { url: tabHref('live'), wide: false });
  await phone.until(() => phone.all((n) => n.getAttribute('aria-label') === '구역별 잔여석 펼치기').length === 1, '휴대폰의 접힌 줄');
});

const widget = (key, over) => ({ widgetKey: key, source: 'prometheus', at: OPENS, eventId: E, ...over });
const card = (s, key) => s.all((n) => n.getAttribute('data-widget') === key)[0];

test('SCR-029 지표 위젯은 원천을 읽지 못하면 0이 아니라 받지 못함이고, 읽으면 값과 어느 회차의 값인지를 보인다', async (t) => {
  const s = await openPage(t, { url: tabHref('t0') });
  const KEYS = ['queue-entry-throughput.summary', 'purchase-seat-hold.summary', 'purchase-payment-budget.summary', 'bot-block.summary', 'verification.summary'];
  for (const key of KEYS) {
    await s.until(() => card(s, key), key);
    const text = s.text(card(s, key));
    assert.match(text, /받지 못함/, key);
    assert.match(text, /0건이라는 뜻이 아닙니다/, key);
  }
  const live = await openPage(t, {
    url: tabHref('t0'),
    'GET /v1/ops/widgets/bot-block.summary': ok(widget('bot-block.summary', { verdictCount: 400, challengeCount: 20, blockListHits: null, honeypotHits: 0 })),
  });
  await live.until(() => card(live, 'bot-block.summary') && live.text(card(live, 'bot-block.summary')).includes('400건'), '봇 차단 값');
  const text = live.text(card(live, 'bot-block.summary'));
  assert.match(text, /모든 회차를 합친 값/);
  assert.match(text, /판정의 5%/);
  assert.match(text, /차단 기기 목록에 걸림.*받지 못함/);
});

test('SCR-029 맨 위에 핵심 숫자를 보이고, 지난 값을 받은 위젯은 그래프에 지금과 가장 높은 값을 말로도 붙인다', async (t) => {
  const history = { from: '2026-11-23T11:39:00.000Z', stepSeconds: 15, lines: { perSecond: [10, 68, null, 40, 42], p99Seconds: [0.02, 0.061, null, 0.03, 0.031] } };
  const s = await openPage(t, { url: tabHref('t0'), 'GET /v1/ops/widgets/purchase-seat-hold.summary': ok(widget('purchase-seat-hold.summary', { perSecond: 42, p99Seconds: 0.031, errorRatio: 0, history })) });
  const summaries = () => s.all((n) => n.tag === 'canvas').map((n) => n.getAttribute('aria-label'));
  await s.until(() => summaries().length === 2, '홀드 그래프');
  assert.match(summaries()[0], /초당 홀드 요청.*지금 42건, 가장 높을 때 68건/);
  assert.match(summaries()[1], /지금 31ms, 가장 높을 때 61ms.*기준 50ms/);
  const tiles = s.all((n) => n.getAttribute('aria-label') === '핵심 숫자')[0].querySelectorAll('li').map((li) => s.text(li));
  assert.ok(tiles.some((text) => /홀드 응답 p99.*31ms.*정상/.test(text)), tiles.join(' | '));
  assert.ok(tiles.some((text) => /초당 진입 요청.*받지 못함/.test(text)), tiles.join(' | '));
});

test('SCR-029 지표 저장소가 멈춘 때 열었어도 값이 다시 오면 지난 값을 받아 그래프를 그린다', async (t) => {
  const key = 'purchase-seat-hold.summary';
  const hold = (more) => widget(key, { perSecond: 42, p99Seconds: 0.031, errorRatio: 0, ...more });
  let stream;
  const s = await openPage(t, {
    url: tabHref('t0'),
    [`GET /v1/ops/events/${E}/live`]: () => new Response(new ReadableStream({ start: (controller) => (stream = controller) }), { headers: { 'content-type': 'text/event-stream' } }),
  });
  // 실제 앱에서는 셸이 연결을 연다
  const { startLive, stopLive } = await import('../../../../shared/api/live/index.ts');
  startLive({ origin: API, screen: 'dashboard' });
  t.after(stopLive);
  const canvases = () => s.all((n) => n.tag === 'canvas').length;
  await s.until(() => stream && /좌석 홀드/.test(s.text()), '위젯 흐름');
  assert.equal(canvases(), 0);
  s.server.routes[`GET /v1/ops/widgets/${key}`] = ok(hold({ history: { from: '2026-11-23T11:39:00.000Z', stepSeconds: 15, lines: { perSecond: [10, 42], p99Seconds: [0.02, 0.031] } } }));
  // 방금 읽었으면 다시 읽지 않는다. 30초가 지난 것으로 한다
  const { now } = Date;
  t.mock.method(Date, 'now', () => now() + 31_000);
  stream.enqueue(new TextEncoder().encode(`event: widget\ndata: ${JSON.stringify({ widgetKey: key, at: OPENS, value: hold() })}\n\n`));
  await s.until(() => canvases() === 2, '다시 받은 그래프');
});

test('SCR-029 퍼널은 단계별 건수와 앞 단계 대비 비율·기준선을 보이고, 기준선의 절반 아래로 떨어진 단계를 짚는다', async (t) => {
  const stage = (name, count, ratio, baseline) => ({ stage: name, count, ratio, baseline });
  const s = await openPage(t, {
    url: tabHref('live'),
    'GET /v1/ops/widgets/purchase-funnel.summary': ok(
      widget('purchase-funnel.summary', { stages: [stage('admitted', 1000, null, null), stage('first_hold', 300, 0.3, 0.8), stage('payment_accepted', 0, 0, 0.7), stage('approved', 0, null, null), stage('issued', null, null, null)] }),
    ),
  });
  await s.until(() => card(s, 'purchase-funnel.summary') && s.text(card(s, 'purchase-funnel.summary')).includes('1,000건'), '퍼널 값');
  const rows = card(s, 'purchase-funnel.summary').querySelectorAll('li').map((li) => s.text(li));
  assert.equal(rows.length, 5);
  assert.match(rows[1], /첫 홀드 성공.*300건.*앞 단계의 30% · 기준선 80%.*기준선의 절반 아래/);
  assert.match(rows[3], /승인.*0건.*앞 단계 0건/);
  assert.match(rows[4], /발권.*받지 못함/);
});

test('SCR-029 입장 탭은 배치한 기기·구역별 입장·거부 사유를 보이고, 모르는 사유 코드는 드러내지 않는다', async (t) => {
  const s = await openPage(t, { url: tabHref('entry') });
  await s.until(() => s.text().includes('동문-01'), '입장 현황');
  const text = s.text();
  assert.match(text, /1 \/ 2대/);
  assert.match(text, /30명 \/ 120장/);
  assert.match(text, /유효 시간이 지난 QR/);
  assert.match(text, /기타 사유/);
  assert.doesNotMatch(text, /NEW_REASON|QR_EXPIRED/);
});

test('SCR-029 입장 현황을 받지 못해도 일정과 경보는 그대로 보이고, 현황만 다시 읽는다', async (t) => {
  const path = `GET /v1/ops/events/${E}/gate-status`;
  const s = await openPage(t, { url: tabHref('entry'), [path]: status(503, 'gate-status-unavailable') });
  await s.until(() => s.text().includes('현장 입장 현황을 받지 못했습니다'), '현황 오류');
  assert.match(s.text(), /현재 단계/);
  assert.doesNotMatch(s.text(), /0 \/ 0대/);
  s.server.routes[path] = ok(gateStatus());
  await s.click(s.button('현황 다시 읽기'));
  await s.until(() => s.text().includes('동문-01'), '다시 읽은 현황');
});

test('SCR-029 자세히 보기는 정한 Grafana로 가는 새 탭 링크이고 같은 회차를 담으며, 화면에 프레임이 없다', async (t) => {
  let seen = 0;
  for (const tab of ['t30', 't0', 'live']) {
    const s = await openPage(t, { url: tabHref(tab) });
    await s.until(() => s.all((n) => n.tag === 'a' && n.children.includes('자세히 보기')).length > 0, `${tab}의 링크`);
    assert.equal(s.all((n) => ['iframe', 'frame'].includes(n.tag)).length, 0);
    for (const a of s.all((n) => n.tag === 'a' && n.children.includes('자세히 보기'))) {
      seen += 1;
      const href = new URL(a.getAttribute('href'));
      assert.equal(href.host, 'grafana.ops.test');
      assert.equal(href.searchParams.get('var-event'), E);
      assert.equal(a.getAttribute('target'), '_blank');
      assert.match(a.getAttribute('rel'), /noopener/);
    }
  }
  assert.ok(seen >= 3, `자세히 보기 링크가 ${seen}개다`);
});

test('실제 화면 파일은 견본(entities 목업 사람·회차, fixtures, 위 상태 바 덮어쓰기)을 가져오지 않는다', () => {
  const pages = new URL('../../../', import.meta.url);
  const live = readdirSync(pages, { recursive: true })
    .map((p) => String(p).replaceAll('\\', '/'))
    .filter((p) => /(\/Connected[A-Za-z]*\.tsx|\/connected\/[^/]+\.tsx|\/ui\/live\/.+\.tsx|\/ui\/decisions\/.+\.tsx)$/.test(p));
  assert.ok(live.length > 30, `실제 화면 파일을 찾지 못했다(${live.length}개)`);
  for (const p of live) {
    const src = readFileSync(new URL(p, pages), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
    assert.doesNotMatch(src, /usePreviewHost|BOARD_PEOPLE|\bOPERATORS\b|CURRENT_RUN|\bBOARD_ME\b|fixtures'/, p);
    assert.doesNotMatch(src, />\s*운영 환경\s*</, `${p}: 환경 배지는 빌드 값(envLabelOf)으로 적는다`);
  }
});
