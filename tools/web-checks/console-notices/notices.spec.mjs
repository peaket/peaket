// 공지·홈 구성 화면의 운영 빌드 확인(F-03-5 T16, OPS-410·OPS-420).
// 정본: docs/design/d5-screen-blueprint.md §3.9(휴대폰 1열·태블릿 2/3열·범위 밖 안내 카드)·§7.16(SCR-068),
// docs/features/control-tower.md §12·§14 C-T29, 계획 docs/review/plans/F-03-5.md §5 T16.
// 빌드: `PEAKET_OPS_API_ORIGIN=http://localhost:4134 pnpm --filter @peaket/console-host build` 뒤 이 폴더에서 `pnpm run console-notices`.
// API는 페이지 안에서 가로챈다(page.route). 서버가 없으므로 계약 모양의 대역만 쓴다('감독에게' 3).
// 구현 전 트리에는 화면이 보드뿐이라 이 시험이 실패한다.
import { test, expect } from '@playwright/test';
import { http, HttpResponse } from 'msw';
import { SESSION } from '../lib/console-session.mjs';
import { sendCookieWithDocuments } from '../lib/session-cookie.mjs';
import { answers, EMPTY_PAGE, mockOpsApi, opsProblem, signedInAs } from '../mocks/ops-api.mjs';

const BASE = 'http://127.0.0.1:4134';
const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const EDITOR = '0190f3a1-7c2e-7a00-8000-000000000b02';
const HOME = {
  version: 7,
  updatedBy: EDITOR,
  updatedAt: '2026-11-20T03:00:00.000Z',
  banners: [
    {
      bannerId: 'bn-1',
      productionId: E,
      imageId: 'img-1',
      alt: 'LUMEN 콘서트 2026 서울, 10/25(일) 피켓 아레나',
      title: 'LUMEN 콘서트 2026 서울',
      subtitle: '10/25(일) 피켓 아레나',
      displayFrom: '2026-11-01T00:00:00.000Z',
      displayUntil: '2026-12-01T00:00:00.000Z',
    },
  ],
  themes: [
    {
      themeId: 'th-1',
      name: '올해의 재즈',
      productionIds: [E],
      displayFrom: '2026-11-01T00:00:00.000Z',
      displayUntil: '2026-12-01T00:00:00.000Z',
    },
  ],
};
/** 고치는 사이 다른 운영자가 저장한 구성 */
const SAVED_BY_OTHER = { ...HOME, version: 8, updatedAt: '2026-11-20T04:00:00.000Z', banners: [{ ...HOME.banners[0], title: '겨울 재즈 축제' }] };
const TEMPLATE = {
  templateId: 'entry-delay',
  title: '입장 지연 안내',
  texts: { ko: '접속이 많아 입장이 평소보다 늦어질 수 있습니다.', en: 'Entry may be slower than usual.', ja: '入場が通常より遅れる場合があります。', zh: '入场可能比平时慢。' },
  status: 'IN_REVIEW',
  version: 3,
};

/** 위반·정책 이름을 모은다(F-03-1 T12와 같은 방식) */
async function track(page) {
  await page.addInitScript(() => {
    window.__csp = [];
    window.__ttNames = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push({ directive: e.effectiveDirective, blocked: e.blockedURI, sample: (e.sample || '').slice(0, 80) }));
    const tt = window.trustedTypes;
    if (tt?.createPolicy) {
      const create = tt.createPolicy.bind(tt);
      tt.createPolicy = (name, rules) => {
        window.__ttNames.push(name);
        return create(name, rules);
      };
    }
  });
  return () => page.evaluate(() => ({ violations: window.__csp, names: window.__ttNames }));
}

/** 계약 모양의 API 대역. role·publishStatus로 시험마다 답을 바꾼다. 보낸 [게시] 요청을 모은다 */
async function stub(page, { role = 'operator', publishStatus = 200 } = {}) {
  const puts = [];
  let hasConflict = false;
  // 미리보기 서버의 화면 문 앞(scripts/access-gate.mjs)은 로그인 쿠키가 없으면 로그인 화면으로 넘긴다
  await sendCookieWithDocuments(page, undefined, SESSION);
  await mockOpsApi(
    page,
    [
      signedInAs({ role, displayName: role === 'viewer' ? '보기' : '민호' }),
      answers('/v1/ops/sale-reviews', { items: [{ productionId: E, title: 'LUMEN 콘서트 2026 서울', status: 'APPROVED' }], nextCursor: null }),
      answers('/v1/ops/admin-accounts', { items: [{ adminAccountId: EDITOR, displayName: '민호', role: 'operator', group: 'OPS', status: 'ACTIVE' }], nextCursor: null }),
      http.get('*/v1/ops/home-layout', () => HttpResponse.json(hasConflict ? SAVED_BY_OTHER : HOME)),
      http.put('*/v1/ops/home-layout', async ({ request }) => {
        puts.push({ headers: Object.fromEntries(request.headers), body: await request.json() });
        hasConflict = publishStatus === 412;
        if (hasConflict) return opsProblem(412, 'precondition-failed', { title: '판이 다릅니다', detail: '서버 내부 문구' });
        return HttpResponse.json({ ...HOME, version: 8 });
      }),
      answers('/v1/ops/notice-templates', { items: [TEMPLATE], nextCursor: null }),
      http.get('*/v1/ops/live', () => new HttpResponse(null, { status: 204 })),
    ],
    { unhandled: () => HttpResponse.json(EMPTY_PAGE) },
  );
  return puts;
}

const gridCount = (page) =>
  page.locator('[data-home-grid]').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length);

test('F-03-5 T16 1440 데스크톱은 홈 구성을 3열로 그리고 사유를 If-Match와 함께 보내며, 412를 우리 글로 보인다', async ({ page }) => {
  const read = await track(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const puts = await stub(page);
  await page.goto(`${BASE}/notices?tab=home`);
  await expect(page.getByRole('heading', { name: '공지 관리' })).toBeVisible();
  await expect(page.locator('[data-home-grid]')).toBeVisible();
  expect(await gridCount(page)).toBe(3);
  await expect(page.getByText('LUMEN 콘서트 2026 서울').first()).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: '민호 · 11/20(금) 12:00 KST' })).toBeVisible();

  await page.locator('textarea[name="home-reason"], input[name="home-reason"]').fill('겨울 시즌 배너로 바꿉니다');
  await page.getByRole('button', { name: /홈에 게시하기/ }).click();
  await expect.poll(() => puts.length).toBe(1);
  // If-Match는 큰따옴표로 감싼 강한 ETag다(openapi IfMatch, 서버 parseIfMatch. TR-01)
  expect(puts[0].headers['if-match']).toBe('"7"');
  expect(puts[0].body.version).toBe(7);
  expect(puts[0].body.reason).toBe('겨울 시즌 배너로 바꿉니다');
  expect('updatedBy' in puts[0].body).toBe(false);

  const got = await read();
  expect(got.violations).toEqual([]);
  expect([...new Set(got.names)].filter((n) => !['peaket', 'peaket-webpack-host', 'peaket-webpack-queue', 'peaket-webpack-purchase', 'peaket-remote', 'default'].includes(n))).toEqual([]);
});

test('F-03-5 T16 412를 받으면 고치던 글을 지우지 않고, 다른 운영자가 저장한 구성을 보인 뒤 어느 쪽에서 이어 갈지 고르게 한다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await stub(page, { publishStatus: 412 });
  await page.goto(`${BASE}/notices?tab=home`);
  const title = page.getByLabel('제목 (필수, 40자까지)');
  await title.fill('가을 콘서트 특집');
  await page.locator('[name="home-reason"]').fill('겨울 시즌 배너로 바꿉니다');
  await page.getByRole('button', { name: /홈에 게시하기/ }).click();
  const conflict = page.getByRole('alert').filter({ hasText: '다른 운영자가 먼저 저장했습니다. 고치던 내용은 그대로 있습니다' });
  await expect(conflict).toContainText('겨울 재즈 축제');
  await expect(title).toHaveValue('가을 콘서트 특집');
  await conflict.getByRole('button', { name: '저장된 구성으로 바꾸기(고치던 내용 버림)' }).click();
  await expect(title).toHaveValue('겨울 재즈 축제');
  await expect(conflict).toHaveCount(0);
});

test('F-03-5 T16 360 휴대폰은 1열·보기만 하고 범위 밖 안내 카드를 보이며 가로 스크롤이 없다', async ({ page }) => {
  const read = await track(page);
  await page.setViewportSize({ width: 360, height: 800 });
  const puts = await stub(page, { role: 'commander' });
  await page.goto(`${BASE}/notices?tab=home`);
  await expect(page.locator('[data-phone-scope]')).toHaveCount(1);
  await expect(page.getByText('이 작업은 태블릿이나 데스크톱에서 합니다. 휴대폰에서는 볼 수만 있습니다')).toBeVisible();
  await expect(page.getByRole('button', { name: /홈에 게시하기/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /배너 추가/ })).toHaveCount(0);
  expect(await gridCount(page)).toBe(1);
  const scroll = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(scroll.width, `문서 너비 ${scroll.width} > 창 ${scroll.inner}`).toBeLessThanOrEqual(scroll.inner);
  expect(puts.length).toBe(0);
  const got = await read();
  expect(got.violations).toEqual([]);

  await page.getByRole('tab', { name: /대기실 공지 템플릿/ }).click();
  await expect(page.locator('[data-phone-scope]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /새 템플릿 작성/ })).toHaveCount(0);
});

test('F-03-5 T16 768 태블릿은 2열, 1024 태블릿은 3열이고 viewer는 게시 단추가 없다', async ({ page }) => {
  await stub(page);
  for (const [width, want] of [
    [768, 2],
    [1024, 3],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${BASE}/notices?tab=home`);
    await expect(page.locator('[data-home-grid]')).toBeVisible();
    expect(await gridCount(page), `${width}px`).toBe(want);
    const scroll = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, inner: window.innerWidth }));
    expect(scroll.width, `${width}px 문서 너비`).toBeLessThanOrEqual(scroll.inner);
  }
  await page.setViewportSize({ width: 1024, height: 900 });
  await stub(page, { role: 'viewer' });
  await page.goto(`${BASE}/notices`);
  await expect(page.getByRole('heading', { name: '공지 관리' })).toBeVisible();
  await expect(page.getByRole('button', { name: /홈에 게시하기/ })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /대기실 공지 템플릿/ })).toHaveCount(0);
});
