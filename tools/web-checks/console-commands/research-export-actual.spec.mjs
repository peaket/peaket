// 연구 내보내기 화면 시험(LCH-330 T2). 실제 무대(stage.mjs + stage-research.mjs)를 그대로 쓰고 응답을 가로채지 않는다.
// 정본: docs/features/forensic-replay.md §4.1·§4.2·§6.1~§6.8, docs/design/d5-screen-blueprint.md §7.17·§9.2.
// 시험은 차례로 돈다: 승인 전(①) → 승인 켬(② 권한 막힘, ③ 요청부터 재생까지와 새지 않음).
import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { signIn } from './accounts.mjs';
import { STAGE_URL, stageStatus } from './stage-client.mjs';

const PENDING = '가명처리 적정성 검토 결과서가 승인되기 전이라 내보낼 수 없습니다. 개인정보 보호책임자에게 검토를 요청해 주세요';
const DENIED = '이 화면을 볼 권한이 없습니다';
const NOTICE = '후보 찾기용입니다. 봇 판정은 표본 검토(SCR-067)와 정해진 규칙(POL-006)으로 합니다.';
const REASON = '다음 회차 봇 판정 규칙의 사람 오탐률을 낮추려고 봅니다';
const HALF_HOUR = 1_800_000;

test.describe.configure({ mode: 'serial' });

let status;
let research;

const psql = (sql) => execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', 'ops', '-tAc', sql], { encoding: 'utf8' }).trim();
/** 가명정보 이용 내역의 결과를 차례로 */
const usage = () => psql(`select coalesce(string_agg(usage->>'outcome' || coalesce(':' || (usage->>'problemType'), ''), ',' order by processed_from, id), '') from pseudonymization_log where purpose = 'SCIENTIFIC_RESEARCH'`).split(',').filter(Boolean);
const exportCount = () => Number(psql('select count(*) from research_export'));

async function setApproved(approved) {
  const r = await fetch(`${STAGE_URL}/stage/research/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approved }) });
  expect(r.status, await r.text()).toBe(200);
}

/** 같은 세션의 브라우저가 부르는 REST. 화면을 거치지 않아도 서버가 막는지 본다 */
const createByRest = (page) =>
  page.evaluate(
    async (body) => {
      const r = await fetch('/v1/ops/research-exports', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) });
      return { status: r.status, type: (await r.json().catch(() => null))?.type };
    },
    { eventId: research.eventId, fromMs: 0, toMs: HALF_HOUR, reason: '권한 확인' },
  );
const receiveByRest = (page, exportId) => page.evaluate(async (id) => (await fetch(`/v1/ops/research-exports/${id}`)).status, exportId);

/** 대시보드에서 지켜보던 회차가 메뉴를 옮겨도 이어져 회차 칸이 채워져 열린다(ADR-0650) */
async function openForm(page) {
  await page.goto(`/dashboard?event=${research.eventId}`);
  await page.getByRole('navigation').getByRole('link', { name: '연구 리플레이' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: '연구 리플레이' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/research-exports\\?event=${research.eventId}$`));
  await expect(page.getByRole('button', { name: /^회차\(필수\)/ })).not.toContainText('회차를 골라 주세요');
  await page.getByLabel('사유').fill(REASON);
}
const submit = (page) => page.getByRole('button', { name: '연구 내보내기 만들기' }).click();

/** 화면 글·주소·브라우저 저장소에 가명·좌석 ID·관리 계정 값이 없는지 본다 */
async function assertNothingPrivate(page) {
  const seen = await page.evaluate(() => [document.documentElement.outerHTML, location.href, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })].join('\n'));
  expect(research.privateValues.filter((v) => seen.includes(v))).toEqual([]);
}

test.beforeAll(async () => {
  status = await stageStatus();
  research = status.research;
  expect(research, '연구 덧붙임(PEAKET_CONSOLE_STAGE_RESEARCH=1)을 켠 무대가 아니다').toMatchObject({ enabled: true, ready: true, approved: false });
  expect(research.privateValues.length).toBeGreaterThan(0);
});

test('LCH-330-T2 ① FX-T10 결과서 승인 전에는 403이고 화면이 까닭을 보이며 내보내기가 생기지 않는다', async ({ page }) => {
  await signIn(page, status.accounts.handler, status.previewUrl);
  await openForm(page);
  const [answer] = await Promise.all([page.waitForResponse((r) => r.url().endsWith('/v1/ops/research-exports') && r.request().method() === 'POST'), submit(page)]);
  expect(answer.status()).toBe(403);
  await expect(page.getByRole('alert')).toHaveText(PENDING);
  await expect(page.getByRole('link', { name: /리플레이 열기/ })).toHaveCount(0);
  expect(exportCount()).toBe(0);
  expect(usage()).toEqual(['DENIED:pseudonymization-review-pending']);
});

test('LCH-330-T2 ② A-T23 결과서를 승인해도 취급자 지정이 없는 commander·조사관·operator는 메뉴가 없고 화면과 서버가 막는다', async ({ browser }) => {
  await setApproved(true);
  for (const key of ['commander', 'inspector', 'operator']) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, status.accounts[key], status.previewUrl);
    await page.goto('/dashboard');
    await expect(page.getByRole('navigation').getByRole('link', { name: '대시보드' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: '연구 리플레이' }), key).toHaveCount(0);
    await page.goto('/research-exports');
    await expect(page.getByRole('heading', { name: DENIED }), key).toBeVisible();
    const answer = await createByRest(page);
    expect(answer.status, key).toBe(403);
    if (key !== 'operator') expect(answer.type, key).toBe('pseudonym-handler-required');
    await context.close();
  }
  expect(exportCount()).toBe(0);
});

test('LCH-330-T2 ③ FX-T10 FX-T17 승인하면 요청 → 새 탭 → 받기까지 가고, 포렌식 화면이 연구 원천으로 연다. 파일과 화면에 가명이 새지 않는다', async ({ page, context, browser }) => {
  const downloads = [];
  context.on('page', (p) => p.on('download', (d) => downloads.push(d.url())));
  await signIn(page, status.accounts.handler, status.previewUrl);
  await openForm(page);
  await submit(page);
  const link = page.getByRole('link', { name: /리플레이 열기/ });
  await expect(link).toHaveAttribute('rel', 'noopener');
  const href = new URL(await link.getAttribute('href'), status.previewUrl);
  const exportId = href.searchParams.get('export');
  expect([...href.searchParams.keys()].sort()).toEqual(['event', 'export']);

  const [replay] = await Promise.all([context.waitForEvent('page'), link.click()]);
  const summary = replay.getByRole('heading', { name: '고른 범위 요약' });
  // 만드는 중(409)이면 화면이 그 상태를 보인다. 준비될 때까지 새로 고친다(만들기 주기 5초)
  await expect(async () => {
    if (!(await summary.isVisible())) await replay.reload();
    await expect(summary).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 90_000, intervals: [2_000] });

  await expect(replay.getByText('연구', { exact: true }).first()).toBeVisible();
  await expect(replay.getByText(`회차 ${research.eventId}`)).toBeVisible();
  await expect(replay.getByText('시간창 T+00:00 ~ T+30:00')).toBeVisible();
  await expect(replay.getByText(NOTICE)).toBeVisible();
  await expect(replay.getByText(/정밀도|재현율/)).toHaveCount(0);
  await expect(replay.getByText('규칙에 맞지 않는 사건', { exact: false })).toHaveCount(0);
  // 60명이 한 번씩 잡았다
  await expect(replay.getByRole('row', { name: /^홀드 시도/ })).toContainText('60');
  expect(await replay.evaluate(() => crossOriginIsolated)).toBe(true);

  // 같은 세션이 받은 파일: 헤더 계약과 바이트
  const file = await replay.evaluate(async (id) => {
    const r = await fetch(`/v1/ops/research-exports/${id}`);
    return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), disposition: r.headers.get('content-disposition'), text: new TextDecoder('latin1').decode(await r.arrayBuffer()) };
  }, exportId);
  expect(file).toMatchObject({ status: 200, type: 'application/vnd.apache.arrow.file', disposition: null });
  expect(file.cache).toContain('no-store');
  expect(file.text.startsWith('ARROW1')).toBe(true);
  const mustNotLeak = [...research.privateValues, status.accounts.handler.id, status.accounts.handler.email];
  expect(mustNotLeak.filter((v) => file.text.includes(v))).toEqual([]);
  await assertNothingPrivate(page);
  await assertNothingPrivate(replay);

  const log = usage();
  expect(log).toContain('REQUESTED');
  expect(log.filter((x) => x === 'READY')).toHaveLength(1);
  expect(log.filter((x) => x === 'RECEIVED').length).toBeGreaterThanOrEqual(2);

  // 주소창으로 열면 파일이 디스크에 남지 않게 막는다
  const direct = await context.newPage();
  const opened = await direct.goto(`/v1/ops/research-exports/${exportId}`);
  expect(opened.status()).toBe(403);
  expect(downloads).toEqual([]);

  // 같은 사람의 다른 세션과 다른 사람은 받지 못한다
  for (const key of ['handler', 'commander']) {
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, status.accounts[key], status.previewUrl);
    expect(await receiveByRest(otherPage, exportId), key).toBe(403);
    await otherPage.goto(`${href.pathname}${href.search}`);
    await expect(otherPage.getByRole('heading', { name: DENIED }), key).toBeVisible();
    await other.close();
  }

  // 연구 메뉴에서 연 탭은 조사 원천을 함께 열 수 없다
  await replay.goto(`${href.pathname}${href.search}&case=${exportId}`);
  await expect(replay.getByRole('alert')).toContainText('조사 원천과 연구 원천은 한 화면에서 열 수 없습니다');
});
