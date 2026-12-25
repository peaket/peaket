// 조사 화면 접속기록의 접속지(admin_data_access.source_ip). 유스케이스마다 주소를 넘기지 않고, 받는 층이 요청 맥락에 묶어 둔 값을 기록 어댑터가 읽는다.
// 요청이 끝나면 맥락과 함께 사라진다. 값은 접속기록에만 쓰고 응답·로그에는 싣지 않는다.
import { requestContext, type RequestContext } from '@peaket/platform';

const sources = new WeakMap<RequestContext, string>();

/** 받는 층(역할 가드·승인 업무 경로)이 입구 규칙으로 고른 손님 주소를 이 요청에 묶는다 */
export function rememberRequestSource(sourceIp: string): void {
  const ctx = requestContext();
  if (ctx) sources.set(ctx, sourceIp);
}

/** 이 요청의 접속지. 요청 밖이거나 묶지 않았으면 undefined */
export function requestSource(): string | undefined {
  const ctx = requestContext();
  return ctx ? sources.get(ctx) : undefined;
}
