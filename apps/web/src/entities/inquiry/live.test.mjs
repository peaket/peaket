// SCR-056 고객센터 문의 3화면의 실제 API 화면 모델 시험(R-T27, FR-069, d5 §5.30, openapi Inquiry·InquiryCreate·InquiryPage).
// ① 목록·필터 ② 접수 본문·상세 이동 ③ 400·422·429·503 ④ 상세·기록·닫힘 ⑤ 401·5xx ⑥ 미리보기 유지(별도 wiring 시험)를 확인한다.
// `pnpm --filter @peaket/web test`가 타입 지우기로 .ts를 그대로 읽는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createdInquiryHref,
  inquiryApiStatusesOf,
  inquiryCreateBodyOf,
  inquiryDisplayStatusesOf,
  inquiryProblem,
  inquiryStatusOf,
  inquiryTypeOfCategory,
  toInquiryDetail,
  toInquiryMessageView,
  toInquiryPage,
  toInquiryView,
} from './live.ts';

const INQUIRY_ID = '0194b220-0000-7000-8000-000000000101';

const messageRaw = (over = {}) => ({
  messageId: '0194b220-0000-7000-8000-000000000201',
  authorKind: 'FAN',
  authorDisplay: '나',
  kind: 'MESSAGE',
  body: '10/25(일) 18:00 공연을 예매했는데 아이가 아파서 공연에 가기 어려울 것 같습니다.',
  createdAt: '2026-10-14T11:31:00.000Z',
  ...over,
});

const inquiryRaw = (over = {}) => ({
  inquiryId: INQUIRY_ID,
  number: 'Q-2610-0042',
  category: 'CANCEL_REFUND',
  orderRef: '2026101400123',
  orderSummary: 'LUMEN 콘서트 2026 서울 · 10/25(일) 18:00 · R석 2매',
  title: '아이가 아파서 공연 3일 전 취소 수수료를 면제받을 수 있을까요',
  status: 'ANSWERED',
  hasNewAnswer: true,
  createdAt: '2026-10-14T11:31:00.000Z',
  answeredAt: '2026-10-15T06:40:00.000Z',
  resultDueAt: '2026-10-19T11:31:00.000Z',
  messages: [messageRaw()],
  ...over,
});

test('R-T27 ① 목록은 최근 순·상태 배지·유형·날짜·새 답변·관련 주문으로 바꾸고, 상태 칩을 서버 필터로 옮긴다', () => {
  const older = inquiryRaw({
    inquiryId: '0194b220-0000-7000-8000-000000000102',
    number: 'Q-2610-0040',
    status: 'CLOSED',
    title: '카카오와 구글 계정을 합치고 싶어요',
    hasNewAnswer: false,
    createdAt: '2026-09-30T12:05:00.000Z',
    closedAt: '2026-10-15T03:00:00.000Z',
    orderRef: undefined,
    orderSummary: undefined,
  });
  const page = toInquiryPage({ items: [older, inquiryRaw()], total: 2, page: 1, limit: 20 });
  assert.equal(page.total, 2);
  assert.equal(page.items[0].id, INQUIRY_ID, '최근 접수한 문의가 먼저 온다');
  assert.equal(page.items[0].status, '답변 완료');
  assert.equal(page.items[0].type, '취소·환불(사정이 있어 공제 면제를 요청)');
  assert.equal(page.items[0].submittedDate, '10/14(수)');
  assert.equal(page.items[0].answeredDate, '10/15(목)');
  assert.equal(page.items[0].newAnswer, true);
  assert.equal(page.items[0].order?.bookingNo, '2026101400123');
  assert.equal(page.items[0].order?.href, '/my/orders');
  assert.equal(page.items[1].status, '닫힘');
  assert.equal(page.items[1].closedDate, '10/15(목)');
  assert.equal(page.items[1].order, undefined);

  assert.deepEqual(inquiryApiStatusesOf('all'), undefined);
  assert.deepEqual(inquiryApiStatusesOf('waiting'), ['RECEIVED', 'IN_PROGRESS']);
  assert.deepEqual(inquiryApiStatusesOf('answered'), ['ANSWERED']);
  assert.deepEqual(inquiryApiStatusesOf('closed'), ['CLOSED']);
  assert.deepEqual(inquiryDisplayStatusesOf('waiting'), ['접수됨', '처리 중']);

  // id가 빈 줄은 목록에서 버린다(계약의 필수 칸이 비어 온 경우)
  assert.deepEqual(toInquiryPage({ items: [{ title: 'id 없음' }], total: 1 }).items, []);
  // 모르는 상태·유형은 숨기지 않고 기본값으로 보인다
  assert.equal(inquiryStatusOf('UNKNOWN'), '접수됨');
  assert.equal(inquiryTypeOfCategory('UNKNOWN'), '기타');
});

test('R-T27 ② 접수 본문은 유형 12개를 category로 옮기고 제목·내용을 다듬으며, 성공하면 Location/접수 id로 상세로 간다', () => {
  assert.deepEqual(inquiryCreateBodyOf({ type: '양도', orderId: '', title: '  양도 문의드립니다  ', body: '  받은 티켓을 다시 양도할 수 있나요?  ' }), {
    category: 'TRANSFER',
    title: '양도 문의드립니다',
    body: '받은 티켓을 다시 양도할 수 있나요?',
  });
  assert.deepEqual(inquiryCreateBodyOf({ type: '취소·환불(사정이 있어 공제 면제를 요청)', orderId: ' 2026101400123 ', title: '제목입니다', body: '내용입니다 열 글자 넘게 씁니다' }), {
    category: 'CANCEL_REFUND',
    orderRef: '2026101400123',
    title: '제목입니다',
    body: '내용입니다 열 글자 넘게 씁니다',
  });
  assert.equal(inquiryCreateBodyOf({ type: '없는 유형', orderId: '', title: '제목입니다', body: '내용입니다' }), null);

  assert.equal(createdInquiryHref({ inquiryId: INQUIRY_ID }), `/help/inquiries/${INQUIRY_ID}`);
  assert.equal(createdInquiryHref({ location: `/v1/inquiries/${INQUIRY_ID}` }), `/help/inquiries/${INQUIRY_ID}`);
  assert.equal(createdInquiryHref({ location: `https://api.peaket.example/v1/inquiries/${INQUIRY_ID}` }), `/help/inquiries/${INQUIRY_ID}`);
  assert.equal(createdInquiryHref({ location: '/v1/inquiries/a%2Fb' }), '/help/inquiries/a%2Fb');
  assert.equal(createdInquiryHref({ location: '/v1/orders/ord-1' }), null);
  assert.equal(createdInquiryHref({}), null);
});

test('R-T27 ③ 400·422·429·503을 칸별 안내로 바꾼다(관련 주문 503 포함)', () => {
  assert.deepEqual(inquiryProblem({ status: 400, type: 'about:blank' }, 'create'), {
    kind: 'invalid',
    message: '제목은 5~50자, 내용은 10~2,000자까지 쓸 수 있습니다',
    retry: false,
    field: 'form',
  });
  const shape = (pointer) => ({ status: 400, type: 'validation-failed', extensions: { errors: [{ pointer, code: 'range' }] } });
  assert.deepEqual(['#/title', '#/body', '#/category'].map((p) => inquiryProblem(shape(p), 'create').field), ['title', 'body', 'form'], 'ADR-0723 서버가 가리킨 칸에 표시한다');
  assert.equal(inquiryProblem(shape('#/body'), 'message').field, 'form', '추가 문의 창에는 칸이 하나다');
  assert.equal(inquiryProblem({ status: 422, type: 'https://peaket.example/problems/inquiry-title-invalid' }, 'create').field, 'title');
  assert.equal(inquiryProblem({ status: 422, type: 'https://peaket.example/problems/inquiry-body-invalid' }, 'create').field, 'body');
  assert.equal(inquiryProblem({ status: 422, type: 'https://peaket.example/problems/order-ref-invalid' }, 'create').field, 'order');
  assert.equal(inquiryProblem({ status: 422, type: 'https://peaket.example/problems/other' }, 'create').field, 'form');

  const limit = inquiryProblem({ status: 429, retryAfter: '30' }, 'create');
  assert.equal(limit.kind, 'limit');
  assert.match(limit.message, /오늘은 더 접수할 수 없습니다/);

  const orderDown = inquiryProblem({ status: 503, type: 'https://peaket.example/problems/order-lookup-unavailable' }, 'create');
  assert.equal(orderDown.kind, 'unavailable');
  assert.equal(orderDown.retry, true);
  assert.equal(orderDown.field, 'order');
  assert.match(orderDown.message, /관련 주문을 확인하지 못했습니다/);
  assert.match(orderDown.message, /선택하지 않고/);
});

test('R-T27 ④ 상세는 기록을 시간 순으로 보이고, 닫힘·분쟁 기한·추가 문의 기록을 구분한다', () => {
  const raw = inquiryRaw({
    status: 'CLOSED',
    closedAt: '2026-10-29T03:00:00.000Z',
    progressDueAt: '2026-10-16T00:00:00.000Z',
    resultDueAt: '2026-10-27T00:00:00.000Z',
    category: 'SELLER_DISPUTE',
    messages: [
      messageRaw({ messageId: 'm3', authorKind: 'AGENT', kind: 'ANSWER', body: '확인 결과 안내드립니다.', createdAt: '2026-10-15T06:40:00.000Z' }),
      messageRaw({ messageId: 'm1', authorKind: 'FAN', kind: 'MESSAGE', createdAt: '2026-10-14T11:31:00.000Z' }),
      messageRaw({ messageId: 'm2', authorKind: 'AGENT', kind: 'PROGRESS', body: '판매자에게 사실 확인을 요청했습니다.', createdAt: '2026-10-15T02:02:00.000Z' }),
    ],
  });
  const q = toInquiryDetail(raw, 'fallback');
  assert.equal(q.id, INQUIRY_ID);
  assert.equal(q.status, '닫힘');
  assert.equal(q.type, '공연(판매자) 관련 분쟁');
  assert.equal(q.closedDate, '10/29(목)');
  assert.deepEqual(q.dispute, { progressDue: '10/16(금)', resultDue: '10/27(화)' });
  assert.deepEqual(
    q.messages.map((m) => [m.id, m.kind, m.at]),
    [
      ['m1', '내 문의', '10/14(수) 20:31'],
      ['m2', '진행 경과', '10/15(목) 11:02'],
      ['m3', '답변', '10/15(목) 15:40'],
    ],
  );
  // 추가 문의 기록도 같은 규칙이다(에이전트 일반 메시지는 진행 경과, 답변만 답변)
  assert.equal(toInquiryMessageView(messageRaw({ messageId: 'm4', authorKind: 'AGENT' })).kind, '진행 경과');
  assert.equal(toInquiryView(inquiryRaw({ category: 'UNKNOWN' })).type, '기타');
});

test('R-T27 ⑤ 401은 로그인, 5xx·연결 끊김은 다시 시도, 403·404·409는 되풀이하지 않는다', () => {
  assert.deepEqual(inquiryProblem({ status: 401 }, 'list'), { kind: 'auth', message: '로그인한 뒤 다시 시도해 주세요', retry: false });
  assert.deepEqual(inquiryProblem({ status: 403 }, 'detail'), { kind: 'forbidden', message: '이 문의를 볼 수 없습니다', retry: false });
  assert.deepEqual(inquiryProblem({ status: 404 }, 'detail'), { kind: 'not-found', message: '문의를 찾을 수 없습니다', retry: false });
  assert.deepEqual(inquiryProblem({ status: 409, type: 'inquiry-closed' }, 'message'), {
    kind: 'conflict',
    message: '닫힌 문의입니다. 더 궁금한 점은 새로 문의해 주세요',
    retry: false,
  });
  const server = inquiryProblem({ status: 500 }, 'create');
  assert.equal(server.kind, 'unavailable');
  assert.equal(server.retry, true);
  assert.match(server.message, /입력한 내용은 그대로 있습니다/);
  assert.equal(inquiryProblem({ status: 503, retryAfter: '10' }, 'list').retry, true);
  assert.equal(inquiryProblem(new TypeError('fetch failed'), 'list').kind, 'offline');
  assert.equal(inquiryProblem(new TypeError('fetch failed'), 'list').retry, true);
});
