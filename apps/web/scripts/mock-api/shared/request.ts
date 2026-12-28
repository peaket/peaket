// 요청에서 값을 읽는 도우미
import type { HttpResponseResolver, PathParams } from 'msw';
import { unauthorized } from './problem.ts';

const JSON_MAX_LENGTH = 65_536;

/** JSON 본문. 깨졌거나 너무 길면 undefined */
export async function readJson(request: Request): Promise<any> {
  const text = await request.text();
  if (text.length > JSON_MAX_LENGTH) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export type IsSignedIn = (request: Request) => boolean;

/** 로그인한 팬만 지나간다. 아니면 401 */
export function fanOnly(isSignedIn: IsSignedIn) {
  return <Params extends PathParams>(resolver: HttpResponseResolver<Params>): HttpResponseResolver<Params> =>
    (info) =>
      isSignedIn(info.request) ? resolver(info) : unauthorized();
}

/** 자료의 {MOCK}을 요청이 온 주소로 바꾼다(localhost로 불렀으면 그림 주소도 localhost다. 화면의 CSP img-src와 맞는다) */
export const withRequestOrigin = <T>(body: T, request: Request): T => JSON.parse(JSON.stringify(body).replaceAll('{MOCK}', new URL(request.url).origin));
