// 마감 실행기 → ops-svc 통계작성 가명정보 처리 기록(OPS-210). 서비스 사이 HTTP와 내부 토큰을 쓴다.
// local·ci는 이 호출을 끄고, 운영은 PEAKET_OPS_HTTP_URL·PEAKET_INTERNAL_TOKEN이 없으면 시작하지 않는다(main.ts).
import { createExternalHttpClient } from '@peaket/platform';
import type { Stage } from './schedule.js';

export interface CloseStatistics {
  record(i: { eventId: string; stage: Stage; runId: string; processedAt: Date; sourceLoadedAt: Date | null }): Promise<void>;
}

export const STATISTICS_PATH = '/internal/v1/ops/pseudonymization-log';
/** ops-svc 기록 호출의 시간 상한 [가정] */
const TIMEOUT_MS = 5_000;

/** 설정이 없으면 undefined(기록 끄기), 있으면 ops-svc 기록 호출을 만든다 */
export function statisticsFromEnv(env: NodeJS.ProcessEnv, fetchImpl?: typeof fetch): CloseStatistics | undefined {
  const baseUrl = env.PEAKET_OPS_HTTP_URL;
  const token = env.PEAKET_INTERNAL_TOKEN;
  if (!baseUrl || !token) return undefined;
  const client = createExternalHttpClient({
    provider: 'ops-svc',
    baseUrl: baseUrl.replace(/\/$/, ''),
    timeoutCapMs: TIMEOUT_MS,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
  return {
    async record(i) {
      const res = await client.request({
        method: 'POST',
        path: STATISTICS_PATH,
        headers: { 'content-type': 'application/json', 'x-peaket-internal-token': token },
        body: JSON.stringify({
          eventKey: `close-stat:${i.eventId}:${i.stage}:${i.runId}`,
          eventId: i.eventId,
          stage: i.stage,
          runId: i.runId,
          processedAt: i.processedAt.toISOString(),
          sourceLoadedAt: i.sourceLoadedAt?.toISOString() ?? null,
        }),
      });
      if (!res.ok) throw new Error(`ops-svc 가명정보 처리 기록 ${res.status}`);
    },
  };
}
