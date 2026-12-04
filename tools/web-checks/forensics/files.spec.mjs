// F-04-17 남은 몫 세 엔진 확인(LCH-220 ⑦~⑩, FX-T8 ⑤~⑧). 계획 docs/review/plans/F-04-17.md §16.4.
// 정본: docs/features/forensic-replay.md §2.1 '시험·시연 빌드의 파일 단추'·§2.2 '파일 거절'·§2.3 접근성·§3.2·§4.2·§5.1·§5.3·§8 FX-T8.
// 시험·시연 빌드(/)의 [이 시나리오 내려받기]·[파일 불러오기]를 사용자처럼 누르고(내려받기 사건·파일 고르기 창),
// 불러온 재생 화면의 키보드·표 보기·axe를 본다. 기준값과 시험 파일은 같은 원본 모듈을 Node 자식 프로세스로 돌려 낸다(seed.spec.mjs와 같은 방식).
// FX-T8 ⑧만 운영 화면(/operating.html)이고, 실제 ops-svc·S3 대신 page.route로 응답 머리와 바이트만 준다(replay.spec.mjs와 같은 대역. 실제 공개 위치·S3는 T4).
// 그 파일은 몸통을 압축하지 않은 조사 원천 파일을 여기서 만든다(압축 몸통을 받을지는 OPEN[59] 결정 대기라 그 처리에 기대지 않는다).
// WebGL2가 없는 엔진은 후보 패널이 2D 대체로 돈다. 시험은 WebGL2 유무를 단언하지 않고 제목·문구·표만 본다.
import { test as base, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { firefoxKind } from '../lib/firefox.mjs';

const FORENSICS_URL = new URL('../../../apps/forensics/', import.meta.url);
const FORENSICS = fileURLToPath(FORENSICS_URL);
const SRC_URL = new URL('src/', FORENSICS_URL);

const DESKTOP = { width: 1440, height: 900 };
const TABLET = { width: 1024, height: 800 };
const PHONE = { width: 375, height: 812 };
// 사건을 기다리는 한도. 기준 트리(처리기 없음)에서 실패가 오래 걸리지 않게 짧게 둔다(계획 §16.6 2)
const DOWNLOAD_WAIT = 20_000;
const CHOOSER_WAIT = 10_000;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const CASE_ID = '11111111-1111-7111-8111-111111111111';
const EXPORT_ID = '22222222-2222-7222-8222-222222222222';
const EVENT_ID = 'evt-lumen-1';

// 정본 §2.2 '파일 거절'과 계획 §16.4의 문구
const NOTHING = '아무것도 그리지 않았습니다';
const REJECT_TITLE = '이 파일은 열 수 없습니다(형식이 다릅니다)';
const REASON = {
  magic: `앞뒤 매직 ARROW1이 없습니다. ${NOTHING}`,
  extension: `확장자가 .arrow가 아닙니다. ${NOTHING}`,
  mismatch: `파일 원천이 연 길과 다릅니다. ${NOTHING}`,
};
// 정본 §2.1 후보 패널 고정 문구(연구·합성 원천)
const BOT_RULE_NOTICE = '후보 찾기용입니다. 봇 판정은 표본 검토(SCR-067)와 정해진 규칙(POL-006)으로 합니다.';
const REPLAY_HEADINGS = ['좌석 리플레이', '타임라인', '교차 필터', '봇 후보'];
// 정본 §2.1 조사 원천 기준선의 단계 차례(판매 시작 → 대기열 진입 → 입장 확정 → 첫 홀드 → 결제 시도 → 판매)
const STAGES = ['판매 시작 → 대기열 진입', '대기열 진입 → 입장 확정', '입장 확정 → 첫 홀드', '첫 홀드 → 결제 시도', '결제 시도 → 판매'];
const MINUS = '−';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const at = (query) => `/?${Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;

/**
 * 같은 원본 모듈을 Node(이 시험을 돌리는 node, 형 지우기)로 돌려 기준값·시험 파일을 낸다.
 * 시험 러너의 모듈 변환을 거치지 않게 자식 프로세스로 돌린다. 일(job)은 환경 변수로 넘긴다.
 */
function nodeJob(job) {
  const script = `
    import { createHash } from 'node:crypto';
    import { mkdirSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const mod = (path) => import(new URL(path, ${JSON.stringify(SRC_URL.href)}));
    const rf = await mod('lib/forensics/replay-file.ts');
    const sc = await mod('lib/forensics/scenario.ts');
    const ev = await mod('lib/forensics/events.ts');
    const ipc = await mod('lib/replay/arrow-ipc.ts');
    const ss = await mod('lib/replay/session.ts');
    const xf = await mod('lib/replay/crossfilter.ts');
    const tb = await mod('lib/replay/table.ts');
    const cp = await mod('lib/forensics/checkpoint.ts');
    const job = JSON.parse(process.env.FX_JOB);
    const hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
    const ascii = (bytes) => String.fromCharCode(...bytes);
    const NAMES = ['t_ms','kind','seat','section','session','result','retry','latency_ms','first_hold_ms','entropy','net_type','asn','device_group','bot_tier','member','post_seat'];
    const columnsOf = (rows) => {
      const columns = ev.makeColumns(rows.length);
      rows.forEach((row, i) => { for (const name of NAMES) columns[name][i] = row[name] ?? (name === 'seat' ? 0xffffffff : name === 'entropy' ? NaN : 0); });
      return columns;
    };
    /** 화면과 같은 차례(해독 → 검증 → 재생 준비)로 연다. 재생 화면은 압축한 열 전체(keep 모두 1)를 쓴다 */
    const open = (bytes, source) => {
      const head = ascii(bytes.subarray(0, 6));
      const tail = ascii(bytes.subarray(bytes.byteLength - 6));
      const decoded = ipc.decodeArrowIpc(bytes, { byteLength: bytes.byteLength, head, tail });
      if (!decoded.ok) throw new Error('해독 실패: ' + decoded.reject.message);
      const accepted = ev.validateFile({ meta: decoded.file.meta, schema: decoded.file.schema, columns: decoded.file.columns,
        envelope: { fileName: 'x.arrow', byteLength: bytes.byteLength, magicHead: head, magicTail: tail }, openedSource: source });
      if (!accepted.ok) throw new Error('검증 실패: ' + accepted.message);
      if (accepted.dropped !== 0) throw new Error('버린 사건이 있다');
      const session = ss.prepareReplay(decoded.file, accepted, null);
      return { session, keep: new Uint8Array(session.columns.t_ms.length).fill(1) };
    };
    const out = {};
    if (job.kind === 'sha') {
      out.cases = job.cases.map((c) => {
        const bytes = rf.encodeScenarioFile(sc.generateScenario(sc.defaultParams(c.preset, c.seed)));
        return { ...c, bytes: bytes.byteLength, sha256: hex(bytes) };
      });
    }
    if (job.kind === 'files') {
      mkdirSync(job.dir, { recursive: true });
      const small = rf.encodeScenarioFile(sc.generateScenario({ ...sc.defaultParams('concert', 'fx-220-small'), ...job.small }));
      const research = rf.encodeReplayFile({ schema: 'peaket-forensics-v2', source: 'RESEARCH', seatCount: 1000, sectionCount: 3,
        saleStart: '2026-11-28T09:00:00.000Z', eventId: 'evt-fx-220', windowFromMs: 0, windowToMs: 120000 }, columnsOf([]));
      out.small = join(job.dir, 'small.arrow');
      out.research = join(job.dir, 'research.arrow');
      out.broken = join(job.dir, 'broken.arrow');
      writeFileSync(out.small, small);
      writeFileSync(out.research, research);
      writeFileSync(out.broken, Buffer.from('hello, this is plain text and not an arrow file'));
      const { session, keep } = open(small, 'SYNTHETIC');
      const range = { fromMs: session.bounds.fromMs, toMs: session.bounds.toMs };
      const timeline = (filter) => tb.timelineRows(xf.timelineSeries(session.columns, keep, session.bounds, filter))
        .map((r) => [r.second, r.queueEnter, r.holdTry, r.conflict, r.sale].map(String));
      const summary = (filter) => tb.summaryRows(xf.summarize(session.columns, keep, filter), 'SYNTHETIC').map((r) => [r.label, String(r.value)]);
      const state = cp.reconstructAt(session.checkpoints, session.columns, session.bounds.toMs);
      out.view = {
        bounds: session.bounds,
        timeline: timeline(range),
        timelineSection1: timeline({ ...range, sections: [1] }),
        summary: summary(range),
        summarySection1: summary({ ...range, sections: [1] }),
        seats: tb.seatLegend().map((item) => [item.label, state.filter((v) => v === item.state).length]),
        deviceGroups: new Set(session.columns.device_group).size,
      };
    }
    if (job.kind === 'operating') {
      mkdirSync(job.dir, { recursive: true });
      // 운영 원천 파일(몸통 압축 없음). 조사 원천은 묶음 밖 여정 120개와 묶음 계정 여정 8개이고,
      // 두 무리의 단계 시간이 달라야 member를 바꾼 틀린 구현이 드러난다. 연구 원천은 묶음 칸이 없어 모두 0이다(정본 §4.2)
      const investigation = job.source === 'INVESTIGATION';
      const rows = [];
      // 묶음 밖 여정의 단계별 걸린 시간을 만든 규칙에서 바로 모은다(화면·stageBands와 따로, 시험 리뷰 TR3-05)
      const spans = [];
      for (let s = 0; s < 128; s += 1) {
        const member = investigation && s % 16 === 5 ? 1 : 0;
        const queue = -300000 + s * 2000;
        const admit = queue + (member ? 30000 + ((s * 13) % 1000) : 60000 + ((s * 7919) % 50000));
        const hold = admit + (member ? 50 + (s % 20) : 3000 + ((s * 104729) % 20000));
        const pay = hold + (member ? 500 + (s % 50) : 20000 + ((s * 1299709) % 40000));
        const sale = pay + (member ? 300 + (s % 30) : 1000 + ((s * 15485863) % 5000));
        const seat = { seat: s, section: 1 + (s % 3) };
        if (member === 0) spans.push([queue, admit - queue, hold - admit, pay - hold, sale - pay]);
        rows.push({ t_ms: queue, kind: 7, session: s, member });
        rows.push({ t_ms: admit, kind: 1, session: s, member });
        rows.push({ t_ms: hold, kind: 2, ...seat, result: ev.RESULT.HELD, session: s, member });
        rows.push({ t_ms: pay, kind: 4, ...seat, session: s, member });
        rows.push({ t_ms: sale, kind: 5, ...seat, result: ev.RESULT.PAID, session: s, member });
      }
      rows.sort((a, b) => a.t_ms - b.t_ms);
      const meta = { schema: 'peaket-forensics-v2', source: job.source, seatCount: 1000, sectionCount: 4,
        saleStart: '2026-11-28T09:00:00.000Z', eventId: job.eventId, windowFromMs: -600000, windowToMs: 600000 };
      const bytes = rf.encodeReplayFile(investigation ? { ...meta, caseId: job.caseId, snapshotVersion: '2' } : meta, columnsOf(rows));
      out.path = join(job.dir, investigation ? 'investigation.arrow' : 'research.arrow');
      writeFileSync(out.path, bytes);
      const { session, keep } = open(bytes, job.source);
      const band = (member) => tb.baselineRows(tb.stageBands(session.columns, keep, member)).map((r) => [r.stage, r.p1, r.p50, r.p99, r.n].map(String));
      out.member0 = band(0);
      out.member1 = band(1);
      // 정본 §2.1 집계 정의: 오름차순으로 정렬해 가장 가까운 순위 ceil(p/100 × n)(1부터)
      const nearest = (values, p) => [...values].sort((a, b) => a - b)[Math.max(1, Math.ceil((p / 100) * values.length)) - 1];
      out.independent = job.stages.map((label, k) => {
        const values = spans.map((span) => span[k]);
        return [label, nearest(values, 1), nearest(values, 50), nearest(values, 99), values.length].map(String);
      });
    }
    process.stdout.write(JSON.stringify(out));
  `;
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: FORENSICS,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: '', FX_JOB: JSON.stringify(job) },
  });
  return JSON.parse(stdout);
}

// F-04-9 시험의 작은 매개변수(계획 §16.4 ④): 좌석 1,000·구역 3·대기 2,500·시간창 2분·봇 0.3
const SMALL = { seats: 1_000, sectionCount: 3, queueSize: 2_500, windowMs: 120_000, botRatio: 0.3 };
const smallFiles = (testInfo) => nodeJob({ kind: 'files', dir: testInfo.outputPath('files'), small: SMALL });

// 모든 시험은 페이지 오류(pageerror)를 모아 끝에 0건을 단언한다(계획 §16.4)
const test = base.extend({
  pageErrors: [
    async ({ page }, use) => {
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      await use(errors);
      expect(errors, '페이지 오류가 없어야 한다').toEqual([]);
    },
    { auto: true },
  ],
});

test.beforeEach(async ({ page, browser }, testInfo) => {
  // 어느 엔진 판으로 쟀는지 결과(reports/forensics-files.json)에 남긴다
  testInfo.annotations.push({ type: 'engine', description: `${testInfo.project.name} ${browser.version()}` });
  if (testInfo.project.name === 'firefox') testInfo.annotations.push({ type: 'firefox-kind', description: firefoxKind(process.env.PEAKET_FIREFOX) });
  // Vite가 처음 apache-arrow를 가져올 때 의존성을 다시 묶으면 HTML 화면이 다시 읽힌다(계획 §16.7 위험 1, F-04-9 §17.10 5).
  // 갱신 클라이언트가 없는 원본 모듈 문서에서 해독·쓰기 모듈을 먼저 가져와 데운다
  await page.goto('/src/lib/forensics/prng.ts');
  await page.evaluate(async () => {
    await import('/src/lib/forensics/replay-file.ts');
    await import('/src/lib/replay/arrow-ipc.ts');
  });
});

/** [이 시나리오 내려받기]를 눌러 내려받기 사건을 받는다 */
async function download(page) {
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: DOWNLOAD_WAIT }),
    page.getByRole('button', { name: '이 시나리오 내려받기', exact: true }).click(),
  ]);
  return file;
}

/** [파일 불러오기]를 눌러 열린 파일 고르기 창에 파일을 준다(단추 → 처리기 → 숨긴 파일 입력) */
async function choose(page, files) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: CHOOSER_WAIT }),
    page.getByRole('button', { name: '파일 불러오기', exact: true }).click(),
  ]);
  expect(chooser.isMultiple(), '파일 고르기 창이 여러 파일을 받는다').toBe(false);
  await chooser.setFiles(files);
}

/** 숨긴 파일 입력(역할이 없어 형식 선택자로 찾는다). 하나뿐이고 고른 뒤 값이 비어야 같은 파일을 다시 고를 수 있다 */
async function expectFileInputCleared(page) {
  const input = page.locator('input[type="file"]');
  await expect(input).toHaveCount(1);
  await expect(input).toHaveValue('');
}

const cellsOf = (table) => table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => Array.from(row.cells, (cell) => (cell.textContent ?? '').trim())));

/** 재생 화면이 열렸다. 정적 보드에도 같은 제목이 있으므로 정적 보드에 없는 재생 위치 슬라이더를 먼저 본다 */
async function expectReplayScreen(page) {
  const main = page.locator('main#main');
  await expect(main.getByRole('slider', { name: '재생 위치' })).toBeVisible();
  for (const name of REPLAY_HEADINGS) await expect(main.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function expectNothingDrawn(page) {
  for (const name of REPLAY_HEADINGS) await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('slider')).toHaveCount(0);
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.locator('footer')).toHaveCount(0);
}

async function expectRejected(page, reason) {
  const alert = page.getByRole('alert').filter({ hasText: REJECT_TITLE });
  await expect(alert).toHaveCount(1);
  // 띠 제목과 그 파일의 이유 한 줄만(정본 §2.2)
  await expect(alert).toHaveText(new RegExp(`^\\s*${escape(REJECT_TITLE)}\\s*${escape(reason)}\\s*$`));
  await expectNothingDrawn(page);
  await expectFileInputCleared(page);
}

/** 재생 위치에 초점을 두고 Space로 멈춘다(처음은 재생 중, 계획 §16.4 FX-T8 ⑤) */
async function pause(page) {
  const slider = page.getByRole('slider', { name: '재생 위치' });
  await slider.focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('region', { name: '타임라인' }).getByRole('button', { name: '재생', exact: true })).toBeVisible();
  return slider;
}

async function axeViolations(page) {
  // 개발 서버에만 붙는 퍼블리싱 도구(상태 고르기·원천 바꿔 보기, App.tsx import.meta.env.DEV)는 화면이 아니라서 뺀다
  const { violations } = await new AxeBuilder({ page })
    .withTags(AXE_TAGS)
    .exclude('aside[aria-label="퍼블리싱 상태 고르기"]')
    .exclude('nav[aria-label="원천 바꿔 보기 · 개발용"]')
    .analyze();
  return violations.map((v) => `${v.id}(${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('LCH-220 ⑦ 데스크톱·태블릿 배치에서 [이 시나리오 내려받기]가 머리의 프리셋·시드로 파일을 내려받고 SHA-256이 Node 기준값과 같다', async ({ page }) => {
  const { cases } = nodeJob({
    kind: 'sha',
    cases: [
      { preset: 'concert', seed: '20261021' },
      { preset: 'sports', seed: 'fx-220.b' },
    ],
  });
  const [concert, sports] = cases;
  for (const c of cases) expect(c.sha256, `Node ${c.preset}: SHA-256`).toMatch(/^[0-9a-f]{64}$/);
  expect(concert.sha256, 'Node 기준값 둘이 달라야 한다').not.toBe(sports.sha256);

  // 데스크톱: 처음 화면(인기 콘서트, 시드 칸 20261021)
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  let desktopDownloads = 0;
  page.on('download', () => {
    desktopDownloads += 1;
  });
  // 만드는 동안에는 두 파일 단추를 누를 수 없다(정본 §2.1, 시험 리뷰 TR3-02): 연달아 두 번 눌러도 파일은 하나다
  const [first] = await Promise.all([
    page.waitForEvent('download', { timeout: DOWNLOAD_WAIT }),
    page.getByRole('button', { name: '이 시나리오 내려받기', exact: true }).dblclick(),
  ]);
  expect(first.suggestedFilename()).toBe('peaket-forensics-concert-20261021.arrow');
  const firstBytes = readFileSync(await first.path());
  expect(firstBytes.byteLength).toBe(concert.bytes);
  expect(sha256(firstBytes), '데스크톱 내려받기 SHA-256').toBe(concert.sha256);
  // 내려받기 사건은 차례대로 온다. 한 번 더 눌러 받은 파일이 둘째여야 두 번째 누름이 파일을 내지 않은 것이다(고정 대기 없이)
  const again = await download(page);
  expect(again.suggestedFilename()).toBe('peaket-forensics-concert-20261021.arrow');
  expect(desktopDownloads, '두 번 누른 내려받기는 파일 하나만 내야 한다').toBe(2);

  // 태블릿: 스포츠 프리셋 상태에서 시드를 바꾼다
  await page.setViewportSize(TABLET);
  await page.goto(at({ state: '스포츠 플레이오프 오픈' }));
  let downloads = 0;
  page.on('download', () => {
    downloads += 1;
  });
  const seed = page.getByLabel('시드', { exact: true });
  // 틀린 시드(공백)면 만들지 않고 시드 칸을 틀림으로 표시한다(정본 §2.1)
  await seed.fill('a b');
  await page.getByRole('button', { name: '이 시나리오 내려받기', exact: true }).click();
  await expect(seed).toHaveAttribute('aria-invalid', 'true');
  // 맞는 시드로 고쳐 내려받는다. 내려받기 사건은 차례대로 오므로, 틀린 시드가 파일을 냈다면 이 앞에 하나가 더 있다
  await seed.fill('fx-220.b');
  const second = await download(page);
  expect(second.suggestedFilename()).toBe('peaket-forensics-sports-fx-220-b.arrow');
  const secondBytes = readFileSync(await second.path());
  expect(secondBytes.byteLength).toBe(sports.bytes);
  expect(sha256(secondBytes), '태블릿 내려받기 SHA-256').toBe(sports.sha256);
  expect(downloads, '틀린 시드로는 내려받기가 없어야 한다').toBe(1);
  await expect(seed).not.toHaveAttribute('aria-invalid', 'true');
});

test('LCH-220 ⑧ 내려받은 파일을 [파일 불러오기]로 주면 그 파일을 재생 화면으로 열고 합성 원천 문구만 보인다', async ({ page }, testInfo) => {
  await page.goto(at({ state: '스포츠 플레이오프 오픈' }));
  await page.getByLabel('시드', { exact: true }).fill('fx-220');
  const file = await download(page);
  expect(file.suggestedFilename()).toBe('peaket-forensics-sports-fx-220.arrow');
  const saved = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(saved);

  await choose(page, saved);
  // 기다림은 다른 시험과 같다(설정의 expect 30초·시험 한도 300초, 계획 §16.12 2)
  await expectReplayScreen(page);
  // 재생을 멈춰 프레임마다 다시 그리는 일을 멈춘 뒤 본다(재생 중인 전체 프리셋 화면은 조작 반응이 느리다)
  await pause(page);
  const main = page.locator('main#main');
  await expect(main.getByText(BOT_RULE_NOTICE, { exact: true })).toBeVisible();
  // 조사 원천 문구(POL-046)와 기준선 칸은 합성 화면에 없다(정본 §2.1)
  await expect(page.getByText('POL-046')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '단계별 시간 대 정상 기준선' })).toHaveCount(0);
  // 그 파일을 열었다: 좌석 상태 표의 합이 스포츠 프리셋 좌석 수 3만 석(정본 §5.1)이다
  const seatTable = page.getByRole('table', { name: '좌석 상태 요약(표로 보기)' });
  await expect.poll(async () => (await cellsOf(seatTable)).reduce((sum, [, count]) => sum + Number(count.replaceAll(',', '')), 0)).toBe(30_000);
  await expectFileInputCleared(page);

  // 시나리오를 다시 고르면 불러온 파일을 지운다(정본 §2.1)
  await page.getByRole('button', { name: /^스포츠 플레이오프 오픈/ }).click();
  await expect(page.getByRole('slider')).toHaveCount(0);
});

test('LCH-220 ⑨ 깨진 파일·확장자 다름·연구 원천 파일은 띠 제목과 그 파일의 이유 한 줄만 보이고 아무것도 그리지 않는다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  await page.goto('/');

  await choose(page, files.broken);
  await expectRejected(page, REASON.magic);

  // accept(.arrow)는 고르기 창의 거름일 뿐이다. 창을 건너 준 다른 확장자도 코드가 막는다(계획 §16.7 2)
  await choose(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('메모입니다. Arrow 파일이 아닙니다.') });
  await expectRejected(page, REASON.extension);

  await choose(page, files.research);
  await expectRejected(page, REASON.mismatch);

  // 거절 뒤 정상 파일을 주면 띠가 사라지고 재생 화면이 열린다(계획 §16.7 6)
  await choose(page, files.small);
  await expect(page.getByRole('alert').filter({ hasText: REJECT_TITLE })).toHaveCount(0);
  await expectReplayScreen(page);
  await expectFileInputCleared(page);

  // [다시 만들기]도 불러온 파일을 지운다(정본 §2.1, 시험 리뷰 TR3-03)
  await page.getByRole('button', { name: '다시 만들기', exact: true }).click();
  await expect(page.getByRole('slider')).toHaveCount(0);
});

test("LCH-220 ⑩ 정적 보드의 '파일 거절' 상태도 띠만 보이고 아무것도 그리지 않는다", async ({ page }) => {
  const cases = [
    { label: '데스크톱 합성', viewport: DESKTOP, query: { state: '파일 거절' } },
    { label: '태블릿 합성', viewport: TABLET, query: { state: '파일 거절' } },
    // 휴대폰의 파일 거절은 조사·연구 원천에만 있다(합성은 휴대폰 머리에 [파일 불러오기]가 없다)
    { label: '휴대폰 조사', viewport: PHONE, query: { state: '파일 거절', source: '조사' } },
    { label: '데스크톱 연구', viewport: DESKTOP, query: { state: '파일 거절', source: '연구' } },
  ];
  for (const c of cases) {
    await page.setViewportSize(c.viewport);
    await page.goto(at(c.query));
    await expect(page.getByRole('alert').filter({ hasText: REJECT_TITLE }), `${c.label}: 띠`).toBeVisible();
    for (const name of ['좌석 리플레이', '타임라인', '교차 필터']) {
      await expect(page.getByRole('heading', { name, exact: true }), `${c.label}: '${name}'를 그리지 않는다`).toHaveCount(0);
    }
    await expect(page.locator('footer'), `${c.label}: 상태 띠를 그리지 않는다`).toHaveCount(0);
  }
});

// 계획 §16.4 밖에 더한 시험(이 파일 '### 시험 이의'): 결함 D3은 운영 빌드의 연구 원천에도 있다(계획 §16.3). 기준 트리에서 D3 자체로 실패하는 시험이 없어 둔다
test('LCH-220 ⑪ 운영 화면의 연구 원천 재생에는 조사 원천 기준선 칸과 POL-046 문구가 없다', async ({ page }, testInfo) => {
  const research = nodeJob({ kind: 'operating', source: 'RESEARCH', dir: testInfo.outputPath('research'), eventId: EVENT_ID, stages: STAGES });
  const body = readFileSync(research.path);
  await page.route('**/v1/ops/research-exports/*', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/vnd.apache.arrow.file', 'cache-control': 'no-store' },
      body,
    }),
  );
  await page.goto(`/operating.html?event=${EVENT_ID}&export=${EXPORT_ID}`);
  const main = page.locator('main#main');
  await expect(main.getByRole('slider', { name: '재생 위치' })).toBeVisible({ timeout: 60_000 });
  await expect(main.getByRole('heading', { name: '교차 필터', exact: true })).toBeVisible();
  await expect(main.getByText(BOT_RULE_NOTICE, { exact: true })).toBeVisible();
  // 조사 원천 문구(POL-046)와 기준선 칸은 연구 화면에 없다(정본 §2.1)
  await expect(page.getByText('POL-046')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '단계별 시간 대 정상 기준선' })).toHaveCount(0);
});

// D5 재현(계획 §16.12 1): 정본 §2.1 교차 필터 차원(구역·결과·사건 종류·봇 등급·네트워크 유형·묶음)에 기기 묶음은 없다.
// 기기 묶음은 후보 패널의 '기기 묶음 목록'이다. 걸린 시간으로 판정하지 않는다
test('LCH-220 ⑫ 재생 화면의 교차 필터에는 기기 묶음 체크 상자가 없다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  expect(files.view.deviceGroups, '파일에 서로 다른 기기 묶음이 둘 이상 있어야 비교가 뜻이 있다').toBeGreaterThanOrEqual(2);
  await page.goto('/');
  await choose(page, files.small);
  await expectReplayScreen(page);

  const filters = page.getByRole('region', { name: '교차 필터' });
  // 대조군: 합성 원천의 네트워크 유형 차원은 같은 칸에 있다
  await expect(filters.getByRole('group', { name: '네트워크 유형' })).toBeVisible();
  await expect(filters.getByText('기기 묶음', { exact: true }), "교차 필터에 범례 '기기 묶음'이 있다").toHaveCount(0);
  await expect(filters.getByRole('checkbox', { name: /^기기 / }), "교차 필터에 '기기 …' 체크 상자가 있다").toHaveCount(0);
});

test('FX-T8 ⑤ 불러온 재생 화면의 타임라인은 키보드로 재생·일시정지·되감기·구간 고르기·지우기가 되고 값이 정확하다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  await page.goto('/');
  await choose(page, files.small);
  await expectReplayScreen(page);

  // 작은 파일의 시간창은 T−10:00~T+02:00(합성 로비 10분, 시간창 2분)
  const slider = page.getByRole('slider', { name: '재생 위치' });
  await expect(slider).toHaveAttribute('aria-valuemin', '-600000');
  await expect(slider).toHaveAttribute('aria-valuemax', '120000');
  await pause(page);

  const step = async (key, now, text) => {
    await page.keyboard.press(key);
    await expect(slider, `${key} 뒤 위치`).toHaveAttribute('aria-valuenow', String(now));
    if (text !== undefined) await expect(slider, `${key} 뒤 글`).toHaveAttribute('aria-valuetext', text);
  };
  // 정본 §2.3: ←→ 1초, Shift+←→ 10초, Home·End 처음·끝. 양 끝에서는 더 가지 않는다
  await step('Home', -600_000, `T${MINUS}10:00`);
  await step('ArrowLeft', -600_000, `T${MINUS}10:00`);
  await step('ArrowRight', -599_000, `T${MINUS}09:59`);
  await step('Shift+ArrowRight', -589_000, `T${MINUS}09:49`);
  await step('ArrowLeft', -590_000, `T${MINUS}09:50`);
  await step('End', 120_000, 'T+02:00');
  await step('ArrowRight', 120_000, 'T+02:00');
  // 정본 §2.3: [로 한 끝, 다시 [로 다른 끝, Esc로 지우기
  await step('Home', -600_000);
  await step('[', -600_000);
  await step('Shift+ArrowRight', -590_000);
  await step('Shift+ArrowRight', -580_000);
  await step('Shift+ArrowRight', -570_000);
  await step('[', -570_000, `T${MINUS}09:30 · 구간 T${MINUS}10:00~T${MINUS}09:30`);
  await step('Escape', -570_000, `T${MINUS}09:30`);
  // Space로 다시 재생하면 위치가 앞으로 간다
  await page.keyboard.press('Space');
  await expect(page.getByRole('region', { name: '타임라인' }).getByRole('button', { name: '일시정지', exact: true })).toBeVisible();
  await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(-570_000);
});

test('FX-T8 ⑥ 타임라인·고른 범위 요약·좌석 상태의 [표로 보기] 칸 값이 같은 파일을 Node에서 같은 집계로 낸 값과 같다', async ({ page }, testInfo) => {
  const { small, view } = smallFiles(testInfo);
  // 시간창 T−10:00~T+02:00을 1초 칸으로 = 720칸(정본 §2.1 집계 정의)
  expect(view.timeline.length).toBe(720);
  expect(view.timelineSection1, '구역 1로 거르면 막대가 달라져야 비교가 뜻이 있다').not.toEqual(view.timeline);
  expect(view.summarySection1).not.toEqual(view.summary);

  // D6 재현(계획 §16.12, 시험 리뷰 TR3-06): 후보 Worker는 화면이 붙을 때 하나만 만들고 조건이 바뀌어도 새로 만들지 않는다.
  // 브라우저의 Worker 생성자를 감싸 후보 Worker를 만든 수·끝낸 수를 센다(앱 상태가 아니라 브라우저 경계를 센다).
  // 개발 빌드의 StrictMode는 처음 붙을 때 효과를 두 번 돌려 하나를 만들고 끝낼 수 있으므로 '만든 수 − 끝낸 수 = 1'과 '조건을 바꿔도 만든 수가 그대로'를 본다
  await page.addInitScript(() => {
    const Native = window.Worker;
    const count = { created: 0, terminated: 0 };
    Object.defineProperty(window, '__fxCandidateWorkers', { value: count });
    window.Worker = class extends Native {
      constructor(url, options) {
        super(url, options);
        this.fxCandidate = String(url).includes('candidate.worker');
        if (this.fxCandidate) count.created += 1;
      }
      terminate() {
        if (this.fxCandidate) count.terminated += 1;
        super.terminate();
      }
    };
  });
  const candidateWorkers = () => page.evaluate(() => ({ ...window.__fxCandidateWorkers }));

  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await expect.poll(async () => {
    const { created, terminated } = await candidateWorkers();
    return created - terminated;
  }, { message: '재생 화면에 떠 있는 후보 Worker가 하나여야 한다' }).toBe(1);
  const slider = await pause(page);
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuenow', '120000');

  const timeline = page.getByRole('region', { name: '타임라인' });
  await timeline.getByText('표로 보기', { exact: true }).click();
  const timelineTable = page.getByRole('table', { name: '초당 대기열 진입·홀드 시도·경합·판매' });
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });
  const seatTable = page.getByRole('table', { name: '좌석 상태 요약(표로 보기)' });
  await expect.poll(() => cellsOf(timelineTable)).toEqual(view.timeline);
  await expect.poll(() => cellsOf(summaryTable)).toEqual(view.summary);
  // 좌석 수는 천 단위 쉼표를 빼고 견준다
  await expect
    .poll(async () => (await cellsOf(seatTable)).map(([label, count]) => [label, Number(count.replaceAll(',', ''))]))
    .toEqual(view.seats);
  // 그림(초당 막대) 수 = 표 행 수
  await expect(slider.locator('div[aria-hidden="true"] > span')).toHaveCount(view.timeline.length);

  // 교차 필터 '구역 1'을 고르면 타임라인·요약이 같은 조건으로 다시 집계된다
  const beforeFilter = await candidateWorkers();
  await page.getByRole('checkbox', { name: '구역 1', exact: true }).check();
  await expect.poll(() => cellsOf(timelineTable)).toEqual(view.timelineSection1);
  await expect.poll(() => cellsOf(summaryTable)).toEqual(view.summarySection1);
  // React는 효과(useEffect)를 그린 뒤에 돌린다. 두 프레임을 넘겨 조건이 바뀐 뒤의 효과가 돈 다음에 센다
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const afterFilter = await candidateWorkers();
  expect(afterFilter.created, "'구역 1'을 고르면 후보 Worker를 새로 만든다(D6)").toBe(beforeFilter.created);
  expect(afterFilter.created - afterFilter.terminated, '떠 있는 후보 Worker가 하나여야 한다').toBe(1);
});

test('FX-T8 ⑦ 불러온 재생 화면과 파일 거절 화면은 axe WCAG 2.2 AA 위반이 0이다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  await page.goto('/');
  await choose(page, files.small);
  await expectReplayScreen(page);
  // 재생을 멈추고 후보 패널이 다 그린 뒤 본다(움직이는 화면을 재지 않는다)
  await pause(page);
  await expect(page.getByRole('table', { name: '후보 요약(표로 보기)' })).toBeVisible();
  expect(await axeViolations(page), '재생 화면').toEqual([]);

  await choose(page, files.broken);
  await expect(page.getByRole('alert').filter({ hasText: REJECT_TITLE })).toHaveText(new RegExp(escape(REASON.magic)));
  await expectNothingDrawn(page);
  expect(await axeViolations(page), '파일 거절 화면').toEqual([]);
});

test('FX-T8 ⑧ 운영 화면의 조사 원천 기준선 표가 같은 파일을 Node에서 낸 1·50·99 백분위와 같다', async ({ page }, testInfo) => {
  const inv = nodeJob({ kind: 'operating', source: 'INVESTIGATION', dir: testInfo.outputPath('investigation'), eventId: EVENT_ID, caseId: CASE_ID, stages: STAGES });
  // 시험 파일을 만든 규칙에서 따로 나오는 값(시험 리뷰 TR3-05): 단계 다섯(정본 §2.1 차례), 단계마다 묶음 밖 여정 128 − 8 = 120개.
  // 백분위도 그 규칙의 걸린 시간을 정본 §2.1의 가장 가까운 순위로 따로 셌다. 화면과 같은 stageBands가 틀리면 여기서 갈린다
  expect(inv.independent.map(([stage]) => stage)).toEqual(STAGES);
  expect(inv.independent.map(([, , , , n]) => n)).toEqual(['120', '120', '120', '120', '120']);
  expect(inv.member0, 'stageBands(…, 0)가 규칙에서 따로 센 기준선과 다르다').toEqual(inv.independent);
  // 묶음 계정 여정의 값과 달라야 member를 바꾼 결함이 드러난다
  expect(inv.member1, '묶음 밖과 묶음 계정 기준선이 같으면 비교가 뜻이 없다').not.toEqual(inv.member0);
  const body = readFileSync(inv.path);
  await page.route('**/v1/ops/fraud-cases/*/replay-export*', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/vnd.apache.arrow.file', 'cache-control': 'no-store' },
      body,
    }),
  );
  await page.goto(`/operating.html?event=${EVENT_ID}&case=${CASE_ID}`);
  await expect(page.locator('main#main')).toBeVisible({ timeout: 60_000 });
  const table = page.getByRole('table', { name: '단계별 시간 대 정상 기준선(표로 보기)' });
  await expect.poll(() => cellsOf(table)).toEqual(inv.independent);
});
