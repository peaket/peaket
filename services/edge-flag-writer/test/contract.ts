// 쓰기 함수의 공개 인터페이스(계획 docs/review/plans/HOT-012-edge-adapters.md §2.1, ADR-0456 결정 2)를 시험 쪽에 글자로 적은 것.
// 구현 전에는 src/가 없으므로 시험이 실행 때 가져오고(loadHandler), 없으면 시험마다 '모듈 없음'으로 실패한다(ADR-0372).

export interface WriterDeps {
  clock?: { now(): number };
  /** 흉내 저장소 호스트의 이름 풀기와 소켓 설정(SDK requestHandler 옵션) */
  requestHandler?: object;
  log?: (line: string) => void;
  random?: () => number;
}
export type EdgeWriteResponse =
  | { schema: 1; result: 'WRITTEN' | 'NEWER_STORED' }
  | { schema: 1; result: 'REJECTED'; reason: 'request' | 'key' | 'value' | 'expiry' | 'version_jump' }
  | { schema: 1; result: 'UNAVAILABLE'; reason: 'conflict' | 'timeout' | 'denied' | 'not_found' | 'quota' | 'error' };
export type Handler = (event: unknown, context?: { getRemainingTimeInMillis?(): number }) => Promise<EdgeWriteResponse>;
export type CreateHandler = (env: Record<string, string | undefined>, deps?: WriterDeps) => Handler;

/** 변수로 넘겨 구현 전에도 시험 파일 자체는 읽히고 타입 검사도 된다 */
const HANDLER: string = '../src/handler.ts';

/** 함수 진입점 모듈의 createHandler. 파일이 없으면 까닭을 적어 던진다 */
export async function loadHandler(): Promise<CreateHandler> {
  const mod = (await import(/* @vite-ignore */ HANDLER).catch((e: unknown) => {
    const text = e instanceof Error ? e.message : String(e);
    // 구현 파일 자체가 없을 때만 바꿔 말한다(그 안에서 가져온 것이 없는 오류는 그대로 보인다)
    if (/^[^\n]*(Cannot find module|Failed to load url)[^\n]*src\/handler\.ts/.test(text)) throw new Error(`모듈 없음: services/edge-flag-writer/src/handler.ts(구현 전): ${text.split('\n')[0]}`, { cause: e });
    throw e;
  })) as { createHandler?: CreateHandler };
  if (typeof mod.createHandler !== 'function') throw new Error('src/handler.ts가 createHandler를 내놓지 않는다');
  return mod.createHandler;
}

export const ACCOUNT = '123456789012';
export const KVS_ARN = `arn:aws:cloudfront::${ACCOUNT}:key-value-store/8f3b1c1e-0000-4000-8000-00000000e012`;

/** 알아볼 수 있는 시험 자격 증명(진짜 열쇠 꼴이 아니다). 로그·오류에 새면 이 글로 찾는다 */
export const CREDENTIALS = { AWS_ACCESS_KEY_ID: 'hot012-mark-key-id', AWS_SECRET_ACCESS_KEY: 'hot012-mark-secret', AWS_SESSION_TOKEN: 'hot012-mark-session' } as const;
/** 로그와 오류 글에 있으면 안 되는 글: 자격 증명과 서명 머리 */
export const LEAKS = [...Object.values(CREDENTIALS), 'hot012-mark', 'Signature=', 'AWS4-'] as const;
