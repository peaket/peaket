// F-03-7 T2 데이터가 있는 /audit·/compliance 실제 서버 확인(SCR-031·032, d5 §7.4·§7.5).
// 무대: console-commands/stage.mjs — 실제 PostgreSQL·identity-svc·ops-svc·bundle, 운영 빌드 콘솔 미리보기.
// 픽스처는 이 파일의 beforeAll에서만 만든다: 명령 원장·체크포인트는 실제 REST(commander), 통보·자료 요청·보안 사고는
// 실제 REST(operator), 접속기록 점검은 생성 REST가 없어 무대 PostgreSQL(docker-2의 gate-f034 컨테이너)에 SQL로 넣는다.
// 서비스 코드에 시험용 분기를 넣지 않는다.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from './accounts.mjs';
import { badge, complianceDetail, complianceList, confirmDialog, factOf, findingCard } from './compliance-ui.mjs';
import { stageStatus } from './stage-client.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-7/', import.meta.url));
const OPS_DIR = fileURLToPath(new URL('../../../services/ops-svc/', import.meta.url));
const API_TIMEOUT = 30_000;

let status;
let fixtures;
let commanderPage;
let operatorPage;
let viewerPage;
let commanderContext;
let operatorContext;
let viewerContext;
const consoleErrors = new Map();

const kstPeriod = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}`;
};

const monthBounds = (period) => {
  const [year, month] = period.split('-').map(Number);
  const offset = 9 * 60 * 60_000;
  return {
    from: new Date(Date.UTC(year, month - 1, 1) - offset).toISOString(),
    to: new Date().toISOString(),
    due: new Date(Date.UTC(year, month, 1) - offset - 1_000).toISOString(),
  };
};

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

function track(page, name) {
  const errors = [];
  consoleErrors.set(name, errors);
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

function resetErrors(name) {
  consoleErrors.get(name)?.splice(0);
}

function errorsOf(name) {
  return consoleErrors.get(name) ?? [];
}

async function newSignedPage(browser, account, name) {
  const context = await browser.newContext();
  const page = await context.newPage();
  track(page, name);
  await signIn(page, account, status.previewUrl);
  return { context, page };
}

/** 감사 기록 표에서 그 사유의 줄. 상세는 줄의 명령 이름 단추가 연다 */
const auditRow = (page, reason) => page.locator('section[aria-labelledby="audit-list-h"]').getByRole('row').filter({ hasText: reason });
const openAuditRow = (row) => row.getByRole('button').click();

async function waitCommandState(page, commandId, states, timeoutMs) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const r = await api(page, 'GET', `/v1/ops/commands/${commandId}`);
    if (r.status === 200 && states.includes(r.body.state)) return r.body;
    if (Date.now() > until) throw new Error(`명령 ${commandId}가 ${states.join('·')}에 이르지 않았다: ${r.status} ${JSON.stringify(r.body)}`);
    await page.waitForTimeout(300);
  }
}

async function makeFixtures(prefix) {
  const tag = `${prefix}-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const now = new Date();
  const due = new Date(now.getTime() + 48 * 60 * 60_000);
  const psql = (text) => execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', 'ops', '-tAc', text], { encoding: 'utf8' });
  const sqlId = (text) => {
    // -tAc도 INSERT ... RETURNING 뒤에 명령 태그(INSERT 0 1)를 한 줄 더 낸다. UUID 줄만 고른다.
    const out = psql(text);
    return out.split(/\r?\n/).map((line) => line.trim()).find((line) => /^[0-9a-f-]{36}$/.test(line)) ?? '';
  };
  // 지난 실행의 사고를 지워 목록에서 이번 픽스처를 바로 고를 수 있게 한다(무대 DB는 실행마다 버려진다).
  // 접속기록 점검은 달마다 하나라, 앞 엔진이 완료한 이번 달 점검도 지워야 다음 엔진이 완료를 눌러 볼 수 있다.
  psql('delete from incident_filing; delete from security_incident; delete from access_finding; delete from access_review');

  // ① 감사 원장: 실제 명령 1 접수(commander). 응답이 오면 감사 체인이 함께 커밋된다.
  const commandReason = `F-03-7 T2 ${tag} 감사 원장 명령 1`;
  const command = await api(commanderPage, 'POST', '/v1/ops/commands', {
    type: 'ADMISSION_TARGET',
    reason: commandReason,
    params: { eventId: randomUUID(), target: 3000 },
  }, { 'Idempotency-Key': randomUUID() });
  expect(command.status, JSON.stringify(command.body)).toBe(201);
  await waitCommandState(commanderPage, command.body.commandId, ['ACKED', 'FAILED'], 20_000);

  // ② 체크포인트: 실제 POST /v1/ops/audit-checkpoints(commander). 서명·게시는 다음 게시 작업 몫이라 '검증 대기'가 정상이다.
  const checkpointReason = `F-03-7 T2 ${tag} 수동 체크포인트`;
  const checkpoint = await api(commanderPage, 'POST', '/v1/ops/audit-checkpoints', { reason: checkpointReason });
  expect(checkpoint.status, JSON.stringify(checkpoint.body)).toBe(201);

  // ③ 통보·자료 요청·보안 사고: 실제 REST(operator).
  const noticeAgency = `F-03-7 ${tag} 신고기관`;
  const notice = await api(operatorPage, 'POST', '/v1/ops/compliance/notices', {
    requester: 'POLICE',
    agencyName: noticeAgency,
    receivedAt: now.toISOString(),
    deadline: 'H24',
    reviewIds: [randomUUID()],
    summary: `F-03-7 T2 ${tag} 통보 요약`,
  }, { 'Idempotency-Key': randomUUID() });
  expect(notice.status, JSON.stringify(notice.body)).toBe(201);

  const requestAgency = `F-03-7 ${tag} 수사기관`;
  const request = await api(operatorPage, 'POST', '/v1/ops/compliance/data-requests', {
    requester: 'AGENCY',
    agencyName: requestAgency,
    kind: 'REPORT',
    receivedAt: now.toISOString(),
    dueAt: due.toISOString(),
    legalBasis: '공연법 제4조의3',
    purpose: `F-03-7 T2 ${tag} 부정 예매 조사`,
    subjects: [{ kind: 'ACCOUNT_ID', value: `fan-${tag}` }],
    dataItems: ['BOOKINGS', 'ACCESS_LOGS'],
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
  }, { 'Idempotency-Key': randomUUID() });
  expect(request.status, JSON.stringify(request.body)).toBe(201);

  const incidentSummary = `F-03-7 T2 ${tag} 보안 사고 요약`;
  const incident = await api(operatorPage, 'POST', '/v1/ops/compliance/incidents', {
    kind: 'PERSONAL_DATA_POSSIBLE',
    awareAt: now.toISOString(),
    affectedCount: 1200,
    sensitiveOrUnique: false,
    externalAccess: true,
    summary: incidentSummary,
  }, { 'Idempotency-Key': randomUUID() });
  expect(incident.status, JSON.stringify(incident.body)).toBe(201);

  // ④ 접속기록 점검·이상 건: 생성 REST가 없어 무대 DB에 마이그레이션 스키마대로 넣는다.
  const period = kstPeriod();
  const bounds = monthBounds(period);
  const esc = (v) => String(v).replaceAll("'", "''");
  const reviewId = sqlId(
    `insert into access_review (id, period, window_from, window_to, reviewer, due_at, version, created_at, updated_at)
     values ('${randomUUID()}', '${esc(period)}', '${esc(bounds.from)}', '${esc(bounds.to)}', '${status.accounts.commander.id}', '${esc(bounds.due)}', 1, now(), now())
     on conflict (period) do update set updated_at = access_review.updated_at
     returning id`,
  );
  expect(reviewId).toMatch(/^[0-9a-f-]{36}$/);
  // 점검 대상 계정은 실행마다 새 UUID다(unique (review_id, rule, subject_account_id)를 지키고, commander 본인이 아니게 한다).
  const findingSubject = randomUUID();
  const findingId = sqlId(
    `insert into access_finding (id, review_id, rule, subject_account_id, detected_at, version, created_at, updated_at)
     values ('${randomUUID()}', '${reviewId}', 'REPEAT_DOWNLOAD', '${findingSubject}', now(), 1, now(), now())
     returning id`,
  );
  expect(findingId).toMatch(/^[0-9a-f-]{36}$/);

  return {
    tag,
    commandReason,
    commandId: command.body.commandId,
    checkpointReason,
    checkpointId: checkpoint.body.checkpointId,
    noticeAgency,
    noticeId: notice.body.noticeId,
    requestAgency,
    requestId: request.body.requestId,
    incidentSummary,
    incidentId: incident.body.incidentId,
    period,
    reviewId,
    findingId,
    findingSubject,
  };
}

test.beforeAll(async ({ browser }) => {
  status = await stageStatus();
  const { commander, operator, viewer } = status.accounts;
  const [c, o, v] = await Promise.all([
    newSignedPage(browser, commander, 'commander'),
    newSignedPage(browser, operator, 'operator'),
    newSignedPage(browser, viewer, 'viewer'),
  ]);
  commanderContext = c.context;
  commanderPage = c.page;
  operatorContext = o.context;
  operatorPage = o.page;
  viewerContext = v.context;
  viewerPage = v.page;
  fixtures = await makeFixtures(browser.browserType().name());
});

test.afterAll(async () => {
  await commanderContext?.close();
  await operatorContext?.close();
  await viewerContext?.close();
});

test.describe.serial('F-03-7 T2 데이터 있는 감사·법정 조치', () => {
  test('F-03-7 T2-1 /audit: 명령 원장 행·상세, 체크포인트, 리플레이가 실제 데이터로 그려진다', async () => {
    resetErrors('commander');
    const commands = commanderPage.waitForResponse((r) => r.url().includes('/v1/ops/commands?') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
    const checkpoints = commanderPage.waitForResponse((r) => r.url().includes('/v1/ops/audit-checkpoints') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
    await commanderPage.goto(`${status.previewUrl}/audit`);
    await commands;
    await checkpoints;

    await expect(commanderPage.getByRole('heading', { name: '감사 로그·인시던트 리플레이' })).toBeVisible();
    const row = auditRow(commanderPage, fixtures.commandReason);
    await expect(row).toBeVisible({ timeout: API_TIMEOUT });
    await openAuditRow(row);

    const detail = commanderPage.locator('section[aria-labelledby="audit-detail-h"]');
    await expect(detail.getByRole('heading', { name: '동시 예매 인원', exact: true })).toBeVisible({ timeout: API_TIMEOUT });
    await expect(detail).toContainText(fixtures.commandReason);
    await expect(detail).toContainText('3,000명');
    await expect(detail.locator('.badge').filter({ hasText: '적용 확인' })).toHaveCount(1);

    // 체크포인트가 실제로 있고, 서명·게시 전이라 '게시 대기'다. '공개 체크포인트가 아직 없습니다'가 아니다.
    await expect(commanderPage.getByText('공개 체크포인트가 아직 없습니다')).toHaveCount(0);
    await expect(commanderPage.getByRole('status').filter({ hasText: '게시 대기' })).toContainText('서명과 게시를 기다리고 있습니다. 내용 검증은 통과했습니다.');

    const replay = commanderPage.locator('section[aria-labelledby="replay-h"]');
    await expect(replay).toContainText('인시던트 리플레이');
    await expect(replay).toContainText('체크포인트');
    await expect(replay.getByText('0개 사건', { exact: true })).toHaveCount(0);

    await commanderPage.screenshot({ path: `${SHOT_DIR}scr031-audit-data-${test.info().project.name}.png`, fullPage: true });

    await replay.getByRole('button', { name: '재생', exact: true }).click();
    await expect(replay.getByRole('button', { name: '일시정지', exact: true })).toBeVisible();
    await replay.getByRole('button', { name: '일시정지', exact: true }).click();
    expect(errorsOf('commander'), JSON.stringify(errorsOf('commander'))).toEqual([]);
  });

  test('F-03-7 T2-2 /compliance?tab=requests: 통보·자료 요청 목록과 상세가 실제 응답으로 그려진다', async () => {
    resetErrors('operator');
    const notices = operatorPage.waitForResponse((r) => r.url().includes('/v1/ops/compliance/notices') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
    const requests = operatorPage.waitForResponse((r) => r.url().includes('/v1/ops/compliance/data-requests') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
    await operatorPage.goto(`${status.previewUrl}/compliance?tab=requests`);
    await Promise.all([notices, requests]);

    const list = complianceList(operatorPage);
    const detail = complianceDetail(operatorPage);
    await expect(list.getByRole('button').filter({ hasText: fixtures.noticeAgency })).toBeVisible({ timeout: API_TIMEOUT });
    await expect(list.getByRole('button').filter({ hasText: fixtures.requestAgency })).toBeVisible();

    await list.getByRole('button').filter({ hasText: fixtures.noticeAgency }).click();
    await expect(detail).toContainText(fixtures.noticeAgency);
    await expect(detail).toContainText(`F-03-7 T2 ${fixtures.tag} 통보 요약`);
    await expect(detail).toContainText('대상 게시물');
    await expect(detail).toContainText('처리 기한');

    await list.getByRole('button').filter({ hasText: fixtures.requestAgency }).click();
    await expect(detail).toContainText(fixtures.requestAgency);
    await expect(detail).toContainText('공연법 제4조의3');
    await expect(detail).toContainText(`F-03-7 T2 ${fixtures.tag} 부정 예매 조사`);
    await expect(detail).toContainText('최소 범위 추출');
    await expect(detail).toContainText('예매 내역');

    await operatorPage.screenshot({ path: `${SHOT_DIR}scr032-compliance-requests-${test.info().project.name}.png`, fullPage: true });
    expect(errorsOf('operator'), JSON.stringify(errorsOf('operator'))).toEqual([]);
  });

  test('F-03-7 T2-3 /compliance?tab=incidents: 보안 사고 상세에서 commander가 해당 판단을 기록한다', async () => {
    resetErrors('commander');
    await commanderPage.goto(`${status.previewUrl}/compliance?tab=incidents`);
    const list = complianceList(commanderPage);
    const detail = complianceDetail(commanderPage);
    const rows = list.getByRole('listitem').getByRole('button');
    await expect(rows.first()).toBeVisible({ timeout: API_TIMEOUT });
    const count = await rows.count();
    let found = false;
    for (let i = 0; i < count; i += 1) {
      await rows.nth(i).click();
      // 상세를 읽는 동안의 글까지 사라져야 고른 건의 내용이다
      await expect(detail).not.toContainText(/목록에서 건을 고르세요|상세를 불러오는 중/, { timeout: API_TIMEOUT });
      if ((await detail.textContent())?.includes(fixtures.incidentSummary)) {
        found = true;
        break;
      }
    }
    expect(found, '픽스처 보안 사고를 목록에서 열지 못했다').toBe(true);

    await expect(detail).toContainText('의무별 기한');
    const filing = detail.getByRole('button', { name: '신고·통지 기록 추가하기', exact: true });
    await expect(filing).toHaveCount(0);
    await expect(detail).toContainText('총괄 책임자가 해당 판단을 기록한 뒤에 신고·통지를 기록할 수 있습니다.');

    await detail.getByLabel('판단 사유').fill(`F-03-7 T2 ${fixtures.tag} 해당 판단 사유`);
    const determined = commanderPage.waitForResponse((r) => r.url().includes('/determination') && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    await detail.getByRole('button', { name: '판단을 기록합니다', exact: true }).click();
    const confirm = confirmDialog(commanderPage, '해당 판단을 기록합니다');
    await expect(confirm).toContainText('판단: 해당함');
    await confirm.getByRole('button', { name: '이대로 기록합니다', exact: true }).click();
    expect((await determined).status()).toBe(200);
    await expect(commanderPage.getByRole('status').filter({ hasText: '해당 판단을 기록했습니다' })).toBeVisible({ timeout: API_TIMEOUT });
    await expect(factOf(detail, '판단')).toHaveText('해당함');
    await expect(filing).toBeEnabled();

    await commanderPage.screenshot({ path: `${SHOT_DIR}scr032-compliance-incidents-${test.info().project.name}.png`, fullPage: true });
    expect(errorsOf('commander'), JSON.stringify(errorsOf('commander'))).toEqual([]);
  });

  test('F-03-7 T2-4 /compliance?tab=access-reviews: 점검 목록·이상 건이 실제 필드로 보이고 commander가 사유를 기록해 종결한다', async () => {
    resetErrors('commander');
    await commanderPage.goto(`${status.previewUrl}/compliance?tab=access-reviews`);
    const list = complianceList(commanderPage);
    const detail = complianceDetail(commanderPage);
    const reviewRow = list.getByRole('button').filter({ hasText: fixtures.period });
    await expect(reviewRow).toBeVisible({ timeout: API_TIMEOUT });
    await reviewRow.click();

    await expect(detail).toContainText(`접속기록 정기 점검 ${fixtures.period}`);
    // 서버 AccessFindingView의 rule·subjectAccountId·closedAt이 화면 필드로 그려져야 한다.
    const card = findingCard(detail, '반복 다운로드', fixtures.findingSubject);
    await expect(card).toHaveCount(1, { timeout: API_TIMEOUT });
    const reason = `F-03-7 T2 ${fixtures.tag} 확인 사유`;
    await card.getByLabel('확인한 사유(소명)').fill(reason);
    await card.getByLabel('사후조치').selectOption('REPORTED');
    const resolved = commanderPage.waitForResponse((r) => r.url().includes('/resolution') && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    await card.getByRole('button', { name: '이상 건 종결', exact: true }).click();
    expect((await resolved).status()).toBe(200);
    await expect(commanderPage.getByText('이상 건을 종결했습니다', { exact: false })).toBeVisible({ timeout: API_TIMEOUT });
    await expect(badge(card, '종결')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(factOf(card, '확인한 사유')).toHaveText(reason);
    await expect(factOf(card, '사후조치')).toHaveText('보고');

    const completed = commanderPage.waitForResponse((r) => r.url().includes('/completion') && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    await detail.getByRole('button', { name: '월 정기 점검 완료', exact: true }).click();
    const confirm = confirmDialog(commanderPage, `${fixtures.period} 정기 점검을 완료합니다`);
    await expect(confirm).toContainText('이상 건을 모두 종결했습니다.');
    await confirm.getByRole('button', { name: '점검을 완료합니다', exact: true }).click();
    expect((await completed).status()).toBe(200);
    await expect(commanderPage.getByText('월 정기 점검을 완료로 기록했습니다', { exact: false })).toBeVisible({ timeout: API_TIMEOUT });
    await expect(badge(detail, '완료')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(badge(reviewRow, '완료')).toBeVisible({ timeout: API_TIMEOUT });

    await commanderPage.screenshot({ path: `${SHOT_DIR}scr032-compliance-access-reviews-${test.info().project.name}.png`, fullPage: true });
    expect(errorsOf('commander'), JSON.stringify(errorsOf('commander'))).toEqual([]);
  });

  test('F-03-7 T2-5 역할: viewer는 통보·자료 요청을 부르지 않고 감사 상세를 읽지 않으며, operator는 접속기록 점검을 부르지 않는다', async () => {
    resetErrors('viewer');
    const viewerRequests = [];
    viewerPage.on('request', (r) => viewerRequests.push(r.url()));

    await viewerPage.goto(`${status.previewUrl}/compliance?tab=requests`);
    await expect(viewerPage.getByText('통보·자료 요청은 운영자·총괄 책임자와 CS만 봅니다.')).toBeVisible({ timeout: API_TIMEOUT });
    expect(viewerRequests.filter((u) => u.includes('/v1/ops/compliance/notices') || u.includes('/v1/ops/compliance/data-requests'))).toEqual([]);

    await viewerPage.goto(`${status.previewUrl}/audit`);
    const row = auditRow(viewerPage, fixtures.commandReason);
    await expect(row).toBeVisible({ timeout: API_TIMEOUT });
    viewerRequests.length = 0;
    await openAuditRow(row);
    await expect(viewerPage.getByText('상세는 운영자·총괄 책임자만 볼 수 있습니다', { exact: false })).toBeVisible();
    expect(viewerRequests.filter((u) => /\/v1\/ops\/commands\/[0-9a-f-]{36}/.test(u))).toEqual([]);

    await viewerPage.goto(`${status.previewUrl}/compliance?tab=incidents`);
    await expect(complianceList(viewerPage).getByRole('button').first()).toBeVisible({ timeout: API_TIMEOUT });
    await complianceList(viewerPage).getByRole('button').first().click();
    await expect(complianceDetail(viewerPage)).toContainText('건 요약만 보이는 역할입니다');

    resetErrors('operator');
    const operatorRequests = [];
    operatorPage.on('request', (r) => operatorRequests.push(r.url()));
    await operatorPage.goto(`${status.previewUrl}/compliance?tab=access-reviews`);
    await expect(operatorPage.getByText('접속기록 점검은 총괄 책임자만 볼 수 있습니다', { exact: false })).toBeVisible({ timeout: API_TIMEOUT });
    expect(operatorRequests.filter((u) => u.includes('/v1/ops/compliance/access-reviews'))).toEqual([]);
    expect(errorsOf('viewer'), JSON.stringify(errorsOf('viewer'))).toEqual([]);
    expect(errorsOf('operator'), JSON.stringify(errorsOf('operator'))).toEqual([]);
  });

  test('C-T39 T2-14 /audit: 고른 명령의 고른 기록마다 그 기록의 증명을 내려받고, 다른 기록이 대신 나가지 않는다', async () => {
    resetErrors('commander');
    const psql = (text) => execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', 'ops', '-tAc', text], { encoding: 'utf8' }).trim();
    // 서명은 실제 게시 작업이 한다(local이라 임시 키·메모리 캘린더)
    const [, password] = execFileSync('docker', ['exec', status.postgres.containerId, 'printenv'], { encoding: 'utf8' }).match(/^POSTGRES_PASSWORD=(.+)$/m);
    execFileSync(process.execPath, ['dist/jobs/audit-anchor.js'], {
      cwd: OPS_DIR,
      env: { ...process.env, PEAKET_ENV: 'local', PEAKET_DATABASE_URL: `postgres://postgres:${password.trim()}@127.0.0.1:${status.postgres.port}/ops` },
    });

    await commanderPage.goto(`${status.previewUrl}/audit`);
    await openAuditRow(auditRow(commanderPage, fixtures.commandReason));
    const detail = commanderPage.locator('section[aria-labelledby="audit-detail-h"]');
    const send = detail.getByRole('button', { name: '검증 묶음 내보내기' });
    await expect(send).toHaveAccessibleDescription('내보낼 감사 기록을 고르세요');
    await expect(send).toBeDisabled();

    const expected = psql(`select seq || '|' || record_type from audit_chain where record_id = '${fixtures.commandId}' order by seq`).split(/\r?\n/).map((line) => line.split('|'));
    expect(expected.length).toBeGreaterThan(1);
    await expect(detail.getByRole('radio')).toHaveCount(expected.length);
    for (const [seq, recordType] of expected) {
      await detail.getByRole('radio', { name: `#${seq} ` }).check();
      await send.click();
      const dialog = commanderPage.getByRole('dialog', { name: '검증 묶음 내보내기' });
      await expect(dialog).toContainText(`#${seq} `);
      await dialog.getByRole('textbox').fill('C-T39 분쟁 자료');
      const [download] = await Promise.all([commanderPage.waitForEvent('download'), dialog.getByRole('button', { name: '검증 묶음 내보내기' }).click()]);
      const { record } = JSON.parse(readFileSync(await download.path(), 'utf8'));
      expect(record.seq).toBe(Number(seq));
      expect(JSON.parse(record.recordJson)).toMatchObject({ recordId: fixtures.commandId, recordType });
      await expect(dialog).toHaveCount(0);
    }
    expect(errorsOf('commander'), JSON.stringify(errorsOf('commander'))).toEqual([]);
  });
});
