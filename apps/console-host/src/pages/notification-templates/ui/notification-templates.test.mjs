// SCR-073 화면 부품 시험(N-T37, d5 §7.20, ASVS 8.1.1·8.2.1). 부품은 props만으로 그리고 서버가 권한을 다시 막는다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elements, textOf } from '../../dashboard/ui/live/live.test.html.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

const ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const noop = () => undefined;
const row = (over = {}) => ({
  templateId: ID,
  kind: 'BOOKING_CONFIRMED',
  locale: 'ko',
  version: 2,
  status: 'ACTIVE',
  active: true,
  templateCode: 'PEAKET_BOOKING_CONFIRMED_KO_V2',
  categoryCode: '003001',
  messageType: 'BA',
  emphasizeType: 'NONE',
  contentSha256: '3f9a6c21a8b4d7e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708',
  gitSha: '8b2e1d4',
  provider: 'SOLAPI',
  providerTemplateId: 'KA01PF-TPL-2',
  providerStatus: 'APPROVED',
  reviewChecklistVersion: 'v1',
  createdAt: '2026-11-20T03:00:00.000Z',
  reviewedAt: '2026-11-20T06:00:00.000Z',
  submittedAt: '2026-11-20T06:10:00.000Z',
  providerDecidedAt: '2026-11-22T01:00:00.000Z',
  activatedAt: '2026-11-26T01:00:00.000Z',
  retiredAt: null,
  ...over,
});
const detail = (over = {}) => ({
  ...row(),
  body: '[피켓] #{공연명} 예매가 확정되었습니다.',
  fallbackBody: '피켓: #{공연명} 예매 확정.',
  checks: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'],
  previousTemplateId: null,
  previousVersion: null,
  events: [{ eventId: 'e-1', event: 'REGISTERED', actorId: 'acc-1', reasonCode: null, note: null, createdAt: '2026-11-20T03:00:00.000Z' }],
  ...over,
});

async function render(file, name, props) {
  const mod = await import(`./${file}`);
  assert.equal(typeof mod[name], 'function', `${file}에 ${name}이 없다`);
  return renderToString(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(MemoryRouter, { initialEntries: ['/notifications/templates'] }, createElement(mod[name], props))));
}

test('N-T37 ⑤ 목록은 종류·언어·판·지금 판·제공자 상태·다음 할 일을 표로 그리고 빈 화면을 안내한다', async () => {
  const html = await render('ListPanel.tsx', 'ListPanel', { role: 'commander', layout: 'desktop', items: [row(), row({ templateId: 'x', version: 1, status: 'IN_REVIEW', active: false, provider: null, providerStatus: null })], filters: { kind: '', locale: '', status: '' }, onFilters: noop, onOpen: noop, onCreate: noop });
  assert.match(html, /<table/);
  assert.match(html, /<caption/);
  const text = textOf(html);
  assert.ok(text.includes('예매 확정 · 한국어 · v2'));
  assert.ok(text.includes('사용 중'));
  assert.ok(text.includes('내부 검토 중'));
  assert.ok(text.includes('승인'));
  assert.ok(text.includes('운영 중'));
  assert.ok(text.includes('CS 책임자 내부 검토 중'));
  assert.ok(text.includes('새 버전 등록'));

  const empty = await render('ListPanel.tsx', 'ListPanel', { role: 'viewer', layout: 'desktop', items: [], filters: { kind: '', locale: '', status: '' }, onFilters: noop, onOpen: noop, onCreate: noop });
  assert.ok(textOf(empty).includes('아직 등록한 알림 템플릿이 없습니다'));
  const create = elements(empty, 'button').find((b) => b.class === 'btn btn-secondary btn-sm');
  assert.equal(create?.['aria-disabled'], 'true');
});

test('N-T37 ⑤ 상세는 본문 변수·문자 대체·C1~C10·해시·시간선을 보이고 역할 밖 단추를 막는다', async () => {
  const csLead = await render('DetailPanel.tsx', 'DetailPanel', {
    role: 'cs_lead',
    layout: 'desktop',
    accountId: 'acc-9',
    detail: detail({ status: 'DRAFT', active: false, checks: [], reviewChecklistVersion: null, provider: null, providerStatus: null }),
    busy: false,
    problem: null,
    onBack: noop,
    onReview: noop,
    onSubmit: noop,
    onRefresh: noop,
    onActivate: noop,
    onRetire: noop,
  });
  const text = textOf(csLead);
  assert.ok(text.includes('#{공연명}'));
  assert.ok(text.includes('문자 대체'));
  assert.ok(text.includes('정보성·광고성'));
  assert.ok(text.includes('개인정보'));
  assert.ok(text.includes('내부 검토 승인·반려'));
  assert.equal(text.includes('카카오에 심사 요청'), false);
  assert.equal(text.includes('중지·폐기'), false);
  assert.ok(text.includes('3f9a6c21…'));

  const viewer = await render('DetailPanel.tsx', 'DetailPanel', { role: 'viewer', layout: 'desktop', accountId: 'acc-9', detail: detail(), busy: false, problem: null, onBack: noop, onReview: noop, onSubmit: noop, onRefresh: noop, onActivate: noop, onRetire: noop });
  assert.equal(textOf(viewer).includes('내부 검토 승인·반려'), false);
  assert.ok(textOf(viewer).includes('읽기만 할 수 있는 역할입니다') || textOf(viewer).includes('할 수 있는 일이 없습니다'));
});

test('N-T37 ⑤ 제출자와 같은 commander는 활성 단추가 aria-disabled이고, 다른 commander는 활성할 수 있다', async () => {
  const approved = detail({
    status: 'APPROVED',
    active: false,
    activatedAt: null,
    events: [
      { eventId: 'e-1', event: 'REGISTERED', actorId: 'acc-1', reasonCode: null, note: null, createdAt: '2026-11-20T03:00:00.000Z' },
      { eventId: 'e-2', event: 'SUBMITTED', actorId: 'acc-1', reasonCode: null, note: null, createdAt: '2026-11-20T06:10:00.000Z' },
    ],
  });
  const same = await render('DetailPanel.tsx', 'DetailPanel', { role: 'commander', layout: 'desktop', accountId: 'acc-1', detail: approved, busy: false, problem: null, onBack: noop, onReview: noop, onSubmit: noop, onRefresh: noop, onActivate: noop, onRetire: noop });
  assert.ok(textOf(same).includes('제출한 사람과 같은 사람은 사용을 시작할 수 없습니다'));
  const activateSame = elements(same, 'button').find((b) => (b['aria-describedby'] ?? '').includes('nt-activate-why'));
  assert.equal(activateSame?.['aria-disabled'], 'true');

  const other = await render('DetailPanel.tsx', 'DetailPanel', { role: 'commander', layout: 'desktop', accountId: 'acc-2', detail: approved, busy: false, problem: null, onBack: noop, onReview: noop, onSubmit: noop, onRefresh: noop, onActivate: noop, onRetire: noop });
  const activateOther = elements(other, 'button').find((b) => b.class === 'btn btn-primary');
  assert.equal(activateOther?.['aria-disabled'], undefined);

  const active = await render('DetailPanel.tsx', 'DetailPanel', { role: 'commander', layout: 'desktop', accountId: 'acc-2', detail: detail(), busy: false, problem: null, onBack: noop, onReview: noop, onSubmit: noop, onRefresh: noop, onActivate: noop, onRetire: noop });
  assert.ok(textOf(active).includes('중지·폐기'));
  assert.ok(textOf(active).includes('상태 새로 고침'));
});

test('N-T37 ⑤ 등록·검토·폐기 대화상자는 필수 값이 빌 때 확인 단추를 막는다', async () => {
  const create = await render('CreateDialog.tsx', 'CreateDialog', { busy: false, problem: null, onCreate: noop, onClose: noop });
  assert.equal(elements(create, 'form').filter((f) => f.role === 'dialog').length, 1);
  assert.ok(textOf(create).includes('새 버전 등록'));
  const createButtons = elements(create, 'button');
  assert.equal(createButtons.find((b) => b.class === 'btn btn-primary')?.disabled, '');

  const review = await render('ReviewDialog.tsx', 'ReviewDialog', { title: 'BOOKING_CONFIRMED · ko · v1', busy: false, problem: null, onConfirm: noop, onClose: noop });
  assert.equal(elements(review, 'input').filter((i) => i.type === 'checkbox').length, 10);
  const reviewButtons = elements(review, 'button');
  assert.equal(reviewButtons.find((b) => b.class === 'btn btn-primary')?.disabled, '');
  assert.equal(reviewButtons.find((b) => b.class === 'btn btn-danger')?.disabled, '');

  const retire = await render('RetireDialog.tsx', 'RetireDialog', { title: 'BOOKING_CONFIRMED · ko · v2', busy: false, problem: null, onConfirm: noop, onClose: noop });
  assert.ok(textOf(retire).includes('긴급 중지'));
  assert.equal(elements(retire, 'button').find((b) => b.class === 'btn btn-danger')?.disabled, '');
});
