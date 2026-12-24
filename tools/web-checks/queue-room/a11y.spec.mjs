// 대기 화면 접근성(Q-T19, docs/features/queue-admission.md §12, NFR-020): 상태마다 axe 위반 0과, 차례·매진 알림이 낭독 영역(role=alert·status)에 한 번 나오는지 본다.
// 브라우저 하나(크로미움)로 충분한 검사라 다른 엔진에서는 건너뛴다. 실제 화면 낭독기의 소리는 사람이 듣는다. 매진 화면의 두 갈래 길은 Q-T54 ②다.
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { CHECK_MOCK_ORIGIN } from './origins.mjs';

const EVENT = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e04';
const KEY = `peaket.queue.${EVENT}`;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.skip(({ browserName }) => browserName !== 'chromium', 'axe는 크로미움 하나로 본다');

const state = async (q) => expect((await fetch(`${CHECK_MOCK_ORIGIN}/__mock/state?${q}`)).status).toBe(200);

async function open(page, { ahead = 40, query, hidden = false, theme }) {
  await state(`queueReset=1&logReset=1&queue=on-sale&queueEntry=normal&queueAdmit=normal&queueStateRetryAfter=&queueOpenIn=&queueRate=1&queueAhead=${ahead}`);
  const r = await fetch(`${CHECK_MOCK_ORIGIN}/v1/queues/${EVENT}/entries`, { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ preverifyToken: `pv-q-t19-${Math.random().toString(36).slice(2)}` }) });
  expect(r.status).toBe(201);
  const b = await r.json();
  if (query) await state(query);
  await page.addInitScript(([k, t, hid]) => {
    if (location.protocol !== 'http:') return;
    if (hid) Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
    localStorage.setItem(k, JSON.stringify({ ticket: t, savedAt: Date.now() }));
  }, [KEY, { queueTicket: b.queueTicket, seq: b.seq, generation: b.generation, segment: b.segment }, hidden]);
  await page.goto(`/queue/${EVENT}${theme === 'dark' ? '?theme=dark' : ''}`);
  await expect(page.locator('.q-boot')).toHaveCount(0);
}

async function noViolations(page) {
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(violations.map((v) => `${v.id}(${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

for (const theme of ['light', 'dark']) {
  test(`Q-T19 대기 중 화면(${theme}): axe 위반 0이고 앞 인원 숫자에는 낭독 영역을 두지 않으며 낭독 영역은 하나다`, async ({ page }) => {
    await open(page, { ahead: 3_214, theme });
    await expect(page.getByRole('progressbar', { name: '대기 진행' })).toBeVisible();
    await expect(page.locator('.q-count [aria-live]')).toHaveCount(1);
    await expect(page.locator('[data-q="ahead"]').locator('xpath=ancestor-or-self::*[@aria-live or @role="status" or @role="alert"]')).toHaveCount(0);
    await noViolations(page);
  });

  test(`Q-T19 차례가 온 화면(${theme}): axe 위반 0이고 '차례가 되었습니다'가 role=alert로 한 번 나온다`, async ({ page }) => {
    await open(page, { ahead: 0, hidden: true, theme });
    await expect(page.getByRole('button', { name: '지금 입장' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[role="alert"]').filter({ hasText: '차례가 되었습니다' })).toHaveCount(1);
    await noViolations(page);
  });

  test(`Q-T19 Q-T54 ② 매진 화면(${theme}): axe 위반 0이고 취소표 알림 받기와 다른 회차 바로가기가 있다`, async ({ page }) => {
    await open(page, { query: 'queue=sold-out', theme });
    await expect(page.getByRole('heading', { name: /매진되었습니다/ })).toBeVisible();
    await expect(page.getByRole('button', { name: '취소표 알림 받기' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: '같은 공연 다른 회차' }).getByRole('link').first()).toBeVisible();
    await noViolations(page);
  });
}

test('Q-T19 일시 매진·일시정지 화면: axe 위반 0이고 바뀐 까닭이 role=status로 나온다', async ({ page }) => {
  await open(page, { query: 'queue=all-held' });
  await expect(page.locator('[role="status"]').filter({ hasText: '남은 좌석이 모두 결제 중입니다' })).toHaveCount(1);
  await noViolations(page);
  await state('queue=paused');
  await expect(page.locator('[role="status"]').filter({ hasText: '멈' }).first()).toBeVisible({ timeout: 30_000 });
  await noViolations(page);
});
