// 가짜 API의 좌석맵 파일과 좌석 스냅샷(ADR-0216·0223·0224, docs/frontend.md §2.5·§4.4.2)
import { http, HttpResponse } from 'msw';
import { SEATMAP_VERSIONS, seatmapLayoutV, seatSnapshot } from '../fixtures/seatmap.mjs';
import type { Feature } from '../shared/feature.ts';
import { badRequest, plainProblem, problemsFrom, unauthorized } from '../shared/problem.ts';
import { smallLayout } from './small-layout.ts';

export type SeatOptions = {
  /** normal | expired(이름 있는 401) | cookie(이름 없는 401) | down(503) | newer(판 3) */
  seatSnapshot: string;
};
export const SEAT_DEFAULTS: SeatOptions = { seatSnapshot: 'normal' };

const problem = problemsFrom({
  'admission-token-invalid': [401, '입장 토큰이 유효하지 않습니다'],
  'seat-store-unavailable': [503, '잠시 후 다시 시도해 주세요', 1],
});
const FAILURES: Record<string, (() => Response) | undefined> = {
  expired: () => problem('admission-token-invalid'),
  cookie: unauthorized,
  down: () => problem('seat-store-unavailable'),
};

/** 판 1은 대기실 미리 받기를 보는 8석, 2·3은 실제 배치다 */
const layoutOf = (version: number) => (version === 1 ? smallLayout() : SEATMAP_VERSIONS.includes(version) ? seatmapLayoutV(version) : undefined);

/** 입장 토큰을 처음 쓰는 요청에 임시 공개키가 없으면 false */
type OpenPurchaseSession = (token: string, clientKey: string | null) => boolean;
type Deps = { options: SeatOptions; openPurchaseSession: OpenPurchaseSession; isKnownEvent: (eventId: string) => boolean };

export function createSeatsMock({ options, openPurchaseSession, isKnownEvent }: Deps): Feature {
  return {
    handlers: [
      // www 출처의 S3 정적 파일이라 바뀌지 않는다
      http.get<{ eventId: string; version: string }>('/v1/events/:eventId/seatmap-layouts/:version.json', ({ params }) => {
        const layout = isKnownEvent(params.eventId) ? layoutOf(Number(params.version)) : undefined;
        return layout ? HttpResponse.json(layout, { headers: { 'cache-control': 'public, max-age=31536000, immutable' } }) : plainProblem(404, 'Not Found');
      }),

      http.get('/v1/events/:eventId/seatmap-snapshot', ({ request }) => {
        const token = request.headers.get('x-admission-token');
        if (!token) return problem('admission-token-invalid');
        const failure = FAILURES[options.seatSnapshot]?.();
        if (failure) return failure;
        // 입장 토큰을 처음 쓰는 요청에 임시 공개키가 있어야 한다
        if (!openPurchaseSession(token, request.headers.get('x-client-ephemeral-key'))) return badRequest();
        return new HttpResponse(seatSnapshot(options.seatSnapshot === 'newer' ? 3 : 2), { headers: { 'content-type': 'application/octet-stream' } });
      }),
    ],
  };
}
