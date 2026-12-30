// 관제 콘솔 앱 시작(webpack 5 + React Router 8 데이터 라우터, docs/frontend.md §2.3·§5.7). main.tsx가 늦게 싣는다(Module Federation 공유 모듈 협상, ADR-0360).
// 전역 CSS(층 순서 선언이 맨 앞)는 main.tsx가 이 파일보다 먼저 진입 덩어리에서 가져온다(첫 HTML이 싣는다, d2 §1, FE-T36)
// 오류 수집을 첫 import로 싣는다. 다른 모듈이 평가되기 전 오류까지 잡는다(F-01-12-sentry)
import './shared/lib/telemetry/sentry';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router/dom';
import { rememberOpenedPath } from './shared/lib/login-document';
import { queryClient } from '@/shared/api/query-client';
import { router } from './app/router';

rememberOpenedPath();

// 오류 경계가 잡은 오류는 창의 error 사건이 되지 않아 오류 수집이 보지 못한다. reportError로 다시 올린다(콘솔에도 그대로 남는다, ADR-0663)
createRoot(document.getElementById('root')!, { onCaughtError: (error) => reportError(error) }).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
