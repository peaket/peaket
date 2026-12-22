// F-03-5-close T17 실제 서버 공지·홈 구성 확인(OPS-410·OPS-420·C-T29, 계획 docs/review/plans/F-03-5-close.md §4.5·§5 T17).
// 정본: docs/features/control-tower.md §3 명령 7·§14 C-T29(대체 텍스트 없음은 400, 감독 결정 3 고침: 빈 값은 요청 검사 about:blank, 공백뿐은 invalid-body,
// docs/api/guidelines.md '요청 검사 실패'), d5 §3.9(휴대폰 1열·태블릿 2/3열·범위 밖 안내 카드)·
// §7.16(SCR-068), openapi putOpsHomeLayout(If-Match·reason, 422·412·403)·getHome(Cache-Control max-age 30 [가정])·createOpsPartnerNotice(202)·
// IfMatch(따옴표로 감싼 판)·x-peaket-problem-types, docs/frontend.md §4.1(서버 title·detail을 화면에 그대로 보이지 않는다).
// 무대: console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)로 띄운다 — 실제 PostgreSQL·Valkey·identity-svc·ops-svc·core-svc·받는 쪽 넷(bundle),
// 운영 빌드 콘솔 미리보기, core의 웹 캐시 무효화 요청을 받는 무대 기록기. 서버 API를 page.route로 가로채지 않는다(가짜 API 시험은 console-notices/T16).
// 픽스처: 공연·이미지는 무대 POST /stage/core/seed, 템플릿은 화면, 첫 홈 구성은 operator 쿠키로 실제 PUT을 부른다. 감사 기록은 무대 PostgreSQL을 psql로 읽는다.
// 패스키 재인증은 Chromium 가상 인증기(CDP)라 ①~⑦은 Chromium에서 돈다. ⑥만 같은 시험 안에서 Firefox를 따로 띄워 두 엔진을 본다
// (설정 프로젝트를 이름 grep으로 나누면 0개 실행으로 통과하는 길이 생겨 그렇게 하지 않는다, TA-P11).
// 기준 트리(38ede3934)에서는 무대가 docker-2 자리 검사에서 서지 않아 실행하지 않는다(계획 '감독에게' 7). 문법·목록만 본다.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, firefox, test } from '@playwright/test';
import { firefoxUse } from '../lib/firefox.mjs';
import { installPasskey, signIn, trackSecurity } from './accounts.mjs';
import { stageCoreSeed, stageHome, stageStatus, stageWebCache, storesOf } from './stage-client.mjs';
import { card, openCommands, reauthenticate, waitServerState } from './ui.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-5/', import.meta.url));
const PROBLEM = 'https://peaket.example/problems/';
/** d5 §3.9 범위 밖 안내 카드 글 */
const PHONE_SCOPE_TEXT = '이 작업은 태블릿이나 데스크톱에서 합니다. 휴대폰에서는 볼 수만 있습니다';
/** 홈 피드 캐시 수명 상한(openapi getHome 'max-age=30 [가정]') */
const HOME_MAX_AGE_S = 30;
const LANGS = ['ko', 'en', 'ja', 'zh'];

let status;
let seed;
let accounts;
let commanderContext;
let operatorContext;
let viewerContext;
let commanderPage;
let operatorPage;
let viewerPage;
/** ①이 화면으로 승인한 템플릿(②가 쓴다. ②만 돌리면 ②가 같은 흐름으로 만든다) */
let approved;

const tag = () => randomUUID().slice(0, 8);

/** 그 페이지의 쿠키로 같은 출처 API를 부른다(미리보기 서버가 실제 서비스로 넘긴다) */
async function api(page, method, path, body, headers = {}) {
  return page.evaluate(
    async ({ method, path, body, headers }) => {
      const r = await fetch(path, {
        method,
        credentials: 'include',
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await r.text();
      let parsed = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // 글 그대로
      }
      return { status: r.status, body: parsed };
    },
    { method, path, body, headers },
  );
}

const problemType = (body) => String(body?.type ?? '').replace(PROBLEM, '');
const isHomePut = (r) => r.url().endsWith('/v1/ops/home-layout') && r.request().method() === 'PUT';
const homeVersion = async (page) => {
  const r = await api(page, 'GET', '/v1/ops/home-layout');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.version;
};

/** operator가 실제 PUT으로 승인된 공연·이미지 배너 하나짜리 구성을 저장한다(③④⑤의 출발점). 저장한 구성을 돌려준다 */
async function baseLayout(label) {
  const version = await homeVersion(operatorPage);
  const banner = {
    productionId: seed.approvedProductionId,
    imageId: seed.imageId,
    alt: `T17 ${label} 공연 배너, 12월 공연, 피켓 아레나`,
    title: `T17 ${label} 배너`,
    subtitle: `T17 ${label} 부제`,
    displayFrom: new Date(Date.now() - 60 * 60_000).toISOString(),
    displayUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  };
  const r = await api(operatorPage, 'PUT', '/v1/ops/home-layout', { version, banners: [banner], themes: [], reason: `T17 ${label} 첫 구성` }, { 'If-Match': `"${version}"` });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.version).toBe(version + 1);
  return { version: r.body.version, banner };
}

async function openHome(page) {
  await page.goto(`${status.previewUrl}/notices?tab=home`);
  await expect(page.getByRole('heading', { name: '공지 관리' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-home-grid]')).toBeVisible();
}

/** 무대 PostgreSQL ops DB의 감사 체인에서 그 종류의 기록(record_json)을 차례대로 읽는다 */
function auditRecords(recordType) {
  const out = execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', 'ops', '-tAc', `select record_json::text from audit_chain where record_type = '${recordType}' order by seq`], { encoding: 'utf8' });
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
}

/** operator가 화면에서 템플릿을 쓰고 commander가 화면에서 패스키로 승인한다(①의 흐름) */
async function approveViaScreen() {
  const templateId = `t17-${tag()}`;
  const texts = {
    ko: `대기 인원이 많아 입장이 늦어지고 있습니다 ${templateId}`,
    en: 'Entry is delayed due to heavy traffic',
    ja: '混雑のため入場が遅れています',
    zh: '由于访问量大，入场延迟',
  };
  const title = `T17 입장 지연 ${templateId}`;

  await operatorPage.goto(`${status.previewUrl}/notices?tab=templates`);
  await operatorPage.getByRole('button', { name: '새 템플릿 작성', exact: true }).click();
  const editor = operatorPage.locator('section[aria-labelledby="h-edit"]');
  await expect(editor).toBeVisible();
  await editor.getByLabel(/^제목/).fill(title);
  await editor.getByLabel(/^템플릿 id/).fill(templateId);
  for (const lang of LANGS) await editor.getByLabel(new RegExp(`^${lang} 문구`)).fill(texts[lang]);
  const created = operatorPage.waitForResponse((r) => r.url().endsWith('/v1/ops/notice-templates') && r.request().method() === 'POST', { timeout: 60_000 });
  await editor.getByRole('button', { name: '저장하고 승인 요청하기', exact: true }).click();
  const createdRes = await created;
  expect(createdRes.status(), await createdRes.text()).toBe(201);
  const opRow = operatorPage.getByRole('row').filter({ hasText: templateId });
  await expect(opRow).toContainText('검토 중');
  // operator에게는 승인 단추가 막혀 있다(승인은 commander만, openapi createOpsNoticeTemplateApproval)
  await expect(opRow.getByRole('button', { name: '승인', exact: true })).toHaveAttribute('aria-disabled', 'true');

  await commanderPage.goto(`${status.previewUrl}/notices?tab=templates`);
  const row = commanderPage.getByRole('row').filter({ hasText: templateId });
  await expect(row).toContainText('검토 중');
  const approval = commanderPage.waitForResponse((r) => r.url().endsWith(`/v1/ops/notice-templates/${templateId}/approvals`) && r.request().method() === 'POST', { timeout: 120_000 });
  await row.getByRole('button', { name: '승인', exact: true }).click();
  await reauthenticate(commanderPage, accounts.commander);
  const approvalRes = await approval;
  expect(approvalRes.status(), await approvalRes.text()).toBe(200);
  await expect(row).toContainText('승인됨');
  return { templateId, title, texts };
}

test.beforeAll(async ({ browser }) => {
  status = await stageStatus();
  // 이미 떠 있던 core 없는 무대를 다시 쓰면(reuseExistingServer) 여기서 멈춘다
  expect(status.core, 'core를 켠 무대가 아니다(PEAKET_CONSOLE_STAGE_CORE=1로 무대를 다시 띄운다)').toEqual({ enabled: true, ready: true });
  seed = await stageCoreSeed();
  expect(seed).toEqual({ approvedProductionId: expect.any(String), unapprovedProductionId: expect.any(String), imageId: expect.any(String) });
  expect(seed.approvedProductionId).not.toBe(seed.unapprovedProductionId);
  accounts = status.accounts;

  commanderContext = await browser.newContext();
  commanderPage = await commanderContext.newPage();
  await signIn(commanderPage, accounts.commander, status.previewUrl);
  await installPasskey(commanderPage, accounts.commander);
  operatorContext = await browser.newContext();
  operatorPage = await operatorContext.newPage();
  await signIn(operatorPage, accounts.operator, status.previewUrl);
  await installPasskey(operatorPage, accounts.operator);
  viewerContext = await browser.newContext();
  viewerPage = await viewerContext.newPage();
  await signIn(viewerPage, accounts.viewer, status.previewUrl);
});

test.afterAll(async () => {
  await commanderContext?.close();
  await operatorContext?.close();
  await viewerContext?.close();
});

test('F-03-5 T17 ① OPS-410 실제 서버에서 operator가 쓴 템플릿을 commander가 패스키로 승인한다', async () => {
  const t = await approveViaScreen();
  // operator 화면에도 승인됨으로 보인다
  await operatorPage.reload();
  await expect(operatorPage.getByRole('row').filter({ hasText: t.templateId })).toContainText('승인됨');
  // 서버에서도 승인됨이고 네 언어가 그대로다
  const list = await api(commanderPage, 'GET', '/v1/ops/notice-templates?status=APPROVED&limit=100');
  expect(list.status).toBe(200);
  expect(list.body.items.find((x) => x.templateId === t.templateId)).toMatchObject({ status: 'APPROVED', title: t.title, texts: t.texts, approvedBy: { adminAccountId: accounts.commander.id, role: 'commander' } });
  approved = t;
});

test('F-03-5 T17 ② OPS-410 콘솔에서 낸 명령 7이 대기 공지 칸에 승인 문구로 서고 공지 내리기로 지워진다', async () => {
  const t = approved ?? (approved = await approveViaScreen());
  const eventId = randomUUID().toLowerCase();
  const reason = `F-03-5 T17 ② 대기실 공지 ${tag()}`;

  await openCommands(operatorPage, eventId);
  const more = operatorPage.locator('section[aria-labelledby="more-h"]');
  // 화면은 <label><span>명령</span><select>…</select></label> 꼴이라 getByLabel은 선택지 글까지 견준다. 접근성 이름(정확히 '명령')으로 찾는다
  await more.getByRole('combobox', { name: '명령', exact: true }).selectOption('LOBBY_BANNER');
  await more.getByLabel(/^회차/).fill(eventId);
  await more.getByLabel('실행 사유(필수)').fill(reason);
  // 템플릿을 고르면 미리보기(dry-run)가 돈다. 200이어야 1인 실행으로 보낼 수 있다
  const dryRun = operatorPage.waitForResponse((r) => r.url().endsWith('/v1/ops/command-dry-runs') && r.request().method() === 'POST' && (r.request().postData() ?? '').includes(t.templateId), { timeout: 60_000 });
  await more.getByLabel('승인된 문구 템플릿 ID').selectOption(t.templateId);
  const dryRes = await dryRun;
  expect(dryRes.status(), await dryRes.text()).toBe(200);
  await expect(more.getByLabel('실행 전 모의 결과')).toContainText('1인 실행입니다');

  const posted = operatorPage.waitForResponse((r) => r.url().endsWith('/v1/ops/commands') && r.request().method() === 'POST', { timeout: 60_000 });
  await more.getByRole('button', { name: '대기실 공지 보내기', exact: true }).click();
  const res = await posted;
  const created = await res.json();
  expect(res.status(), JSON.stringify(created)).toBe(201);
  expect(created.params).toEqual({ eventId, templateId: t.templateId, banner: t.texts.ko });
  const acked = await waitServerState(operatorPage, created.commandId, ['ACKED', 'FAILED'], 15_000);
  expect(acked.state, JSON.stringify(acked.body)).toBe('ACKED');
  await expect(card(operatorPage)).toContainText('적용 확인', { timeout: 20_000 });

  const up = await storesOf(eventId, created.commandId);
  expect({ banner: up.queueNotice.banner, bannerCmd: up.queueNotice.bannerCmd }).toEqual({ banner: t.texts.ko, bannerCmd: created.commandId });

  // 공지 내리기(되돌리기, 사유 필수) → REVERTED, 공지 칸이 지워진다
  const reverted = operatorPage.waitForResponse((r) => r.url().endsWith(`/v1/ops/commands/${created.commandId}/reversions`) && r.request().method() === 'POST', { timeout: 60_000 });
  await card(operatorPage).getByRole('button', { name: /^(되돌리기|공지 즉시 내리기)$/ }).click();
  const dialog = operatorPage.locator('section[aria-labelledby="revert-h"]');
  await dialog.locator('#revert-reason').fill('대기실 공지를 내립니다(T17 ②)');
  await dialog.getByRole('button', { name: /^(되돌리기|공지 즉시 내리기|내리기)$/ }).click();
  expect((await reverted).status()).toBe(200);
  await expect(card(operatorPage)).toContainText('되돌림 · 이전 상태로 돌아갔습니다', { timeout: 20_000 });
  await expect.poll(async () => 'banner' in (await storesOf(eventId, created.commandId)).queueNotice, { timeout: 15_000 }).toBe(false);
});

test('F-03-5 T17 ③ C-T29 판매 승인 전 공연은 422, 대체 텍스트 없음은 400, 같은 판 동시 저장은 412, viewer는 403이다', async () => {
  const base = await baseLayout(`③ ${tag()}`);
  const put = (page, banners, reason, version) => api(page, 'PUT', '/v1/ops/home-layout', { version, banners, themes: [], reason }, { 'If-Match': `"${version}"` });
  /** 원본 홈 피드(core GET /v1/home)의 배너 공연 */
  const feedProductions = async () => ((await stageHome()).body?.banners ?? []).map((b) => b.productionId);

  // 판매 승인 전 공연: 서버 422이고 홈 피드에 서지 않는다
  const unapproved = await put(operatorPage, [{ ...base.banner, productionId: seed.unapprovedProductionId }], 'T17 ③ 승인 전 공연', base.version);
  expect([unapproved.status, problemType(unapproved.body)], JSON.stringify(unapproved.body)).toEqual([422, 'home-layout-production-not-approved']);
  expect(await feedProductions()).not.toContain(seed.unapprovedProductionId);
  // core가 거절한 저장도 ops 판을 올린다(기존 HL-06 '로컬 저장은 게시보다 먼저'). 그래서 여기서 승인된 구성으로 다시 세우고 그 판을 기준으로 삼는다
  const good = await baseLayout(`③ 다시 ${tag()}`);
  const v = good.version;

  // 화면은 판매 승인된 공연만 고르게 하고(d5 §7.16 '공연을 고르는 목록에는 판매 승인된 공연만 보인다'), 승인 전 공연은 <노출 안 됨>으로
  // 보내기 전에 막는다. 422는 위 API 단계가 본다. 화면 단계는 막힘 표시·게시 단추 비활성·PUT 0을 본다.
  // 승인된 구성으로 다시 세운 뒤에 고친다: core가 거절한 구성이 ops에 남아 있으면(HL-06) 불러온 값 때문에 막혀 화면 자신의 막기를 보지 못한다
  const screenPuts = [];
  const countPut = (req) => {
    if (req.url().endsWith('/v1/ops/home-layout') && req.method() === 'PUT') screenPuts.push(req.url());
  };
  await openHome(operatorPage);
  operatorPage.on('request', countPut);
  try {
    await operatorPage.getByLabel('공연 ID', { exact: true }).fill(seed.unapprovedProductionId);
    await operatorPage.getByLabel('게시 사유 (필수)').fill('T17 ③ 화면에서 승인 전 공연');
    await expect(operatorPage.locator('section[aria-labelledby="h-hb"]')).toContainText('노출 안 됨');
    const publish = operatorPage.getByRole('button', { name: '홈에 게시하기', exact: true });
    await expect(publish).toHaveAttribute('aria-disabled', 'true');
    // 막힌 단추도 초점은 받는다(aria-disabled). 사용자가 할 수 있는 동작(초점 → Enter)으로 눌러 본다
    await publish.focus();
    await operatorPage.keyboard.press('Enter');
    // 누름이 요청을 냈다면 그 요청은 누름 처리 안에서 바로 나간다. 아래 원본 피드 왕복이 끝난 뒤에 센다
    expect(await feedProductions()).not.toContain(seed.unapprovedProductionId);
  } finally {
    operatorPage.off('request', countPut);
  }
  expect(screenPuts, '화면이 막아야 할 승인 전 공연 저장 요청이 나갔다').toEqual([]);
  expect(await homeVersion(operatorPage)).toBe(v);

  // 대체 텍스트 없음: 화면은 게시를 막는다. 직접 보내면 400이고 판은 그대로다(감독 결정 3 고침).
  // 빈 값은 계약 alt 최소 1자를 플랫폼 요청 검사가 먼저 거절해 about:blank(guidelines '요청 검사 실패'),
  // 계약은 지나는 공백뿐인 값은 도메인이 다듬은 뒤 거절해 invalid-body다
  await openHome(operatorPage);
  await operatorPage.getByLabel('대체 텍스트 (필수)').fill('');
  await operatorPage.getByLabel('게시 사유 (필수)').fill('T17 ③ 대체 텍스트 없음');
  await expect(operatorPage.getByRole('button', { name: '홈에 게시하기', exact: true })).toHaveAttribute('aria-disabled', 'true');
  const noAlt = await put(operatorPage, [{ ...good.banner, alt: '' }], 'T17 ③ 대체 텍스트 없음', v);
  expect([noAlt.status, problemType(noAlt.body)], JSON.stringify(noAlt.body)).toEqual([400, 'about:blank']);
  expect(await homeVersion(operatorPage)).toBe(v);
  const blankAlt = await put(operatorPage, [{ ...good.banner, alt: '   ' }], 'T17 ③ 대체 텍스트 공백뿐', v);
  expect([blankAlt.status, problemType(blankAlt.body)], JSON.stringify(blankAlt.body)).toEqual([400, 'invalid-body']);
  expect(await homeVersion(operatorPage)).toBe(v);

  // viewer: 게시 단추가 없고, 직접 보내면 403, 판은 그대로
  await openHome(viewerPage);
  await expect(viewerPage.getByRole('button', { name: '홈에 게시하기', exact: true })).toHaveCount(0);
  const byViewer = await put(viewerPage, [good.banner], 'T17 ③ viewer 저장', v);
  expect(byViewer.status, JSON.stringify(byViewer.body)).toBe(403);
  expect(await homeVersion(operatorPage)).toBe(v);

  // 두 운영자가 같은 판으로 거의 동시에 화면에서 게시: 200 하나·412 하나, 412 쪽은 먼저 저장했다는 글과 [새로 읽기]
  await openHome(operatorPage);
  await openHome(commanderPage);
  await operatorPage.getByLabel('제목 (40자)').fill(`T17 ③ operator ${tag()}`);
  await operatorPage.getByLabel('게시 사유 (필수)').fill('T17 ③ operator 동시 저장');
  await commanderPage.getByLabel('제목 (40자)').fill(`T17 ③ commander ${tag()}`);
  await commanderPage.getByLabel('게시 사유 (필수)').fill('T17 ③ commander 동시 저장');
  const [opRes, cmdRes] = await Promise.all([
    operatorPage.waitForResponse(isHomePut, { timeout: 60_000 }),
    commanderPage.waitForResponse(isHomePut, { timeout: 60_000 }),
    operatorPage.getByRole('button', { name: '홈에 게시하기', exact: true }).click(),
    commanderPage.getByRole('button', { name: '홈에 게시하기', exact: true }).click(),
  ]);
  expect([opRes.status(), cmdRes.status()].sort()).toEqual([200, 412]);
  const late = opRes.status() === 412 ? operatorPage : commanderPage;
  await expect(late.getByRole('alert').filter({ hasText: '게시하지 못했습니다' })).toContainText('다른 운영자가 먼저 저장했습니다');
  await expect(late.getByRole('button', { name: '새로 읽기', exact: true })).toBeVisible();
  expect(await homeVersion(operatorPage)).toBe(v + 1);
});

test('F-03-5 T17 ④ C-T29 정상 게시는 감사 기록에 사유와 전후 차이를 남긴다', async () => {
  const label = `④ ${tag()}`;
  const base = await baseLayout(label);
  const newTitle = `T17 ${label} 새 제목`;
  const newSubtitle = `T17 ${label} 새 부제`;
  const reason = `T17 ${label} 겨울 시즌 배너로 바꿉니다`;

  await openHome(operatorPage);
  await operatorPage.getByLabel('제목 (40자)').fill(newTitle);
  await operatorPage.getByLabel('부제 (80자)').fill(newSubtitle);
  await operatorPage.getByLabel('게시 사유 (필수)').fill(reason);
  const saved = operatorPage.waitForResponse(isHomePut, { timeout: 60_000 });
  await operatorPage.getByRole('button', { name: '홈에 게시하기', exact: true }).click();
  const res = await saved;
  expect(res.status(), await res.text()).toBe(200);
  expect(await homeVersion(operatorPage)).toBe(base.version + 1);

  await expect.poll(() => auditRecords('HOME_LAYOUT_PUBLISHED').filter((r) => r.payload?.reason === reason).length, { timeout: 30_000 }).toBe(1);
  const record = auditRecords('HOME_LAYOUT_PUBLISHED').find((r) => r.payload.reason === reason);
  expect(record.payload.before).not.toEqual(record.payload.after);
  expect(record.payload.before.banners.map((b) => [b.title, b.subtitle])).toEqual([[base.banner.title, base.banner.subtitle]]);
  expect(record.payload.after.banners.map((b) => [b.title, b.subtitle])).toEqual([[newTitle, newSubtitle]]);
});

test('F-03-5 T17 ⑤ C-T29 게시 뒤 홈 피드가 캐시 수명 안에 바뀌고 웹 캐시 무효화 요청이 한 번 간다', async () => {
  const label = `⑤ ${tag()}`;
  const homeCacheCalls = async () => (await stageWebCache()).calls.filter((c) => c.method === 'POST' && c.path === '/internal/v1/home-cache');
  await baseLayout(label);
  // 첫 구성의 무효화 요청이 늦게 닿아 이번 셈에 섞이지 않게, 그 요청이 닿은 뒤에 기록을 비운다
  await expect.poll(async () => (await homeCacheCalls()).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  const before = await stageHome();
  expect(before.status).toBe(200);
  const maxAge = Number(/max-age=(\d+)/.exec(String(before.cacheControl))?.[1] ?? Number.NaN);
  expect(maxAge, `Cache-Control: ${before.cacheControl}`).toBeLessThanOrEqual(HOME_MAX_AGE_S);
  await stageWebCache({ reset: true });

  const newTitle = `T17 ${label} 홈 제목`;
  await openHome(operatorPage);
  await operatorPage.getByLabel('제목 (40자)').fill(newTitle);
  await operatorPage.getByLabel('게시 사유 (필수)').fill(`T17 ${label} 홈 피드 반영`);
  const saved = operatorPage.waitForResponse(isHomePut, { timeout: 60_000 });
  await operatorPage.getByRole('button', { name: '홈에 게시하기', exact: true }).click();
  expect((await saved).status()).toBe(200);

  // 원본(core GET /v1/home)이 캐시 수명 안에 새 제목을 낸다
  await expect.poll(async () => ((await stageHome()).body?.banners ?? []).map((b) => b.title), { timeout: maxAge * 1_000 }).toContain(newTitle);
  // 웹 홈 캐시 무효화(POST /internal/v1/home-cache, 내부 토큰)가 한 번 갔다
  await expect.poll(async () => (await homeCacheCalls()).length, { timeout: 15_000 }).toBe(1);
  expect((await homeCacheCalls()).map((c) => c.tokenOk)).toEqual([true]);
});

test('F-03-5 T17 ⑥ OPS-420 실제 자료로 공지 화면이 360·768·1024·1440에서 1·2·3·3열이고 휴대폰은 안내 카드만 보인다', async () => {
  mkdirSync(SHOT_DIR, { recursive: true });
  await baseLayout(`⑥ ${tag()}`);
  const widths = [
    [360, 1],
    [768, 2],
    [1024, 3],
    [1440, 3],
  ];
  const phoneButtons = ['새 템플릿 작성', '보내기', '홈에 게시하기', '승인'];

  /** 한 엔진에서 네 폭 × 세 탭을 본다 */
  async function check(engine, page) {
    const read = await trackSecurity(page);
    for (const [width, columns] of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const tab of ['templates', 'partner', 'home']) {
        await page.goto(`${status.previewUrl}/notices?tab=${tab}`);
        await expect(page.getByRole('heading', { name: '공지 관리' })).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('id', `nt-${tab}`);
        if (tab === 'home') {
          await expect(page.locator('[data-home-grid]')).toBeVisible();
          const count = await page.locator('[data-home-grid]').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length);
          expect(count, `${engine} ${width}px 홈 구성 열 수`).toBe(columns);
        }
        if (width === 360) {
          await expect(page.locator('[data-phone-scope]'), `${engine} ${tab} 안내 카드`).toHaveCount(1);
          await expect(page.getByText(PHONE_SCOPE_TEXT)).toBeVisible();
          for (const name of phoneButtons) await expect(page.getByRole('button', { name, exact: true }), `${engine} ${tab} [${name}]`).toHaveCount(0);
        }
        const scroll = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, inner: window.innerWidth }));
        expect(scroll.width, `${engine} ${width}px ${tab} 문서 너비 ${scroll.width} > 창 ${scroll.inner}`).toBeLessThanOrEqual(scroll.inner);
        const got = await read();
        expect(got.violations, `${engine} ${width}px ${tab} CSP·Trusted Types 위반`).toEqual([]);
        // 갈무리는 위반을 센 뒤에 찍는다. Playwright는 WebDriver BiDi(정식 Firefox)·WebKit에서 갈무리 전에 애니메이션을 맞추려고
        // 페이지 head에 <style>body {}</style>을 잠깐 넣는다(screenshotter의 shouldToggleStyleSheetToSyncAnimations, Chromium은 넣지 않고 끌 옵션도 없다).
        // 그 요소가 화면의 CSP(style-src-elem)에 막혀 화면 것이 아닌 위반으로 잡혔다. 다음 탭으로 옮기면 모은 위반은 새로 시작한다
        if (tab === 'home') await page.screenshot({ path: join(SHOT_DIR, `t17-6-${engine}-${width}.png`) });
      }
    }
  }

  // Chromium: operator 문맥의 새 페이지
  const chromiumPage = await operatorContext.newPage();
  try {
    await check('chromium', chromiumPage);
  } finally {
    await chromiumPage.close();
  }

  // Firefox: 이 PC 설정(lib/firefox.mjs)대로 따로 띄우고 operator로 실제 로그인한다
  const { channel, launchOptions, defaultBrowserType: _type, ...contextOptions } = firefoxUse();
  const ff = await firefox.launch({ ...(channel ? { channel } : {}), ...(launchOptions ?? {}) });
  try {
    const context = await ff.newContext(contextOptions);
    const page = await context.newPage();
    await signIn(page, accounts.operator, status.previewUrl);
    await check('firefox', page);
    await context.close();
  } finally {
    await ff.close();
  }
});

test('F-03-5 T17 ⑦ OPS-410 UN-16 실제 서버로 파트너 긴급 공지를 보내면 확인 창을 거쳐 발송 이력에 말머리·제목·채널·전달 상태가 보인다', async () => {
  const title = `T17 ⑦ 결제 지연 ${tag()}`;
  await operatorPage.setViewportSize({ width: 1440, height: 900 });
  await operatorPage.goto(`${status.previewUrl}/notices?tab=partner`);
  await expect(operatorPage.getByRole('heading', { name: '공지 관리' })).toBeVisible({ timeout: 30_000 });
  await operatorPage.getByLabel('대상', { exact: true }).selectOption('ALL');
  await operatorPage.getByLabel('말머리', { exact: true }).selectOption('OCCURRED');
  await operatorPage.getByLabel(/^제목 \(말머리 뒤/).fill(title);
  await operatorPage.getByLabel(/^본문/).fill('결제사 응답이 늦어 결제 완료가 지연되고 있습니다. 14시부터 지금까지 이어지며, 다음 안내는 15시입니다.');
  await expect(operatorPage.getByLabel('콘솔 팝업', { exact: true })).toBeChecked();
  await expect(operatorPage.getByLabel('이메일', { exact: true })).not.toBeChecked();
  const sent = operatorPage.waitForResponse((r) => r.url().endsWith('/v1/ops/partner-notices') && r.request().method() === 'POST', { timeout: 60_000 });
  await operatorPage.getByRole('button', { name: '보내기', exact: true }).click();
  // 누르면 대상과 채널을 보이는 확인 창이 뜨고, 확인해야 보낸다(ADR-0518 결정 9)
  const confirm = operatorPage.locator('[role="alertdialog"], [role="dialog"]').filter({ hasText: title });
  await expect(confirm).toContainText('전체 파트너');
  await expect(confirm).toContainText('콘솔 팝업');
  await confirm.getByRole('button', { name: /보내|보냅/ }).click();
  const res = await sent;
  expect(res.status(), await res.text()).toBe(202);

  // 발송 이력 표의 첫 줄(최신)이 이 공지다: 말머리·제목·채널·보낸 시각·전달 상태(core-svc가 없는 무대에서는 보내는 중으로 남는다)
  const history = operatorPage.getByRole('table', { name: /발송 이력/ });
  // 첫 줄이라는 차례 자체가 확인할 값이라 first()를 쓴다
  const firstRow = history.locator('tbody > tr').first();
  await expect(firstRow.getByRole('cell')).toHaveText(['[발생]', new RegExp(title), '콘솔 팝업', /\d{2}:\d{2}/, /보내는 중|\d+곳에 보냄/]);
  // 보낸 사람은 표에 칸이 없어 같은 목록 API로 본다
  const list = await api(operatorPage, 'GET', '/v1/ops/partner-notices?limit=100');
  expect(list.status).toBe(200);
  expect(list.body.items[0]).toMatchObject({ title, phase: 'OCCURRED', targetKind: 'ALL', channels: ['CONSOLE_POPUP'], sentBy: { adminAccountId: accounts.operator.id, role: 'operator' } });
});
