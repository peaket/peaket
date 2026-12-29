// SCR-062 라이브 홈의 첫 목록·할 일·임시저장 목록 요청(CIFIX-WB ⑤, F-07-12).
// 다른 파트너 화면은 실행부를 늦게 가져오지만(shared/api, docs/frontend.md §4.1), 홈은 첫 화면이 곧 게시판이라
// 실행부를 첫 묶음에 함께 실어 하이드레이션 전에 요청을 시작한다. 파트너 콘솔 첫 JS 예산 250KB [가정] 안이다.
import type { AccountDraftHead } from '@/features/partner-draft/browser';
import { OPERATIONS, partnerApi } from '@/shared/api';
import type { PartnerHomePage, PartnerHomeQuery, PartnerHomeTodo } from '@/shared/api/partner-live';

/** GET /v1/partner/productions 첫 쪽(라이브 홈 목록). shared/api/partner-live와 같은 이름을 홈 전용 입구로 낸다 */
export function listPartnerProductions(query: PartnerHomeQuery, signal?: AbortSignal): Promise<PartnerHomePage> {
  // 여러 값은 쉼표로 이은 한 값으로 보낸다(openapi explode: false). 실행부에 배열로 주면 같은 이름을 되풀이해 서버가 400으로 거절한다
  const q = Object.fromEntries(Object.entries(query).map(([name, value]) => [name, Array.isArray(value) ? value.join(',') : value]));
  return partnerApi().request<PartnerHomePage>(OPERATIONS.listPartnerProductions, { query: q, signal });
}

/** GET /v1/partner/todo-summary(라이브 홈 할 일 요약) */
export function getPartnerTodoSummary(signal?: AbortSignal): Promise<PartnerHomeTodo> {
  return partnerApi().request<PartnerHomeTodo>(OPERATIONS.getPartnerTodoSummary, { signal });
}

/** GET /v1/partner/drafts(내 계정에 임시저장한 초안) */
export async function listMyDrafts(signal?: AbortSignal): Promise<AccountDraftHead[]> {
  return (await partnerApi().request<{ items: AccountDraftHead[] }>(OPERATIONS.listPartnerDrafts, { signal })).items;
}
