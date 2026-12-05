// F-03-9 T2 C-T60 ⑭: 데모 모드 ops-svc 무대에서 commander가 자기 이상 건을 '자기 점검(시연)'으로 종결하면 SCR-032 '점검 보고 요약'에
// 그 건이 '자기 점검(시연) 1건'으로 남고, 요약 응답의 수가 무대 DB와 같다(OPS-400, C-T60, FR-064, 계획 docs/review/plans/F-03-9.md §3.2·§4.1·§4.3·§5.4, 감독 결정 G-5).
// 정본: docs/security/internal-management-plan.md §4.3 1(데모 환경의 본인 종결은 '자기 점검(시연)'으로 보고 요약에 남고 견제로 세지 않음)·§4.5 '보고',
// docs/features/control-tower.md §9 '접속기록 점검(FR-064)'·C-T60, openapi getOpsComplianceAccessReviewSummary(AccessReviewSummary).
// 무대: self-review-demo.spec.mjs(F-03-7 T2-15)와 같은 데모 무대(core 켜기 + 데모 켜기, 데모 빌드 콘솔).
// 그 시험과 섞이지 않도록 이 시험은 엔진마다 따로 지난달 꼴의 점검(period 고정, 무대는 실행마다 새 컨테이너)을 만들고 그 점검의 요약만 본다(계획 §9 위험 ③).
// 서버 API를 page.route로 가로채지 않는다. 점검·이상 건은 생성 REST가 없어(하루 탐지 작업이 만든다) 무대 PostgreSQL에 psql로 넣고, 대조 수도 psql로 읽는다.
// 화면 쪽 요약 칸 계약은 apps/console-host access-review-summary.test.mjs(C-T60 ⑪)와 같다: <section aria-label="점검 보고 요약">,
// 목록 <ul aria-label="열린 건">, 배지 span.badge '자기 점검(시연)'·'데모 환경', 글 '이상 건 n건 · 종결 n건 · 열린 건 n건'·'자기 점검(시연) n건 — 다른 사람의 확인이 아니어서 견제로 세지 않습니다.'
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from './accounts.mjs';
import { stageStatus } from './stage-client.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-9/', import.meta.url));
const API_TIMEOUT = 30_000;
const STEP = 3_000;
const DEMO_STAGE_REQUIRED = '데모 모드 ops-svc 무대가 아니다 — PEAKET_CONSOLE_STAGE_DEMO=1';
const CORE_REQUIRED = 'core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1';
const DEMO_BUILD_REQUIRED = '데모 빌드 콘솔이 아니다 — PEAKET_CONSOLE_DEMO=1로 다시 빌드';
const SUMMARY_TITLE = '점검 보고 요약';
const SELF_BUTTON = '자기 점검(시연)으로 종결';
const SELF_LINE = '자기 점검(시연) 1건 — 다른 사람의 확인이 아니어서 견제로 세지 않습니다.';
/** 엔진마다 다른 점검 달(유일 색인 access_review_period_uq). 이번 달은 self-review-demo.spec.mjs가 쓴다 */
const PERIOD = { chromium: '2025-01', firefox: '2025-02' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const list = (page) => page.locator('section[aria-labelledby="comp-list-h"]');
const detail = (page) => page.locator('section[aria-labelledby="comp-detail-h"]');
const summaryRegion = (page) => page.getByRole('region', { name: SUMMARY_TITLE, exact: true });

function track(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`${msg.text()} @ ${msg.location()?.url ?? ''}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

const sqlText = (v) => `'${String(v).replaceAll("'", "''")}'`;
const lines = (out) => out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !/^(INSERT|UPDATE|DELETE) \d/.test(l));

let status;
let fx;

function psql(db, sql) {
  return execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', db, '-tAc', sql], { encoding: 'utf8' });
}

/** 엔진 몫 점검 하나(점검자 = 무대 commander)와 이상 건 둘: 본인이 대상(수동 검토), 남이 대상(대량 다운로드, 열린 채로 둔다) */
function makeReview(engine) {
  const commanderId = status.accounts.commander.id;
  const period = PERIOD[engine];
  const [y, m] = period.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1) - 9 * 60 * 60_000).toISOString();
  const to = new Date(Date.UTC(y, m, 1) - 9 * 60 * 60_000 - 1_000).toISOString();
  // 마감도 점검 달 안(28일 12:00 KST, UTC·KST 어느 쪽으로 그려도 같은 날)에 둔다. 지금 기준(now()+n일)이면 목록 단추 글에 이번 달이 들어가
  // 같은 무대에서 뒤에 도는 self-review-demo.spec.mjs의 이번 달 단추 찾기(filter hasText)가 이 점검까지 잡는다(시험 이의 TI-01)
  const due = new Date(Date.UTC(y, m - 1, 28, 3)).toISOString();
  // on conflict 없이 넣는다: 그 달 점검이 이미 있으면(무대를 다시 씀) 여기서 멈춘다
  const reviewId = lines(psql(
    'ops',
    `insert into access_review (id, period, window_from, window_to, reviewer, due_at, version, created_at, updated_at)
     values ('${randomUUID()}', ${sqlText(period)}, ${sqlText(from)}, ${sqlText(to)}, '${commanderId}', ${sqlText(due)}, 1, now(), now())
     returning id`,
  )).find((l) => UUID.test(l));
  expect(reviewId, `${period} 점검을 넣지 못했다(무대를 다시 쓴 것인지 본다)`).toMatch(UUID);
  const insertFinding = (rule, subject, ago) =>
    lines(psql(
      'ops',
      `insert into access_finding (id, review_id, rule, subject_account_id, detected_at, version, created_at, updated_at)
       values ('${randomUUID()}', '${reviewId}', '${rule}', '${subject}', now() - interval '${ago} minutes', 1, now(), now())
       returning id`,
    )).find((l) => UUID.test(l));
  const selfFindingId = insertFinding('MANUAL_REVIEW', commanderId, 20);
  const otherSubject = randomUUID();
  const openFindingId = insertFinding('BULK_DOWNLOAD', otherSubject, 10);
  expect([selfFindingId, openFindingId].every((id) => UUID.test(id ?? ''))).toBe(true);
  return { reviewId, period, commanderId, selfFindingId, openFindingId };
}

/** 그 점검 이상 건의 DB 수(요약 기준 시각 = 지금, 미완료 점검) */
function dbCounts(reviewId) {
  const [row] = lines(psql(
    'ops',
    `select count(*)::text || '|' || count(closed_at)::text || '|' || count(*) filter (where closed_at is null)::text || '|' || count(*) filter (where self_review_demo and closed_at is not null)::text
       from access_finding where review_id = '${reviewId}'`,
  ));
  const [total, closed, open, selfReviewDemo] = (row ?? '').split('|').map(Number);
  return { total, closed, open, selfReviewDemo };
}

const summaryPath = () => `/v1/ops/compliance/access-reviews/${fx.reviewId}/summary`;
const isSummary = (r) => new URL(r.url()).pathname === summaryPath() && r.request().method() === 'GET';

/** 이 페이지에서 받은 요약 읽기 응답(GET …/summary)을 차례대로 모은다. 끝나면 stop()으로 듣기를 푼다 */
function collectSummaries(page) {
  const got = [];
  const on = (r) => {
    if (isSummary(r)) got.push(r);
  };
  page.on('response', on);
  return { got, stop: () => page.off('response', on) };
}

/** 접속기록 점검 탭을 새로 열고 엔진 몫 점검을 골라, 그때 받은 요약 읽기 응답(마지막 200)의 본문을 돌려준다 */
async function openSummary(page) {
  const summaries = collectSummaries(page);
  try {
    const reviews = page.waitForResponse((r) => r.url().includes('/v1/ops/compliance/access-reviews') && !r.url().includes('/summary') && r.request().method() === 'GET', { timeout: API_TIMEOUT });
    await page.goto(`${status.previewUrl}/compliance?tab=access-reviews`);
    expect((await reviews).status()).toBe(200);
    const heading = detail(page).getByRole('heading', { name: `접속기록 정기 점검 ${fx.period}`, exact: true });
    // 콘솔이 문서를 연 직후 한 번 더 그려 고른 상세가 풀리는 일이 있다(self-review-demo.spec.mjs onReview). 풀렸을 때만 다시 고른다(고정 대기 없음)
    await expect(async () => {
      if (!(await heading.isVisible())) await list(page).getByRole('button').filter({ hasText: fx.period }).click({ timeout: STEP });
      await expect(heading).toBeVisible({ timeout: STEP });
      await expect(summaryRegion(page)).toBeVisible({ timeout: STEP });
    }).toPass({ timeout: API_TIMEOUT });
    await expect.poll(() => summaries.got.filter((r) => r.status() === 200).length, { message: '요약 읽기 200 응답이 없다', timeout: API_TIMEOUT }).toBeGreaterThan(0);
    return summaries.got.filter((r) => r.status() === 200).at(-1).json();
  } finally {
    summaries.stop();
  }
}

test('F-03-9 T2 C-T60 ⑭ 데모 무대에서 자기 점검(시연)으로 종결하면 점검 보고 요약에 \'자기 점검(시연) 1건\'이 보이고 응답 수가 DB와 같다', async ({ browser }) => {
  status = await stageStatus();
  expect(status.demo, DEMO_STAGE_REQUIRED).toEqual({ enabled: true, ready: true, opsEnv: 'demo' });
  expect(status.core, CORE_REQUIRED).toMatchObject({ enabled: true, ready: true });
  expect(status.postgres?.containerId, '무대 PostgreSQL 컨테이너가 없다').toEqual(expect.any(String));
  const engine = browser.browserType().name();
  mkdirSync(SHOT_DIR, { recursive: true });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const errors = track(page);
    const me = await signIn(page, status.accounts.commander, status.previewUrl);
    expect(me.adminAccountId, JSON.stringify(me)).toBe(status.accounts.commander.id);
    fx = makeReview(engine);

    // 종결 전: 요약에 시연 줄이 없고 두 건 모두 열린 건이다
    const before = await openSummary(page);
    expect(before, JSON.stringify(before)).toMatchObject({ reviewId: fx.reviewId, period: fx.period, demo: true, completedAt: null, counts: { total: 2, closed: 0, open: 2, selfReviewDemo: 0 } });
    const region = summaryRegion(page);
    await expect(region).toContainText('이상 건 2건 · 종결 0건 · 열린 건 2건');
    await expect(region).not.toContainText('자기 점검(시연)');
    await expect(region.locator('span.badge', { hasText: /^데모 환경$/ }), DEMO_BUILD_REQUIRED).toHaveCount(1);

    // 본인 이상 건을 화면에서 자기 점검(시연)으로 종결한다(사후조치는 화면 기본값 '조치 없음')
    const selfCard = detail(page).locator('div.card-flat').filter({ hasText: fx.commanderId }).filter({ hasText: '수동 검토' });
    await expect(selfCard).toHaveCount(1);
    await selfCard.getByLabel('확인한 사유(소명)', { exact: true }).fill(`F-03-9 T2 ${engine} 본인 접속기록 확인(시연)`);
    const resolved = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/ops/compliance/access-findings/${fx.selfFindingId}/resolution` && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    // 종결 뒤 화면이 요약을 다시 읽는다(계획 §4.3 '완료·종결 뒤 다시 읽는다'): 종결 응답 뒤에 받은 요약 200이 시연 1건이다
    const reread = collectSummaries(page);
    try {
      await selfCard.getByRole('button', { name: SELF_BUTTON, exact: true }).click();
      const res = await resolved;
      expect([res.status(), (await res.json()).selfReviewDemo]).toEqual([200, true]);
      await expect
        .poll(async () => {
          const ok = reread.got.filter((r) => r.status() === 200);
          return ok.length === 0 ? null : (await ok.at(-1).json()).counts?.selfReviewDemo;
        }, { message: '종결 뒤 요약을 다시 읽지 않았다', timeout: API_TIMEOUT })
        .toBe(1);
    } finally {
      reread.stop();
    }
    await expect(region).toContainText(SELF_LINE);

    // 새로 열어도 서버가 센 값으로 그대로 보인다
    const after = await openSummary(page);
    expect(after, JSON.stringify(after)).toMatchObject({ reviewId: fx.reviewId, demo: true, counts: { total: 2, closed: 1, open: 1, selfReviewDemo: 1 } });
    expect(after.counts, '요약 수가 무대 DB access_finding과 다르다').toEqual(dbCounts(fx.reviewId));
    expect(after.openFindings, JSON.stringify(after.openFindings)).toEqual([{ findingId: fx.openFindingId, rule: 'BULK_DOWNLOAD', detectedAt: expect.any(String) }]);
    // 원문(대상 계정·사유)은 요약 응답에 없다
    expect(JSON.stringify(after)).not.toContain(fx.commanderId);

    const fresh = summaryRegion(page);
    await expect(fresh).toContainText('이상 건 2건 · 종결 1건 · 열린 건 1건');
    await expect(fresh).toContainText(SELF_LINE);
    await expect(fresh.locator('span.badge', { hasText: /^자기 점검\(시연\)$/ })).toHaveCount(1);
    await expect(fresh.getByRole('list', { name: '열린 건', exact: true }).getByRole('listitem')).toHaveCount(1);
    await expect(fresh.getByRole('list', { name: '열린 건', exact: true })).toContainText('대량 다운로드');

    expect(errors, JSON.stringify(errors)).toEqual([]);
    await page.screenshot({ path: `${SHOT_DIR}scr032-access-summary-demo-${engine}.png`, fullPage: true });
  } finally {
    await context.close();
  }
});
