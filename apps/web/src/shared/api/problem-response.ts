// 화면 서버(BFF)가 직접 내는 오류 응답. 서비스와 같은 RFC 9457 본문을 낸다(docs/api/guidelines.md §2, ADR-0723 결정 5).
// 서버 경로 파일만 가져온다(오류 목록 전체가 들어 있어 브라우저 묶음에 넣지 않는다).
import { PROBLEM_TYPE_BASE, PROBLEM_TYPES, type ProblemType } from '@peaket/api-client/problem-types';

const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** 이름 없는 오류(RFC 9457 §4.2.1)의 제목은 HTTP 상태 문구다 */
const STATUS_TITLES = { 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 502: 'Bad Gateway' } as const;
export type NamelessStatus = keyof typeof STATUS_TITLES;

/** 이름이나 상태 코드 하나로 오류 응답을 만든다. 상태 코드와 제목은 계약의 목록에서 온다 */
export function problemResponse(problem: ProblemType | NamelessStatus, cookies: readonly string[] = []): Response {
  const body =
    typeof problem === 'number'
      ? { type: 'about:blank', title: STATUS_TITLES[problem], status: problem }
      : { type: `${PROBLEM_TYPE_BASE}${problem}`, title: PROBLEM_TYPES[problem].title, status: PROBLEM_TYPES[problem].status };
  const headers = new Headers({ 'cache-control': 'no-store', 'content-type': PROBLEM_CONTENT_TYPE });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(JSON.stringify(body), { status: body.status, headers });
}
