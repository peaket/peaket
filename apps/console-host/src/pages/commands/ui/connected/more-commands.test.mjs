// 그 밖의 명령 작성 카드 시험(F-03-7 T25, FR-030, ASVS v5.0.0-14.2.1, 시험 먼저).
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

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('../../../dashboard/ui/board.test.app.mjs');

const noop = () => undefined;
const READ = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

async function render(name, props) {
  const mod = await import('./MoreCommands.tsx');
  assert.equal(typeof mod[name], 'function', `MoreCommands.tsx에 ${name}이 없다`);
  return renderToString(createElement(MemoryRouter, { initialEntries: ['/commands'] }, createElement(mod[name], props)));
}

test('F-03-7 T25-1 그 밖의 명령 목록에 대기실 공지(명령 7)가 있고, 승인 템플릿 ID 칸과 회차(비우면 전체) 칸을 둔다', async () => {
  const html = await render('MoreCommands', { role: 'operator', layout: 'desktop', eventId: E, busy: false, onDryRun: async () => ({ kind: 'invalid' }), onSend: noop });
  const text = textOf(html);
  assert.ok(text.includes('대기실 공지'), '명령 7 선택지');
  assert.ok(text.includes('실행 사유(필수)'));
  assert.ok(text.includes('칸을 모두 채우면'), 'dry-run 미리보기 자리');
  const source = READ('./MoreCommands.tsx');
  assert.ok(source.includes("'LOBBY_BANNER'"), '명령 7 갈래');
  assert.ok(source.includes('승인된 문구 템플릿 ID'));
  assert.ok(source.includes('templateId'));
  assert.ok(source.includes('비우면 전체 회차'));
});

test('F-03-7 T25-2 명령 10은 작성 카드가 아니라 법정 조치 통보로 가는 길만 두고, 사유·토큰을 주소에 싣지 않는다', async () => {
  const html = await render('CommandTenGuide', {});
  const text = textOf(html);
  assert.ok(text.includes('게시물 노출 차단(명령 10)'));
  assert.ok(text.includes('법정 조치의 통보 상세에서'));
  const link = /href="([^"]+)"/.exec(html);
  assert.ok(link, '법정 조치 링크가 없다');
  const url = new URL(link[1], 'https://console.test');
  assert.equal(url.pathname, '/compliance');
  assert.equal(url.searchParams.get('tab'), 'requests');
  for (const bad of ['reason', 'token', 'query', 'sha', 'id']) assert.equal(url.searchParams.has(bad), false, bad);
  const source = READ('./MoreCommands.tsx');
  assert.equal(/KINDS[^=]*=\s*\[[^\]]*'TAKEDOWN'/s.test(source), false, '명령 10을 작성 카드로 두지 않는다');
});

test('F-03-7 T25-3 휴대폰에서는 그 밖의 명령 작성 칸 대신 안내를 보이고, 명령 10 길은 그대로 둔다', async () => {
  const html = await render('MoreCommands', { role: 'commander', layout: 'phone', eventId: E, busy: false, onDryRun: async () => ({ kind: 'invalid' }), onSend: noop });
  const text = textOf(html);
  assert.match(text, /태블릿이나 데스크톱/);
  assert.equal(text.includes('실행 사유(필수)'), false);
  assert.ok(text.includes('자동화 정지 스위치 열기'), '휴대폰에서 명령 11을 열 길이 없다');
  assert.ok(text.includes('게시물 노출 차단(명령 10)'));
});

test('F-03-7 T18-5 걸린 자동 조치 줄은 상태와 함께 끝내는 조건을 보이고, 값이 없으면 원천 연결 전이다', async () => {
  const mod = await import('./CommandExtras.tsx');
  const html = renderToString(createElement(MemoryRouter, { initialEntries: ['/commands'] }, createElement(mod.AutoActionStrip, {
    stuck: [
      { name: '실시간 표 신선도 저하', target: '전체', state: 'STUCK', startedAt: null, progress: { elapsedMs: 4 * 60_000, remainingMs: 6 * 60_000, ratio: 0.4 }, endCondition: '정지 10분이 지나면 풀립니다' },
      { name: '결제사 시험 재개', target: '', state: 'STUCK', startedAt: null, progress: null, endCondition: '원천 연결 전' },
    ],
    recentlyCleared: [],
    unavailable: false,
    message: '',
  })));
  const text = textOf(html);
  assert.ok(text.includes('끝내는 조건: 정지 10분이 지나면 풀립니다'));
  assert.ok(text.includes('끝내는 조건: 원천 연결 전'));
  assert.ok(text.includes('실시간 표 신선도 저하'));
  assert.ok(text.includes('결제사 시험 재개'));
});

test('F-03-7 T25-5 접수 문제(403·409·422·503)는 작성 카드 안 role=alert로 보인다', async () => {
  for (const message of ['이 작업을 할 권한이 없습니다. 역할과 명령 종류를 확인해 주세요', '명령 상태가 바뀌었습니다. 다시 확인해 주세요', '명령 값이 맞지 않습니다. 칸을 다시 확인해 주세요', '지금은 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요']) {
    const html = await render('MoreCommands', { role: 'operator', layout: 'desktop', eventId: E, busy: false, error: message, onDryRun: async () => ({ kind: 'invalid' }), onSend: noop });
    assert.ok(textOf(html).includes(message), message);
    assert.match(html, /role="alert"/);
  }
});

test('F-03-7 T25-4 작성 카드 원본에는 dangerouslySetInnerHTML이 없다', () => {
  for (const rel of ['./MoreCommands.tsx', './PostReviewDialog.tsx', './CommandCard.tsx']) {
    assert.equal(READ(rel).includes('dangerouslySetInnerHTML'), false, rel);
  }
});
