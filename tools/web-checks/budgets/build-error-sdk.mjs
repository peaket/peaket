// F0112L ⑦ 빌드: 공개 DSN을 넣은 스캐너 운영 빌드를 apps/scanner/dist-error-sdk/에 만든다(FIX-sentry-lazy-2026-12-14, docs/frontend.md §5.16 '늦게 싣기').
//   node budgets/build-error-sdk.mjs   (검사 패키지 폴더에서. 뿌리 작업 공간 설치와 앱이 기대는 패키지 빌드(seed-css/build.mjs)가 먼저다)
// 앱 넷이 같은 시작 조각을 쓰므로 가장 작은 스캐너 하나로 본다. DSN 없는 운영 빌드(dist)는 건드리지 않는다.
// DSN은 가짜다. 호스트가 존재하지 않는 이름(.invalid, RFC 2606)이라 터널을 거치지 않는 틀린 구현도 실제 Sentry에 닿지 않는다.
import { spawnSync } from 'node:child_process';
import { repoRoot } from '../lib/canon.mjs';
import { ERROR_SDK } from './pages.mjs';

const env = {
  ...process.env,
  PEAKET_POC: '',
  VITE_PEAKET_SENTRY_DSN: 'https://0123456789abcdef0123456789abcdef@sentry.invalid/1',
  VITE_PEAKET_ENV: 'ci',
};
// 산출 폴더 이름(dist-error-sdk)은 서버와 같은 값을 쓴다(pages.mjs ERROR_SDK)
const r = spawnSync(`pnpm --filter @peaket/scanner exec vite build --outDir ${ERROR_SDK.dist} --emptyOutDir`, { cwd: repoRoot, env, stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
