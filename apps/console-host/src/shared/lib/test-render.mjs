// 관제 콘솔의 화면을 진짜 api-client와 함께 그리고 누르는 시험의 입구(시험 전용). 그리는 실행부는 파트너 앱의 시험 도우미를 그대로 쓴다(팬 웹의 test-render.mjs와 같은 방식).
// 파트너 앱의 파일을 읽는 곳은 여기 하나다. 그 파일이 바뀌면 관제 시험도 다시 돌게 turbo.json의 시험 입력에 들어 있다.
import { register } from 'node:module';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { API, open } from '../../../../partner/src/shared/lib/render.test.harness.mjs';

export * from '../../../../partner/src/shared/lib/render.test.harness.mjs';

// 파트너 도우미의 갈고리는 '@/'를 파트너 앱으로 푼다. 관제 원본이 가져온 '@/'만 관제 안의 상대 경로로 먼저 바꾼다(나중에 건 갈고리가 먼저 돈다)
const CONSOLE = new URL('../../', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`
  const CONSOLE = ${JSON.stringify(CONSOLE)};
  const up = (parent) => './' + '../'.repeat(parent.slice(CONSOLE.length).split('/').length - 1);
  export const resolve = (spec, ctx, next) => next(spec.startsWith('@/') && ctx.parentURL?.startsWith(CONSOLE) ? up(ctx.parentURL) + spec.slice(2) : spec, ctx);
`)}`);

// 웹팩이 빌드 때 바꾸는 값들. 도우미의 서버 대역은 주소 하나(API)만 받는다
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = API;
globalThis.__CONSOLE_BUILD__ = 'mf';
globalThis.__CONSOLE_TURNSTILE_SITEKEY__ = '0x4AAAAAAA-test';
globalThis.__CONSOLE_ENV__ ??= 'local';
globalThis.__SCANNER_ORIGIN__ ??= 'https://scan.peaket.example';

/** 앱이 쓰는 캐시(문서에 하나)를 새 문서처럼 비워 준다 */
export async function freshQueryClient() {
  const { queryClient } = await import(`${CONSOLE}shared/api/query-client.ts`);
  queryClient.clear();
  return queryClient;
}

/** 관제 화면 하나를 연다. module은 apps/console-host/src 기준 경로, wide는 데스크톱이고 거짓이면 휴대폰이다 */
export async function openConsolePage(t, { server, module, name, url, wide = true }) {
  const [pathname, search = ''] = url.split('?');
  return open(t, {
    pathname,
    search: search && `?${search}`,
    server,
    wide,
    screen: async () => {
      const { [name]: Page } = await import(`${CONSOLE}${module}`);
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(MemoryRouter, { initialEntries: [url] }, createElement(Page)));
    },
  });
}
