// 스캐너 세션 흐름을 실제 브라우저에 잇는다. 규칙은 flow.ts에 있다.
import { refreshLock } from '@/shared/lib/refresh-lock';
import { createScannerSessionApi, type ScannerSessionApi } from './flow';

export function browserScannerSessionApi(): ScannerSessionApi {
  return createScannerSessionApi({ fetch: (input, init) => fetch(input, init), lock: (fn) => refreshLock(fn) });
}
