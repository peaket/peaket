#!/usr/bin/env node
// BAT-086 데모 재현 스크립트(docs/review/plans/BAT-086.md §1 G1·G7, 정본 docs/verification.md §7·V-T7).
// 한 명령 `node tools/local/demo.mjs all`이 무대(cluster.mjs demo) → 기본 시드 → S1~S9 재생 → 측정 → 정리까지 한다.
// - 선행이 없으면 닫힌 실패(exit 1)다. 경고만 하고 계속하지 않는다(계획 B4).
// - 모르는 시나리오·인자는 exit 2(설정 오류)다. '건너뜀'으로 세지 않는다(계획 B4·B15).
// - 비밀·토큰은 출력·측정에 싣지 않는다(V-T7 ⑥). demo-auth가 만든 값은 .cache에만 있다.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_IMAGES } from './demo-images.mjs';
import { DEMO_WORKLOADS, DEMO_HOSTS, DEMO_GATEWAY_PORTS, demoOrigins, demoExpectedWorkloads } from './demo-objects.mjs';
import { DEMO_CONTRACT_FILE, demoAuth, readSeed } from './demo-auth.mjs';
import { applyManualFixtures } from './demo-manual-fixtures.mjs';
import { DEFAULT_ROOT } from './tools.mjs';
import { SCENARIOS, SCENARIO_ORDER, validateScenarios, publicPlan } from './demo/scenarios.mjs';
import { measurementText, writeMeasurement } from './demo/measure.mjs';
import { loadAndCheck as loadCloudPlan } from './demo/cloud-plan.mjs';
import { compatPlan, runCompat } from './demo/compat.mjs';
import { DEMO_CONSENT_VERSION, loadPlaywright, runScenarios, stageProblems } from './demo/runner.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEMO_CLUSTER = 'lane4-demo';
/** 데모 오버레이가 있어야 하는 워크로드(demo-status의 기대와 같다) */
const OVERLAY_WORKLOADS = [...new Set(DEMO_WORKLOADS.map((w) => w.name))];
const USAGE = `쓰는 법: node tools/local/demo.mjs <명령> [옵션]
  doctor  [--root <저장소>] [--json]                 선행(시드·오버레이·Playwright·Docker/kind/kubectl/helm) 점검
  plan    [--check] [--json]                          S1~S9 정의를 정본 d5 §10.6과 대조
  up      [--skip-build] [--cluster <이름>]           데모 무대 올리고 기본 시드 적용(cluster.mjs demo + demo-seed)
  seed    [--reset] [--json]                          기본 합성 시드 적용(cluster.mjs demo-seed --apply)
  fixtures [--json]                                   수동 테스트용 추가 데이터(찜·문의·후기·티켓·판매 검토 대기)
  open    <계정> [--path <경로>] [--origin <출처>]    수동 테스트용 브라우저 열기(세션 쿠키·데모 패스키 주입)
  play    [--scenarios S1,S2|all] [--headed] [--video] [--json]   S1~S9 재생
  status  [--json]                                    데모 워크로드 준비 상태
  compat  [--work <폴더>] [--json]                    운영 판 호환 검사 시연(D-T48)
  cloud-plan [--check] [--json]                       임시 클라우드 데모 값 검사(실행 없음)
  down    [--cluster <이름>] [--keep-cluster]         데모 네임스페이스와 kind 클러스터 정리
  all     [--scenarios all] [--skip-build] [--seed-only] [--skip-play] [--keep] [--headed] [--video] [--json]
                                                      한 명령: 무대 → 시드 → S1~S9 → 측정 → 정리
  --measure <파일>                                    측정 파일(기본 docs/review/measurements/BAT-086-demo.md)
끝 코드: 0 통과, 1 실패·선행 없음, 2 인자·설정 오류`;

const OPEN_ORIGINS = ['www', 'queue', 'partner', 'console', 'scanner'];

/**
 * 수동 열기에서 계정의 기본 출처를 고른다. `--origin`이 있으면 그 값을 쓴다.
 * @param {{ kind: string, role?: string }} account @param {string | undefined} [override]
 */
export function accountOriginOf(account, override) {
  if (override !== undefined) {
    if (!OPEN_ORIGINS.includes(override)) throw new Error(`모르는 출처: ${override}(쓸 수 있는 것: ${OPEN_ORIGINS.join(', ')})`);
    return override;
  }
  if (account.kind === 'fan') return 'www';
  if (account.kind === 'admin' && (account.role === 'partner_admin' || account.role === 'partner_member')) return 'partner';
  return 'console';
}

/** 인자를 명령별로 읽는다. 모르는 인자는 던진다(호출한 쪽이 exit 2로 바꾼다) */
export function parseArgs(argv) {
  const cmd = argv[0];
  const o = { cmd, root: REPO, scenarios: ['all'], json: false, check: false, headed: false, video: false, keep: false, skipBuild: false, seedOnly: false, skipPlay: false, reset: false, keepCluster: false, cluster: process.env.PEAKET_DEMO_CLUSTER || DEMO_CLUSTER, work: undefined, measureSet: false, measure: join(REPO, 'docs', 'review', 'measurements', 'BAT-086-demo.md'), openAccount: undefined, openPath: undefined, openOrigin: undefined };
  const take = (i) => {
    const v = argv[i + 1];
    if (!v) throw new Error(`${argv[i]}에는 값이 필요하다`);
    return v;
  };
  let start = 1;
  if (cmd === 'open' && argv[start] && !argv[start].startsWith('--')) {
    o.openAccount = argv[start];
    start += 1;
  }
  for (let i = start; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--check') o.check = true;
    else if (a === '--headed') o.headed = true;
    else if (a === '--video') o.video = true;
    else if (a === '--keep') o.keep = true;
    else if (a === '--skip-build') o.skipBuild = true;
    else if (a === '--seed-only') o.seedOnly = true;
    else if (a === '--skip-play') o.skipPlay = true;
    else if (a === '--reset') o.reset = true;
    else if (a === '--keep-cluster') o.keepCluster = true;
    else if (a === '--path') o.openPath = take(i++);
    else if (a === '--origin') {
      const v = take(i++);
      if (!OPEN_ORIGINS.includes(v)) throw new Error(`모르는 출처: ${v}(쓸 수 있는 것: ${OPEN_ORIGINS.join(', ')})`);
      o.openOrigin = v;
    }
    else if (a === '--root') o.root = resolve(take(i++));
    else if (a === '--scenarios') {
      const v = take(i++);
      if (v === 'all') o.scenarios = ['all'];
      else {
        const ids = v.split(',').map((s) => s.trim()).filter(Boolean);
        const bad = ids.filter((id) => !SCENARIO_ORDER.includes(id));
        if (bad.length) throw new Error(`모르는 시나리오: ${bad.join(', ')}(쓸 수 있는 것: ${SCENARIO_ORDER.join(', ')})`);
        o.scenarios = ids;
      }
    } else if (a === '--cluster') o.cluster = take(i++);
    else if (a === '--work') o.work = resolve(take(i++));
    else if (a === '--measure') {
      o.measure = resolve(take(i++));
      o.measureSet = true;
    } else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`모르는 인자: ${a}`);
  }
  const known = ['doctor', 'plan', 'up', 'seed', 'fixtures', 'open', 'play', 'status', 'compat', 'cloud-plan', 'down', 'all', 'help'];
  if (!known.includes(cmd)) throw new Error(`모르는 명령: ${cmd ?? '(없음)'}`);
  if (cmd === 'open' && !o.openAccount && !o.help) throw new Error('open 명령에는 계정 키가 필요하다(예: node tools/local/demo.mjs open jimin)');
  if (o.openPath !== undefined && !o.openPath.startsWith('/')) throw new Error(`--path는 /로 시작해야 한다: ${o.openPath}`);
  return o;
}

/** PATH와 PATHEXT에서 실행 파일을 찾는다(도구가 없으면 undefined). 명령을 실행하지는 않는다 */
export function findOnPath(name, env = process.env) {
  const exts = process.platform === 'win32' ? ['', ...String(env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean)] : [''];
  for (const dir of String(env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, `${name}${ext}`);
      try {
        if (statSync(p).isFile()) return p;
      } catch {}
    }
  }
  return undefined;
}

/** `.cache/peaket-tools`의 내려받은 도구(도구 이름-판 폴더)를 찾는다. 명령을 실행하지 않는다 */
export function findCachedTool(root, name, env = process.env) {
  const base = env.PEAKET_TOOLS_DIR || join(root, '.cache', 'peaket-tools');
  if (!existsSync(base)) return undefined;
  const exts = process.platform === 'win32' ? ['', '.exe', '.EXE'] : [''];
  let entries = [];
  try {
    entries = readdirSync(base, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    for (const ext of exts) {
      const p = join(base, e.name, `${name}${ext}`);
      try {
        if (statSync(p).isFile()) return p;
      } catch {}
    }
  }
  return undefined;
}

/**
 * 선행 점검. 파일·도구를 모두 보고, 빠진 것을 전부 모아 돌려준다(계획 B4).
 * 클러스터 명령은 부르지 않는다(V-T7 ②: 가짜 kubectl 기록 0).
 * Playwright 패키지와 chromium 실행 파일을 따로 본다: 패키지만 있고 브라우저가 없는 빈 PC는 play에서야 실패한다(리뷰 RV-09).
 * @param {string} root 저장소 뿌리(가짜 뿌리 시험용)
 */
export function doctorChecks(root = REPO, env = process.env) {
  const problems = [];
  const tools = {};
  const file = (what, p) => {
    if (!existsSync(p)) problems.push({ what, path: p });
  };
  file('데모 시드', join(root, 'deploy', 'envs', 'demo', 'seed', 'base.yaml'));
  const overlay = join(root, 'deploy', 'envs', 'local', 'demo');
  if (!existsSync(overlay)) problems.push({ what: '로컬 데모 오버레이', path: overlay });
  else for (const w of OVERLAY_WORKLOADS) file(`데모 오버레이의 ${w}`, join(overlay, `${w}.yaml`));
  file('데모 이미지 목록', join(root, 'tools', 'local', 'demo-images.mjs'));
  file('데모 무대 스크립트', join(root, 'tools', 'local', 'cluster.mjs'));
  file('기본 시드 적용기', join(root, 'tools', 'local', 'demo-seed.mjs'));
  file('Playwright', join(root, 'tools', 'web-checks', 'node_modules', '@playwright', 'test', 'package.json'));
  const browsers = playwrightBrowsersDir(env);
  if (!findChromium(browsers)) problems.push({ what: 'Playwright chromium', path: browsers });
  for (const t of ['docker', 'kind', 'kubectl', 'helm']) {
    const p = findOnPath(t, env) ?? findCachedTool(root, t, env);
    tools[t] = p ?? null;
    if (!p) problems.push({ what: `도구 ${t}`, path: `PATH 또는 .cache/peaket-tools의 ${t}` });
  }
  return { ok: problems.length === 0, problems, tools, root };
}

/** Playwright 브라우저 캐시(기본 설치 경로). PLAYWRIGHT_BROWSERS_PATH가 있으면 그것을 쓴다 */
export function playwrightBrowsersDir(env = process.env) {
  if (env.PLAYWRIGHT_BROWSERS_PATH) return resolve(env.PLAYWRIGHT_BROWSERS_PATH);
  if (process.platform === 'win32') return join(env.LOCALAPPDATA || join(env.USERPROFILE || '', 'AppData', 'Local'), 'ms-playwright');
  return join(env.HOME || '', '.cache', 'ms-playwright');
}

/**
 * 브라우저 캐시에서 chromium 실행 파일 하나를 찾는다(없으면 undefined). 명령을 실행하지 않는다.
 * Playwright 판마다 하위 폴더 이름이 달라(chrome-win64·chrome-linux·chrome-headless-shell) 두 단계까지 본다.
 */
export function findChromium(dir) {
  const shapes = [
    ['chrome-win64', 'chrome.exe'],
    ['chrome-win', 'chrome.exe'],
    ['chrome-linux', 'chrome'],
    ['chrome-linux64', 'chrome'],
    ['chrome-mac', 'Chromium.app'],
  ];
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const e of entries) {
    if (!e.isDirectory() || !/^chromium(?:-headless_shell)?-\d+$/.test(e.name)) continue;
    for (const parts of shapes) {
      const p = join(dir, e.name, ...parts);
      try {
        if (statSync(p).isFile() || statSync(p).isDirectory()) return p;
      } catch {}
    }
    let subs = [];
    try {
      subs = readdirSync(join(dir, e.name), { withFileTypes: true });
    } catch {}
    for (const sub of subs) {
      if (!sub.isDirectory()) continue;
      for (const name of ['chrome.exe', 'chrome', 'headless_shell']) {
        const p = join(dir, e.name, sub.name, name);
        try {
          if (statSync(p).isFile()) return p;
        } catch {}
      }
    }
  }
  return undefined;
}

function toolVersion(name, args = ['--version']) {
  try {
    const r = spawnSync(name, args, { encoding: 'utf8', timeout: 20_000 });
    if (r.status !== 0) return '없음';
    const text = String(r.stdout ?? r.stderr ?? '').trim();
    // kubectl version --client --output=json은 여러 줄 JSON이라 첫 줄이 '{'다. 판만 꺼낸다(리뷰 RV-14)
    try {
      const j = JSON.parse(text);
      const v = j?.clientVersion?.gitVersion ?? j?.clientVersion?.version;
      if (v) return String(v);
    } catch {}
    return text.split('\n')[0].slice(0, 120) || '있음';
  } catch {
    return '없음';
  }
}

function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
  } catch {
    return '알 수 없음';
  }
}

function jsonOut(o, value) {
  if (o.json) console.log(JSON.stringify(value, null, 2));
}

function runNode(script, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [join(REPO, 'tools', 'local', script), ...args], {
    cwd: REPO,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
    timeout: 4 * 60 * 60_000,
  });
  return r.status ?? 1;
}

/** 표준 출력을 모아 두는 실행(정리처럼 '이미 없음'을 성공으로 읽어야 하는 곳) */
function runNodeSoft(script, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [join(REPO, 'tools', 'local', script), ...args], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 60 * 60_000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, ...extraEnv },
  });
  return { status: r.status ?? 1, text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** 서브프로세스의 표준 출력을 읽어 JSON으로(도구 출력에 앞줄이 섞여도 마지막 JSON을 찾는다) */
function runNodeJson(script, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [join(REPO, 'tools', 'local', script), ...args], { cwd: REPO, encoding: 'utf8', timeout: 4 * 60 * 60_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...extraEnv } });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  let json;
  for (let i = text.indexOf('{'); i >= 0 && json === undefined; i = text.indexOf('{', i + 1)) {
    try {
      json = JSON.parse(text.slice(i));
    } catch {}
  }
  return { status: r.status ?? 1, json, text };
}

/** 자식 프로세스 출력의 마지막 비어 있지 않은 줄. 실패 측정에 까닭을 남길 때 쓴다(비밀은 측정 쪽 redact가 가린다) */
export function lastOutputLine(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.at(-1) ?? '';
}

/** 데모 클러스터 이름을 자식 프로세스와 같은 환경 값으로 맞춘다 */
function demoEnv(o) {
  return { ...process.env, PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster };
}

/**
 * `all`의 결과 문장과 끝 코드(리뷰 RV-03·RV-10). 0건 실행은 '통과'가 아니라 '건너뜀'이고,
 * `--keep`은 정리 실패가 아니며, 정리 실패는 성공으로 덮지 않는다.
 * @param {{ keep?: boolean, seedOnly?: boolean, skipPlay?: boolean, report?: { ok?: boolean }, cleanup?: string }} r
 * @returns {{ outcome: string, exit: number }}
 */
export function allResult({ keep = false, seedOnly = false, skipPlay = false, report, cleanup = '' } = {}) {
  const cleaned = String(cleanup).startsWith('지움');
  if (seedOnly) return { outcome: '건너뜀(시드만)', exit: 0 };
  if (skipPlay) {
    const cleanupFailed = !keep && !cleaned;
    return { outcome: cleanupFailed ? '건너뜀(--skip-play: 재생 안 함)(정리 실패)' : '건너뜀(--skip-play: 재생 안 함)', exit: cleanupFailed ? 1 : 0 };
  }
  const ok = Boolean(report?.ok);
  const cleanupFailed = !keep && !cleaned;
  if (ok && !cleanupFailed) return { outcome: '통과', exit: 0 };
  if (ok) return { outcome: '통과(정리 실패)', exit: 1 };
  return { outcome: '실패', exit: 1 };
}

/** 실행별 측정 파일: 정본 옆에 runId를 붙인다(정본을 덮지 않는다, 리뷰 RV-11) */
export function measurementHistoryPath(file, runId) {
  const id = String(runId ?? '').replace(/[^A-Za-z0-9._-]+/g, '-');
  if (!id) throw new Error('측정 실행 ID가 필요하다');
  const p = resolve(file);
  const name = p.split(/[\\/]/).pop().replace(/\.md$/i, '');
  return join(dirname(p), `${name}-${id}.md`);
}

/** play만 실행한 측정: 정본과 섞지 않고 <정본 폴더>/play/<이름>-<runId>.md에 쓴다(리뷰 RV-11) */
export function playMeasurementPath(file, runId) {
  return join(dirname(resolve(file)), 'play', measurementHistoryPath(file, runId).split(/[\\/]/).pop());
}

/** 도구 판 확인 인자(선행이 모두 있을 때만 실행한다) */
const TOOL_VERSION_ARGS = {
  docker: ['--version'],
  kind: ['version'],
  kubectl: ['version', '--client', '--output=json'],
  helm: ['version', '--short'],
};

/**
 * 측정 기록. probeTools가 false면(선행 없음) 도구를 판 확인까지 하나도 실행하지 않고,
 * 찾은 도구는 '판 확인 안 함', 못 찾은 도구는 '없음'으로 적는다(docs/verification.md '재현 스크립트')
 */
function measurementOf(report, o, cleanup, outcome, probeTools = true) {
  const found = doctorChecks(o.root).tools;
  const version = (name) => {
    if (!probeTools) return found[name] ? '판 확인 안 함' : '없음';
    return toolVersion(found[name] ?? name, TOOL_VERSION_ARGS[name]);
  };
  return {
    commit: gitHead(),
    date: new Date().toISOString(),
    pc: `${process.platform} ${release()} · ${cpus()[0]?.model ?? 'CPU'} · Node ${process.version} · Playwright tools/web-checks 1.64.1`,
    tools: {
      node: process.version,
      docker: version('docker'),
      kind: version('kind'),
      kubectl: version('kubectl'),
      helm: version('helm'),
      playwright: '1.64.1(tools/web-checks)',
    },
    coldStartSeconds: report?.coldStartSeconds,
    totalSeconds: report?.totalSeconds,
    scenarios: (report?.scenarios ?? []).map((s) => ({ ...s })),
    cleanup,
    outcome,
    ...(report?.failure ? { failure: report.failure } : {}),
    command: `node tools/local/demo.mjs ${o.cmd}${o.skipBuild ? ' --skip-build' : ''}${o.keep ? ' --keep' : ''}`,
    notes: [
      'S1·S3·S4·S6은 구매 세션 서명(ECDH+HKDF)으로 실제 API와 데모 PG 시뮬레이터를 끝까지 부른다.',
      'S2는 대기열 Redis notice를 데모 전용으로 매진으로 바꾸고(공개 API에 재고 0 쓰기가 없다) 매진 화면의 [취소표 알림 받기] 실패·[다시 시도] 문구를 재생한다. 취소표 알림 신청 API는 제품에 없다(404).',
      'S3는 실패·결과 불명 주문을 남기므로 S9가 취소하는 E-1 대신 E-4(팬미팅)에서 돌린다. S9의 일괄 환불을 미완료 주문이 막지 않게 하기 위한 시나리오 분리다.',
      'S5는 팬 재인증 토큰(identity gRPC IssueReauthToken, act FAN_SENSITIVE·op TICKET_CANCEL)을 발급해 취소 견적·취소 API를 끝까지 부른다. 양도 API는 제품에 없어 화면만 연다.',
      'S6의 판매 심사 제출 API는 BAT-616으로 들어왔다(develop 병합). 이미지가 병합 전 빌드면 404라 데모 전용 SQL로 sale_review만 SUBMITTED로 두는 분기를 탄다.',
      'S7은 패스키 재인증(시드 개인키로 WebAuthn assertion) 뒤 요청자 자기 승인 403·두 번째 commander 승인·감사 기록을 본다. S9는 파트너 요청·commander 판정·두 번째 commander 확정·일괄 환불을 본다.',
      'S8은 보존한 DPoP 기기 키로 기기 등록·승인 로그인·스캔 업로드를 하고, 판정 넷(통과·거부·확인 필요·이상 표시)을 티켓 원장에서 확인한다. 시드 티켓에 게이트 구역이 비어 있어 데모 전용 SQL로 기기 배치 구역을 티켓에 적는다.',
      'S9의 회차 취소 환불 반복은 합본의 purchase-relay 자식이 돈다(운영은 별도 outbox-relay Deployment).',
      'S1 홈(/v1/home)은 제품에 없어 500이고, 화면 증거로만 연다(판정 checks에는 넣지 않는다).',
      'S1은 발권을 팬 월렛 목록(GET /v1/tickets)으로 확인한다(wallet-list: 구매 전에 없던 E-1 ISSUED 표 2장). SCR-013은 그 ticketId 펼침으로 열어 입장용 등록(201) 뒤 회전 QR의 대체 글에 그 ticketId가 있는지 본다(ticket-qr).',
      '증거로만 여는 화면(evidenceOnlyScreens): S1 SCR-001, S5 SCR-014·SCR-041, S9 SCR-044·SCR-043. 나머지 화면 방문 실패는 시나리오 실패다.',
      `데모 동의 문안 판은 ${DEMO_CONSENT_VERSION}이다(서버 값과 다르면 422 consent-version-outdated).`,
    ],
  };
}

/** 데모 네임스페이스와 kind 클러스터를 지운다. 실패해도 계속하고 결과 문장을 돌려준다(두 번 불러도 안전) */
function cleanupStage(cluster) {
  const a = runNodeSoft('cluster.mjs', ['demo-down'], { PEAKET_CLUSTER: cluster, PEAKET_DEMO_CLUSTER: cluster });
  const gone = /NotFound|does not exist|connection refused|no such host|GetFileAttributesEx|unable to recognize|couldn't get current server/i.test(a.text);
  const b = runNodeSoft('cluster.mjs', ['down'], { PEAKET_CLUSTER: cluster, PEAKET_DEMO_CLUSTER: cluster });
  const ok = (a.status === 0 || gone) && b.status === 0;
  return ok ? '지움(데모 네임스페이스+kind 클러스터)' : `실패(demo-down ${a.status}${gone ? '(이미 없음)' : ''}, kind down ${b.status})`;
}

/** all: 무대 → 시드 → 재생 → 측정 → 정리 */
async function runAll(o, log) {
  const startedAt = Date.now();
  const runId = new Date(startedAt).toISOString().replace(/[:.]/g, '-');
  const issues = doctorChecks(o.root);
  let report;
  let cleanup = o.keep ? '남김(--keep)' : '아직';
  let outcome;
  /**
   * 정본 측정과 실행별 측정을 함께 쓴다(실패·부분 실행이 정본을 덮어도 지난 기록은 남는다, 리뷰 RV-11).
   * 선행이 없으면 도구 판 확인도 하지 않는다(W12-tools)
   */
  const write = (r) => {
    const measured = measurementOf(r, o, cleanup, outcome, issues.ok);
    measured.coldStartSeconds = r?.coldStartSeconds;
    measured.totalSeconds = r?.totalSeconds;
    writeMeasurement(o.measure, measured);
    writeMeasurement(measurementHistoryPath(o.measure, r?.runId ?? runId), measured);
    return measured;
  };
  if (!issues.ok) {
    log('선행이 모자란다. 고치기 전에는 무대를 올리지 않는다(닫힌 실패):');
    for (const p of issues.problems) log(`  - ${p.what}: ${p.path}`);
    outcome = '실패(선행 없음)';
    report = { runId, coldStartSeconds: undefined, scenarios: SCENARIOS.map((s) => ({ id: s.id, title: s.title, result: '미실행', reason: '선행 없음' })) };
    write(report);
    return 1;
  }
  log('① 데모 무대');
  const upStatus = runNode('cluster.mjs', ['demo', ...(o.skipBuild ? ['--skip-build'] : [])], { PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster });
  if (upStatus !== 0) {
    outcome = `실패(무대 exit ${upStatus})`;
    report = { runId, coldStartSeconds: undefined, scenarios: SCENARIOS.map((s) => ({ id: s.id, title: s.title, result: '미실행', reason: `무대 exit ${upStatus}` })) };
    cleanup = o.keep ? '남김(--keep)' : cleanupStage(o.cluster);
    write(report);
    return 1;
  }
  log('② 기본 합성 시드');
  const seed = runNodeJson('cluster.mjs', ['demo-seed', '--apply', '--json'], { PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster });
  if (seed.status !== 0) {
    outcome = `실패(시드 exit ${seed.status})`;
    // 자식의 표준 출력·오류를 버리면 '실패(시드 exit 1)'만 남는다. 어느 명령이 무엇을 뱉었는지 측정에 남긴다
    const seedCommand = 'node tools/local/cluster.mjs demo-seed --apply --json';
    const seedLast = lastOutputLine(seed.text);
    const failure = seedLast ? `명령 \`${seedCommand}\` · 마지막 출력: ${seedLast}` : `명령 \`${seedCommand}\` · 출력 없음`;
    log(`  시드 실패: ${seedLast || '출력 없음'}`);
    report = { runId, coldStartSeconds: undefined, failure, scenarios: SCENARIOS.map((s) => ({ id: s.id, title: s.title, result: '미실행', reason: '시드 실패' })) };
    cleanup = o.keep ? '남김(--keep)' : cleanupStage(o.cluster);
    write(report);
    return 1;
  }
  if (o.seedOnly) {
    cleanup = o.keep ? '남김(--keep)' : '남김(--seed-only)';
    outcome = allResult({ seedOnly: true }).outcome;
    report = { runId, coldStartSeconds: undefined, scenarios: SCENARIOS.map((s) => ({ id: s.id, title: s.title, result: '미실행', reason: '--seed-only' })) };
    write(report);
    return allResult({ seedOnly: true }).exit;
  }
  log('③ S1~S9 재생');
  const stage = stageProblems({ env: demoEnv(o) });
  if (!stage.ok) {
    outcome = `실패(${stage.reason})`;
    report = { runId, coldStartSeconds: undefined, scenarios: SCENARIOS.map((s) => ({ id: s.id, title: s.title, result: '미실행', reason: stage.reason })) };
    cleanup = o.keep ? '남김(--keep)' : cleanupStage(o.cluster);
    write(report);
    return 1;
  }
  report = o.skipPlay
    ? { runId, coldStartSeconds: undefined, scenarios: SCENARIOS.map((s) => ({ id: s.id, title: s.title, result: '미실행', reason: '--skip-play' })), ok: false }
    : await play(o, log, true, startedAt);
  if (!o.keep) {
    log('④ 정리');
    cleanup = cleanupStage(o.cluster);
  } else cleanup = '남김(--keep)';
  const result = allResult({ keep: o.keep, skipPlay: o.skipPlay, report, cleanup });
  outcome = result.outcome;
  write(report);
  log(`⑤ 측정: ${o.measure}`);
  return result.exit;
}

/** 재생 한 번(공개 함수: play 명령과 all이 함께 쓴다). startedAt은 all이 명령을 시작한 시각이다(콜드 스타트, 리뷰 RV-02) */
async function play(o, log, fromAll = false, startedAt) {
  const ids = o.scenarios.includes('all') ? SCENARIO_ORDER : o.scenarios;
  const chosen = SCENARIOS.filter((s) => ids.includes(s.id));
  const contractFile = process.env.PEAKET_DEMO_CONTRACT || join(DEFAULT_ROOT, 'demo-contract.json');
  if (!existsSync(contractFile)) {
    throw new Error(`데모 접속 정보가 없다: ${contractFile}. 먼저 \`node tools/local/demo.mjs up\`을 한다(닫힌 실패)`);
  }
  const contract = JSON.parse(readFileSync(contractFile, 'utf8'));
  log(`재생 ${chosen.map((s) => s.id).join('·')}(접속 정보 ${contractFile})`);
  const report = await runScenarios({
    repo: REPO,
    scenarios: chosen,
    contract,
    artifactsDir: join(DEFAULT_ROOT, 'demo-artifacts'),
    headed: o.headed,
    video: o.video,
    log,
    startedAt,
  });
  const failed = report.scenarios.filter((s) => s.result !== '통과');
  log(`재생 결과: ${report.scenarios.length - failed.length}/${report.scenarios.length} 통과${failed.length ? `, 실패 ${failed.map((s) => s.id).join('·')}` : ''}`);
  if (!fromAll) {
    const outcome = report.ok ? '통과' : '실패';
    // play만 돌린 측정은 정본을 덮지 않는다(리뷰 RV-11)
    const file = o.measureSet ? o.measure : playMeasurementPath(o.measure, report.runId);
    writeMeasurement(file, measurementOf(report, o, '—(play만 실행)', outcome));
    log(`측정: ${file}`);
  }
  return report;
}

/** 수동 테스트용 브라우저를 연다. 제품 앱에 우회 경로를 만들지 않고 쿠키·가상 패스키만 주입한다. */
async function openInBrowser(o, log) {
  const seed = readSeed();
  const account = seed.accounts.find((a) => a.key === o.openAccount);
  if (!account) throw new Error(`시드에 없는 계정: ${o.openAccount}`);
  const originKey = accountOriginOf(account, o.openOrigin);
  const contract = existsSync(DEMO_CONTRACT_FILE) ? JSON.parse(readFileSync(DEMO_CONTRACT_FILE, 'utf8')) : { hosts: DEMO_HOSTS, ports: DEMO_GATEWAY_PORTS, origins: demoOrigins() };
  const origins = contract.origins ?? demoOrigins(contract.ports ?? DEMO_GATEWAY_PORTS);
  const base = origins[originKey];
  if (!base) throw new Error(`모르는 출처: ${originKey}`);
  const url = `${base}${o.openPath ?? '/'}`;
  const session = await demoAuth(account.kind === 'fan' ? 'fan' : 'admin', account.key);
  const pw = await loadPlaywright(REPO);
  const browser = await pw.chromium.launch({
    headless: false,
    args: ['--host-resolver-rules=MAP *.peaket.example 127.0.0.1'],
  });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'ko-KR', viewport: { width: 1280, height: 900 } });
  if (session.cookies?.length) await context.addCookies(session.cookies);
  const page = await context.newPage();
  if (session.passkey) {
    try {
      const cdp = await context.newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
      });
      const pk = session.passkey;
      await cdp.send('WebAuthn.addCredential', {
        authenticatorId,
        credential: {
          credentialId: Buffer.from(pk.credentialId, 'base64url').toString('base64'),
          isResidentCredential: true,
          rpId: pk.rpId,
          privateKey: pk.privateKey,
          userHandle: Buffer.from(pk.userHandle, 'base64url').toString('base64'),
          signCount: 0,
        },
      });
    } catch (e) {
      log(`  참고: 이 브라우저에서는 데모 패스키를 넣지 못했다(${e instanceof Error ? e.message : String(e)})`);
    }
  }
  log(`${account.key}(${originKey}) 열기: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
  await new Promise((resolveDone) => {
    browser.on('disconnected', resolveDone);
    process.once('SIGINT', () => browser.close().catch(() => resolveDone()));
  });
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--help' || argv[0] === '-h' || argv.length === 0) {
    console.log(USAGE);
    process.exit(argv.length === 0 ? 2 : 0);
  }
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    console.error(USAGE);
    process.exit(2);
  }
  const log = (s) => console.log(s);
  try {
    if (o.help) {
      console.log(USAGE);
      return 0;
    }
    if (o.cmd === 'doctor') {
      const r = doctorChecks(o.root);
      jsonOut(o, r);
      if (!r.ok) {
        if (!o.json) {
          console.error(`선행이 모자란다(${r.problems.length}가지):`);
          for (const p of r.problems) console.error(`  - ${p.what}: ${p.path}`);
        }
        return 1;
      }
      if (!o.json) {
        console.log('선행이 모두 있다:');
        console.log(`  시드 ${join(o.root, 'deploy', 'envs', 'demo', 'seed', 'base.yaml')}`);
        console.log(`  오버레이 ${join(o.root, 'deploy', 'envs', 'local', 'demo')} (${OVERLAY_WORKLOADS.length}개 워크로드)`);
        console.log(`  Playwright tools/web-checks 1.64.1 · Docker ${r.tools.docker ? '있음' : '없음'} · kind·kubectl·helm 있음`);
        console.log(`  데모 이미지 ${DEMO_IMAGES.length}개 정의(tools/local/demo-images.mjs)`);
      }
      return 0;
    }
    if (o.cmd === 'plan') {
      const r = validateScenarios(SCENARIOS, { docPath: join(o.root, 'docs', 'design', 'd5-screen-blueprint.md') });
      jsonOut(o, o.check ? { ...r } : publicPlan());
      if (!r.ok) {
        if (!o.json) console.error(r.problems.join('\n'));
        return 1;
      }
      if (!o.json && o.check) console.log(`시나리오 ${r.scenarios.length}개가 정본 d5 §10.6과 같다`);
      return 0;
    }
    if (o.cmd === 'cloud-plan') {
      const r = loadCloudPlan(join(REPO, 'deploy', 'demo', 'cloud-plan.yaml'));
      jsonOut(o, { ok: r.ok, problems: r.problems, hourlyUsd: r.hourlyUsd, hourlyKrw: r.hourlyKrw, infraKrw: r.infraKrw, notifyKrw: r.notifyKrw, estimatedKrw: r.estimatedKrw, ttlHours: r.ttlHours, budgetKrw: r.budgetKrw, spentKrw: r.spentKrw, remainingKrw: r.remainingKrw });
      if (!r.ok) {
        if (!o.json) console.error(r.problems.join('\n'));
        return 1;
      }
      if (!o.json) console.log(`클라우드 계획이 맞다: 시간당 ${r.hourlyUsd.toFixed(4)}달러 × ${r.ttlHours}시간 = ${r.infraKrw}원 + 알림 상한 ${r.notifyKrw}원 = ${r.estimatedKrw}원(남은 예산 ${r.remainingKrw}원 / 총 예산 ${r.budgetKrw}원)`);
      return 0;
    }
    if (o.cmd === 'compat') {
      const r = await runCompat({ ...compatPlan(['--work', o.work ?? join(DEFAULT_ROOT, 'demo-compat')]), repo: REPO, work: o.work ?? join(DEFAULT_ROOT, 'demo-compat') });
      jsonOut(o, r);
      if (!o.json) {
        for (const s of r.steps) console.log(`${s.pass ? '통과' : '실패'} ${s.name}(exit ${s.exit})${s.note ? `\n${s.note}` : ''}`);
        console.log(r.ok ? `운영 판 호환 검사 시연 통과: 같은 커밋 통과, ${r.tag} 태그와 견주면 ${r.field} 삭제를 잡았다` : `운영 판 호환 검사 시연 실패: ${r.reason ?? ''}`);
      }
      return r.code;
    }
    if (o.cmd === 'status') {
      const r = stageProblems({ env: demoEnv(o) });
      jsonOut(o, r);
      if (!r.ok) {
        if (!o.json) console.error(r.problems.join('\n'));
        return 1;
      }
      if (!o.json) console.log(`데모 워크로드가 준비됐다(${demoExpectedWorkloads().length}개)`);
      return 0;
    }
    if (o.cmd === 'down') {
      const a = runNodeSoft('cluster.mjs', ['demo-down'], { PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster });
      const gone = /NotFound|does not exist|connection refused|no such host|GetFileAttributesEx|unable to recognize|couldn't get current server/i.test(a.text);
      if (a.status !== 0 && !gone) {
        if (!o.json) console.error(`데모 네임스페이스를 지우지 못했다(exit ${a.status}): ${a.text.slice(-800)}`);
        return 1;
      }
      if (o.keepCluster) {
        if (!o.json) console.log(`데모 네임스페이스만 지웠다(클러스터 ${o.cluster}는 남김${gone ? ', 이미 없었다' : ''})`);
        return 0;
      }
      const b = runNode('cluster.mjs', ['down'], { PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster });
      if (b !== 0) return 1;
      if (!o.json) console.log(`데모 네임스페이스와 kind 클러스터 ${o.cluster}를 지웠다(두 번 불러도 안전)`);
      return 0;
    }
    if (o.cmd === 'up') {
      // 이미 준비됐으면 그대로 쓴다(중복 클러스터 없음, V-T7 ⑤)
      const ready = stageProblems({ env: demoEnv(o) });
      let reused = false;
      if (ready.ok) {
        reused = true;
        if (!o.json) console.log(`무대가 이미 준비됐다(클러스터 ${o.cluster}). 다시 올리지 않는다`);
      } else {
        const status = runNode('cluster.mjs', ['demo', ...(o.skipBuild ? ['--skip-build'] : [])], { PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster });
        if (status !== 0) {
          jsonOut(o, { ok: false, reused: false, exit: status, cluster: o.cluster });
          return 1;
        }
      }
      // 무대가 새로 만들어졌든 이미 떠 있든, 빈 화면(공연·배너 없음)을 막기 위해 기본 시드를 멱등하게 적용한다.
      const seeded = runNodeJson('cluster.mjs', ['demo-seed', '--apply', '--json'], { PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster });
      let fixtures = null;
      let fixturesError = null;
      if (seeded.status === 0) {
        try {
          fixtures = await applyManualFixtures({
            env: { ...process.env, PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster },
            log: o.json ? undefined : log,
          });
        } catch (e) {
          fixturesError = e instanceof Error ? e.message : String(e);
        }
      }
      const ok = seeded.status === 0 && fixturesError === null;
      jsonOut(o, { ok, reused, exit: ok ? 0 : 1, cluster: o.cluster, seed: seeded.json ?? null, fixtures, ...(fixturesError ? { fixturesError } : {}) });
      if (!o.json) {
        if (!ok) console.log(fixturesError ? `수동 시드 적용에 실패했다: ${fixturesError}` : '기본 시드 적용에 실패했다');
        else console.log(`기본 시드와 수동 시드를 적용했다${fixtures ? `: ${JSON.stringify(fixtures.counts)}` : ''}`);
      }
      return ok ? 0 : 1;
    }
    if (o.cmd === 'fixtures') {
      const result = await applyManualFixtures({ env: { ...process.env, PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster }, log: o.json ? undefined : log });
      jsonOut(o, result);
      if (!o.json) console.log(`수동 테스트 데이터를 적용했다: ${JSON.stringify(result.counts)}`);
      return result.ok ? 0 : 1;
    }
    if (o.cmd === 'open') {
      await openInBrowser(o, log);
      return 0;
    }
    if (o.cmd === 'seed') {
      const script = o.check ? ['demo-seed', '--check', '--json'] : ['demo-seed', '--apply', '--json'];
      const r = runNodeJson('cluster.mjs', script, { PEAKET_CLUSTER: o.cluster, PEAKET_DEMO_CLUSTER: o.cluster });
      jsonOut(o, r.json ?? { ok: false, exit: r.status });
      if (!o.json) console.log(r.status === 0 ? (o.check ? '시드가 맞다' : '시드를 적용했다') : '시드 검사·적용 실패');
      return r.status === 0 ? 0 : 1;
    }
    if (o.cmd === 'play') {
      const stage = stageProblems({ env: demoEnv(o) });
      if (!stage.ok) {
        jsonOut(o, { ok: false, reason: stage.reason, problems: stage.problems });
        if (!o.json) console.error(`${stage.reason}: ${stage.problems.join('; ')}`);
        return 1;
      }
      const report = await play(o, log, false, Date.now());
      jsonOut(o, report);
      return report.ok ? 0 : 1;
    }
    if (o.cmd === 'all') return await runAll(o, log);
    return 2;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    jsonOut(o, { ok: false, error: msg });
    console.error(`demo.mjs 실패: ${msg}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
