// 파트너 콘솔의 서버 값 캐시 하나(docs/frontend.md §3.1.1). 셸(ShellFrame)이 QueryClientProvider로 내려 주고 화면은 useQuery로 읽는다.
import { createQueryClient } from '@peaket/api-client/query';
import type { QueryClient } from '@tanstack/react-query';

let browserClient: QueryClient | undefined;

/** 브라우저에서는 문서에 하나. 서버에서 그릴 때는 부를 때마다 새로 만들어 한 사람의 값이 다른 요청에 섞이지 않는다 */
export function partnerQueryClient(): QueryClient {
  if (typeof window === 'undefined') return createQueryClient();
  browserClient ??= createQueryClient();
  return browserClient;
}
