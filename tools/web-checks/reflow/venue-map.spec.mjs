// 공연 상세 장소 지도는 가까이 내려갔을 때만 싣는다(ADR-0461, ADR-0501, docs/frontend.md §5.8 총 차단 시간).
// 지도는 바깥 스크립트 수백 kB를 돌린다. 첫 화면에 함께 실리면 총 차단 시간이 한도를 넘는다(2026-12-25). 바깥 지도는 대역으로 답한다.
import { expect, test } from '@playwright/test';
import { mockFanApi } from '../mocks/fan-api.mjs';
import { APPS, HOST, portOf } from '../seed-css/apps.mjs';

const WEB = `http://${HOST}:${portOf(APPS.find((a) => a.name === 'web'), 'prod')}`;
const EVENT = '/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';

test('NFR-012 기본 폭: 장소 지도는 첫 화면에 싣지 않고 가까이 내려가면 한 번 싣는다', async ({ page, context }) => {
  await mockFanApi(context);
  const maps = [];
  await context.route('https://www.openstreetmap.org/**', (route) => {
    maps.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<p>지도 대역</p>' });
  });
  await page.setViewportSize({ width: 412, height: 823 });
  await page.goto(`${WEB}${EVENT}`, { waitUntil: 'networkidle' });
  const region = page.getByRole('region', { name: /위치 지도$/ });
  await expect(region).toBeAttached();
  expect(maps, '내려가기 전에 지도를 받았다').toEqual([]);
  const height = (await region.boundingBox()).height;

  await region.scrollIntoViewIfNeeded();
  await expect(region.locator('iframe')).toBeVisible();
  await expect.poll(() => maps.length).toBe(1);
  expect((await region.boundingBox()).height, '지도 자리의 높이가 바뀌었다').toBe(height);
});
