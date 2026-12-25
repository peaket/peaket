// 관제 콘솔 호스트의 서버 값 캐시 하나(docs/frontend.md §3.1.1). 조회로 받은 값만 둔다. SSE로 받은 값은 Zustand가 갖는다(§3.10).
// 화면은 QueryClientProvider(bootstrap.tsx) 아래에서 useQuery로 읽고, 화면 밖(로그인 절차)만 이것을 바로 쓴다.
import { createQueryClient } from '@peaket/api-client/query';

export const queryClient = createQueryClient();
