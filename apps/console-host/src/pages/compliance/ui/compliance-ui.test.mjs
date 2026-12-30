// SCR-032 법정 조치 부품·배선 시험(F-03-7 T7·T8·T9·T10·T11·T14·T19, ASVS v5.0.0-8.1.2, C-T57 화면 몫).
// 부품은 props만으로 그리는 서버 그리기로 보고, 칸 가림·막힘·휴대폰·글자 이스케이프를 확인한다.
// 구현 전 트리에는 ui/connected 부품과 ConnectedPage가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';
import { textOf } from '../../dashboard/ui/live/live.test.html.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__SCANNER_ORIGIN__ = 'https://scanner.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

const noop = () => undefined;
const AT = '2026-11-23T11:00:00.000Z';
const AT_MS = Date.parse(AT);
const HOUR = 60 * 60_000;
const READ = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 연결 화면을 이루는 파일(화면·목록·등록 창과 model의 훅) */
const SCREEN = () => pageSource(new URL('../', import.meta.url));

function render(mod, name, props) {
  // 계정 이름(StaffName)이 캐시를 읽는다. 서버 그리기라 부르지는 않는다
  return renderToString(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(MemoryRouter, { initialEntries: ['/compliance?tab=requests'] }, createElement(mod[name], props))));
}
function buttons(html) {
  return [...html.matchAll(/<button(\s[^>]*)?>([\s\S]*?)<\/button>/g)].map((m) => {
    const attrs = Object.fromEntries([...(m[1] ?? '').matchAll(/([^\s"'>/=]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? '']));
    return { ...attrs, text: textOf(m[2]) };
  });
}
const btn = (html, re) => buttons(html).find((b) => re.test(b.text));
const off = (b) => b !== undefined && ('disabled' in b || b['aria-disabled'] === 'true');

const notice = (over = {}) => ({
  view: 'FULL',
  noticeId: '1a2b3c4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e',
  requester: 'AGENCY',
  agencyName: '한국콘텐츠진흥원',
  dueAt: new Date(AT_MS + 5 * HOUR).toISOString(),
  status: 'OPEN',
  receivedAt: AT,
  deadline: 'H24',
  reviewIds: ['9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'],
  summary: '암표 의심 게시물 통보 <img src=x onerror=alert(1)>',
  documents: [],
  takenDownAt: null,
  withdrawnAt: null,
  ...over,
});

const dataRequest = (over = {}) => ({
  view: 'FULL',
  requestId: '2b3c4d5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f',
  requester: 'POLICE',
  agencyName: '서울경찰청 사이버수사대',
  kind: 'CDR',
  dueAt: new Date(AT_MS + 48 * HOUR).toISOString(),
  status: 'PENDING_APPROVAL',
  receivedAt: AT,
  legalBasis: '형사소송법 제215조 제2항',
  purpose: '부정 예매 조사',
  subjects: [{ kind: 'ACCOUNT_ID', value: 'acc-1' }],
  dataItems: ['BOOKINGS', 'ACCESS_LOGS'],
  periodFrom: '2026-11-01T00:00:00.000Z',
  periodTo: '2026-11-20T00:00:00.000Z',
  refusalReason: null,
  documents: [],
  extraction: {
    dataItems: ['BOOKINGS'],
    periodFrom: '2026-11-01T00:00:00.000Z',
    periodTo: '2026-11-10T00:00:00.000Z',
    rowCounts: { BOOKINGS: 12 },
    reason: '결제 내역만 필요합니다',
    requestedAt: AT,
    requesterRole: 'operator',
    approvalExpiresAt: new Date(AT_MS + 24 * HOUR).toISOString(),
  },
  decisions: [],
  submission: null,
  retainUntil: '2033-11-23T11:00:00.000Z',
  ...over,
});

const incident = (over = {}) => ({
  view: 'FULL',
  incidentId: '3c4d5e6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a',
  kind: 'INTRUSION',
  status: 'OPEN',
  nextDueAt: new Date(AT_MS + 24 * HOUR).toISOString(),
  awareAt: AT,
  affectedCount: 1200,
  sensitiveOrUnique: false,
  externalAccess: true,
  summary: '서비스 거부 공격',
  outageStartedAt: null,
  outageEndedAt: null,
  decidedAt: null,
  duties: [{ duty: 'KISA_REPORT_24H', dueAt: new Date(AT_MS + 24 * HOUR).toISOString(), doneAt: null }],
  filings: [],
  ...over,
});

test('F-03-7 T7-4 통보 상세는 기관·기한·게시물·노출 차단 단추를 보이고, 요약의 HTML은 글자로만 남는다', async () => {
  const { NoticePanel } = await import('./connected/NoticePanel.tsx');
  const html = render({ NoticePanel }, 'NoticePanel', { role: 'operator', layout: 'desktop', notice: notice(), nowMs: AT_MS, busy: false, onTakedown: noop, onWithdraw: noop, onUpload: noop });
  const text = textOf(html);
  assert.ok(text.includes('한국콘텐츠진흥원'));
  assert.ok(text.includes('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'));
  assert.ok(text.includes('<img src=x onerror=alert(1)>'), '요약은 글자 그대로다');
  assert.equal(html.includes('<img src=x'), false);
  assert.ok(btn(html, /노출 차단/), '노출 차단 단추');
  assert.equal(off(btn(html, /노출 차단/)), false);
});

test('F-03-7 T11 ASVS-8.1.2-3 SUMMARY 통보는 ID·기관·종류·기한·상태만 그리고 게시물·문서 칸을 두지 않는다', async () => {
  const { NoticePanel } = await import('./connected/NoticePanel.tsx');
  const html = render({ NoticePanel }, 'NoticePanel', { role: 'cs_agent', layout: 'desktop', notice: notice({ view: 'SUMMARY', receivedAt: undefined, deadline: undefined, reviewIds: undefined, documents: undefined }), nowMs: AT_MS, busy: false, onTakedown: noop, onWithdraw: noop, onUpload: noop });
  const text = textOf(html);
  assert.ok(text.includes('요약'));
  assert.equal(text.includes('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'), false, '게시물 ID가 없다');
  assert.equal(btn(html, /노출 차단/), undefined, '쓸 수 없는 역할에는 집행 단추와 사유 칸을 그리지 않는다');
  assert.equal(text.includes('24시간'), false, '요약에는 기한 구분이 없어 24시간이라고 단정하지 않는다');
});

test('SCR-032 ① 처리를 마친 통보와 낸 자료 요청에는 지난 기한 경고를 띄우지 않고, 기한을 넘겨 처리했으면 그 사실을 적는다', async () => {
  const { NoticePanel } = await import('./connected/NoticePanel.tsx');
  const { DataRequestPanel } = await import('./connected/DataRequestPanel.tsx');
  const later = AT_MS + 90 * HOUR;
  const show = (over) => textOf(render({ NoticePanel }, 'NoticePanel', { role: 'operator', layout: 'desktop', notice: notice(over), nowMs: later, busy: false }));
  assert.match(show({}), /기한이 지났습니다 · 먼저 처리해 주세요/);
  const done = show({ status: 'TAKEN_DOWN', takenDownAt: AT });
  assert.doesNotMatch(done, /지났습니다|SEV2|넘겼습니다/);
  assert.match(done, /2026\.11\.23\(월\) 20:00:00 KST에 노출을 차단했습니다/);
  assert.match(show({ status: 'WITHDRAWN', takenDownAt: new Date(later).toISOString(), withdrawnAt: new Date(later).toISOString() }), /처리 기한을 넘겼습니다.*되살렸습니다/);
  const request = (status) => textOf(render({ DataRequestPanel }, 'DataRequestPanel', { role: 'operator', layout: 'desktop', request: dataRequest({ status, extraction: null }), nowMs: later, busy: false }));
  assert.match(request('RECEIVED'), /지났습니다/);
  assert.doesNotMatch(request('SUBMITTED'), /지났습니다/);
});

test('SCR-032 ② 자료 요청 상세는 점검표 결과와 추출 사유·기간, 승인 대기 만료 안내, 제출 파일의 SHA-256 전체를 보이고 영문 코드를 그리지 않는다', async () => {
  const { DataRequestPanel } = await import('./connected/DataRequestPanel.tsx');
  const show = (over) => textOf(render({ DataRequestPanel }, 'DataRequestPanel', { role: 'commander', layout: 'desktop', request: dataRequest(over), nowMs: AT_MS, busy: false }));
  const checklist = { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false };
  const pending = show({ checklist });
  assert.match(pending, /아님 ?영장이나 법원 허가서를 첨부했다/);
  assert.match(pending, /결제 내역만 필요합니다/);
  assert.match(pending, /2026\.11\.1\(일\) 09:00:00 KST ~ 2026\.11\.10\(화\)/);
  const expired = show({ status: 'RECEIVED', extraction: null, decisions: [{ decision: 'EXPIRED', deciderRole: 'system', reason: '승인 대기 만료', decidedAt: AT }] });
  assert.match(expired, /승인 대기가 끝나 접수 상태로 돌아갔습니다\. 범위를 확인하고 다시 요청해 주세요/);
  const file = { documentId: 'f-1', kind: 'SUBMISSION_FILE', mediaType: 'text/csv', sizeBytes: 10, sha256: 'c'.repeat(64), scanStatus: 'CLEAN', uploadedAt: AT };
  const extracted = show({ status: 'EXTRACTED', documents: [file] });
  assert.ok(extracted.includes('c'.repeat(64)));
  for (const text of [pending, expired, extracted]) assert.doesNotMatch(text, /BOOKINGS|ACCESS_LOGS|ACCOUNT_ID|SUBMISSION_FILE|EXPIRED|\d{4}-\d{2}-\d{2}T/);
});

test('SCR-032 ③ 검사 중이거나 위협이 나온 문서에는 내려받기를 두지 않는다', async () => {
  const { NoticePanel } = await import('./connected/NoticePanel.tsx');
  const show = (scanStatus) => render({ NoticePanel }, 'NoticePanel', { role: 'operator', layout: 'desktop', notice: notice({ documents: [{ ...LETTER, scanStatus }] }), nowMs: AT_MS, busy: false });
  assert.ok(buttons(show('CLEAN')).some((b) => b['aria-label'] === '공문 원본 내려받기'));
  for (const scan of ['PENDING', 'THREAT']) {
    assert.equal(buttons(show(scan)).some((b) => b['aria-label'] === '공문 원본 내려받기'), false, scan);
    assert.ok(textOf(show(scan)).includes('내려받을 수 없습니다'), scan);
  }
});

test('SCR-032 ④ 보안 사고는 판단 요약을 보이고, 해당 없음이면 의무를 요구하지 않으며, 장애 시작이 없으면 이어지는 중이라고 적지 않는다', async () => {
  const { IncidentPanel } = await import('./connected/IncidentPanel.tsx');
  const show = (over) => render({ IncidentPanel }, 'IncidentPanel', { role: 'commander', layout: 'desktop', incident: incident(over), nowMs: AT_MS, busy: false });
  const none = show({ decidedAt: AT, decision: 'NOT_APPLICABLE', decisionReason: '정기 점검이었다', decidedBy: 'b'.repeat(36) });
  assert.match(textOf(none), /해당 없음.*정기 점검이었다.*계정 …bbbbbb/);
  assert.equal(off(btn(none, /종결하기/)), false);
  assert.match(textOf(none), /기록된 장애가 없습니다/);
  assert.doesNotMatch(textOf(none), /이어지는 중/);
  const outage = textOf(show({ outageStartedAt: AT, outageEndedAt: new Date(AT_MS + 2.5 * HOUR).toISOString() }));
  assert.match(outage, /2시간 30분/);
  // 인지 시각을 기한으로 주는 이용자 통지는 '지체 없이'라 기한이 지났다고 적지 않는다
  const notified = textOf(show({ decidedAt: AT, decision: 'APPLICABLE', duties: [{ duty: 'USER_NOTICE', dueAt: new Date(AT_MS - HOUR).toISOString(), doneAt: null }] }));
  assert.match(notified, /지체 없이 통지해야 합니다/);
  assert.match(notified, /이 화면은 통지를 보내지 않습니다/);
});

test('F-03-7 T8-4 자료 요청 상세는 점검표·추출 행 수·제출 파일·승인 단추를 보이고, 요청자 본인은 승인 이유를 본다', async () => {
  const { DataRequestPanel } = await import('./connected/DataRequestPanel.tsx');
  const html = render({ DataRequestPanel }, 'DataRequestPanel', { role: 'commander', layout: 'desktop', request: dataRequest(), nowMs: AT_MS, busy: false, onExtract: noop, onApprove: noop, onReject: noop, onSubmit: noop });
  const text = textOf(html);
  assert.ok(text.includes('형사소송법 제215조 제2항'));
  assert.ok(text.includes('acc-1'), 'FULL은 대상자 값이 보인다');
  assert.ok(text.includes('12'), '항목별 행 수');
  assert.equal(off(btn(html, /^승인$/)), false);
  assert.equal(off(btn(html, /^범위를 고쳐 다시 요청$/)), false);
  assert.equal(off(btn(html, /^제공하지 않음$/)), false);
  const selfHtml = render({ DataRequestPanel }, 'DataRequestPanel', { role: 'commander', layout: 'desktop', request: dataRequest({ extraction: { ...dataRequest().extraction, requestedBySelf: true } }), nowMs: AT_MS, busy: false, onExtract: noop, onApprove: noop, onReject: noop, onSubmit: noop });
  const self = textOf(selfHtml);
  assert.ok(self.includes('요청한 분은 승인할 수 없습니다'));
  assert.ok(off(btn(selfHtml, /^승인$/)));
});

test('ADR-0620 승인 대기에서 제출 파일을 만드는 방법을 고르고, 구매자 정보가 든 요청은 증거 묶음을 고를 수 없다', async () => {
  const { DataRequestPanel } = await import('./connected/DataRequestPanel.tsx');
  const show = (over) => render({ DataRequestPanel }, 'DataRequestPanel', { role: 'commander', layout: 'desktop', request: dataRequest(over), nowMs: AT_MS, busy: false, onExtract: noop, onApprove: noop, onReject: noop, onSubmit: noop });
  const radios = (html) => html.match(/<input[^>]*name="fileSource"[^>]*>/g) ?? [];
  const [auto, bundle] = radios(show());
  assert.match(auto, /checked/);
  assert.doesNotMatch(bundle, /checked|disabled/);
  const buyer = show({ extraction: { ...dataRequest().extraction, dataItems: ['BOOKINGS', 'BUYER_INFO'] } });
  assert.match(radios(buyer)[1], /disabled/);
  assert.ok(textOf(buyer).includes('자동 추출로만 낼 수 있습니다'));
  assert.equal(radios(show({ status: 'EXTRACTED' })).length, 0);
});

test('ADR-0620 증거 묶음을 기다리는 요청은 번호를 안내하고, 요청자가 아닌 commander만 자동 추출로 바꾼다', async () => {
  const { DataRequestPanel } = await import('./connected/DataRequestPanel.tsx');
  const waiting = { status: 'APPROVED', extraction: { ...dataRequest().extraction, fileSource: 'EVIDENCE_BUNDLE' } };
  const show = (role, over = {}) => render({ DataRequestPanel }, 'DataRequestPanel', { role, layout: 'desktop', request: dataRequest({ ...waiting, ...over }), nowMs: AT_MS, busy: false, onExtract: noop, onApprove: noop, onReject: noop, onSubmit: noop });
  const html = show('commander');
  assert.ok(textOf(html).includes(dataRequest().requestId));
  assert.equal(off(btn(html, /^자동 추출로 바꾸기$/)), false);
  assert.ok(off(btn(show('operator'), /^자동 추출로 바꾸기$/)));
  assert.ok(off(btn(show('commander', { extraction: { ...waiting.extraction, requestedBySelf: true } }), /^자동 추출로 바꾸기$/)));
  assert.equal(textOf(show('commander', { extraction: dataRequest().extraction })).includes('자동 추출로 바꾸기'), false);
});

test('F-03-7 T11 ASVS-8.1.2-4 SUMMARY 자료 요청은 대상자·범위·제출 파일을 그리지 않는다', async () => {
  const { DataRequestPanel } = await import('./connected/DataRequestPanel.tsx');
  const html = render({ DataRequestPanel }, 'DataRequestPanel', { role: 'cs_agent', layout: 'desktop', request: dataRequest({ view: 'SUMMARY', subjects: undefined, extraction: undefined, documents: undefined, submission: undefined, retainUntil: undefined }), nowMs: AT_MS, busy: false, onExtract: noop, onApprove: noop, onReject: noop, onSubmit: noop });
  const text = textOf(html);
  assert.equal(text.includes('acc-1'), false);
  assert.equal(text.includes('형사소송법'), false);
  assert.ok(text.includes('요약'));
});

test('F-03-7 T9-4 보안 사고 상세는 판단 전 기록 단추를 막고 이유를 보이며, 의무별 기한을 보인다', async () => {
  const { IncidentPanel } = await import('./connected/IncidentPanel.tsx');
  const op = render({ IncidentPanel }, 'IncidentPanel', { role: 'operator', layout: 'desktop', incident: incident(), nowMs: AT_MS, demo: false, busy: false, onDetermine: noop, onFile: noop, onClose: noop });
  const text = textOf(op);
  assert.ok(text.includes('24'), '의무 기한');
  assert.equal(btn(op, /신고·통지 기록/), undefined, '판단 전에는 기록 칸을 열지 않고 까닭을 보인다');
  assert.ok(text.includes('총괄 책임자가 해당 판단을 기록한 뒤'));
  const cmd = render({ IncidentPanel }, 'IncidentPanel', { role: 'commander', layout: 'desktop', incident: incident(), nowMs: AT_MS, demo: false, busy: false, onDetermine: noop, onFile: noop, onClose: noop });
  assert.equal(off(btn(cmd, /판단을 기록/)), false);
});

test('F-03-7 T10-2 접속기록 점검 부품은 운영에서 본인 종결을 막고, 데모에서만 자기 점검(시연)을 연다', async () => {
  const { AccessReviewPanel } = await import('./connected/AccessReviewPanel.tsx');
  const me = 'a'.repeat(36);
  const finding = { findingId: 'f'.repeat(36), reviewId: 'r-1', rule: 'REPEAT_DOWNLOAD', subjectAccountId: me, detectedAt: AT, reason: null, action: null, selfReviewDemo: false, closedAt: null };
  const props = { role: 'commander', layout: 'desktop', review: { reviewId: 'r-1', period: '2026-11', completedAt: null }, findings: [finding], myAccountId: me, busy: false, onComplete: noop, onResolve: noop };
  const prod = render({ AccessReviewPanel }, 'AccessReviewPanel', { ...props, demo: false });
  const prodText = textOf(prod);
  assert.ok(prodText.includes('본인 접속기록은 다른 총괄 책임자가 점검하고 종결합니다'));
  assert.equal(btn(prod, /자기 점검\(시연\)/), undefined, '운영에는 자기 점검 단추가 없다');
  const demo = render({ AccessReviewPanel }, 'AccessReviewPanel', { ...props, demo: true });
  const demoText = textOf(demo);
  assert.ok(demoText.includes('데모 환경'));
  assert.ok(btn(demo, /자기 점검\(시연\)/), '데모에는 자기 점검 단추');
  assert.equal(off(btn(demo, /자기 점검\(시연\)/)), false);
});

test('F-03-7 T2-7 접속기록 점검 부품은 서버 AccessFindingView(rule·subjectAccountId·closedAt·action)와 completedAt을 그대로 그린다', async () => {
  const { AccessReviewPanel } = await import('./connected/AccessReviewPanel.tsx');
  const other = 'b'.repeat(36);
  const closed = { findingId: 'f'.repeat(36), reviewId: 'r-1', rule: 'REPEAT_DOWNLOAD', subjectAccountId: other, detectedAt: AT, reason: '소명 확인', action: 'REPORTED', selfReviewDemo: false, closedAt: AT };
  const html = render({ AccessReviewPanel }, 'AccessReviewPanel', {
    role: 'commander',
    layout: 'desktop',
    demo: false,
    review: { reviewId: 'r-1', period: '2026-11', completedAt: AT },
    findings: [closed],
    myAccountId: 'a'.repeat(36),
    busy: false,
    onComplete: noop,
    onResolve: noop,
  });
  const text = textOf(html);
  assert.ok(text.includes('반복 다운로드'), 'rule 상수를 화면 글로 옮긴다');
  assert.ok(text.includes('계정 …bbbbbb'), '이름을 모르는 계정은 끝자리로 보인다');
  assert.equal(text.includes(other), false, '계정 ID 전체를 그리지 않는다');
  assert.ok(text.includes('소명 확인'), '종결한 건에 적은 사유를 보인다');
  assert.ok(text.includes('종결'), 'closedAt이 있으면 종결이다');
  assert.ok(text.includes('보고'), 'action REPORTED를 화면 글로 옮긴다');
  assert.ok(text.includes('완료'), 'completedAt이 있으면 점검이 완료다');
  assert.equal(btn(html, /이상 건 종결/), undefined, '이미 종결한 건은 다시 종결하지 않는다');
});

test('F-03-7 T11 ASVS-8.1.2-5 휴대폰은 조회만 하고 등록·집행 단추를 그리지 않는다', async () => {
  const { NoticePanel } = await import('./connected/NoticePanel.tsx');
  const html = render({ NoticePanel }, 'NoticePanel', { role: 'operator', layout: 'phone', notice: notice(), nowMs: AT_MS, busy: false, onTakedown: noop, onWithdraw: noop, onUpload: noop });
  const text = textOf(html);
  assert.ok(text.includes('이 작업은 태블릿이나 데스크톱에서 합니다'));
  assert.equal(btn(html, /노출 차단/), undefined);
});

test('F-03-7 T19-3 실제 경로는 연결 화면을, 미리보기 ?state=는 보드를 그린다', () => {
  const page = READ('../ui/Page.tsx');
  assert.ok(page.includes("from './ConnectedPage'"));
  assert.match(page, /__PREVIEW__ && .*state.*\? <BoardPage \/> : <ConnectedPage \/>/s);
});

test('F-03-7 T19-4 법정 조치 연결 화면은 계약의 목록·상세·쓰기 함수와 재인증을 실제로 가져온다', () => {
  const page = SCREEN() + READ('../model/compliance-queries.ts') + READ('../model/incident-actions.ts') + READ('../model/access-review-actions.ts');
  for (const name of ['useInfiniteQuery({ ...noticesQuery(', 'useQuery({ ...noticeQuery(', 'useInfiniteQuery({ ...dataRequestsQuery(', 'useInfiniteQuery({ ...incidentsQuery(', 'useInfiniteQuery({ ...accessReviewsQuery', 'listOpsComplianceNotices', 'getOpsComplianceNotice', 'listOpsComplianceDataRequests', 'createOpsComplianceDataRequestExtractionRequest', 'createOpsComplianceDataRequestApproval', 'listOpsComplianceIncidents', 'createOpsComplianceIncidentDetermination', 'listOpsComplianceAccessReviews', 'createOpsComplianceAccessFindingResolution', 'useOpsSession()']) {
    assert.ok(page.includes(name), `${name}을 가져오지 않는다`);
  }
});

// LCH-160 잔여 2026-12-03(ADR-0400 결정 5~7): 통보 상세 문서 목록의 조치 결과서와 [결과서 다시 만들기].
// 정본: openapi ComplianceNotice.documents(FULL만, OFFICIAL_LETTER·TAKEDOWN_REPORT), 내려받기 GET /v1/ops/compliance/documents/{documentId}, createOpsComplianceNoticeActionReport.
// 글은 계획 F-07-11 '잔여 — 콘솔 조치 결과서'의 [가정]이다.
const LETTER = { documentId: '5d6e7f80-1a2b-4c3d-8e4f-5a6b7c8d9e01', kind: 'OFFICIAL_LETTER', mediaType: 'application/pdf', sizeBytes: 1024, sha256: 'a'.repeat(64), scanStatus: 'CLEAN', uploadedAt: AT };
const REPORT = { documentId: '5d6e7f80-1a2b-4c3d-8e4f-5a6b7c8d9e02', kind: 'TAKEDOWN_REPORT', mediaType: 'text/csv', sizeBytes: 512, sha256: 'b'.repeat(64), scanStatus: 'CLEAN', uploadedAt: AT };

test('C-T16 ⑪ 차단한 통보 상세는 공문 원본·조치 결과서를 종류 이름과 이름 붙은 내려받기 단추로 보이고 [결과서 다시 만들기]를 켠다', async () => {
  const { NoticePanel } = await import('./connected/NoticePanel.tsx');
  const html = render({ NoticePanel }, 'NoticePanel', { role: 'operator', layout: 'desktop', notice: notice({ status: 'TAKEN_DOWN', takenDownAt: AT, documents: [LETTER, REPORT] }), nowMs: AT_MS, busy: false, onTakedown: noop, onWithdraw: noop, onUpload: noop, onRegenerateReport: noop });
  const text = textOf(html);
  assert.ok(text.includes('공문 원본·조치 결과서'), '문서 절 제목');
  for (const label of ['조치 결과서 내려받기', '공문 원본 내려받기']) assert.ok(buttons(html).some((b) => b['aria-label'] === label), label);
  assert.equal(text.includes('TAKEDOWN_REPORT'), false, '영문 상수를 그리지 않는다');
  const regen = btn(html, /결과서 다시 만들기/);
  assert.ok(regen, '[결과서 다시 만들기]');
  assert.equal(off(regen), false);
  assert.ok(text.includes('차단 뒤 같은 내용으로 자동 숨긴 글이 생기면 결과서를 다시 만들어 싣습니다.'));
});

test('C-T16 ⑪ 차단 전 통보는 [결과서 다시 만들기]를 막고 이유를 보이며, 건 요약(SUMMARY)에는 문서·단추를 그리지 않는다', async () => {
  const { NoticePanel } = await import('./connected/NoticePanel.tsx');
  const open = render({ NoticePanel }, 'NoticePanel', { role: 'commander', layout: 'desktop', notice: notice({ status: 'OPEN', documents: [LETTER] }), nowMs: AT_MS, busy: false, onTakedown: noop, onWithdraw: noop, onUpload: noop, onRegenerateReport: noop });
  assert.ok(off(btn(open, /결과서 다시 만들기/)));
  assert.ok(textOf(open).includes('노출을 차단한 뒤에 결과서를 만들 수 있습니다'));
  const summary = render({ NoticePanel }, 'NoticePanel', { role: 'cs_agent', layout: 'desktop', notice: notice({ view: 'SUMMARY', status: 'TAKEN_DOWN', receivedAt: undefined, reviewIds: undefined, documents: undefined }), nowMs: AT_MS, busy: false, onTakedown: noop, onWithdraw: noop, onUpload: noop, onRegenerateReport: noop });
  assert.equal(btn(summary, /결과서 다시 만들기/), undefined);
  assert.equal(textOf(summary).includes('조치 결과서'), false);
});

// F-06-5 OPS-275 잔여 2026-12-03(ADR-0405 결정 3): 이상 건 근거 펼치기. 근거 값은 ops-svc 실제 경로 시험(OPS-275 ⑯)이 받은 모양이다.
const EVIDENCE_RAW = {
  findingId: 'f'.repeat(36),
  rule: 'OUTSIDE_IP',
  accessCount: 2,
  targetCountTotal: 2,
  firstOccurredAt: '2026-12-02T17:00:00.000Z',
  lastOccurredAt: '2026-12-02T18:00:00.000Z',
  accessIds: ['0194f275-0000-7000-8000-00000000a001', '0194f275-0000-7000-8000-00000000a002'],
  kstHours: [],
  sourceNetworks: ['198.51.100.0/24', '198.51.100.23'],
  updatedAt: '2026-12-03T03:00:00.000Z',
};
const reviewProps = (over = {}) => ({
  role: 'commander',
  layout: 'desktop',
  demo: false,
  review: { reviewId: 'r-1', period: '2026-12', completedAt: null },
  findings: [{ findingId: 'f'.repeat(36), reviewId: 'r-1', rule: 'OUTSIDE_IP', subjectAccountId: 'b'.repeat(36), detectedAt: AT, reason: null, action: null, selfReviewDemo: false, closedAt: null }],
  myAccountId: 'a'.repeat(36),
  busy: false,
  onComplete: noop,
  onResolve: noop,
  evidence: {},
  onEvidence: noop,
  ...over,
});

test('OPS-275 ㉓ 펼친 근거는 건수·KST 시각·가린 대역·접속기록 ID 수를 글자로 보이고, 원문 IP는 없으며 단추가 펼친 영역을 가리킨다', async () => {
  const { AccessReviewPanel } = await import('./connected/AccessReviewPanel.tsx');
  const { findingEvidenceOf } = await import('../model/access-evidence.ts');
  const view = findingEvidenceOf(EVIDENCE_RAW);
  const html = render({ AccessReviewPanel }, 'AccessReviewPanel', reviewProps({ evidence: { ['f'.repeat(36)]: { kind: 'ready', view } } }));
  const text = textOf(html);
  for (const s of ['허용 IP 밖 접속 대역', '198.51.100.0/24', '걸린 접속기록', '2건', '2026-12-03 02:00 KST', '접속기록 ID', '2개', '접속지는 가린 대역(IPv4 /24, IPv6 /48)으로만 보입니다.']) assert.ok(text.includes(s), s);
  assert.equal(text.includes('198.51.100.23'), false, '원문 IP를 그리지 않는다');
  const fold = btn(html, /근거 접기/);
  assert.ok(fold, '펼친 뒤에는 [근거 접기]');
  assert.equal(fold['aria-expanded'], 'true');
  assert.ok(fold['aria-controls'], 'aria-controls');
  assert.match(html, new RegExp(`id="${fold['aria-controls']}"`), '가리킨 영역이 있다');
  assert.equal(off(fold), false);
});

test('OPS-275 ㉓ 근거를 펼치기 전·읽는 중·오류를 보이고, commander가 아니면 [근거 보기]를 이유와 함께 막는다', async () => {
  const { AccessReviewPanel } = await import('./connected/AccessReviewPanel.tsx');
  const id = 'f'.repeat(36);
  const closed = render({ AccessReviewPanel }, 'AccessReviewPanel', reviewProps());
  const show = btn(closed, /근거 보기/);
  assert.ok(show);
  assert.equal(show['aria-expanded'], 'false');
  assert.equal(off(show), false);
  const loading = render({ AccessReviewPanel }, 'AccessReviewPanel', reviewProps({ evidence: { [id]: { kind: 'loading' } } }));
  assert.match(loading, /role="status"[^>]*>근거를 불러오는 중…/);
  const failed = render({ AccessReviewPanel }, 'AccessReviewPanel', reviewProps({ evidence: { [id]: { kind: 'error', text: '이 이상 건에는 자동 탐지 근거가 없습니다(수동 검토 건 등)' } } }));
  assert.match(failed, /role="alert"[^>]*>이 이상 건에는 자동 탐지 근거가 없습니다\(수동 검토 건 등\)/);
  const op = render({ AccessReviewPanel }, 'AccessReviewPanel', reviewProps({ role: 'operator' }));
  const blocked = btn(op, /근거 보기/);
  assert.ok(off(blocked), '운영자는 막힌다');
  assert.equal(blocked.title, '이상 건 근거는 총괄 책임자만 봅니다');
});

test('OPS-275 ㉓ 연결 화면은 근거를 생성 함수로 읽고 모델로 옮기며, 오류는 근거 전용 글로 보인다', () => {
  const page = SCREEN();
  assert.match(READ('../model/compliance-queries.ts'), /getOpsComplianceAccessFindingEvidence\(findingId, \{ signal \}\)/);
  assert.match(page, /openFindings\.map\(\(findingId\) => \(\{ \.\.\.findingEvidenceQuery\(findingId\)/);
  assert.match(page, /findingEvidenceOf\(read\.data\)/);
  assert.match(page, /evidenceProblemMessage\(/);
  assert.match(page, /onEvidence=\{/);
  assert.doesNotMatch(page, /\bfetch\s*\(/);
});

test('C-T22 ③ 같은 내용이라 저절로 숨긴 글의 수를 보이고, 읽지 못했으면 0이라고 적지 않는다', async () => {
  const { NoticePanel } = await import('./connected/NoticePanel.tsx');
  const show = (sameContentHidden) => textOf(render({ NoticePanel }, 'NoticePanel', { role: 'operator', layout: 'desktop', notice: notice({ status: 'TAKEN_DOWN', sameContentHidden }), nowMs: AT_MS, busy: false }));
  assert.ok(show(3).includes('같은 내용이라 저절로 숨긴 글 3개'));
  assert.ok(show(0).includes('저절로 숨긴 글 0개'));
  assert.ok(!show(null).includes('저절로 숨긴 글'));
});
