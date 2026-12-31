// 분석 도우미 화면(d5 §7.2 '분석 도우미', F-04-30·F-04-31, A-T31). 진짜 부품·질의·api-client를 그리고 네트워크만 대신한다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';

// '@/'를 푸는 갈고리는 위 도우미가 건다. 그 뒤에 가져온다
const { heatmapData, sectionSeats, stageDrops, timelineData } = await import('../model/chart-data.ts');
const { evaluationFrom } = await import('../model/evaluation-paste.ts');

globalThis.MutationObserver ??= class {
  observe() {}
  disconnect() {}
};
globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec !== 'chart.js') return next(spec, ctx);
  return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(\`
export class Chart { static register() {} constructor(canvas, config) { this.data = config.data; this.options = config.options; } update() {} destroy() {} }
export const LineController = 0, BarController = 0, LineElement = 0, BarElement = 0, PointElement = 0, LinearScale = 0, CategoryScale = 0, Filler = 0, Tooltip = 0, Decimation = 0;
\`) };
}`)}`);

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const [Q, C] = ['aaaaaaaa-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001'];
const ASK = `/v1/ops/events/${E}/analysis-questions`;
const CONVERSATION = `/v1/ops/analysis-conversations/${C}`;

const ready = (over = {}) => ({ state: 'READY', canUseSql: true, isReviewer: false, canManage: false, remainingToday: 49, suggestions: ['얼마나 팔렸나요?'], ...over });
const column = (name, label, unit, type) => ({ name, label, unit, type });
const table = { columns: [column('tier_name', '등급', 'NONE', 'TEXT'), column('seats', '판 좌석', 'SEAT', 'NUMBER')], rows: [['VIP석', 40], ['R석', null]], rowUnits: [] };
const block = (template, over = {}) => ({ template, title: '등급별 판 좌석', label: 'tier_name', value: 'seats', series: null, total: null, points: [], ...over });
const provenance = (over = {}) => ({ source: 'METRIC', needsCheck: false, restated: '판매 좌석', period: '판매 시작부터 기준 시각까지', closeStage: '최종(R3)', asOf: null, events: ['겨울 콘서트'], conditions: [], hasUntranslatedCondition: false, tierTotals: null, ...over });
const answer = (over = {}) => ({ provenance: provenance(), conclusion: 'VIP석이 가장 많이 팔렸습니다', explanation: null, blocks: [block('bars')], alternatives: [block('bars'), block('table')], table, metrics: [{ label: '판매 좌석', explain: '지금 팔린 좌석 수', period: '판매 시작부터', hasSource: true }], sql: null, followUps: ['날짜별로 보기'], ...over });
const question = (over = {}) => ({ questionId: Q, conversationId: C, eventId: E, text: '등급별로 몇 석 팔렸어?', askedAt: '2026-12-31T03:00:00.000Z', status: 'ANSWERED', step: null, answer: answer(), askBack: null, cannotAnswer: null, feedback: null, ...over });
const talk = (...questions) => ok({ conversationId: C, questions });

/** 창을 연 채로 시작한다 */
async function openDock(t, { url = '/commands', role = 'commander', isOpen = true, conversationId = null, ...routes } = {}) {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  const { hostStore, INITIAL_HOST } = await import('../../../shared/model/live-host.ts');
  const { assistant, useAssistantStore } = await import('../model/assistant-store.ts');
  useHostStore.setState({ role, session: { name: '수진', initial: '수', email: 'a@peaket.test', role, designations: [] } });
  hostStore.setState({ ...INITIAL_HOST, scope: { ...INITIAL_HOST.scope, eventId: E } });
  assistant.forget();
  useAssistantStore.setState({ isOpen, conversationId, eventId: conversationId ? E : null });
  globalThis.document ??= { visibilityState: 'visible', body: { dataset: {} } };
  const server = serverOf({ 'GET /v1/ops/analysis-assistant': ok(ready()), 'GET /v1/ops/events': ok({ items: [], hasMore: false }), [`GET ${CONVERSATION}`]: talk(question()), ...routes });
  return openConsolePage(t, { server, module: 'widgets/analysis-assistant/ui/AssistantDock.tsx', name: 'AssistantDock', url });
}

test('A-T31 SCR-029 단추는 공연 리포트를 보는 역할에게만 있고 부정 거래 조사에서는 없다', async (t) => {
  const shown = await openDock(t, { isOpen: false });
  assert.equal(shown.all((n) => n.tag === 'button' && n.getAttribute('aria-label') === '분석 도우미 열기').length, 1);
  assert.equal(shown.server.calls.length, 0, '열기 전에 서버를 불렀다');
  for (const over of [{ role: 'cs_lead' }, { url: '/investigations' }, { url: '/investigations/cases/x' }]) {
    const hidden = await openDock(t, over);
    assert.equal(hidden.text().trim(), '', JSON.stringify(over));
  }
});

test('A-T30 ⑮ SCR-029 켜지 않았으면 그렇다고 알리고 질문 칸을 보이지 않는다', async (t) => {
  const s = await openDock(t, { 'GET /v1/ops/analysis-assistant': ok(ready({ state: 'NOT_OPENED' })) });
  await s.until(() => s.text().includes('분석 도우미를 아직 켜지 않았습니다'), '안내');
  assert.equal(s.buttons('보내기').length, 0);
});

test('A-T31 SCR-029 첫 화면에서 물으면 도는 동안 한 일을 보이고, 답이 나오면 출처와 숫자를 보인다', async (t) => {
  let asks = 0;
  const s = await openDock(t, {
    [`POST ${ASK}`]: (req) => ok(question({ status: 'RUNNING', step: 'UNDERSTANDING', answer: null, text: JSON.parse(req.body).text }), 202)(req),
    [`GET ${CONVERSATION}`]: (req) => ((asks += 1) < 2 ? talk(question({ status: 'RUNNING', step: 'WRITING_SQL', answer: null })) : talk(question()))(req),
  });
  await s.until(() => s.text().includes('무엇이 궁금하세요?'), '첫 화면');
  await s.click(s.buttons('얼마나 팔렸나요?')[0]);
  await s.until(() => s.text().includes('계산 방법을 만들고 있습니다. 40초쯤 걸릴 수 있습니다'), '분석 중');
  await s.until(() => s.text().includes('VIP석이 가장 많이 팔렸습니다'), '답', 5_000);
  assert.deepEqual(JSON.parse(s.server.calls.find((c) => c.method === 'POST').body), { text: '얼마나 팔렸나요?' });
  assert.match(s.text(), /정한 지표로 계산/);
  assert.match(s.text(), /40석/);
  assert.match(s.text(), /아직 셀 수 없습니다/);
  assert.doesNotMatch(s.text(), /확인 필요|METRIC|ANSWERED|tier_name|SEAT/);
});

test('A-T31 SCR-029 AI가 쓴 계산에는 확인 필요, 건 조건, 합계 확인, 옮기지 못한 조건이 단추 없이 보인다', async (t) => {
  const ai = provenance({ source: 'AI_SQL', needsCheck: true, restated: '등급마다 오픈 뒤 10분 동안 판 좌석', conditions: ['오픈 뒤 0~9분', '등급이 VIP석'], hasUntranslatedCondition: true, tierTotals: 'NOT_CHECKED' });
  const s = await openDock(t, { conversationId: C, [`GET ${CONVERSATION}`]: talk(question({ answer: answer({ provenance: ai, sql: 'SELECT 1' }) })) });
  await s.until(() => s.text().includes('AI가 쓴 계산'), '답');
  assert.match(s.text(), /확인 필요/);
  assert.match(s.text(), /건 조건: 오픈 뒤 0~9분 · 등급이 VIP석/);
  assert.match(s.text(), /글로 옮기지 못한 조건이 있습니다/);
  assert.match(s.text(), /등급 합계를 확인하지 못했습니다/);
  assert.equal(s.all((n) => String(n.getAttribute?.('class') ?? '').includes('is-ai-query')).length, 1);
  assert.doesNotMatch(s.text(), /SELECT 1/);
  await s.click(s.buttons('계산 방법')[0]);
  await s.until(() => s.text().includes('SELECT 1'), '계산 방법');
});

test('A-T31 SCR-029 합계가 어긋난 답은 정한 지표의 값을 보인다고 알리고 고정하지 못한다', async (t) => {
  const s = await openDock(t, { conversationId: C, [`GET ${CONVERSATION}`]: talk(question({ answer: answer({ conclusion: null, provenance: provenance({ source: 'AI_SQL', tierTotals: 'DIFFERENT' }) }) })) });
  await s.until(() => s.text().includes('AI가 쓴 계산이 정한 지표와 맞지 않아 정한 지표의 값을 보입니다'), '알림');
  assert.equal(s.buttons('고정').length, 0);
});

test('A-T30 ⑳ A-T31 SCR-029 기록 없음, 되묻기, 답할 수 없음, 문장 없음을 저마다의 글로 보인다', async (t) => {
  const none = { answer: null };
  const cases = [
    [question({ answer: answer({ conclusion: null, blocks: [], alternatives: [], table: { ...table, rows: [] } }) }), /조건에 맞는 기록이 없습니다/],
    [question({ answer: answer({ conclusion: null }) }), /답변 문장을 만들지 못해 숫자만 보입니다/],
    [question({ ...none, status: 'ASK_BACK', askBack: { question: '어느 회차와 견줄까요?', options: ['1회', '2회'] } }), /어느 회차와 견줄까요\?/],
    [question({ ...none, status: 'CANNOT_ANSWER', cannotAnswer: { reason: 'NO_DATA', missing: '날씨', instead: ['판매 좌석'] } }), /날씨 데이터가 없어 답할 수 없습니다/],
    [question({ ...none, status: 'CANNOT_ANSWER', cannotAnswer: { reason: 'TOO_BIG', missing: null, instead: [] } }), /기간이나 등급을 좁혀 다시 물어 주세요/],
    [question({ ...none, status: 'UNAVAILABLE' }), /지금은 분석 도우미를 쓸 수 없습니다/],
    [question({ ...none, status: 'FAILED' }), /답을 만들지 못했습니다/],
  ];
  for (const [q, expected] of cases) {
    const s = await openDock(t, { conversationId: C, [`GET ${CONVERSATION}`]: talk(q) });
    await s.until(() => expected.test(s.text()), String(expected));
  }
});

test('A-T31 SCR-029 지금 보는 그림을 고정하고, 맞아요를 보내고, 거절된 까닭을 우리말로 보인다', async (t) => {
  const s = await openDock(t, {
    conversationId: C,
    'POST /v1/ops/analysis-pins': status(409, 'analysis-pin-limit'),
    [`PUT /v1/ops/analysis-questions/${Q}/feedback`]: ok(question({ feedback: 'GOOD' })),
  });
  await s.until(() => s.buttons('고정').length > 0, '답');
  await s.click(s.buttons('고정')[0]);
  await s.until(() => s.text().includes('고정한 차트가 너무 많습니다'), '거절');
  assert.deepEqual(JSON.parse(s.server.calls.find((c) => c.method === 'POST').body), { questionId: Q, template: 'bars' });
  await s.click(s.buttons('맞아요')[0]);
  await s.until(() => s.text().includes('알려 주셔서 고맙습니다'), '맞아요');
  assert.deepEqual(JSON.parse(s.server.calls.find((c) => c.method === 'PUT').body), { feedback: 'GOOD' });
});

test('A-T31 SCR-029 확인 담당자는 정답을 적기 전에는 AI의 숫자를 보지 못한다', async (t) => {
  const review = (over = {}) => ({ questionId: Q, eventId: E, text: '등급별 판매', askedAt: '2026-12-31T03:00:00.000Z', isMine: false, status: 'WAITING_EXPECTED', expectedAnswer: null, verdict: null, answer: null, ...over });
  let current = review();
  const PATH = `/v1/ops/analysis-reviews/${Q}`;
  const s = await openDock(t, {
    'GET /v1/ops/analysis-assistant': ok(ready({ isReviewer: true })),
    'GET /v1/ops/analysis-reviews': (req) => ok({ items: [current] })(req),
    [`GET ${PATH}`]: (req) => ok(current)(req),
    [`PUT ${PATH}/expected-answer`]: (req) => {
      current = review({ status: 'WAITING_VERDICT', expectedAnswer: 'VIP 40', answer: answer({ provenance: provenance({ source: 'AI_SQL', needsCheck: true }) }) });
      return ok(current)(req);
    },
  });
  await s.until(() => s.buttons('확인할 답').length > 0, '머리 단추');
  await s.click(s.buttons('확인할 답')[0]);
  await s.until(() => s.text().includes('정답을 적을 차례'), '목록');
  await s.click(s.buttons(/^등급별 판매/)[0]);
  await s.until(() => s.buttons('정답 적고 답 보기').length > 0, '정답 칸');
  assert.doesNotMatch(s.text(), /40석/);
  assert.equal(s.buttons('맞음')[0].disabled ?? s.buttons('맞음')[0].getAttribute('disabled') !== null, true);
  await s.change(s.all((n) => n.tag === 'textarea')[0], 'VIP 40');
  await s.click(s.buttons('정답 적고 답 보기')[0]);
  await s.until(() => s.text().includes('먼저 적은 정답'), '답');
  assert.match(s.text(), /40석/);
});

test('A-T31 그림마다의 값: 단계별 감소, 시간 흐름, 시간 × 등급, 구역별 좌석', () => {
  const t = (columns, rows) => ({ columns, rows, rowUnits: [] });
  const count = column('n', '수', 'COUNT', 'NUMBER');
  const minute = column('m', '오픈 뒤 분', 'MINUTE', 'TIME');
  const tier = column('t', '등급', 'NONE', 'TEXT');
  const steps = stageDrops(block('funnel', { label: 's', value: 'n' }), t([column('s', '단계', 'NONE', 'TEXT'), count], [['입장', 100], ['결제', 40]]));
  assert.deepEqual(steps.map(({ name, share, kept }) => [name, share, kept]), [['입장', 1, null], ['결제', 0.4, 0.4]]);

  const flow = t([minute, tier, count], [[0, 'VIP석', 3], [0, 'R석', 5], [1, 'VIP석', 4]]);
  assert.deepEqual(timelineData(block('timeline', { label: 'm', value: 'n', series: 't' }), flow), {
    labels: ['0분', '1분'],
    series: [{ id: 'VIP석', label: 'VIP석', data: [3, 4] }, { id: 'R석', label: 'R석', data: [5, null] }],
    unit: '건',
  });
  const heat = heatmapData(block('heatmap', { label: 'm', value: 'n', series: 't' }), flow);
  assert.deepEqual(heat.cells.map((row) => row.map((c) => [c.text, c.strength])), [[['3건', 0.6], ['4건', 0.8]], [['5건', 1], ['없음', 0]]]);

  const seats = t([column('s', '구역', 'NONE', 'TEXT'), column('a', '판 좌석', 'SEAT', 'NUMBER'), column('b', '좌석 수', 'SEAT', 'NUMBER')], [['A구역', 30, 40]]);
  assert.deepEqual(sectionSeats(block('sections', { label: 's', value: 'a', total: 'b' }), seats), [{ name: 'A구역', sold: 30, total: 40, ratio: 0.75 }]);
});

test('A-T31 채점 도구가 낸 결과만 읽는다', () => {
  const result = { promptVersion: 'p1', routerModel: 'r', sqlModel: 's', ranAt: '2026-12-31T00:00:00.000Z', metricCorrect: 48, metricTotal: 50, sqlCorrect: 24, sqlTotal: 30, inventedNumbers: 0, boundaryPassed: true };
  assert.deepEqual(evaluationFrom(JSON.stringify({ ...result, 다른칸: 1 })), result);
  assert.equal(evaluationFrom('{"promptVersion":"p1"}'), null);
  assert.equal(evaluationFrom('아무 글'), null);
});
