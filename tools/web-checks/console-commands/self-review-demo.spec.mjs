// F-03-7-demo T2-15: 데모 모드 ops-svc 무대에서 commander가 자기 접속기록 이상 건을 '자기 점검(시연)'으로 종결하는 성공 흐름(OPS-400, C-T60,
// 계획 docs/review/plans/F-03-7-demo.md §5·§6, 감독 결정 D-1~D-4).
// 정본: docs/features/control-tower.md §9 '접속기록 점검(FR-064)'·C-T60(데모 환경에서만 본인 종결, 종결 기록에 '자기 점검(시연)'),
// ADR-0162 결정 2, docs/devops.md §4.3 '그 밖의 정책'(데모 환경 표시는 감사 로그의 데모 환경 표시와 같은 설정값),
// docs/design/d5-screen-blueprint.md SCR-032 '접속기록 점검 · 데모 환경'(안내 글·단추 '자기 점검(시연)으로 종결'),
// openapi createOpsComplianceAccessFindingResolution(200, 응답 selfReviewDemo).
// 무대: console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)와 데모 켜기(PEAKET_CONSOLE_STAGE_DEMO=1)로 띄운다 —
// ops-svc만 PEAKET_ENV=demo(실제 Kafka와 함께), 나머지 서비스는 local, 콘솔은 데모 빌드(PEAKET_CONSOLE_DEMO=1).
// 짝 시험: compliance-actions.spec.mjs의 T2-13(운영 설정에서 같은 본인 이상 건이 막힌다). 같은 픽스처 꼴과 같은 엔진별 규칙을 쓴다.
// 서버 API를 page.route로 가로채지 않는다. 본인 이상 건은 생성 REST가 없어(하루 탐지 작업이 만든다) 무대 PostgreSQL에 psql로 넣고,
// 효과(ops access_finding, audit_chain.record_json)도 psql로 읽는다.
// 차례: ① 본인 종결 → ② ①이 남긴 기록 → ③ 남이 대상인 대조. ②③이 ①의 종결 뒤 상태를 읽어 describe.serial로 묶는다(앞이 실패하면 뒤는 건너뛴다).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from './accounts.mjs';
import { stageStatus } from './stage-client.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-7/', import.meta.url));
const API_TIMEOUT = 30_000;
const DEMO_STAGE_REQUIRED = '데모 모드 ops-svc 무대가 아니다 — PEAKET_CONSOLE_STAGE_DEMO=1';
const CORE_REQUIRED = 'core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1';
const DEMO_BUILD_REQUIRED = '데모 빌드 콘솔이 아니다 — PEAKET_CONSOLE_DEMO=1로 다시 빌드';
/** d5 SCR-032 '접속기록 점검 · 데모 환경'의 본인 이상 건 안내 글 */
const DEMO_NOTICE = "데모 환경에서만 본인 기록을 종결할 수 있습니다. 종결 기록과 점검 보고 요약에 '자기 점검(시연)'이 남습니다. 운영 환경에서는 다른 commander가 점검하고 종결합니다.";
/** d5 SCR-032 ⑧ 운영 환경의 본인 이상 건 이유(데모 환경에서는 보이지 않는다) */
const PROD_SELF_TEXT = '본인 접속기록은 다른 commander가 점검하고 종결합니다.';
const SELF_REVIEW_DEMO = '자기 점검(시연)';
const SELF_BUTTON = '자기 점검(시연)으로 종결';
const RESOLVE_BUTTON = '이상 건 종결';
const RESOLVED_EVENT = 'ACCESS_FINDING_RESOLVED';
/** 엔진마다 다른 이상 건 규칙과 그 화면 이름(T2-13과 같은 표. 같은 점검·같은 대상의 유일 색인을 엔진끼리 나눈다) */
const SELF_RULE = { chromium: ['MANUAL_REVIEW', '수동 검토'], firefox: ['OUT_OF_SCOPE', '권한 밖 조회'] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const list = (page) => page.locator('section[aria-labelledby="comp-list-h"]');
const detail = (page) => page.locator('section[aria-labelledby="comp-detail-h"]');
/**
 * 상태 배지(배지 요소 `span.badge` 가운데 글이 정확히 그 말인 것). 같은 글로 시작하는 단추('자기 점검(시연)으로 종결', '이상 건 종결')와 가른다.
 * 배지들을 묶는 `<span class="row">`는 잡지 않는다 — 남이 대상인 열린 건은 묶음 글도 '열림' 하나라 엄격 모드 위반이 났다(TI-01, AccessReviewPanel 이상 건 줄)
 */
const badge = (scope, text) => scope.locator('span.badge', { hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });

function track(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`${msg.text()} @ ${msg.location()?.url ?? ''}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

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

const sqlText = (v) => `'${String(v).replaceAll("'", "''")}'`;
/** -tAc 결과에서 명령 태그(INSERT 0 1 등)를 뺀 줄 */
const lines = (out) => out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !/^(INSERT|UPDATE|DELETE) \d/.test(l));

let status;
let engine;
/** @type {{ context: import('@playwright/test').BrowserContext, page: import('@playwright/test').Page, errors: string[], me: Record<string, unknown> } | undefined} */
let commander;
/** ①이 넣은 픽스처. ②③이 같은 점검·같은 이상 건을 읽는다 */
let fx;

/** 무대 PostgreSQL의 그 DB에 슈퍼유저로 SQL을 보낸다(잡은 Docker 자리의 이 무대 컨테이너만) */
function psql(db, sql) {
  return execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', db, '-tAc', sql], { encoding: 'utf8' });
}

/** 이번 달 점검(없으면 만든다)에 commander 본인이 대상인 이상 건과 남이 대상인 이상 건(대조)을 넣는다. 둘 다 새로 넣은 열린 건이어야 한다 */
function makeFindings() {
  const commanderId = status.accounts.commander.id;
  const [rule, ruleLabel] = SELF_RULE[engine];
  const period = kstPeriod();
  const bounds = monthBounds(period);
  const reviewId = lines(psql(
    'ops',
    `insert into access_review (id, period, window_from, window_to, reviewer, due_at, version, created_at, updated_at)
     values ('${randomUUID()}', ${sqlText(period)}, ${sqlText(bounds.from)}, ${sqlText(bounds.to)}, '${commanderId}', ${sqlText(bounds.due)}, 1, now(), now())
     on conflict (period) do update set updated_at = access_review.updated_at
     returning id`,
  )).find((l) => UUID.test(l));
  expect(reviewId).toMatch(UUID);
  // on conflict 없이 넣는다: 같은 규칙·같은 대상이 이미 있으면(지난 실행의 무대를 다시 씀) 여기서 멈춘다
  const insertFinding = (subject) =>
    lines(psql(
      'ops',
      `insert into access_finding (id, review_id, rule, subject_account_id, detected_at, version, created_at, updated_at)
       values ('${randomUUID()}', '${reviewId}', '${rule}', '${subject}', now(), 1, now(), now())
       returning id`,
    )).find((l) => UUID.test(l));
  const selfFindingId = insertFinding(commanderId);
  const otherSubject = randomUUID();
  const otherFindingId = insertFinding(otherSubject);
  expect([selfFindingId, otherFindingId].every((id) => UUID.test(id ?? ''))).toBe(true);
  return { period, commanderId, ruleLabel, selfFindingId, otherFindingId, otherSubject };
}

/** DB의 이상 건 종결 상태(종결 여부·자기 점검(시연)·종결자) */
function findingRow(findingId) {
  const [row] = lines(psql('ops', `select (closed_at is not null)::text || '|' || self_review_demo::text || '|' || coalesce(closed_by::text, '') from access_finding where id = '${findingId}'`));
  const [closed, demo, closedBy] = (row ?? '').split('|');
  return { closed: closed === 'true', selfReviewDemo: demo === 'true', closedBy: closedBy ?? '' };
}

/** 감사 체인에 남은 그 이상 건의 종결 기록(정규화 기록 JSON) */
function resolvedAudits(findingId) {
  return lines(psql('ops', `select record_json::text from audit_chain where record_type = '${RESOLVED_EVENT}' and record_id = '${findingId}' order by seq`)).map((l) => JSON.parse(l));
}

/** 한 번 해 보기의 짧은 한도. 상세가 풀려 다시 고를 때 이 한도 안에서 실패하고 바깥 toPass가 다시 한다 */
const STEP = 3_000;

/** 법정 조치 접속기록 점검 탭을 연다(목록 첫 읽기 200까지) */
async function openReviews(page) {
  const reviews = page.waitForResponse((r) => r.url().includes('/v1/ops/compliance/access-reviews') && r.request().method() === 'GET', { timeout: API_TIMEOUT });
  await page.goto(`${status.previewUrl}/compliance?tab=access-reviews`);
  expect((await reviews).status()).toBe(200);
}

/**
 * 이번 달 점검 상세를 고른 채로 check(상세 영역)가 통과할 때까지 본다.
 * 콘솔이 문서를 연 직후 화면을 한 번 더 그리는 일이 있다(기준 트리 무대 trace: 화면의 /me·점검 목록 GET이 약 0.2초 뒤 한 번 더 나가고,
 * 고른 상세가 '왼쪽 목록에서 건을 고르세요.'로 풀림). 그래서 상세가 풀려 있으면 다시 고르고, 그 안에서 check를 다시 본다(고정 대기 없음).
 * check 안의 단언은 STEP 한도를 쓴다. 끝내 통과하지 못하면 마지막 단언의 실패 글(까닭 글 포함)이 그대로 보인다.
 * @param {import('@playwright/test').Page} page
 * @param {(d: import('@playwright/test').Locator) => Promise<void>} [check]
 */
async function onReview(page, check = async () => {}) {
  const d = detail(page);
  const heading = d.getByRole('heading', { name: `접속기록 정기 점검 ${fx.period}`, exact: true });
  await expect(async () => {
    // 상세가 풀렸을 때만 목록에서 다시 고른다(고른 채면 누르지 않는다)
    if (!(await heading.isVisible())) await list(page).getByRole('button').filter({ hasText: fx.period }).click({ timeout: STEP });
    await expect(heading).toBeVisible({ timeout: STEP });
    await check(d);
  }).toPass({ timeout: API_TIMEOUT });
  return d;
}

// 이상 건 카드는 역할 이름이 없어 T2-13과 같은 카드 틀로 찾고, 대상 계정과 규칙 이름으로 좁힌다. 로케이터는 부를 때마다 다시 찾으므로 다시 그려도 쓸 수 있다
const selfCardOf = (d) => d.locator('div.card-flat').filter({ hasText: fx.commanderId }).filter({ hasText: fx.ruleLabel });
const otherCardOf = (d) => d.locator('div.card-flat').filter({ hasText: fx.otherSubject });

/** 카드의 사유를 적고 단추를 한 번 누른 뒤 그 이상 건의 종결 요청 응답을 돌려준다. 나간 종결 요청(경로)도 센다 */
async function resolveFrom(page, cardOf, buttonName, findingId, reason) {
  const path = `/v1/ops/compliance/access-findings/${findingId}/resolution`;
  const sent = [];
  const onRequest = (r) => {
    if (r.method() === 'POST' && r.url().includes('/resolution')) sent.push(new URL(r.url()).pathname);
  };
  page.on('request', onRequest);
  try {
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    await onReview(page, async (d) => {
      // 사후조치는 화면 기본값(조치 없음)을 그대로 둔다
      await cardOf(d).getByLabel('확인한 사유(소명)', { exact: true }).fill(reason, { timeout: STEP });
      // 누르기는 한 번뿐이다: 앞 시도에서 이미 요청이 나갔으면 다시 누르지 않는다(다시 그려 단추를 못 찾은 시도만 다시 한다)
      if (sent.length === 0) await cardOf(d).getByRole('button', { name: buttonName, exact: true }).click({ timeout: STEP });
    });
    const res = await response;
    const body = await res.json().catch(() => null);
    // 200이면 화면이 목록·상세를 다시 읽어 그 카드가 '종결'이 될 때까지 본 다음 나간 요청을 센다.
    // 200이 아니면 기다리지 않고 돌려준다(부르는 쪽의 응답 단언이 상태·문제 유형을 그대로 보인다)
    if (res.status() === 200) await onReview(page, async (d) => expect(badge(cardOf(d), '종결')).toBeVisible({ timeout: STEP }));
    return { status: res.status(), body, sent: [...sent], path };
  } finally {
    page.off('request', onRequest);
  }
}

test.describe.serial('F-03-7 T2-15 C-T60 데모 환경 자기 점검(시연) 성공 흐름', () => {
  test.beforeAll(async ({ browser }) => {
    status = await stageStatus();
    engine = browser.browserType().name();
    mkdirSync(SHOT_DIR, { recursive: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = track(page);
    const me = await signIn(page, status.accounts.commander, status.previewUrl);
    commander = { context, page, errors, me };
  });

  test.afterAll(async () => {
    await commander?.context.close();
  });

  test('F-03-7 T2-15 C-T60 ① 데모 환경 본인 이상 건 종결 200: 데모 배지·안내 글·자기 점검(시연) 단추, 요청 한 번, 응답·DB selfReviewDemo 참', async () => {
    // 전제: 데모 모드 ops-svc(PEAKET_ENV=demo)와 core를 켠 무대. 아니면 무엇을 켜야 하는지 까닭 글로 멈춘다
    expect(status.demo, DEMO_STAGE_REQUIRED).toEqual({ enabled: true, ready: true, opsEnv: 'demo' });
    expect(status.core, CORE_REQUIRED).toMatchObject({ enabled: true, ready: true });
    expect(status.postgres?.containerId, '무대 PostgreSQL 컨테이너가 없다').toEqual(expect.any(String));
    const { page, errors, me } = commander;
    errors.splice(0);
    // 화면은 세션의 관리 계정 ID와 이상 건 대상을 견준다. 무대 commander(한 명) ID가 세션 ID와 같아야 '본인'이 이 픽스처를 가리킨다
    expect(me.adminAccountId, JSON.stringify(me)).toBe(status.accounts.commander.id);
    fx = makeFindings();
    expect(findingRow(fx.selfFindingId)).toEqual({ closed: false, selfReviewDemo: false, closedBy: '' });

    await openReviews(page);
    await onReview(page, async (d) => {
      await expect(badge(d, '데모 환경'), DEMO_BUILD_REQUIRED).toBeVisible({ timeout: STEP });
      const selfCard = selfCardOf(d);
      await expect(selfCard).toHaveCount(1, { timeout: STEP });
      await expect(badge(selfCard, '본인')).toBeVisible({ timeout: STEP });
      await expect(badge(selfCard, '열림')).toBeVisible({ timeout: STEP });
      await expect(selfCard).toContainText(DEMO_NOTICE, { timeout: STEP });
      await expect(selfCard).not.toContainText(PROD_SELF_TEXT, { timeout: STEP });
      await expect(selfCard.getByRole('button', { name: SELF_BUTTON, exact: true })).toBeEnabled({ timeout: STEP });
      await expect(badge(selfCard, SELF_REVIEW_DEMO)).toHaveCount(0, { timeout: STEP });
    });
    await page.screenshot({ path: `${SHOT_DIR}scr032-access-self-demo-before-${engine}.png`, fullPage: true });

    const r = await resolveFrom(page, selfCardOf, SELF_BUTTON, fx.selfFindingId, `F-03-7-demo T2-15 ${engine} 본인 접속기록 확인(시연)`);
    expect([r.status, r.body?.findingId, r.body?.selfReviewDemo], JSON.stringify(r.body)).toEqual([200, fx.selfFindingId, true]);
    expect(r.sent, '자기 점검(시연) 종결 요청은 그 이상 건으로 정확히 한 번 나간다').toEqual([r.path]);
    expect(r.body?.closedAt, JSON.stringify(r.body)).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/));
    expect(findingRow(fx.selfFindingId)).toEqual({ closed: true, selfReviewDemo: true, closedBy: fx.commanderId });

    expect(errors, JSON.stringify(errors)).toEqual([]);
  });

  test('F-03-7 T2-15 C-T60 ② 종결 기록·이상 건 줄·감사 기록에 자기 점검(시연): 다시 읽어도 배지, 감사 payload selfReviewDemo·demo 참', async () => {
    const { page, errors } = commander;
    errors.splice(0);
    // 같은 화면(①이 종결한 뒤 콘솔이 다시 읽은 상세)에 종결과 자기 점검(시연)이 보인다
    const selfNow = selfCardOf(detail(page));
    await expect(badge(selfNow, '종결')).toBeVisible();
    await expect(badge(selfNow, SELF_REVIEW_DEMO)).toBeVisible();
    await expect(selfNow.getByRole('button', { name: SELF_BUTTON, exact: true })).toBeDisabled();

    // 문서를 새로 읽어 다시 열어도 서버에 남은 값으로 그대로 보인다(종결 응답만 보고 그린 배지가 아니다)
    await openReviews(page);
    await onReview(page, async (d) => {
      const selfCard = selfCardOf(d);
      await expect(selfCard).toHaveCount(1, { timeout: STEP });
      await expect(badge(selfCard, '종결')).toBeVisible({ timeout: STEP });
      await expect(badge(selfCard, SELF_REVIEW_DEMO)).toBeVisible({ timeout: STEP });
      await expect(badge(selfCard, '열림')).toHaveCount(0, { timeout: STEP });
    });

    // 감사 체인: 그 이상 건의 종결 기록이 정확히 하나이고, 서버가 같은 설정값(PEAKET_ENV=demo)으로 남긴 데모 환경 표시가 있다
    await expect.poll(() => resolvedAudits(fx.selfFindingId).length, { timeout: API_TIMEOUT }).toBe(1);
    const [audit] = resolvedAudits(fx.selfFindingId);
    expect([audit.recordType, audit.recordId], JSON.stringify(audit)).toEqual([RESOLVED_EVENT, fx.selfFindingId]);
    expect(audit.payload, JSON.stringify(audit)).toMatchObject({ actorId: fx.commanderId, selfReviewDemo: true, demo: true });

    expect(errors, JSON.stringify(errors)).toEqual([]);
    await page.screenshot({ path: `${SHOT_DIR}scr032-access-self-demo-${engine}.png`, fullPage: true });
  });

  test('F-03-7 T2-15 C-T60 ③ 대조: 남이 대상인 이상 건은 자기 점검(시연)이 아니다 — 보통 종결 200, selfReviewDemo 거짓, 감사 데모 표시는 있음', async () => {
    const { page, errors } = commander;
    errors.splice(0);
    expect(findingRow(fx.otherFindingId)).toEqual({ closed: false, selfReviewDemo: false, closedBy: '' });
    await openReviews(page);
    // 데모 빌드라 데모 배지는 있지만, 남이 대상인 건에는 본인 배지·자기 점검(시연) 단추가 없고 보통 종결 단추가 켜져 있다
    await onReview(page, async (d) => {
      await expect(badge(d, '데모 환경')).toBeVisible({ timeout: STEP });
      const otherCard = otherCardOf(d);
      await expect(otherCard).toHaveCount(1, { timeout: STEP });
      await expect(badge(otherCard, '본인')).toHaveCount(0, { timeout: STEP });
      await expect(badge(otherCard, '열림')).toBeVisible({ timeout: STEP });
      await expect(otherCard.getByRole('button', { name: SELF_BUTTON, exact: true })).toHaveCount(0, { timeout: STEP });
      await expect(otherCard.getByRole('button', { name: RESOLVE_BUTTON, exact: true })).toBeEnabled({ timeout: STEP });
    });

    const r = await resolveFrom(page, otherCardOf, RESOLVE_BUTTON, fx.otherFindingId, `F-03-7-demo T2-15 ${engine} 남의 접속기록 확인`);
    expect([r.status, r.body?.findingId, r.body?.selfReviewDemo], JSON.stringify(r.body)).toEqual([200, fx.otherFindingId, false]);
    expect(r.sent, '종결 요청은 그 이상 건으로 정확히 한 번 나간다').toEqual([r.path]);
    expect(findingRow(fx.otherFindingId)).toEqual({ closed: true, selfReviewDemo: false, closedBy: fx.commanderId });
    await onReview(page, async (d) => {
      await expect(badge(otherCardOf(d), '종결')).toBeVisible({ timeout: STEP });
      await expect(badge(otherCardOf(d), SELF_REVIEW_DEMO)).toHaveCount(0, { timeout: STEP });
      // 같은 화면의 본인 건은 그대로 자기 점검(시연)이다(대조가 본인 건 표시를 지우지 않는다)
      await expect(badge(selfCardOf(d), SELF_REVIEW_DEMO)).toBeVisible({ timeout: STEP });
    });

    await expect.poll(() => resolvedAudits(fx.otherFindingId).length, { timeout: API_TIMEOUT }).toBe(1);
    const [audit] = resolvedAudits(fx.otherFindingId);
    expect([audit.recordType, audit.recordId], JSON.stringify(audit)).toEqual([RESOLVED_EVENT, fx.otherFindingId]);
    expect(audit.payload, JSON.stringify(audit)).toMatchObject({ actorId: fx.commanderId, selfReviewDemo: false, demo: true });

    expect(errors, JSON.stringify(errors)).toEqual([]);
  });
});
