// 관제 조회(GET)를 질의 함수로 부르는 공용 자리(docs/frontend.md §3.1.1). 생성 호출 함수는 커서 여기서 늦게 가져온다(첫 화면 JS, §5.8).
import type * as InvestigationEndpoints from '@peaket/api-client/endpoints/investigations';
import type * as OpsEndpoints from '@peaket/api-client/endpoints/ops';
import { ensureConsoleApi } from './index';

const needConsoleApi = (): void => {
  if (!ensureConsoleApi()) throw Object.assign(new Error('관제 API 주소가 없다'), { status: 0, type: 'config' });
};

/** 조회 하나를 부르고 서버가 준 본문을 그대로 돌려준다. 실패는 api-client의 오류 그대로 던진다(캐시가 Retry-After를 읽는다) */
export async function readOps<T>(read: (ops: typeof OpsEndpoints) => Promise<{ data: T }>): Promise<T> {
  needConsoleApi();
  return (await read(await import('@peaket/api-client/endpoints/ops'))).data;
}

/** 부정 거래 조사의 조회. 생성 파일이 따로라 관제 조회와 다른 덩어리로 받는다 */
export async function readInvestigations<T>(read: (api: typeof InvestigationEndpoints) => Promise<{ data: T }>): Promise<T> {
  needConsoleApi();
  return (await read(await import('@peaket/api-client/endpoints/investigations'))).data;
}

/** 이어 받는 목록의 다음 커서. 없거나 방금 보낸 커서가 되돌아오면 끝이다(docs/api/guidelines.md §3) */
export function nextCursorOf(last: { nextCursor?: string | null }, _pages: unknown, sent: string | null): string | null {
  return last.nextCursor && last.nextCursor !== sent ? last.nextCursor : null;
}

/** 이어 받는 질의의 요청에 더할 커서. 첫 쪽에는 싣지 않는다 */
export const cursorParam = (cursor: string | null): { cursor?: string } => (cursor ? { cursor } : {});

/** 오류를 화면 글을 고르는 두 칸으로. 답을 받지 못했으면 status가 0이다 */
export function failureOf(e: unknown): { status: number; type?: string } {
  const { status, type } = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  return { status: typeof status === 'number' ? status : 0, ...(typeof type === 'string' ? { type } : {}) };
}
