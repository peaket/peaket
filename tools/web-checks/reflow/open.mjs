// 재배치(reflow.spec)·초점 가림(keyboard.spec)이 같은 방법으로 화면을 연다(docs/frontend.md §5.17 '빈 결과').
// - 항목의 탭 저장소 값(좌석 화면의 입장 저장값)은 페이지 스크립트보다 먼저 넣는다(BAT-170 시험 뒤 정한 것, budgets/lighthouse.spec.mjs와 같은 방법)
// - 좌석 화면은 운영 빌드 그대로, 가짜 API(apps/web/scripts/mock-api.mjs)와 시험의 응답 대역으로 좌석맵 파일·스냅샷을 받아 지도를 그린다.
//   운영 빌드는 좌석맵 파일(www 출처 정적 파일, 운영은 CDN·S3)을 내지 않고, 브라우저의 팬 API는 빌드에 넣은 운영 기본 출처라 mocks/fan-api.mjs의
//   mockFanApi가 503으로 답한다. 그대로 두면 화면이 '좌석맵을 불러오지 못했습니다'에 머물러 지도 상자를 그리지 않는다(BAT-171 F5, 첫 CI 실행 44345964869)
// - 좌석 화면은 좌석 경로에 남고 좌석맵 예외 상자가 보여야 잰 것으로 친다. 아니면 빈 결과다
// - 파트너 화면은 세션 쿠키를 싣고 partner-api 대역으로 연다(partner-api.mjs). 쿠키가 없으면 운영 빌드가 로그인으로 넘긴다
// BAT-171 시험 담당(l2-bat171-test)이 썼다(계획 §3 T7, 시험 이의 1).
import { expect } from '@playwright/test';
import { http, HttpResponse } from 'msw';
import { SEATMAP_VERSIONS, seatmapLayoutV } from '../../../apps/web/scripts/mock-api/fixtures/seatmap.mjs';
import { APPS, HOST, portOf } from '../seed-css/apps.mjs';
import { answerFromMockApi, FAN_API_ORIGIN } from '../mocks/fan-api.mjs';
import { routeToMsw } from '../mocks/msw-route.mjs';
import { hasPartnerApi, partnerRoutes, PARTNER_SHOWS, signInPartner, stubPartnerApi, unansweredReads } from './partner-api.mjs';

export const BASE = Object.fromEntries(APPS.map((a) => [a.name, `http://${HOST}:${portOf(a, 'prod')}`]));

/** 좌석 화면(좌석맵 예외 상자가 있어야 잰 것으로 친다) */
export const SEATS = /^\/booking\/[^/]+\/seats(\?|$)/;

/** 가짜 API의 실제 배치 판(seatmapLayoutV). 없는 판은 404 */
const seatmapLayout = http.get('*/v1/events/:eventId/seatmap-layouts/:file', ({ params }) => {
  const version = Number.parseInt(params.file, 10);
  if (!SEATMAP_VERSIONS.includes(version)) return HttpResponse.json({ type: 'about:blank', title: 'Not Found', status: 404 }, { status: 404, headers: { 'content-type': 'application/problem+json' } });
  return HttpResponse.json(seatmapLayoutV(version), { headers: { 'cache-control': 'public, max-age=31536000, immutable' } });
});

/** 좌석 스냅샷은 입장 토큰과 첫 사용 임시 공개키를 보는 가짜 API가 답한다 */
const seatmapSnapshot = http.get('*/v1/events/:eventId/seatmap-snapshot', answerFromMockApi);

/** 좌석 화면의 응답 대역. 팬 API 전체 대역(mockFanApi) 뒤에 부른다: 나중에 건 것이 먼저 받는다 */
export async function mockSeatScreen(page) {
  await routeToMsw(page, `${BASE.web}/v1/events/*/seatmap-layouts/*.json`, [seatmapLayout]);
  await routeToMsw(page, `${FAN_API_ORIGIN}/v1/events/*/seatmap-snapshot`, [seatmapSnapshot]);
}

/**
 * 화면을 열고 도착 경로를 돌려준다. 좌석 화면은 좌석 경로에 남고 좌석맵 예외 상자가 보이는지까지 본다(아니면 빈 결과로 실패)
 * @param {import('@playwright/test').Page} page
 * @param {{ app: string, path: string, sessionStorage?: Record<string, string> }} p
 */
export async function openReflowPage(page, p) {
  if (p.sessionStorage) {
    await page.addInitScript((entries) => {
      try {
        for (const [k, v] of Object.entries(entries)) if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, v);
      } catch {
        /* about:blank에는 저장소가 없다 */
      }
    }, p.sessionStorage);
  }
  if (SEATS.test(p.path)) await mockSeatScreen(page);
  const signedIn = p.app === 'partner' && p.path !== '/login';
  /** 시험이 대역을 따로 걸었는가 */
  const ownStub = hasPartnerApi(page);
  if (signedIn) {
    await signInPartner(page);
    if (!ownStub) await stubPartnerApi(page, partnerRoutes);
  }
  const res = await page.goto(`${BASE[p.app]}${p.path}`, { waitUntil: 'networkidle' });
  expect(res?.status(), `${p.app}${p.path}`).toBeLessThan(400);
  const u = new URL(page.url());
  const finalPath = `${u.pathname}${u.search}`;
  if (SEATS.test(p.path)) {
    // 좌석 화면은 좌석 경로에 남고 좌석맵 예외 상자가 보여야 한다. 아니면 빈 결과다(대기실로 옮겨 가거나 지도를 그리지 않음)
    expect(finalPath, `${p.path} 도착 경로가 좌석 경로가 아니다(빈 결과)`).toBe(p.path);
    await expect(page.locator('[data-reflow-exception]').first(), `${p.path} 좌석맵 예외 상자가 보이지 않는다(빈 결과)`).toBeVisible({ timeout: 15_000 });
    // 불러오는 중에도 지도 상자는 있다. 지도를 다 그린 뒤(준비 상태에만 [목록으로 보기]가 있다)에 잰다
    await expect(page.getByRole('button', { name: '목록으로 보기' }), `${p.path} 좌석맵을 다 그리지 못했다(빈 결과)`).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: '좌석맵을 불러오지 못했습니다' }), `${p.path} 좌석맵을 불러오지 못했다(빈 결과)`).toHaveCount(0);
  }
  // 관제는 셸 조각을 받은 뒤에야 그린다. 요청이 잠깐 끊긴 사이(networkidle)에 재면 빈 화면이다
  if (p.app === 'console') await expect(page.locator('a[href="#main"]').first(), `${p.path} 관제 셸을 그리지 못했다(빈 결과)`).toBeAttached({ timeout: 15_000 });
  if (signedIn) {
    // 로그인으로 넘어가거나(세션 없음) 없는 공연·오류 화면이면 빈 결과다. 대역을 시험이 따로 건 화면의 글은 그 시험이 본다
    expect(finalPath, `${p.path} 도착 경로가 다르다(빈 결과)`).toBe(p.path);
    await expect(page.getByRole('heading', { name: '공연을 찾을 수 없습니다' }), `${p.path} 없는 공연 화면이다(빈 결과)`).toHaveCount(0);
    if (!ownStub) {
      const shows = PARTNER_SHOWS[p.path];
      expect(shows, `${p.path} 떴는지 볼 글이 없다. partner-api.mjs의 PARTNER_SHOWS에 적는다`).toBeDefined();
      await expect(page.locator('main').getByText(shows).filter({ visible: true }).first(), `${p.path} 대역의 답으로 그려지지 않았다(빈 결과)`).toBeVisible({ timeout: 15_000 });
      expect(unansweredReads(page), `${p.path} 대역에 답이 없는 읽기가 있어 화면 일부가 실패로 그려졌다`).toEqual([]);
    }
  }
  return finalPath;
}
