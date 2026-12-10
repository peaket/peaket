// F-04-15-stage SCR-046 부정 예매 조치 승인 화면 시험(LCH-310, C-T64·C-T66·C-T73).
// 실제 무대(tools/web-checks/console-commands/stage.mjs + PEAKET_CONSOLE_STAGE_FRAUD=1)의 ops-svc·identity-svc·PostgreSQL을 그대로 쓴다.
// 정본: docs/review/plans/F-04-15-stage.md §4.3, docs/design/d5-screen-blueprint.md §7.7(3482~3512),
// docs/features/control-tower.md:435~445·:558~567, docs/api/openapi.yaml ApprovalRequest.
// 브라우저 시간대는 UTC다. KST 기대 글은 시험이 DB 값에서 Asia/Seoul로 직접 만든다(고정 문자열을 심지 않는다).
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { installPasskey, signIn } from './accounts.mjs';
import { STAGE_URL, stageStatus } from './stage-client.mjs';
import { reauthenticate } from './ui.mjs';

const REASON = '요약에서 같은 기기·결제 수단이 겹치는 것을 확인해 승인합니다';
const CANCEL_TEXT = '승인하면 운영자 취소로 환급하고(공제 없음) 좌석은 정가 재판매로 돌립니다. 실행된 취소는 되돌릴 수 없습니다';
const RESTRICT_TEXT = '승인하면 탈퇴 대조값을 남기고 대기열·구매 두 곳에 예매 제한을 겁니다. 세 곳 반영이 끝나야 완료입니다';

let status;

const kstFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const kst = (iso) => {
  const p = {};
  for (const x of kstFormat.formatToParts(new Date(iso))) p[x.type] = x.value;
  return `${p.month}/${p.day}(${p.weekday}) ${p.hour}:${p.minute} KST`;
};

const psql = (db, q) => {
  const id = status.postgres?.containerId;
  if (!id) throw new Error('무대 PostgreSQL 컨테이너가 없다(status.postgres.containerId)');
  return execFileSync('docker', ['exec', id, 'psql', '-U', 'postgres', '-d', db, '-tAc', q], { encoding: 'utf8' }).trim();
};
const isoOf = (db, q) => psql(db, q);
const approvalDb = (approvalId, col) => isoOf('ops', `select to_char(${col} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from approval_request where id = '${approvalId}'`);
const caseDb = (caseId, col) => isoOf('ops', `select to_char(${col} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from fraud_case where id = '${caseId}'`);
const approvalStatus = (approvalId) => psql('ops', `select status from approval_request where id = '${approvalId}'`);
const viewCount = (approvalId) => Number(psql('ops', `select count(*) from approval_summary_view where approval_id = '${approvalId}'`));
const viewAt = (approvalId, accountId) => isoOf('ops', `select to_char(first_viewed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from approval_summary_view where approval_id = '${approvalId}' and admin_account_id = '${accountId}'`);
const eventCount = (caseId, kind) => Number(psql('ops', `select count(*) from fraud_case_event where case_id = '${caseId}' and kind = '${kind}'`));

async function seedFraud(tag, variants) {
  const r = await fetch(`${STAGE_URL}/stage/fraud/seed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tag, variants }),
  });
  const text = await r.text();
  expect(r.status, text).toBe(200);
  const body = JSON.parse(text);
  return body;
}

// RV-04: 시험이 일부러 낸 실패 응답만 시험별 expected에 적는다(계획 §4.3 "일부러 낸 409·403은 그 경로만 허용").
// expected가 비면 어떤 4xx 콘솔 오류도 실패다. ⑯의 승인 POST 409 하나만 허용한다.
const consoleIssues = (page, expected = []) => {
  const issues = [];
  page.on('pageerror', (e) => issues.push(`pageerror: ${String(e)}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    const url = m.location()?.url ?? '';
    const intentional = text.startsWith('Failed to load resource') && expected.some((x) => x.path.test(url) && text.includes(`status of ${x.status}`));
    if (intentional) return;
    issues.push(`${text} @ ${url}`);
  });
  return issues;
};

/** ⑯이 장애 주입으로 일부러 내는 승인 POST 409 하나. 다른 경로·다른 상태의 콘솔 오류는 숨기지 않는다 */
const APPROVAL_POST_409 = [{ path: /\/v1\/ops\/approval-requests\/[^/]+\/approvals$/, status: 409 }];

const assertNoSecrets = async (page) => {
  const all = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  expect(all).not.toContain(REASON);
  expect(all).not.toMatch(/[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/);
};

const openDetail = async (page, approvalId) => {
  await page.goto(`${status.previewUrl}/cs/approvals`);
  await expect(page.getByText(approvalId)).toBeVisible({ timeout: 30_000 });
  await page.goto(`${status.previewUrl}/cs/approvals/${approvalId}`);
  await expect(page.locator('#fa-req')).toBeVisible({ timeout: 30_000 });
};

const signInCommander = async (page, account) => {
  await signIn(page, account, status.previewUrl);
  await installPasskey(page, account);
};

const approveButton = (page) => page.locator('#fa-act button.btn-primary');

test.beforeAll(async () => {
  status = await stageStatus();
  expect(status.fraud, 'PEAKET_CONSOLE_STAGE_FRAUD=1 무대가 아니다').toMatchObject({ enabled: true, ready: true });
  expect(status.fraud.purchaseGrpc).toBeTruthy();
  expect(status.fraud.queueGrpc).toBeTruthy();
  expect(status.fraud.accounts).toEqual(expect.arrayContaining(['investigator', 'commander2']));
  expect(status.postgres?.containerId).toBeTruthy();
});

test('LCH-310-S ⑬ C-T66 첫 열람과 KST', async ({ page }) => {
  const issues = consoleIssues(page);
  const seeded = await seedFraud('lch310-s13', ['restrict']);
  const approval = seeded.approvals[0];
  const commander = status.accounts.commander;
  await signIn(page, commander, status.previewUrl);
  await openDetail(page, approval.approvalId);

  const sum = page.locator('#fa-sum');
  await expect(sum).toContainText('구매 7 / 한도 2', { timeout: 30_000 });
  await expect(sum).toContainText('보통');
  await expect(sum).toContainText('기기·결제 수단');
  await expect(page.locator('#fa-sum')).not.toContainText('한도 4');
  await expect(page.locator('#fa-sum')).not.toContainText('높음');
  const firstView = viewAt(approval.approvalId, commander.id);
  expect(firstView).toMatch(/Z$/);
  await expect(sum).toContainText(kst(firstView));
  const requested = approvalDb(approval.approvalId, 'created_at');
  const due = approvalDb(approval.approvalId, 'due_at');
  await expect(page.locator('#fa-req')).toContainText(kst(requested));
  await expect(page.locator('#fa-req')).toContainText(kst(due));
  // UTC 날짜와 KST 날짜가 다른 시각이다(15:30 UTC = 다음 날 00:30 KST)
  expect(new Date(requested).getUTCDate()).not.toBe(new Date(new Date(requested).getTime() + 9 * 3_600_000).getUTCDate());
  await expect(page.getByRole('link', { name: /사건 작업대/ })).toHaveCount(0);

  await page.reload();
  await expect(page.locator('#fa-sum')).toContainText(kst(firstView), { timeout: 30_000 });
  expect(viewCount(approval.approvalId)).toBe(1);
  expect(issues, issues.join('\n')).toEqual([]);
  await assertNoSecrets(page);
});

test('LCH-310-S ⑭ C-T73 ② 다른 commander의 열람', async ({ browser }) => {
  const seeded = await seedFraud('lch310-s14', ['restrict']);
  const approval = seeded.approvals[0];
  const commander = status.accounts.commander;
  const commander2 = status.accounts.commander2;

  const context2 = await browser.newContext({ timezoneId: 'UTC' });
  const page2 = await context2.newPage();
  const issues2 = consoleIssues(page2);
  await signIn(page2, commander2, status.previewUrl);
  await page2.goto(`${status.previewUrl}/cs/approvals/${approval.approvalId}`);
  await expect(page2.locator('#fa-sum')).toContainText('요약을 처음 연 시각', { timeout: 30_000 });
  const t1 = viewAt(approval.approvalId, commander2.id);
  expect(t1).toMatch(/Z$/);
  await expect(page2.locator('#fa-sum')).toContainText(kst(t1));

  // 표시 분(minute)이 달라지도록 다음 분 경계를 조건으로 기다린다(고정 대기 아님)
  const nextMinute = (Math.floor(Date.parse(t1) / 60_000) + 1) * 60_000 + 1_000;
  await expect.poll(async () => Date.now(), { timeout: 120_000, intervals: [1_000] }).toBeGreaterThan(nextMinute);

  const context1 = await browser.newContext({ timezoneId: 'UTC' });
  const page1 = await context1.newPage();
  const issues1 = consoleIssues(page1);
  await signIn(page1, commander, status.previewUrl);
  await page1.goto(`${status.previewUrl}/cs/approvals/${approval.approvalId}`);
  await expect(page1.locator('#fa-sum')).toContainText('요약을 처음 연 시각', { timeout: 30_000 });
  const t2 = viewAt(approval.approvalId, commander.id);
  expect(t2).toMatch(/Z$/);
  expect(t2).not.toBe(t1);
  expect(Date.parse(t2)).toBeGreaterThan(Date.parse(t1));
  await expect(page1.locator('#fa-sum')).toContainText(kst(t2));
  await expect(page2.locator('#fa-sum')).toContainText(kst(t1));
  expect(kst(t1)).not.toBe(kst(t2));
  expect(viewCount(approval.approvalId)).toBe(2);
  expect([...issues1, ...issues2]).toEqual([]);
  await assertNoSecrets(page1);
  await assertNoSecrets(page2);
  await context1.close();
  await context2.close();
});

test('LCH-310-S ⑮ C-T64 요청자 본인', async ({ page }) => {
  const issues = consoleIssues(page);
  const seeded = await seedFraud('lch310-s15', ['own']);
  const approval = seeded.approvals[0];
  const commander = status.accounts.commander;
  await signIn(page, commander, status.previewUrl);
  await openDetail(page, approval.approvalId);

  await expect(approveButton(page)).toBeDisabled({ timeout: 30_000 });
  await expect(page.locator('#fa-why')).toHaveText('요청한 분은 승인할 수 없습니다');
  expect(viewCount(approval.approvalId)).toBe(0);
  expect(issues, issues.join('\n')).toEqual([]);
  await assertNoSecrets(page);
});

test('LCH-310-S ⑯ 409 다시 불러오기', async ({ page }) => {
  const issues = consoleIssues(page, APPROVAL_POST_409);
  const seeded = await seedFraud('lch310-s16', ['restrict']);
  const approval = seeded.approvals[0];
  const commander = status.accounts.commander;
  await signInCommander(page, commander);
  await openDetail(page, approval.approvalId);
  const sum = page.locator('#fa-sum');
  await expect(sum).toContainText('요약을 처음 연 시각', { timeout: 30_000 });
  const oldView = viewAt(approval.approvalId, commander.id);
  expect(oldView).toMatch(/Z$/);

  // 장애 주입: 그 사람의 첫 열람 행만 지운다(서버가 409 fraud-summary-not-viewed를 내게)
  psql('ops', `delete from approval_summary_view where approval_id = '${approval.approvalId}' and admin_account_id = '${commander.id}'`);
  expect(viewCount(approval.approvalId)).toBe(0);
  await page.locator('#fa-act textarea').fill(REASON);
  await approveButton(page).click();
  await reauthenticate(page, commander);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('요약', { timeout: 30_000 });
  const retry = alert.getByRole('button', { name: '요약 다시 불러오기', exact: true });
  await expect(retry).toBeVisible();

  await retry.click();
  await expect(page.locator('#fa-act textarea')).toHaveValue(REASON);
  const newView = viewAt(approval.approvalId, commander.id);
  expect(newView).toMatch(/Z$/);
  expect(Date.parse(newView)).toBeGreaterThan(Date.parse(oldView));
  await expect(sum).toContainText(kst(newView), { timeout: 30_000 });

  await approveButton(page).click();
  await reauthenticate(page, commander);
  await expect.poll(async () => approvalStatus(approval.approvalId), { timeout: 30_000, intervals: [500] }).toBe('DONE');
  await expect(page.locator('#fa-req')).toContainText('승인됨');
  expect(issues, issues.join('\n')).toEqual([]);
  await assertNoSecrets(page);
});

test('LCH-310-S ⑰ C-T66 재인증 대화상자로 범위 줄여 승인 → 완료', async ({ page }) => {
  const issues = consoleIssues(page);
  const seeded = await seedFraud('lch310-s17', ['restrict']);
  const approval = seeded.approvals[0];
  const commander = status.accounts.commander;
  await signInCommander(page, commander);
  await openDetail(page, approval.approvalId);
  await expect(page.locator('#fa-sum')).toContainText('구매 7 / 한도 2', { timeout: 30_000 });
  const firstView = viewAt(approval.approvalId, commander.id);
  const accountIds = JSON.parse(psql('ops', `select detail::text from fraud_case_event where case_id = '${approval.caseId}' and kind = 'ACTION_REQUESTED'`)).accountIds;
  const [keep, drop] = accountIds;

  await page.getByLabel(/계정 1/).uncheck();
  await page.locator('#fa-act textarea').fill(REASON);
  await expect(approveButton(page)).toBeEnabled();
  await page.getByLabel(/계정 2/).uncheck();
  await expect(page.locator('#fa-why')).toHaveText('모두 빼려면 반려해 주세요');
  await expect(approveButton(page)).toBeDisabled();
  await page.getByLabel(/계정 1/).check();
  await expect(approveButton(page)).toBeEnabled();

  await approveButton(page).click();
  await reauthenticate(page, commander);
  await expect.poll(async () => approvalStatus(approval.approvalId), { timeout: 30_000, intervals: [500] }).toBe('DONE');
  await expect(page.getByText(RESTRICT_TEXT, { exact: true })).toBeVisible();
  await expect(page.getByText(CANCEL_TEXT, { exact: true })).toHaveCount(0);
  await expect(page.locator('#fa-req')).toContainText('승인됨');

  const detail = psql('ops', `select note || '|' || coalesce(detail->'excludedAccounts'->>0,'') || '|' || coalesce(detail->>'summaryViewedAt','') from fraud_case_event where case_id = '${approval.caseId}' and kind = 'ACTION_APPROVED'`);
  const [note, excluded, viewedAt] = detail.split('|');
  expect(note).toBe(REASON);
  expect(excluded).toBe(drop);
  expect(viewedAt).toBe(firstView);
  expect(psql('identity', `select state from restricted_ci_hold where fraud_case_id = '${approval.caseId}' and source_account_id = '${keep}'`)).toBe('RESTRICTED');
  expect(psql('identity', `select count(*) from restricted_ci_hold where fraud_case_id = '${approval.caseId}' and source_account_id = '${drop}'`)).toBe('0');
  expect(psql('ops', `select string_agg(target || ':' || state, ',' order by target) from booking_restriction_dispatch where account_id = '${keep}'`)).toBe('PURCHASE:APPLIED,QUEUE:APPLIED');
  expect(psql('ops', `select count(*) from booking_restriction_dispatch where account_id = '${drop}'`)).toBe('0');
  expect(issues, issues.join('\n')).toEqual([]);
  await assertNoSecrets(page);
});

test('LCH-310-S ⑱ 표 취소 실행 실패 표시와 다시 실행', async ({ page }) => {
  const issues = consoleIssues(page);
  const seeded = await seedFraud('lch310-s18', ['cancel']);
  const approval = seeded.approvals[0];
  const commander = status.accounts.commander;
  await signInCommander(page, commander);
  await openDetail(page, approval.approvalId);
  await page.locator('#fa-act textarea').fill(REASON);
  await approveButton(page).click();
  await reauthenticate(page, commander);
  await expect.poll(async () => approvalStatus(approval.approvalId), { timeout: 30_000, intervals: [500] }).toBe('FAILED');
  await expect(page.locator('#fa-req')).toContainText('실행 실패');
  await expect(approveButton(page)).toBeEnabled();

  const before = eventCount(approval.caseId, 'ACTION_FAILED');
  await approveButton(page).click();
  await reauthenticate(page, commander);
  await expect.poll(async () => eventCount(approval.caseId, 'ACTION_FAILED'), { timeout: 30_000, intervals: [500] }).toBe(before + 1);
  expect(approvalStatus(approval.approvalId)).toBe('FAILED');
  expect(eventCount(approval.caseId, 'ACTION_FAILED')).toBe(2);
  expect(issues, issues.join('\n')).toEqual([]);
  await assertNoSecrets(page);
});

test('F04C ⑦ LCH-310-S ⑲ 실행 실패 승인은 목록에서 다시 찾아 상세로 돌아온다', async ({ page }) => {
  // IR-05: FAILED가 된 업무가 부정 예매 목록에서 사라지면 상세 주소를 아는 사람만 다시 실행할 수 있다.
  // 목록은 승인 대기와 실행 실패를 함께 읽고, 실패 줄은 안내 글과 상세 링크를 단다.
  const issues = consoleIssues(page);
  const seeded = await seedFraud('f04c-7', ['cancel']);
  const approval = seeded.approvals[0];
  const commander = status.accounts.commander;
  await signInCommander(page, commander);
  await openDetail(page, approval.approvalId);
  await page.locator('#fa-act textarea').fill(REASON);
  await approveButton(page).click();
  await reauthenticate(page, commander);
  await expect.poll(async () => approvalStatus(approval.approvalId), { timeout: 30_000, intervals: [500] }).toBe('FAILED');

  // 부정 예매 목록(승인 업무 화면 위)에 실행 실패 줄이 남고, 상태 라벨·다시 실행 안내·상세 링크가 함께 보인다.
  const row = page.locator('li', { hasText: approval.approvalId });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText('실행 실패');
  await expect(row).toContainText('상세에서 원인을 고친 뒤 같은 승인으로 다시 실행합니다');
  const detailLink = row.getByRole('link', { name: approval.approvalId });
  await expect(detailLink).toHaveAttribute('href', `/cs/approvals/${approval.approvalId}`);

  // 일반 승인 업무 목록에서도 같은 승인을 찾아 상세로 돌아온다.
  await page.goto(`${status.previewUrl}/cs/approvals`);
  const listed = page.locator('li', { hasText: approval.approvalId });
  await expect(listed).toBeVisible({ timeout: 30_000 });
  await listed.getByRole('link', { name: approval.approvalId }).click();
  await expect(page).toHaveURL(new RegExp(`/cs/approvals/${approval.approvalId}$`));
  await expect(page.locator('#fa-req')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#fa-req')).toContainText('실행 실패');
  expect(issues, issues.join('\n')).toEqual([]);
  await assertNoSecrets(page);
});
