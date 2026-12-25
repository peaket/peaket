// 팬 웹의 부품과 실행부를 진짜 api-client와 함께 돌리는 시험의 입구(시험 전용). 그리는 실행부는 파트너 앱의 시험 도우미를 그대로 쓴다.
// 파트너 앱의 파일을 읽는 곳은 여기 하나다. 그 파일이 바뀌면 팬 웹 시험도 다시 돌게 turbo.json의 시험 입력에 넣는다.
import { register } from 'node:module';

import { serverOf } from '../../../../partner/src/shared/lib/render.test.harness.mjs';

export * from '../../../../partner/src/shared/lib/render.test.harness.mjs';

// Node의 navigator에는 onLine이 없다. 브라우저처럼 연결된 것으로 시작한다
if (globalThis.navigator.onLine === undefined) Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true, writable: true });

export const FAN_API = 'https://api.peaket.example';
/** 팬 API 서버 대역. 부르는 시험은 화면을 가져오기 전에 process.env.NEXT_PUBLIC_API_ORIGIN을 FAN_API로 둔다 */
export const fanServer = (routes) => serverOf(routes, FAN_API);

// 파트너 도우미의 갈고리는 '@/'를 파트너 앱으로 푼다. 웹 원본이 가져온 '@/'만 웹 안의 상대 경로로 먼저 바꾼다(나중에 건 갈고리가 먼저 돈다)
const WEB = new URL('../../', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`
  const WEB = ${JSON.stringify(WEB)};
  const up = (parent) => './' + '../'.repeat(parent.slice(WEB.length).split('/').length - 1);
  export const resolve = (spec, ctx, next) => next(spec.startsWith('@/') && ctx.parentURL?.startsWith(WEB) ? up(ctx.parentURL) + spec.slice(2) : spec, ctx);
`)}`);
