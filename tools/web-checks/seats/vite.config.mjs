// 5만 석 좌석 화면 시험 페이지 빌드(S-T21·S-T31 ⑥, BAT-182). vite를 import하지 않고 설정 객체만 낸다
// (vite는 @peaket/seatmap의 개발 의존성이라 그 패키지 cwd에서 실행한다. 새 의존을 더하지 않는다).
import { fileURLToPath } from 'node:url';

export default {
  root: fileURLToPath(new URL('./page/', import.meta.url)),
  // 서버(seats/server.mjs)가 뿌리('/')에서 내므로 자산 주소도 절대 경로로 둔다. 미리 받기 목록은 같은 출처의
  // '/'로 시작하는 경로만 담으므로(F-08-1-preload 계획 §5.2), './assets/…'이면 목록이 비어 서버가 뜨지 않는다
  base: '/',
  build: {
    outDir: fileURLToPath(new URL('./dist/', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
  },
  worker: { format: 'es' },
};
