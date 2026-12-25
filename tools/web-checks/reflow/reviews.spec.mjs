// 공연 상세 '최근 후기' 카드의 글이 실제로 보이는지 운영 빌드에서 본다(docs/design/d5-screen-blueprint.md §5.2 ⑨, SCR-002).
// 2026-12-25에 글의 높이가 0으로 접혀 별점과 이름만 보이던 것을 찾았다. 요소는 있었으므로 글자가 있는지로는 잡지 못한다: 그려진 높이를 잰다.
import { expect, test } from '@playwright/test';
import { FAN_API_ORIGIN, stubFanApi } from '../csp/pages.mjs';
import { APPS, HOST, portOf } from '../seed-css/apps.mjs';

const WEB = `http://${HOST}:${portOf(APPS.find((a) => a.name === 'web'), 'prod')}`;
const EVENT = '/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const SHORT = '무대가 가까웠어요';
const LONG = '음향과 조명이 모두 좋았고 자리에서 무대가 잘 보였습니다. '.repeat(20).trim();

async function open(page, context) {
  await stubFanApi(context);
  const review = (reviewId, body) => ({ reviewId, authorDisplay: '김**', rating: 5, body, attendedStartsAt: '2026-10-25T09:00:00Z', createdAt: '2026-10-26T00:00:00Z', status: 'VISIBLE' });
  await context.route(`${FAN_API_ORIGIN}${'/v1/events/*/review-summary'}`, (route) =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': WEB, 'access-control-allow-credentials': 'true', 'content-type': 'application/json' },
      body: JSON.stringify({ count: 2, averageRating: 4.5, recent: [review('r-short', SHORT), review('r-long', LONG)] }),
    }),
  );
  await page.goto(`${WEB}${EVENT}`);
  await expect(page.getByRole('list', { name: '최근 후기 2개' })).toBeVisible();
}

for (const size of ['기본 폭', '320']) {
  test(`SCR-002 ⑨ ${size}: 최근 후기의 글이 접히지 않고 보이며 긴 글은 세 줄까지다`, async ({ page, context }) => {
    await open(page, context);
    const lines = async (text) =>
      page.getByText(text, { exact: true }).evaluate((el) => {
        const line = Number.parseFloat(getComputedStyle(el).lineHeight);
        return Math.round((el.getBoundingClientRect().height / line) * 100) / 100;
      });
    expect(await lines(SHORT), '짧은 글이 한 줄이 아니다(접혔다)').toBe(1);
    expect(await lines(LONG), '긴 글이 세 줄이 아니다').toBe(3);
    expect(await page.getByText(LONG, { exact: true }).evaluate((el) => el.scrollHeight > el.clientHeight), '긴 글을 줄이지 않았다').toBe(true);
  });
}
