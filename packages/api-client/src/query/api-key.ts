// 질의 키(docs/frontend.md §3.1.1 '질의 키'). orval이 만든 get…QueryKey와 같은 모양([경로, 쿼리])을 작업 서술 표나 생성 파일을 싣지 않고 만든다.
// 생성 파일(endpoints/*)은 커서, 첫 화면이 싣는 모듈이 정적으로 가져오면 늦게 가져오던 것까지 첫 묶음에 들어간다. 그런 모듈은 이 함수를 쓴다.
// 경로는 계약의 경로 틀만 받는다(형만 가져와 실행 때는 아무것도 싣지 않는다).
import type { OPERATIONS } from '../gen/operations';

type GetOperation = Extract<(typeof OPERATIONS)[keyof typeof OPERATIONS], { method: 'GET' }>;
/** 계약에 있는 읽기(GET)의 경로 틀 */
export type ReadPath = GetOperation['path'];

type ParamName<P extends string> = P extends `${string}{${infer Name}}${infer Rest}` ? Name | ParamName<Rest> : never;
type KeyValue = string | number | boolean | undefined | readonly (string | number | boolean)[];

/** 같은 주소인데 사람이나 언어에 따라 답이 다를 때 키를 가르는 값. 이름·이메일 같은 개인정보는 넣지 않는다 */
export interface Audience {
  account?: string;
  locale?: string;
}

export interface ApiKeyOptions<P extends string> {
  params?: Record<ParamName<P>, string>;
  query?: Record<string, KeyValue>;
  audience?: Audience;
}

/** 경로 변수가 있는 경로는 params를 빠뜨릴 수 없다 */
type KeyArguments<P extends string> = [ParamName<P>] extends [never] ? [options?: ApiKeyOptions<P>] : [options: ApiKeyOptions<P> & { params: Record<ParamName<P>, string> }];

/** 읽기 하나의 질의 키. 앞에서부터 [경로, 쿼리, 대상] 차례라 경로만 넣은 키로 그 자원의 모든 쿼리를 무효화할 수 있다 */
export function apiKey<P extends ReadPath>(path: P, ...[options = {}]: KeyArguments<P>): readonly unknown[] {
  const params: Record<string, string> = options.params ?? {};
  const filled = path.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) => params[name]!);
  return [filled, ...(options.query ? [options.query] : []), ...(options.audience ? [{ audience: options.audience }] : [])];
}
