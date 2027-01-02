// F-06-5 ⑫ SCR-066 계정 요약 [열람]의 켜짐·까닭(2026-12-04 kind 확인 결함 K2, 계획 F-06-5 '남은 몫 2026-12-04').
// 정본: d5 §7.14 SCR-066(가린 값 → [열람] → 사유 대화상자), d5 CMP-001 disabled-with-reason(막은 단추는 까닭을 함께 보인다),
// 계획 F-06-5 §1 '화면'(403·404·410 안내, 410 글은 화면 모델 problemText(410)), openapi createOpsFanUnmasking 410 retention-ended(탈퇴·보존 기간 끝으로 값을 지움).
// 계획의 [가정]: 계약에 보존 끝 칸이 없어 status === 'DELETED'로 판단하고, 가린 값이 하나도 없는 다른 계정은 까닭 '열 수 있는 가린 값이 없습니다'.
// 구현 전 트리에는 reveal.ts가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// reveal.ts가 확장자 없이 '@/features/fan-desk'를 가져와도 읽히게 화면 시험 공용 가져오기 갈고리를 건다
register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const fans = await import('../../../features/fan-desk/model/fans.ts');
const { revealStateOf } = await import('./reveal.ts');

const ACC = '0194f065-0000-7000-8000-00000000000a';
const detail = (over = {}) =>
  fans.detailOf({
    accountId: ACC,
    memberCode: 'PK7-42Q9',
    nickname: '가온',
    status: 'ACTIVE',
    nameMasked: '김**트',
    phoneMasked: '****5678',
    emailMasked: 'f***@example.test',
    identityVerifiedAt: null,
    loginProviders: [],
    mergeHistory: [],
    bookingRestriction: null,
    selfRequestCaseIds: [],
    ...over,
  });

test('F-06-5 ⑫ 세부 1 보존 끝(DELETED) 계정은 [열람]이 꺼지고 까닭이 410 안내 글과 같으며 보존 끝으로 표시한다', () => {
  const ended = revealStateOf(detail({ status: 'DELETED', nameMasked: null, phoneMasked: null, emailMasked: null }));
  assert.deepEqual(ended, { enabled: false, reason: '탈퇴·보존 기간이 끝나 값을 지웠습니다', retentionEnded: true });
  assert.equal(ended.reason, fans.problemText(410, 'retention-ended'), '서버 410과 같은 글');
  // 상태가 DELETED면 가린 값이 남아 와도(어긋난 응답) 열지 않는다
  assert.deepEqual(revealStateOf(detail({ status: 'DELETED' })), { enabled: false, reason: '탈퇴·보존 기간이 끝나 값을 지웠습니다', retentionEnded: true });
});

test('F-06-5 ⑫ 세부 2 가린 값이 하나라도 있는 살아 있는 계정은 [열람]이 켜지고 까닭이 없다', () => {
  assert.deepEqual(revealStateOf(detail()), { enabled: true, reason: null, retentionEnded: false });
  assert.deepEqual(revealStateOf(detail({ nameMasked: null, phoneMasked: null })), { enabled: true, reason: null, retentionEnded: false });
  assert.deepEqual(revealStateOf(detail({ status: 'WITHDRAWAL_PENDING', emailMasked: null })), { enabled: true, reason: null, retentionEnded: false });
});

test('F-06-5 ⑫ 세부 3 가린 값이 하나도 없는 살아 있는 계정은 [열람]이 꺼지고 까닭은 열 수 있는 값이 없다는 것이다(보존 끝 아님)', () => {
  for (const status of ['ACTIVE', 'WITHDRAWAL_PENDING', 'MERGED']) {
    assert.deepEqual(revealStateOf(detail({ status, nameMasked: null, phoneMasked: null, emailMasked: null })), { enabled: false, reason: '열 수 있는 가린 값이 없습니다', retentionEnded: false }, status);
  }
});

// 시험 리뷰 TR-03: 열람이 410(retention-ended)을 받은 뒤에는 요약 응답이 살아 보여도 [열람]을 막는다. 두 번째 인자 gone = 서버가 410을 돌려줬다
test('F-06-5 ⑫ 세부 5 열람이 410을 받은 뒤(gone = true)에는 가린 값이 있는 살아 있는 계정도 보존 끝 상태이고, gone = false면 첫 판단 그대로다', () => {
  const ended = { enabled: false, reason: '탈퇴·보존 기간이 끝나 값을 지웠습니다', retentionEnded: true };
  assert.deepEqual(revealStateOf(detail(), true), ended);
  assert.deepEqual(revealStateOf(detail({ status: 'WITHDRAWAL_PENDING' }), true), ended);
  assert.deepEqual(revealStateOf(detail({ nameMasked: null, phoneMasked: null, emailMasked: null }), true), ended);
  assert.deepEqual(revealStateOf(detail(), false), { enabled: true, reason: null, retentionEnded: false });
});
