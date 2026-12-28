// SCR-032 법정 조치 화면을 실제 서버 무대에서 누르는 시험들이 함께 쓰는 자리와 동작(d5 §7.5).
import { expect } from '@playwright/test';

export const complianceList = (page) => page.locator('section[aria-labelledby="comp-list-h"]');
export const complianceDetail = (page) => page.locator('section[aria-labelledby="comp-detail-h"]');

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 글이 정확히 그 말인 상태 배지. 같은 글의 단추(노출 차단)와도, 배지 하나만 묶어 글이 같아진 줄과도 가른다(TI-01) */
export const badge = (scope, text) => scope.locator('.badge', { hasText: new RegExp(`^${escapeRe(text)}$`) });

/** 상세의 이름·값 짝에서 그 이름의 값 */
export const factOf = (scope, term) => scope.locator('dt', { hasText: new RegExp(`^${escapeRe(term)}$`) }).locator('+ dd');

/** 되돌릴 수 없는 처리를 한 번 더 묻는 창 */
export const confirmDialog = (page, title) => page.getByRole('alertdialog', { name: title, exact: true });

/** 통보·자료 요청 목록을 끝난 건까지 보이게 한다. 처음에는 처리할 건만 나온다 */
export const showFinishedRequests = (page) => complianceList(page).getByRole('combobox', { name: '상태' }).selectOption({ label: '전체' });

/** 그 계정이 대상인 이상 건. 계정은 이름이나 끝자리로만 보이고 전체 ID는 그 글의 title에 있다 */
export const findingCard = (scope, ruleLabel, accountId) =>
  scope.getByRole('article', { name: `${ruleLabel} 이상 건`, exact: true }).filter({ has: scope.page().locator(`[title="${accountId}"]`) });

/** 추출 요청 칸에서 고를 자료 항목 */
export const extractionItems = (scope) => scope.getByRole('group', { name: '뽑을 자료 항목' });

const ITEM_LABELS = { BOOKINGS: '예매 내역', BUYER_INFO: '구매자 정보', ACCESS_LOGS: '통신 접속기록', POSTS: '관련 게시물', SUBSCRIBER_INFO: '통신이용자정보' };

/** '뽑힐 행 수'가 서버가 센 값을 항목 이름과 함께 그대로 보인다 */
export async function expectRowCounts(scope, rowCounts) {
  const shown = factOf(scope, '뽑힐 행 수');
  for (const [item, count] of Object.entries(rowCounts)) await expect(shown).toContainText(`${ITEM_LABELS[item]} ${count.toLocaleString('ko-KR')}행`);
}
