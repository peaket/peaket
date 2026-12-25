// SCR-056 고객센터 3화면의 실제 배선·미리보기 유지 시험(R-T27, d5 §5.30, ADR-0066).
// 실제 경로가 계약 경로를 부르고 목업·가짜 타이머를 쓰지 않는지, ?state= 보드가 남았는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const listLive = read('./InquiryListLive.tsx');
const listPreview = read('./InquiryList.tsx');
const listPage = read('./InquiriesPage.tsx');
const helpPage = read('../../help/ui/HelpPage.tsx');
const helpLive = read('../../help/ui/RecentInquiriesLive.tsx');
const formPage = read('../../inquiry-new/ui/InquiryNewPage.tsx');
const formPreview = read('../../inquiry-new/ui/InquiryForm.tsx');
const formLive = read('../../inquiry-new/ui/InquiryFormLive.tsx');
const detailPage = read('../../inquiry-detail/ui/InquiryDetailPage.tsx');
const detailLive = read('../../inquiry-detail/ui/InquiryDetailLive.tsx');
const messageForm = read('../../inquiry-detail/ui/InquiryMessageForm.tsx');
const browserApi = read('../../../entities/inquiry/browser.ts');
const liveModel = read('../../../entities/inquiry/live.ts');

test('R-T27 ① 목록은 GET /v1/inquiries를 상태·페이지로 읽고, 최근 순·더 보기·빈 목록을 보인다', () => {
  assert.match(browserApi, /support\.listInquiries/);
  assert.match(browserApi, /status: statuses/);
  assert.match(listLive, /useInfiniteQuery\(inquiryListQuery\(filter\)\)/);
  assert.match(browserApi, /listInquiryPage\(\{ page, limit: PAGE_LIMIT/);
  assert.match(browserApi, /inquiryApiStatusesOf\(filter\)/);
  assert.match(listLive, /더 보기/);
  assert.match(listLive, /문의한 내역이 없습니다/);
  assert.match(listLive, /이 상태의 문의가 없습니다/);
  assert.match(listLive, /InquiryRows/);
  assert.match(listLive, /loginHrefAfterRefresh/);
  assert.match(listLive, /다시 시도/);
  // 미리보기 목록은 같은 줄 모양을 화면 안 필터로 쓴다
  assert.match(listPreview, /inquiryDisplayStatusesOf\(filter\)/);
  assert.match(listPreview, /InquiryRows/);
  assert.match(listPreview, /InquiryFilter/);
});

test('R-T27 ② 접수는 계약 본문(category·orderRef·title·body)을 POST /v1/inquiries로 보내고, 성공하면 상세로 간다', () => {
  assert.match(browserApi, /support\.createInquiry\(body/);
  assert.match(browserApi, /idempotency-key/);
  assert.match(formLive, /inquiryCreateBodyOf/);
  assert.match(formLive, /createInquiryOnServer\(payload, key\)/);
  assert.match(formLive, /createdInquiryHref\(created\)/);
  assert.match(formLive, /router\.push\(`\$\{href\}\?submitted=1`\)/);
  assert.match(formLive, /useMyOrders\(\)/);
  assert.match(formLive, /orderOptions/);
  assert.match(formLive, /crypto\.randomUUID\(\)/);
  assert.match(liveModel, /category: InquiryCategoryCode/);
  assert.match(liveModel, /orderRef/);
  // 접수 실패·한도·관련 주문 안내를 화면 문구로 바꾼다
  assert.match(formLive, /inquiryProblem\(e, 'create'\)/);
  assert.match(formLive, /limited/);
  assert.match(formLive, /관련 주문을 불러오지 못했습니다/);
});

test('R-T27 ④ 상세는 GET /v1/inquiries/{id}로 읽고, 기록을 시간 순으로 보이며 추가 문의를 POST …/messages로 보낸다', () => {
  assert.match(browserApi, /support\.getInquiry\(id\)/);
  assert.match(browserApi, /support\.createInquiryMessage\(/);
  assert.match(detailLive, /useQuery\(inquiryQuery\(id\)\)/);
  assert.match(browserApi, /fetchInquiryDetail\(id\)/);
  assert.match(detailLive, /InquiryDetailView/);
  assert.match(detailLive, /InquiryMessageForm/);
  assert.match(detailLive, /SubmittedToast no=\{q\.no\}/);
  assert.match(messageForm, /addInquiryMessage\(inquiryId, body, key\)/);
  assert.match(messageForm, /inquiryProblem\(e, 'message'\)/);
  assert.match(messageForm, /onClosed\(\)/);
  assert.match(messageForm, /onGone\(\)/);
  assert.match(liveModel, /sort\(\(a, b\) => \(parseTime\(a\.createdAt\) \?\? 0\) - \(parseTime\(b\.createdAt\) \?\? 0\)\)/);
  assert.match(liveModel, /'닫힘'/);
  assert.match(browserApi, /newAnswer: false/);
});

test('R-T27 ⑤ 401·403·404·409·5xx·오프라인을 화면 갈래로 나눈다', () => {
  for (const status of ['401', '403', '404', '409', '400', '422', '429', '503']) {
    assert.match(liveModel, new RegExp(`status === ${status}`), `${status} 갈래가 없다`);
  }
  assert.match(liveModel, /status >= 500/);
  assert.match(liveModel, /status === 0/);
  assert.match(liveModel, /연결이 끊겼습니다/);
  assert.match(listLive, /failure\?\.kind === 'auth'/);
  assert.match(detailLive, /reason === 'not-found'/);
  assert.match(formLive, /p\.kind === 'auth'/);
  assert.match(formLive, /setLogin\(true\)/);
});

test('R-T27 ⑥ ?state= 미리보기 보드는 목업으로 남고, 실제 경로 부품에는 목업·가짜 타이머가 없다', () => {
  // 서버 페이지: ?state=가 있을 때만 미리보기, 없으면 실제 API 화면
  assert.match(helpPage, /resolvePreviewState\(sp, SCR056_HELP_STATES/);
  assert.match(helpPage, /INQUIRIES\.slice\(0, 2\)/);
  assert.match(helpPage, /<RecentInquiriesLive \/>/);
  assert.match(helpPage, /\{preview \? <PreviewSwitcher/);
  assert.match(listPage, /<InquiryList items=\{INQUIRIES\} \/>/);
  assert.match(listPage, /<InquiryListLiveLoader \/>/);
  assert.match(listPage, /\{preview \? <PreviewSwitcher/);
  assert.match(formPage, /<InquiryForm key=\{state\} state=\{state\} \/>/);
  assert.match(formPage, /<InquiryFormLiveLoader \/>/);
  assert.match(formPage, /\{preview \? <PreviewSwitcher/);
  assert.match(detailPage, /getInquiry\(id\)/);
  assert.match(detailPage, /<InquiryDetailLiveLoader id=\{id\} submitted=\{submitted\} \/>/);
  assert.match(detailPage, /<PreviewSwitcher/);
  assert.match(formPreview, /INQUIRY_ORDER_OPTIONS/);
  assert.match(formPreview, /DEMO_INQUIRY_ID/);
  assert.match(formPreview, /initialDraft\(state\)/);
  assert.doesNotMatch(formPreview, /setTimeout/);

  for (const [name, source] of [
    ['InquiryListLive', listLive],
    ['RecentInquiriesLive', helpLive],
    ['InquiryFormLive', formLive],
    ['InquiryDetailLive', detailLive],
    ['InquiryMessageForm', messageForm],
    ['entities/inquiry/browser', browserApi],
    ['entities/inquiry/live', liveModel],
  ]) {
    assert.doesNotMatch(source, /\bINQUIRIES\b|\bINQUIRY_ORDER_OPTIONS\b|\bDEMO_INQUIRY_ID\b|(?<!\.)\bgetInquiry\(|setTimeout/, `${name}에 목업·가짜 타이머가 남았다`);
  }
});
