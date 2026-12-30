// 명령마다 다른 작성 칸 시험(F-03-7 T25, FR-030, ASVS v5.0.0-14.2.1, 시험 먼저).
// 정본: d5 §7.3 명령 표(7 대기실 공지는 승인된 템플릿만, 10 게시물 노출 차단은 통보 건·게시물 ID),
// openapi POST /v1/ops/commands(LOBBY_BANNER {eventId?, templateId})와 POST /v1/ops/compliance/notices/{noticeId}/takedown('명령 10은 이 경로로만 낸다'),
// tools/.../control-tower §12 휴대폰.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from '../../../dashboard/ui/live/live.test.html.mjs';
import { E } from '../../model/commands.test.fakes.mjs';

register('../../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('../../../dashboard/ui/board.test.app.mjs');

const noop = () => undefined;
const READ = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

async function render(name, props) {
  const mod = await import(`./${name}.tsx`);
  return renderToString(createElement(MemoryRouter, { initialEntries: ['/commands'] }, createElement(mod[name], props)));
}
const form = (draft, over = {}) => render('CommandForm', { draft: { reason: '', ...draft }, onChange: noop, availability: { canRequest: true }, ...over });
const optionsOf = (html, label) => {
  const select = new RegExp(`${label}</span><select[^>]*>([\\s\\S]*?)</select>`).exec(html);
  assert.ok(select, `${label} 고르기 칸이 없다`);
  return [...select[1].matchAll(/<option[^>]*value="([^"]*)"/g)].map((m) => m[1]);
};

test('F-03-7 T25-1 대기실 공지(명령 7)는 승인된 템플릿만 고르게 하고, 회차 하나와 전체 회차를 나눠 고른다', async () => {
  const html = await form({ kind: 'LOBBY_BANNER', scope: 'EVENT', eventId: E, templateId: '' });
  const text = textOf(html);
  assert.ok(text.includes('승인된 문구 템플릿'));
  assert.ok(text.includes('회차 하나') && text.includes('전체 회차'));
  assert.ok(text.includes('아직 채우지 않은 칸: 사유, 승인된 문구 템플릿'));
  assert.equal(text.includes(E), false, '회차 ID가 그대로 보인다');
});

test('F-03-7 T25-2 명령 10은 작성 판이 아니라 법정 조치 통보로 가는 길만 두고, 사유·토큰을 주소에 싣지 않는다', async () => {
  const html = await render('CommandCatalog', { role: 'operator', hasEvent: true, picked: null, onPick: noop });
  const link = /<a[^>]*href="([^"]+)"[^>]*>(?:(?!<\/a>)[\s\S])*게시물 노출 차단/.exec(html);
  assert.ok(link, '법정 조치 링크가 없다');
  const url = new URL(link[1], 'https://console.test');
  assert.equal(url.pathname, '/compliance');
  assert.deepEqual([...url.searchParams.keys()], ['tab']);
});

test('F-03-7 T25-3 휴대폰의 자동화 정지는 확인 시트에서 멈추는 것·계속되는 것·2인 재개를 알리고, 사유가 비면 막힌다', async () => {
  const html = await render('AutomationStopSheet', { busy: false, error: null, onConfirm: noop, onClose: noop });
  const text = textOf(html);
  assert.ok(text.includes('자동화 정지 스위치를 실행합니다'));
  assert.match(text, /멈추는 것: .*자동 조절/);
  assert.match(text, /계속되는 것: .*자동 확장/);
  assert.ok(text.includes('다시 켜려면 2인 승인이 필요합니다'));
  assert.match(html, /<button[^>]*type="submit"[^>]*disabled=""[^>]*>자동화 정지/);
});

test('SCR-030 ⑦ 로그 레벨·기능 끄기는 서버가 받는 값만 고르게 한다. 자유 입력이 없고, 내리는 INFO는 없다', async () => {
  const log = await form({ kind: 'LOG_LEVEL', service: '', level: 'DEBUG' });
  assert.deepEqual(optionsOf(log, '서비스').filter(Boolean).sort(), ['core-svc', 'identity-svc', 'ops-svc', 'payment-svc', 'purchase-svc', 'queue-svc', 'ticket-svc']);
  assert.deepEqual(optionsOf(log, '기록 수준\\(30분 뒤 자동으로 돌아옴\\)'), ['DEBUG', 'TRACE']);
  const off = await form({ kind: 'FEATURE_OFF', flag: '' });
  assert.deepEqual(optionsOf(off, '끌 기능').filter(Boolean), ['reviews', 'kopis-report', 'refund-batches', 'webhook-retry', 'bulk-notifications']);
  for (const html of [log, off]) assert.equal(/<input/.test(html), false);
});

test('SCR-030 ⑧ 차단 만료는 KST로 보인다. 저장한 UTC 글자를 그대로 보여 9시간 밀리지 않는다', async () => {
  const html = await form({ kind: 'BLOCK_ASN_IP', cidrsText: '', asnsText: '', expiresAt: '2026-11-24T11:00:00.000Z' });
  assert.match(html, /type="datetime-local"[^>]*value="2026-11-24T20:00"/);
});

test('F-03-7 T18-5 걸린 자동 조치 줄은 상태와 함께 끝내는 조건을 보이고, 값이 없으면 모른다고 적는다', async () => {
  const mod = await import('./CommandExtras.tsx');
  const html = renderToString(createElement(MemoryRouter, { initialEntries: ['/commands'] }, createElement(mod.AutoActionStrip, {
    stuck: [
      { name: '실시간 표 신선도 저하', target: '전체', state: 'STUCK', startedAt: null, progress: { elapsedMs: 4 * 60_000, remainingMs: 6 * 60_000, ratio: 0.4 }, endCondition: '정지 10분이 지나면 풀립니다' },
      { name: '결제사 시험 재개', target: '', state: 'STUCK', startedAt: null, progress: null, endCondition: '아직 알 수 없음' },
    ],
    recentlyCleared: [],
  })));
  const text = textOf(html);
  assert.ok(text.includes('끝내는 조건: 정지 10분이 지나면 풀립니다'));
  assert.ok(text.includes('끝내는 조건: 아직 알 수 없음'));
  assert.ok(text.includes('실시간 표 신선도 저하'));
  assert.ok(text.includes('결제사 시험 재개'));
  const none = renderToString(createElement(mod.AutoActionStrip, { stuck: [], recentlyCleared: [] }));
  assert.equal(none, '', '걸린 것도 최근 풀린 것도 없으면 그리지 않는다');
});

test('F-03-7 T25-5 접수 문제(403·409·422·503)는 작성 판 안 role=alert로 보인다', async () => {
  for (const message of ['이 작업을 할 권한이 없습니다. 역할과 명령 종류를 확인해 주세요', '명령 상태가 바뀌었습니다. 다시 확인해 주세요', '명령 값이 맞지 않습니다. 칸을 다시 확인해 주세요', '지금은 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요']) {
    const html = await form({ kind: 'ADMISSION_PAUSE', eventId: E }, { error: message });
    assert.ok(textOf(html).includes(message), message);
    assert.match(html, /role="alert"/);
  }
});

test('F-03-7 T25-4 작성 카드 원본에는 dangerouslySetInnerHTML이 없다', () => {
  for (const rel of ['./CommandForm.tsx', './CommandFields.tsx', './PostReviewDialog.tsx', './CommandCard.tsx']) {
    assert.equal(READ(rel).includes('dangerouslySetInnerHTML'), false, rel);
  }
});

test('SCR-030 ⑮ 봇 판정 강도는 모든 공연에 걸리고 저절로 돌아오지 않는다고 알린다', async () => {
  const text = textOf(await render('CommandGuide', { kind: 'BOT_LEVEL' }));
  assert.match(text, /모든 공연에 적용됩니다/);
  assert.match(text, /저절로 돌아오지 않습니다/);
});

test('SCR-030 ⑯ 멈춘 결제 바로 열기는 보통 자동으로 열린다는 것과 바로 열 때의 위험을 알린다', async () => {
  const text = textOf(await render('CommandGuide', { kind: 'PG_ENTRY_RELEASE' }));
  assert.match(text, /몇 분 안에 자동으로 열리므로/);
  assert.match(text, /결제 실패를 겪을 수 있습니다/);
});
