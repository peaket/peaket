// F-06-5 ⑭ 세부 7 SCR-045 문의 기록 화면 모델(2026-12-04 kind 확인 결함 K4, 계획 F-06-5 '남은 몫 2026-12-04').
// 정본: openapi CsCaseDetail.messages("문의 건만. 시간 순 기록")·InquiryMessage(messageId·authorKind·authorDisplay·kind·body·createdAt,
// kind는 MESSAGE 문의·추가 문의, PROGRESS 진행 경과, ANSWER 답변), d5 §7.6 '[우·문의] 문의 기록(시간 순)'·'문의 답변' 상태 행(문의가 이어진 건 =
// 문의와 문의로 접수한 분쟁 접수·미성년자 계약 취소). 담당자 이름은 계약의 authorDisplay를 그대로 쓴다(감독 결정 ③).
// 계획의 [가정]: messages 칸 없음 = 못 읽음(unavailable), 빈 배열 = 기록 없음(ready, 빈 목록). 시각은 이 화면의 KST 표기(kstText)와 같다.
// 구현 전 트리에는 inquiry-record.ts가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const { kstText } = await import('./live.ts');
const { inquiryRecordOf } = await import('./inquiry-record.ts');

const FAN = { messageId: 'msg-1', authorKind: 'FAN', authorDisplay: '팬', kind: 'MESSAGE', body: '환불은 [은행] (계좌번호 가림) 계좌로 받고 싶습니다.', createdAt: '2026-11-20T14:30:00.000Z' };
const PROGRESS = { messageId: 'msg-2', authorKind: 'AGENT', authorDisplay: '피켓 고객센터', kind: 'PROGRESS', body: '판매자에게 확인 중입니다.', createdAt: '2026-11-21T01:00:00.000Z' };
const ANSWER = { messageId: 'msg-3', authorKind: 'AGENT', authorDisplay: '피켓 고객센터', kind: 'ANSWER', body: '환급을 요청했습니다.', createdAt: '2026-11-23T03:15:00.000Z' };

test('F-06-5 ⑭ 세부 7 문의가 이어진 세 종류만 기록을 읽고, 다른 종류는 칸이 있어도 none이다', () => {
  for (const kind of ['REFUND_FAILED', 'VERIFICATION_APPEAL', 'STATEMENT_DISPUTE', 'CONTENT_REPORT', '']) {
    assert.deepEqual(inquiryRecordOf({ messages: [FAN] }, kind), { state: 'none' }, kind);
  }
  for (const kind of ['INQUIRY', 'DISPUTE', 'MINOR_CONTRACT_CANCEL']) assert.equal(inquiryRecordOf({ messages: [FAN] }, kind).state, 'ready', kind);
});

test('F-06-5 ⑭ 세부 7 messages 칸이 없거나 배열이 아니면 못 읽음(unavailable)이고, 빈 배열은 기록 없음(ready, 빈 목록)이다', () => {
  assert.deepEqual(inquiryRecordOf({ caseId: 'c-1', kind: 'INQUIRY' }, 'INQUIRY'), { state: 'unavailable' });
  assert.deepEqual(inquiryRecordOf({ messages: null }, 'INQUIRY'), { state: 'unavailable' });
  assert.deepEqual(inquiryRecordOf({ messages: 'x' }, 'DISPUTE'), { state: 'unavailable' });
  assert.deepEqual(inquiryRecordOf(null, 'INQUIRY'), { state: 'unavailable' });
  assert.deepEqual(inquiryRecordOf({ messages: [] }, 'INQUIRY'), { state: 'ready', messages: [] });
});

test('F-06-5 ⑭ 세부 7 기록 줄은 시간 순 그대로 id·작성자(authorDisplay)·종류 글·본문·KST 시각만 옮기고 모르는 칸은 버린다', () => {
  const r = inquiryRecordOf({ messages: [{ ...FAN, actedBy: 'admin-1', agentName: '김담당' }, PROGRESS, ANSWER], extra: 1 }, 'INQUIRY');
  assert.deepEqual(r, {
    state: 'ready',
    messages: [
      { id: 'msg-1', author: '팬', kindLabel: '문의', body: '환불은 [은행] (계좌번호 가림) 계좌로 받고 싶습니다.', at: kstText(FAN.createdAt) },
      { id: 'msg-2', author: '피켓 고객센터', kindLabel: '진행 경과', body: '판매자에게 확인 중입니다.', at: kstText(PROGRESS.createdAt) },
      { id: 'msg-3', author: '피켓 고객센터', kindLabel: '답변', body: '환급을 요청했습니다.', at: kstText(ANSWER.createdAt) },
    ],
  });
  // KST(UTC+9): 2026-11-20T14:30Z는 그날 23:30이다
  assert.match(r.messages[0].at, /23:30/);
  assert.doesNotMatch(JSON.stringify(r), /admin-1|김담당/);
});

test('F-06-5 ⑭ 세부 7 깨진 줄(객체 아님·messageId 없음·본문이 글자가 아님)은 버리고 나머지는 그대로 둔다', () => {
  const r = inquiryRecordOf({ messages: [null, 'x', 7, { ...PROGRESS, messageId: undefined }, { ...PROGRESS, messageId: '' }, { ...ANSWER, body: 7 }, FAN] }, 'MINOR_CONTRACT_CANCEL');
  assert.equal(r.state, 'ready');
  assert.deepEqual(r.messages.map((m) => m.id), ['msg-1']);
});
