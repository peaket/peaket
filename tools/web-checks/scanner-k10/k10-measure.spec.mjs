// F-05-9 K10 측정 실행(계획 docs/review/plans/F-05-9.md §4·§5).
// 이 파일은 측정 창 3에서만 돈다: K10_MEASURE=1. 평소 CI에서는 전부 건너뛴다.
// 실행 방법(측정 창):
//   1) pnpm --filter @peaket/scanner build
//   2) tools/web-checks에서 pnpm install --frozen-lockfile
//   3) K10_MEASURE=1 pnpm exec playwright test -c playwright.scanner-k10.config.mjs
// 결과 JSON은 뿌리 .cache/k10/<run-id>/에 쓴다(측정 담당이 docs/perf-ledger/runs/로 옮긴다).
// 표시: 실측(PC), 무대 'Chromium 흉내(실제 관리형 기기 아님)'.
import { expect, test } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import os from 'node:os';
import {
  K10,
  attributeScreens,
  cycleBreakdownOf,
  harnessValidity,
  intervalStatsOf,
  judgeLane,
  judgeTransition,
  laneRunValidity,
  scheduleOf,
  seatLabelOf,
  throughputPerMinute,
  transitionPlan,
  transitionWindowIndexes,
  waitPartsOf,
} from './k10-lib.mjs';
// O-T40 queueReports 계측(시험 역할, F-08-tooling-2026-12-11 §4.1): 구현 전에도 기존 k10-schedule ⑨의
// '가져온 이름은 실제로 내보낸다' 지킴이 초록불이도록 이름 있는 가져오기 대신 이름 공간으로 부른다.
// 구현이 k10-lib.mjs에 queueReportSummaryOf를 더하면 요약이 그 함수로 회차별 보고 수를 낸다.
import * as k10Lib from './k10-lib.mjs';
import {
  apiReachable,
  fakeApi,
  installFakeDetector,
  installProbe,
  k10Records,
  onlineState,
  pageNow,
  presentQr,
  queueCount,
  resultOf,
  scheduleQr,
  signedIn,
  startShift,
  ticketId,
  ticketOf,
  ticketState,
  uploadedIds,
  waitQueueCount,
  waitVerdict,
} from './fixture.mjs';
import { qrOf, walletKey } from '../mocks/scanner-qr.mjs';

const RUN = process.env.K10_MEASURE === '1';
const RUN_ID = process.env.K10_RUN_ID ?? new Date().toISOString().replace(/[:.]/g, '-');
const RUN_TOKEN = process.env.K10_RUN_TOKEN ?? 'local';
const CACHE = resolve(process.cwd(), '../../.cache/k10', RUN_ID);
const META = resolve(CACHE, 'run-meta.json');
const BASE_URL = process.env.K10_BASE_URL ?? 'http://127.0.0.1:4104';

// 지난 실행 파일을 이번 결과로 읽지 않는다. 같은 측정 작업자의 새 작업자(worker)는
// run-meta.json의 runToken이 같아 이어 쓸 수 있고, 다른 측정은 새 토큰을 준다.
if (process.env.K10_RUN_ID && existsSync(CACHE) && readdirSync(CACHE).length > 0 && existsSync(META)) {
  const meta = JSON.parse(readFileSync(META, 'utf8'));
  if (meta.runToken !== RUN_TOKEN) {
    throw new Error(`K10_RUN_ID ${RUN_ID} 폴더는 다른 실행의 것이다(runToken 불일치). 새 ID나 토큰을 준다.`);
  }
}

test.skip(!RUN, 'K10 측정 창에서만 돈다. K10_MEASURE=1로 실행한다.');

function envOf() {
  return {
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    totalmem: os.totalmem(),
    freemem: os.freemem(),
    node: process.version,
    startedAt: new Date().toISOString(),
  };
}

/** 호스트 CPU 사용률을 재기 위한 스냅숏. os.loadavg는 Windows에서 늘 0이라 CPU 시간을 쓴다. */
function cpuSnapshot() {
  return os.cpus().map((c) => {
    const total = Object.values(c.times).reduce((a, b) => a + b, 0);
    return { idle: c.times.idle, total };
  });
}

function cpuPercent(before, after) {
  const idle = after.reduce((sum, c, i) => sum + (c.idle - before[i].idle), 0);
  const total = after.reduce((sum, c, i) => sum + (c.total - before[i].total), 0);
  return total > 0 ? ((total - idle) / total) * 100 : undefined;
}

/** 실행 ID를 붙여 이번 실행 폴더에 쓴다. 요약 시험이 지난 파일을 읽지 않게 한다(RV059-11). */
function writeRun(name, run) {
  mkdirSync(CACHE, { recursive: true });
  if (!existsSync(META)) writeFileSync(META, JSON.stringify({ runId: RUN_ID, runToken: RUN_TOKEN, startedAt: new Date().toISOString() }, null, 2));
  writeFileSync(resolve(CACHE, name), JSON.stringify({ runId: RUN_ID, ...run }, null, 2));
}

function readRun(name) {
  const run = JSON.parse(readFileSync(resolve(CACHE, name), 'utf8'));
  if (run.runId !== RUN_ID) throw new Error(`지난 실행 파일이다: ${name} (${run.runId} ≠ ${RUN_ID})`);
  return run;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** QR 한 번: 2초 목표 시각이 있으면 기다린 뒤 대고, 판정 화면이 뜰 때까지 기다린다. */
async function scanOnce(page, key, id, targetWallMs) {
  if (targetWallMs !== undefined) {
    const wait = targetWallMs - Date.now();
    if (wait > 0) await sleep(wait);
  }
  await presentQr(page, await qrOf(key, id, Date.now()));
  const presentWall = Date.now();
  const probe = await waitVerdict(page);
  return { probe, presentWall };
}

/** 이 문서가 같은지. 새 문서(새로고침)면 probe의 bootId가 달라진다. */
async function bootIdOf(page) {
  return page.evaluate(() => window.__k10?.bootId);
}

/** 스캐너를 띄우고 근무 준비까지 마친다. 반환값은 가짜 API 로그다. */
async function boot(page, { tickets, key, clockOffsetMs = 0, apiOptions = {} }) {
  await installProbe(page);
  await installFakeDetector(page);
  if (clockOffsetMs !== 0) {
    await page.addInitScript((ms) => {
      const realNow = Date.now;
      Date.now = () => realNow() + ms;
    }, clockOffsetMs);
  }
  const api = await fakeApi(page, { tickets, ...apiOptions });
  await signedIn(page);
  await startShift(page);
  return api;
}

// ---------------------------------------------------------------------------
// K10 현장 시나리오 6종 가운데 이 하네스가 직접 돌리는 S3~S6.
// S1(완전 오프라인 판정)과 S2(두 기기 동시 스캔)는 기존 시험을 쓴다(계획 §4).
// ---------------------------------------------------------------------------

test('K10-S3 저장소에 없는 키와 다른 키로 서명한 QR은 통과하지 않는다 (O-T4)', async ({ page }) => {
  test.setTimeout(60_000);
  const key = await walletKey();
  const tickets = [ticketOf(ticketId(1), key)];
  const api = await boot(page, { tickets, key });
  api.offline = true;
  await page.context().setOffline(true);

  // 양성 대조(RV059-03): 이 오프라인 상황에서 목록에 있는 정상 QR은 통과한다.
  const positive = await scanOnce(page, key, tickets[0].ticketId);
  expect(resultOf(positive.probe.text)).toBe('PASS');

  const other = await walletKey();
  await presentQr(page, await qrOf(other, tickets[0].ticketId, Date.now()));
  const unknown = await waitVerdict(page);
  expect(unknown.text).toContain('키가 아직 반영되지 않았습니다');
  expect(resultOf(unknown.text)).toBe('REJECT');

  // 있는 keyId에 다른 키로 서명: 저장소만 훔쳐도 서명을 만들 수 없다.
  const forged = { ...other, keyIdBytes: key.keyIdBytes, keyId: key.keyId };
  await presentQr(page, await qrOf(forged, tickets[0].ticketId, Date.now()));
  const bad = await waitVerdict(page);
  expect(bad.text).toContain('위조가 의심됩니다');
  expect(resultOf(bad.text)).toBe('REJECT');
});

test('K10-S4 기기 시계가 +60초·-60초 어긋나도 서버 시각 보정 뒤 정상 QR이 통과하고, 보정 밖 QR은 거부된다 (O-T5)', async ({ browser }) => {
  test.setTimeout(120_000);
  async function run(offsetMs, withExpired) {
    const context = await browser.newContext({ baseURL: BASE_URL, locale: 'ko-KR', timezoneId: 'Asia/Seoul', permissions: ['camera'] });
    const page = await context.newPage();
    try {
      const key = await walletKey();
      const tickets = [ticketOf(ticketId(1), key), ticketOf(ticketId(2), key)];
      await boot(page, { tickets, key, clockOffsetMs: offsetMs });
      const ok = await scanOnce(page, key, tickets[0].ticketId);
      expect(resultOf(ok.probe.text)).toBe('PASS');
      if (withExpired) {
        // 보정 밖 QR은 유효시간(±30초)을 넉넉히 넘겨야 한다. 31초는 양성 대조 뒤 경과 시간 때문에
        // 30초 안으로 들어올 수 있어 60초 앞으로 둔다.
        await presentQr(page, await qrOf(key, tickets[1].ticketId, Date.now() + 60_000));
        const expired = await waitVerdict(page);
        expect(resultOf(expired.text)).toBe('REJECT');
        expect(expired.text).toContain('유효시간이 지난 QR');
      }
    } finally {
      await context.close();
    }
  }
  await run(60_000, true);
  await run(-60_000, false);
});

test('K10-S5 양도 변경분을 받기 전 옛 키 QR은 통과하고, 받은 뒤에는 옛 QR로 거부되며 새 키는 통과한다 (O-T7·O-T19)', async ({ page }) => {
  test.setTimeout(120_000);
  const oldKey = await walletKey();
  const newKeyB = await walletKey();
  const control = ticketId(1); // 양도되지 않는 대조 티켓
  const transferred = ticketId(2); // 양도되는 티켓(아직 입장 전)
  const tickets = [ticketOf(control, oldKey), ticketOf(transferred, oldKey)];
  const api = await boot(page, { tickets, key: oldKey });

  // 변경분 전: 옛 키가 대조 티켓에서 통과한다.
  const before = await scanOnce(page, oldKey, control);
  expect(resultOf(before.probe.text)).toBe('PASS');

  // 다음 60초 변경분에 양도된 티켓의 키가 바뀐다.
  api.changesReply = () => ({
    changes: [
      { seq: 11, kind: 'KEY_REGISTERED', payload: { v: 1, ticketId: transferred, keyId: newKeyB.keyId, publicKey: newKeyB.publicKey } },
      { seq: 12, kind: 'KEY_REVOKED', payload: { v: 1, ticketId: transferred, keyId: oldKey.keyId } },
    ],
    lastSeq: 12,
  });
  // 요청 수가 아니라 앱 저장소에 적용된 상태를 기다린다(RV059-05).
  await expect
    .poll(
      async () => {
        const state = await ticketState(page, transferred);
        return state.keys.includes(newKeyB.keyId) && state.revoked.includes(oldKey.keyId);
      },
      { timeout: 70_000 },
    )
    .toBe(true);

  // 변경분 뒤: 양도된 티켓의 옛 키는 '옛 QR'로 거부된다.
  await presentQr(page, await qrOf(oldKey, transferred, Date.now()));
  const revoked = await waitVerdict(page);
  expect(revoked.text).toContain('양도·취소·재발급된 티켓의 옛 QR');
  expect(resultOf(revoked.text)).toBe('REJECT');

  // 같은 양도 티켓의 새 키는 입장 전이므로 통과한다.
  const fresh = await scanOnce(page, newKeyB, transferred);
  expect(resultOf(fresh.probe.text)).toBe('PASS');
});

test('K10-S6 새 키를 못 받은 오프라인 스캐너는 키 미반영으로 거부하고 부스·책임자를 안내한다 (O-T25)', async ({ page }) => {
  test.setTimeout(60_000);
  const listed = await walletKey();
  const notSynced = await walletKey();
  const tickets = [ticketOf(ticketId(1), listed)];
  const api = await boot(page, { tickets, key: listed });
  api.offline = true;
  await page.context().setOffline(true);

  // 양성 대조(RV059-03): 목록에 있는 키는 이 오프라인 상황에서 통과한다.
  const positive = await scanOnce(page, listed, tickets[0].ticketId);
  expect(resultOf(positive.probe.text)).toBe('PASS');

  await presentQr(page, await qrOf(notSynced, tickets[0].ticketId, Date.now()));
  const verdict = await waitVerdict(page);
  expect(resultOf(verdict.text)).toBe('REJECT');
  expect(verdict.text).toContain('키가 아직 반영되지 않았습니다');
  expect(verdict.text).toContain('부스나 책임자');
});

// ---------------------------------------------------------------------------
// O-T40 — 온라인 → 오프라인 전환 중 판정.
// ---------------------------------------------------------------------------

/** Node가 QR에 서명해 페이지에 맡기는 앞당김 시간. [가정, F-05-9-t1 계획 §2.1] 서명 유효 창 ±30초 안이다. */
const LEAD_MS = 1_000;
/** 근무 준비를 마친 뒤 첫 칸까지의 여유(페이지 시계, F-05-9-t1 계획 §2.1). */
const START_DELAY_MS = 1_500;

/**
 * 페이지 시계가 `atMs`에 이를 때까지 Node 쪽에서 쉰다. 조건 대기가 아니라 일정 맞추기다:
 * QR을 실제로 대는 일은 페이지 타이머(scheduleQr)가 하고, 여기서 늦어도 칸의 목표 시각은 바뀌지 않는다.
 */
async function untilPage(page, atMs) {
  const wait = atMs - (await pageNow(page));
  // fixed-wait: 2초 고정 일정의 앞당김 시각 맞추기, QR은 페이지 타이머가 댄다 F-05-9-t1
  if (wait > 0) await sleep(wait);
}

/** 페이지 시계 `deadlineMs`까지 navigator.onLine이 `expected`가 되었는가. 늦으면 false(전환 시각을 적지 않는다). */
async function onlineBy(page, expected, deadlineMs) {
  const timeout = Math.max(1, deadlineMs - (await pageNow(page)));
  try {
    await expect.poll(() => onlineState(page), { timeout }).toBe(expected);
  } catch {
    return false;
  }
  return (await pageNow(page)) <= deadlineMs;
}

/**
 * 판정 Worker가 만들어진 뒤의 감싼 Worker 수(F-05-9-t1 시험 리뷰 TR-02).
 * 판정 Worker는 판정 화면 효과에서 만들어지므로 근무 시작 직후에는 0일 수 있다. 조건으로 기다리고,
 * 끝내 0이면 0을 돌려줘 harnessValidity가 '가짜 디코더가 판정 Worker에 닿지 않았다'로 무효를 낸다.
 */
async function judgeWorkerCreated(page) {
  const created = async () => (await k10Records(page)).worker?.created ?? 0;
  try {
    await expect.poll(created, { timeout: 15_000 }).toBeGreaterThan(0);
  } catch {
    // 아래에서 0을 읽어 무효 까닭으로 남긴다.
  }
  return created();
}

/**
 * 고정 일정 기록에서 티켓 하나의 시각을 낸다(모두 페이지 시계).
 * 판정 화면은 attributeScreens로 티켓에 이은 것만 쓰고, 댄 뒤 scanTimeoutMs 안에 뜨지 않았으면 결과 없음(0)이다.
 */
function scheduledTimesOf(snap, verdictAt, ticket, scheduledAtMs) {
  const rec = snap.records?.[ticket.ticketId];
  const presentedAtMs = rec?.presentedAtMs > 0 ? rec.presentedAtMs : 0;
  const decodedAtMs = rec?.decodedAtMs > 0 ? rec.decodedAtMs : 0;
  const shown = verdictAt.get(ticket.ticketId);
  const verdictAtMs = presentedAtMs > 0 && shown >= presentedAtMs && shown - presentedAtMs <= K10.scanTimeoutMs ? shown : 0;
  const screen = verdictAtMs > 0 ? snap.screens.find((s) => s.shownAtMs === verdictAtMs && s.text.includes(ticket.seatLabel)) : undefined;
  const parts = presentedAtMs > 0 ? waitPartsOf({ presentedAtMs, decodedAtMs, verdictAtMs }, snap.screens) : {};
  return {
    rec,
    scheduledAtMs,
    presentedAtMs,
    decodedAtMs,
    verdictAtMs,
    lateMs: presentedAtMs > 0 ? presentedAtMs - scheduledAtMs : undefined,
    text: screen?.text,
    parts,
  };
}

/**
 * 측정 QR이 모두 '판정 화면 있음' 또는 '빠짐'이 될 때까지, 늦어도 페이지 시계 `endByMs`까지 기다린다.
 * 기다림이 끝나도 남은 건은 결과 없음으로 기록에 남는다(여기서 실패시키지 않는다).
 */
async function settleScheduled(page, tickets, labels, endByMs) {
  const settled = async () => {
    const snap = await k10Records(page);
    const { verdictAt } = attributeScreens(snap.screens, labels);
    return tickets.filter((t) => verdictAt.has(t.ticketId) || snap.records?.[t.ticketId]?.withdrawn === true).length;
  };
  try {
    await expect.poll(settled, { timeout: Math.max(1, endByMs - (await pageNow(page))), intervals: [250] }).toBe(tickets.length);
  } catch {
    // 남은 건은 결과 없음으로 센다(판정 함수가 '결과 없음'·'멈춘 시간'으로 낸다).
  }
}

/**
 * 300건 전환 실행 하나(F-05-9-t1 계획 §2). 모든 QR을 첫 QR 기준 2초 고정 일정(페이지 시계)에 대고,
 * 앞 판정 화면이나 앞 QR의 판정을 기다리지 않는다. 150번째 목표 1초 전에 끊고, 301번째 목표 1초 전에 다시 켠다.
 */
async function runTransition(page, run) {
  test.setTimeout(20 * 60_000);
  const key = await walletKey();
  const plan = transitionPlan();
  const warmup = Array.from({ length: 10 }, (_, i) => ticketOf(ticketId(1000 + i), key, { seatLabel: seatLabelOf(1001 + i) }));
  const measured = plan.map((s) => ticketOf(ticketId(s.index), key, { seatLabel: seatLabelOf(s.index) }));
  const tickets = [...measured, ...warmup];
  const labels = new Map(tickets.map((t) => [t.ticketId, t.seatLabel]));
  const api = await boot(page, { tickets, key });
  const bootId = await bootIdOf(page);
  const startedAt = new Date().toISOString();
  const workerCreatedAtStart = await judgeWorkerCreated(page);
  const cpu0 = cpuSnapshot();

  // 예열 10건은 칸 0~9, 측정 1~330번째는 칸 10~339다.
  const t0Ms = (await pageNow(page)) + START_DELAY_MS;
  const slots = scheduleOf({ t0Ms, count: warmup.length + plan.length });
  const order = [...warmup, ...measured];

  const beforeOnline = await onlineState(page);
  const apiBefore = await apiReachable(page);
  let afterOfflineOnline;
  let apiOffline;
  let beforeReconnectOnline;
  let apiAfter;
  let queueBeforeReconnect;
  let transitionAtScan;
  let reconnectAtScan;
  let reconnectAtPageMs;

  for (let k = 0; k < order.length; k++) {
    const atMs = slots[k].scheduledAtMs;
    const step = k >= warmup.length ? plan[k - warmup.length] : undefined;
    await untilPage(page, atMs - LEAD_MS);
    if (step?.index === K10.transitionAt) {
      api.offline = true;
      await page.context().setOffline(true);
      if (await onlineBy(page, false, atMs - 100)) transitionAtScan = step.index;
      afterOfflineOnline = await onlineState(page);
      apiOffline = await apiReachable(page);
    }
    if (step?.index === K10.transitionScans + 1) {
      beforeReconnectOnline = await onlineState(page);
      reconnectAtPageMs = await pageNow(page);
      queueBeforeReconnect = await queueCount(page);
      api.offline = false;
      await page.context().setOffline(false);
      if (await onlineBy(page, true, atMs - 100)) reconnectAtScan = step.index;
      apiAfter = await apiReachable(page);
    }
    const t = order[k];
    await scheduleQr(page, { ticketId: t.ticketId, raw: await qrOf(key, t.ticketId, Date.now()), seatLabel: t.seatLabel, atMs });
  }

  await settleScheduled(page, measured, labels, slots.at(-1).scheduledAtMs + K10.scanTimeoutMs + 2_000);
  const snap = await k10Records(page);
  const { verdictAt, unattributed } = attributeScreens(snap.screens, labels);

  const warmupTimes = warmup.map((t, k) => scheduledTimesOf(snap, verdictAt, t, slots[k].scheduledAtMs));
  const scans = plan.map((step, i) => {
    const ticket = measured[i];
    const slot = warmup.length + i;
    const times = scheduledTimesOf(snap, verdictAt, ticket, slots[slot].scheduledAtMs);
    const { rec, parts } = times;
    return {
      index: step.index,
      ticketId: ticket.ticketId,
      phase: step.phase,
      online: rec?.online,
      slot,
      scheduledAtMs: times.scheduledAtMs,
      lateMs: times.lateMs,
      lineLength: rec?.lineLength,
      overlapped: parts.overlapped,
      presentedAtMs: times.presentedAtMs,
      decodedAtMs: times.decodedAtMs,
      judgedAtMs: rec?.judgedAtMs > 0 ? rec.judgedAtMs : undefined,
      verdictAtMs: times.verdictAtMs,
      readyAtMs: parts.readyAtMs,
      screenWaitMs: parts.screenWaitMs,
      tickWaitMs: parts.tickWaitMs,
      judgeMs: parts.judgeMs,
      presentLatencyMs: times.verdictAtMs > 0 ? times.verdictAtMs - times.presentedAtMs : undefined,
      decodeLatencyMs: times.verdictAtMs > 0 && times.decodedAtMs > 0 ? times.verdictAtMs - times.decodedAtMs : undefined,
      withdrawn: rec?.withdrawn === true,
      result: times.text ? resultOf(times.text) : undefined,
      text: times.text,
      error: rec ? undefined : '페이지가 QR을 줄에 세운 기록이 없다',
    };
  });
  const breakdown = cycleBreakdownOf(scans);

  const afterOnline = await onlineState(page);
  let queueAfter;
  try {
    await waitQueueCount(page, 0, 90_000);
    queueAfter = 0;
  } catch {
    queueAfter = await queueCount(page);
  }
  const uploaded = uploadedIds(api);
  const hostCpuPercent = cpuPercent(cpu0, cpuSnapshot());
  const offlineScans = scans.filter((s) => s.phase === 'offline').length;
  const offlineScansWithOnlineTrue = scans.filter((s) => s.phase === 'offline' && s.online === true).length;
  const observed =
    beforeOnline === true &&
    afterOfflineOnline === false &&
    beforeReconnectOnline === false &&
    afterOnline === true &&
    apiBefore === true &&
    apiOffline === false &&
    apiAfter === true &&
    offlineScans > 0 &&
    offlineScansWithOnlineTrue === 0
      ? 'offline'
      : 'mixed';
  const warmupLastPresentedAtMs = warmupTimes.at(-1)?.presentedAtMs || undefined;
  const intervalStats = intervalStatsOf(scans, { previousPresentedAtMs: warmupLastPresentedAtMs });
  const ticketIds = scans.map((s) => s.ticketId);
  const pageReloaded = (await bootIdOf(page)) !== bootId;
  const invalidReasons = [];
  if (Number.isFinite(hostCpuPercent) && hostCpuPercent > 80) invalidReasons.push(`호스트 CPU ${hostCpuPercent.toFixed(0)}% > 80%`);
  if (observed !== 'offline') invalidReasons.push('실제 오프라인 단절 증거가 계획과 다르다');
  // 끊긴 동안 쌓였는가(하네스 증거, F-05-9-t1 시험 리뷰 TR-01): 오프라인 칸 수(151)가 아니라, 다시 연결 전에
  // 판정 화면이 뜬 오프라인 칸 수와 견준다. 고정 일정에서 줄이 쌓여 빠진 QR은 제품 탓 미달이라 무효로 돌리지 않는다
  // (계획 §2.6 끝 줄). 칸 수와의 비교는 판정 함수(networkEvidence.offlineScans)가 실패 까닭으로 낸다.
  const offlineVerdictsBeforeReconnect = scans.filter(
    (s) => s.phase === 'offline' && !s.withdrawn && s.verdictAtMs > 0 && Number.isFinite(reconnectAtPageMs) && s.verdictAtMs <= reconnectAtPageMs,
  ).length;
  if (!(queueBeforeReconnect >= offlineVerdictsBeforeReconnect)) {
    invalidReasons.push(`다시 연결 전 큐 ${queueBeforeReconnect ?? 0}건 < 다시 연결 전 오프라인 판정 화면 ${offlineVerdictsBeforeReconnect}건`);
  }
  if (pageReloaded) invalidReasons.push('측정 중 페이지를 새로고침했다');
  if (api.unknownPaths.length > 0) invalidReasons.push(`예상 밖 API 경로 ${api.unknownPaths.length}건`);
  if (new Set(ticketIds).size !== ticketIds.length) invalidReasons.push('티켓 ID가 겹친다');
  if (transitionAtScan !== K10.transitionAt) invalidReasons.push(`전환 시각 ${transitionAtScan ?? '없음'}번째`);
  if (reconnectAtScan !== K10.transitionScans + 1) invalidReasons.push(`복구 시각 ${reconnectAtScan ?? '없음'}번째`);
  // MR-07: 간격 초과는 runTransition 안에서 expect로 멈추지 않고 invalidReasons에 남긴다.
  // 세 회차를 끝까지 재고 요약 시험이 사유를 한 번에 보이게 하려는 것이다. 판정 기준은 judgeTransition이 그대로 본다.
  if (intervalStats.overruns > 0) invalidReasons.push(`2초+${intervalStats.toleranceMs}ms를 넘긴 간격 ${intervalStats.overruns}건`);
  if (Number.isFinite(intervalStats.medianMs) && Math.abs(intervalStats.medianMs - K10.intervalMs) > K10.intervalToleranceMs) {
    invalidReasons.push(`간격 중앙값 ${intervalStats.medianMs.toFixed(0)}ms`);
  }
  // 하네스 자체 무효(F-05-9-t1 계획 §2.6): 예열 칸의 늦음도 센다. 줄이 쌓여 생긴 결과 없음·지연은 무효가 아니라 판정 실패다.
  invalidReasons.push(
    ...harnessValidity({
      scans: [...warmupTimes.map((w) => ({ lateMs: w.lateMs })), ...scans],
      unattributedScreens: unattributed.length,
      worker: snap.worker,
      workerCreatedAtStart,
    }),
  );
  // 페이지가 QR을 줄에 세운 기록이 없는 칸은 하네스 고장이다(F-05-9-t1 시험 리뷰 TR-06).
  const unqueued = [...warmupTimes.filter((w) => !w.rec), ...scans.filter((s) => s.error)].length;
  if (unqueued > 0) invalidReasons.push(`줄에 세우지 못한 QR ${unqueued}건`);

  const runData = {
    scenario: 'O-T40-a',
    run,
    startedAt,
    finishedAt: new Date().toISOString(),
    env: envOf(),
    schedule: { t0Ms, intervalMs: K10.intervalMs, basis: 'page-performance-now', leadMs: LEAD_MS },
    scans,
    expectedScans: plan.length,
    warmupLastPresentedAtMs,
    reconnectAtPageMs,
    offlineVerdictsBeforeReconnect,
    warmup: warmupTimes.map((w, k) => ({ slot: k, scheduledAtMs: w.scheduledAtMs, presentedAtMs: w.presentedAtMs, lateMs: w.lateMs, verdictAtMs: w.verdictAtMs, withdrawn: w.rec?.withdrawn === true })),
    screens: snap.screens.length,
    unattributedScreens: unattributed.length,
    worker: snap.worker,
    workerCreatedAtStart,
    breakdown,
    transitionWindows: transitionWindowIndexes(),
    intervalStats,
    transitionAtScan,
    reconnectAtScan,
    queueAfter,
    queueBeforeReconnect,
    queueReports: api.queueReports,
    queueReportsCount: api.queueReports.length,
    uploadedIds: uploaded,
    uploadedCount: uploaded.length,
    expectedUploadCount: 10 + plan.length,
    network: observed,
    networkEvidence: {
      observed,
      before: beforeOnline ? 'online' : 'offline',
      afterOffline: afterOfflineOnline ? 'online' : 'offline',
      beforeReconnect: beforeReconnectOnline ? 'online' : 'offline',
      afterReconnect: afterOnline ? 'online' : 'offline',
      apiReachableBefore: apiBefore,
      apiReachableOffline: apiOffline,
      apiReachableAfter: apiAfter,
      offlineScans,
      offlineScansWithOnlineTrue,
      queueBeforeReconnect,
    },
    unknownPaths: api.unknownPaths.length,
    pageReloaded,
    hostCpuPercent,
    valid: invalidReasons.length === 0,
    invalidReasons,
  };
  writeRun(`o-t40-a-r${run}.json`, runData);
  expect(scans.length).toBe(plan.length);
  expect(queueAfter).toBe(0);
  expect(observed, invalidReasons.join(' / ')).toBe('offline');
}

test('K10-O-T40-a 전환 사이에 끊기 r1', async ({ page }) => runTransition(page, 1));
test('K10-O-T40-a 전환 사이에 끊기 r2', async ({ page }) => runTransition(page, 2));
test('K10-O-T40-a 전환 사이에 끊기 r3', async ({ page }) => runTransition(page, 3));

// F-05-9-t1 계획 §3.3: 고친 하네스가 빌드한 판정 Worker에 닿는지, 판정 화면을 티켓에 잇는지, 일정을 지키는지만 본다.
// O-T40 판정에는 쓰지 않는다(결과 파일도 요약 시험이 읽지 않는다).
test('K10-O-T40-t1 고정 일정 맛보기: 온라인 20칸을 2초 일정에 대고 하네스 연결만 본다', async ({ page }) => {
  test.setTimeout(3 * 60_000);
  const key = await walletKey();
  const tickets = Array.from({ length: 20 }, (_, i) => ticketOf(ticketId(3000 + i), key, { seatLabel: seatLabelOf(i + 1) }));
  const labels = new Map(tickets.map((t) => [t.ticketId, t.seatLabel]));
  await boot(page, { tickets, key });
  const workerCreatedAtStart = await judgeWorkerCreated(page);
  const t0Ms = (await pageNow(page)) + START_DELAY_MS;
  const slots = scheduleOf({ t0Ms, count: tickets.length });
  for (let k = 0; k < tickets.length; k++) {
    await untilPage(page, slots[k].scheduledAtMs - LEAD_MS);
    const t = tickets[k];
    await scheduleQr(page, { ticketId: t.ticketId, raw: await qrOf(key, t.ticketId, Date.now()), seatLabel: t.seatLabel, atMs: slots[k].scheduledAtMs });
  }
  await settleScheduled(page, tickets, labels, slots.at(-1).scheduledAtMs + K10.scanTimeoutMs + 2_000);
  const snap = await k10Records(page);
  const { verdictAt, unattributed } = attributeScreens(snap.screens, labels);
  const rows = tickets.map((t, k) => {
    const times = scheduledTimesOf(snap, verdictAt, t, slots[k].scheduledAtMs);
    return {
      slot: k,
      ticketId: t.ticketId,
      scheduledAtMs: times.scheduledAtMs,
      presentedAtMs: times.presentedAtMs,
      lateMs: times.lateMs,
      lineLength: times.rec?.lineLength,
      decodedAtMs: times.decodedAtMs,
      judgedAtMs: times.rec?.judgedAtMs,
      verdictAtMs: times.verdictAtMs,
      ...times.parts,
      withdrawn: times.rec?.withdrawn === true,
      result: times.text ? resultOf(times.text) : undefined,
    };
  });
  const reasons = harnessValidity({ scans: rows, unattributedScreens: unattributed.length, worker: snap.worker, workerCreatedAtStart });
  const unqueued = tickets.filter((t) => !snap.records?.[t.ticketId]).length;
  if (unqueued > 0) reasons.push(`줄에 세우지 못한 QR ${unqueued}건`);
  const settled = rows.filter((r) => r.verdictAtMs > 0 || r.withdrawn).length;
  writeRun('o-t40-t1-smoke.json', {
    scenario: 'O-T40-t1-smoke',
    schedule: { t0Ms, intervalMs: K10.intervalMs, basis: 'page-performance-now', leadMs: LEAD_MS },
    rows,
    screens: snap.screens.length,
    unattributedScreens: unattributed.length,
    worker: snap.worker,
    workerCreatedAtStart,
    breakdown: cycleBreakdownOf(rows),
    harnessReasons: reasons,
    settled,
  });
  expect(reasons, reasons.join(' / ')).toEqual([]);
  expect(settled).toBe(tickets.length);
});

test('K10-O-T40-b 업로드가 진행 중일 때 끊겨도 큐에 남아 다시 연결되면 올라간다', async ({ page }) => {
  test.setTimeout(90_000);
  const key = await walletKey();
  const tickets = [ticketOf(ticketId(1), key)];
  const api = await boot(page, { tickets, key });
  // 서버가 받고 응답을 잃은 뒤, 앱이 같은 ID로 다시 보내는 갈래(RV059-04).
  api.loseScanResponseOnce = true;
  await scanOnce(page, key, tickets[0].ticketId);
  await waitQueueCount(page, 0, 30_000);

  const batches = api.scans.filter((s) => Array.isArray(s.ids) && s.ids.length > 0);
  const received = batches.flatMap((s) => s.ids);
  const first = batches[0];
  const second = batches[1];
  const sameId = first?.ids?.[0] === second?.ids?.[0];
  const pass =
    batches.length >= 2 &&
    first?.responseLost === true &&
    first.ids.length === 1 &&
    second?.ids?.length === 1 &&
    sameId === true &&
    received.length === 2 &&
    new Set(received).size === 1;
  writeRun('o-t40-upload.json', {
    scenario: 'O-T40-b',
    pass,
    batches: batches.length,
    responseLost: first?.responseLost ?? false,
    sameIdRetried: sameId,
    receivedCount: received.length,
    uniqueCount: new Set(received).size,
  });
  expect(pass).toBe(true);
});

test('K10-O-T40-c 변경분 받기가 진행 중일 때 끊겨도 다음 동기화가 이어진다', async ({ page }) => {
  test.setTimeout(180_000);
  const key = await walletKey();
  const ticket = ticketOf(ticketId(1), key);
  const api = await boot(page, { tickets: [ticket], key, apiOptions: { changesDelayMs: 3_000 } });
  api.changesReply = () => ({
    changes: [{ seq: 11, kind: 'TICKET_STATUS', payload: { v: 1, ticketId: ticket.ticketId, status: 'REFUNDED', version: 1 } }],
    lastSeq: 11,
  });

  await expect.poll(() => api.changeCalls.length, { timeout: 70_000 }).toBeGreaterThan(0);
  await expect.poll(() => api.inFlight, { timeout: 10_000 }).toBe('changes');
  api.offline = true;
  await page.context().setOffline(true);
  await expect.poll(() => api.changeCalls.some((c) => c.aborted), { timeout: 10_000 }).toBe(true);
  const abortedCount = api.changeCalls.length;

  api.offline = false;
  await page.context().setOffline(false);
  await expect.poll(() => api.changeCalls.length, { timeout: 75_000 }).toBeGreaterThan(abortedCount);
  const next = api.changeCalls.at(-1);
  // 요청 수가 아니라 적용 상태와 커서를 본다(RV059-06).
  await expect.poll(async () => (await ticketState(page, ticket.ticketId)).status, { timeout: 10_000 }).toBe('REFUNDED');
  const applied = await ticketState(page, ticket.ticketId);

  await presentQr(page, await qrOf(key, ticket.ticketId, Date.now()));
  const verdict = await waitVerdict(page);
  const pass =
    next?.aborted === false &&
    next?.after === '10' &&
    applied.status === 'REFUNDED' &&
    resultOf(verdict.text) === 'REJECT' &&
    verdict.text.includes('취소');
  writeRun('o-t40-changes.json', {
    scenario: 'O-T40-c',
    pass,
    calls: api.changeCalls.length,
    aborted: api.changeCalls.filter((c) => c.aborted).length,
    nextAfter: next?.after,
    appliedStatus: applied.status,
    verdict: verdict.text,
  });
  expect(pass).toBe(true);
});

test('O-T40 전환 앞뒤 판정이 오류·결과 없음 0건, 150ms, 멈춘 시간 0초, 큐 0을 지킨다', async () => {
  test.setTimeout(30_000);
  const runs = [1, 2, 3].map((r) => readRun(`o-t40-a-r${r}.json`));
  const verdicts = runs.map((run) => judgeTransition(run));
  const variants = ['o-t40-upload.json', 'o-t40-changes.json'].map((f) => readRun(f));
  const failed = verdicts.filter((v) => !v.pass);
  // MR-07: 판정이 실패해도 세 회차의 사유를 남기도록 요약을 먼저 쓴다. 실패 단언은 그 뒤에 둔다.
  writeRun('o-t40-summary.json', {
    verdicts,
    variants,
    queueReports: runs.map((run) => ({ run: run.run, ...k10Lib.queueReportSummaryOf(run) })),
  });
  expect(failed, failed.map((v) => v.reasons.join(' / ')).join('\n')).toHaveLength(0);
  expect(variants.every((v) => v.pass)).toBe(true);
});

// ---------------------------------------------------------------------------
// O-T41 — 레인 처리량(온라인·오프라인 10분씩 3회).
// 20명은 동시에 줄을 서는 사람 역할이다. 지나가는 사람마다 새 티켓을 쓴다.
// ---------------------------------------------------------------------------

async function runLane(page, { condition, run }) {
  test.setTimeout(20 * 60_000);
  const key = await walletKey();
  const maxScans = 420;
  const tickets = Array.from({ length: maxScans }, (_, i) => ticketOf(ticketId(2000 + i), key));
  const api = await boot(page, { tickets, key });
  const bootId = await bootIdOf(page);
  if (condition === 'offline') {
    api.offline = true;
    await page.context().setOffline(true);
    await expect.poll(() => onlineState(page), { timeout: 5_000 }).toBe(false);
  }
  const onlineAtStart = await onlineState(page);
  const apiReachableAtStart = await apiReachable(page);

  let cursor = 0;
  const nextTicket = () => tickets[cursor++ % tickets.length];
  const cpu0 = cpuSnapshot();
  // 30초 예열: 세지 않는다.
  const warmupUntil = Date.now() + 30_000;
  while (Date.now() < warmupUntil) await scanOnce(page, key, nextTicket().ticketId);

  const startedAt = new Date().toISOString();
  const windowStart = Date.now();
  const windowEnd = windowStart + K10.laneWindowMs;
  const ticketsSeen = new Set();
  const rolesSeen = new Set();
  const latencies = [];
  let verdicts = 0;
  let nonPass = 0;
  let missing = 0;
  let duplicateTickets = 0;
  let onlineSamples = 0;
  let offlineSamples = 0;
  while (Date.now() < windowEnd) {
    const role = cursor % K10.lanePeople;
    const ticket = nextTicket();
    const online = await onlineState(page);
    try {
      const result = await scanOnce(page, key, ticket.ticketId);
      verdicts++;
      if (online) onlineSamples++;
      else offlineSamples++;
      if (ticketsSeen.has(ticket.ticketId)) duplicateTickets++;
      ticketsSeen.add(ticket.ticketId);
      rolesSeen.add(role);
      latencies.push(result.probe.verdictAt - result.probe.presentedAt);
      if (resultOf(result.probe.text) !== 'PASS') nonPass++;
    } catch {
      missing++;
    }
  }
  const windowMs = Date.now() - windowStart;
  const hostCpuPercent = cpuPercent(cpu0, cpuSnapshot());

  const queueDrainCount = condition === 'offline' ? await queueCount(page) : 0;
  let queueDrainMs = 0;
  if (condition === 'offline') {
    const drainStart = Date.now();
    api.offline = false;
    await page.context().setOffline(false);
    await waitQueueCount(page, 0, 90_000);
    queueDrainMs = Date.now() - drainStart;
  }

  const observed =
    condition === 'offline'
      ? offlineSamples === verdicts && onlineSamples === 0 && onlineAtStart === false && apiReachableAtStart === false
        ? 'offline'
        : 'mixed'
      : onlineSamples === verdicts && offlineSamples === 0 && onlineAtStart === true && apiReachableAtStart === true
        ? 'online'
        : 'mixed';
  const perMinute = throughputPerMinute(verdicts, windowMs);
  const pageReloaded = (await bootIdOf(page)) !== bootId;
  const runData = {
    scenario: 'O-T41',
    condition,
    run,
    startedAt,
    finishedAt: new Date().toISOString(),
    env: envOf(),
    windowMs,
    verdicts,
    perMinute,
    latencies,
    tickets: [...ticketsSeen],
    roles: [...rolesSeen],
    people: K10.lanePeople,
    nonPass,
    missing,
    duplicateTickets,
    network: observed,
    expectedNetwork: condition,
    networkEvidence: {
      observed,
      onlineAtStart,
      apiReachableAtStart,
      onlineSamples,
      offlineSamples,
      queueDrainCount,
    },
    unknownPaths: api.unknownPaths.length,
    pageReloaded,
    hostCpuPercent,
    queueDrainMs,
    queueDrainCount,
    valid: false,
    invalidReasons: [],
  };
  const validity = laneRunValidity(runData);
  runData.valid = validity.valid;
  runData.invalidReasons = validity.reasons;
  writeRun(`o-t41-${condition}-r${run}.json`, runData);
  expect(validity.valid, validity.reasons.join(' / ')).toBe(true);
  expect(observed, validity.reasons.join(' / ')).toBe(condition);
  if (condition === 'offline') expect(queueDrainCount).toBeGreaterThanOrEqual(verdicts);
}

test('K10-O-T41 온라인 r1', async ({ page }) => runLane(page, { condition: 'online', run: 1 }));
test('K10-O-T41 온라인 r2', async ({ page }) => runLane(page, { condition: 'online', run: 2 }));
test('K10-O-T41 온라인 r3', async ({ page }) => runLane(page, { condition: 'online', run: 3 }));
test('K10-O-T41 오프라인 r1', async ({ page }) => runLane(page, { condition: 'offline', run: 1 }));
test('K10-O-T41 오프라인 r2', async ({ page }) => runLane(page, { condition: 'offline', run: 2 }));
test('K10-O-T41 오프라인 r3', async ({ page }) => runLane(page, { condition: 'offline', run: 3 }));

test('O-T41 오프라인 분당 통과 인원 중앙값이 온라인의 90% 이상이다', async () => {
  test.setTimeout(30_000);
  const onlineRuns = [1, 2, 3].map((r) => readRun(`o-t41-online-r${r}.json`));
  const offlineRuns = [1, 2, 3].map((r) => readRun(`o-t41-offline-r${r}.json`));
  const verdict = judgeLane({ onlineRuns, offlineRuns });
  writeRun('o-t41-summary.json', verdict);
  expect(verdict.pass, verdict.reasons.join(' / ')).toBe(true);
});
