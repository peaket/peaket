#!/usr/bin/env node
// 변경 동결 승격 게이트(docs/devops.md §5.1·§5.3·§8.1·§8.2·§8.4, D-T2·D-T4·D-T5·D-T26, F-02-3 OPS-320).
// `gitops-check`와 gitops-check 워크플로가 부른다. 운영(prod) 승격 PR만 보고, 큰 창은 모든 운영 변경을,
// 작은 창은 핫패스 배포 단위만 막는다. 28일 오류 예산을 다 썼으면 창 밖에서도 운영 값의 승격을 막는다. 달력이 없거나 2시간 넘게 낡았으면 막고(fail-closed),
// 예산 잠금은 사람이 늘릴 수 있고, 허락받은 안정성 고침 하나는 지난다(deploy/freeze/promotion-decisions.yaml, ADR-0726).
// 긴급 변경은 라벨·인시던트·허용 모양(되돌리기·플래그 끄기·오토스케일 정지)을 모두 갖출 때만 통과시킨다.
// 쓰는 법: node tools/ci/freeze-gate.mjs --check [--root <폴더>] [--env prod] [--now <ISO>] [--changed <파일,…>]
//          [--labels <라벨,…>] [--body <본문 파일>] [--body-text <본문>] [--base <git 기준>]
// 환경 변수: PEAKET_CHANGED_FILES(줄·쉼표), PEAKET_PR_LABELS(쉼표), PEAKET_PR_BODY, PEAKET_PR_BASE
// 끝 코드: 0 통과(또는 게이트 대상 아님), 1 막음, 2 인자 오류.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { BUDGET_LOCK_FILE, fixFor, liveExtensions, parseBudgetLockDecisions } from './budget-lock-decisions.mjs';
import { runIfMain } from './entry.mjs';

export const FREEZE_CALENDAR_FILE = 'deploy/calendar/freeze.json';
/** 달력이 이만큼 낡으면 그것만으로 막지는 않고 경고를 남긴다(30분). */
export const STALE_WARN_MS = 30 * 60_000;
/** 이보다 낡은 달력은 믿지 않고 막는다(2시간). 낡은 달력을 그대로 믿으면 새로 생긴 동결 창을 놓친다. */
export const STALE_BLOCK_MS = 2 * 60 * 60_000;
export const EMERGENCY_LABEL = 'emergency-change';
/** 긴급 변경 통과를 세는 지표 이름(docs/devops.md §8.2 '지표', ASVS 16.3.3) */
export const OVERRIDE_METRIC = 'freeze_override_total';
export const INCIDENT = /INC-(\d+)/i;
const PROD = 'deploy/envs/prod/';
const GATEWAY = 'deploy/gateways/';
const INFRA = 'infra/';
/** 클러스터 애드온·정책·ArgoCD 프로젝트(devops §8.1 '모든 운영 변경'). 그 폴더의 시험은 클러스터에 닿지 않는다 */
const ADDON = /^deploy\/(?:platform|policies|projects)\/(?!(?:.*\/)?test\/)/;
const FLAGS = 'deploy/envs/prod/flags/';
const DIGEST = /^\s*digest:\s*["']?(sha256:[0-9a-f]{64})["']?\s*$/m;

/** 소형 창에서 막는 핫패스 배포 단위(docs/devops.md §8.1). 롤아웃 자동 중단(services/freeze-calendar/src/guard.ts)의 목록과 같아야 하고 시험이 견준다 */
export const HOTPATH_WORKLOADS = new Set([
  'gw-queue',
  'gw-fan',
  'queue-svc',
  'admission-ctrl',
  'purchase-svc',
  'payment-svc',
  'realtime-gw',
  'identity-svc',
  'web',
  'queue-room',
]);

const toPosix = (p) => String(p).replaceAll('\\', '/');
const unique = (xs) => [...new Set(xs)];
const has = (file, root) => existsSync(join(root, file)) && statSync(join(root, file)).isFile();
const readText = (root, rel) => {
  try {
    return readFileSync(join(root, rel), 'utf8');
  } catch {
    return undefined;
  }
};

/** git 개체에서 파일 본문을 읽는다. 없거나 git 오류면 undefined */
function gitShow(root, ref, rel) {
  try {
    return execFileSync('git', ['show', `${ref}:${rel}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return undefined;
  }
}

/**
 * 달력 파일을 읽는다. 없음·깨짐은 게이트가 막을 수 있게 오류로 돌려준다.
 * `baseRef`가 있으면 PR 작업 트리가 아니라 그 기준 가지의 신뢰된 사본에서 읽는다(IR-01).
 * 기준 가지에 파일이 없으면 `calendar-missing`, ref를 읽지 못하면 `calendar-unreadable`이다(fail-closed).
 */
export function readCalendar(root, baseRef) {
  let text;
  if (baseRef) {
    try {
      execFileSync('git', ['rev-parse', '--verify', `${baseRef}^{commit}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return { error: 'calendar-unreadable', detail: 'base-ref' };
    }
    text = gitShow(root, baseRef, FREEZE_CALENDAR_FILE);
    if (text === undefined) return { error: 'calendar-missing', detail: 'base' };
  } else {
    const file = join(root, FREEZE_CALENDAR_FILE);
    if (!existsSync(file)) return { error: 'calendar-missing' };
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return { error: 'calendar-unreadable', detail: 'read' };
    }
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return { error: 'calendar-unreadable', detail: 'JSON' };
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return { error: 'calendar-unreadable', detail: '객체 아님' };
  if (typeof doc.renderedAt !== 'string' || !Number.isFinite(Date.parse(doc.renderedAt))) {
    return { error: 'calendar-unreadable', detail: 'renderedAt' };
  }
  if (!Array.isArray(doc.windows)) return { error: 'calendar-unreadable', detail: 'windows' };
  for (const w of doc.windows) {
    if (w === null || typeof w !== 'object') return { error: 'calendar-unreadable', detail: 'window' };
    if (typeof w.eventId !== 'string' || !w.eventId) return { error: 'calendar-unreadable', detail: 'eventId' };
    if (w.scope !== 'all' && w.scope !== 'hotpath') return { error: 'calendar-unreadable', detail: 'scope' };
    for (const k of ['startsAt', 'endsAt']) {
      if (typeof w[k] !== 'string' || !Number.isFinite(Date.parse(w[k]))) return { error: 'calendar-unreadable', detail: k };
    }
    if (Date.parse(w.startsAt) >= Date.parse(w.endsAt)) return { error: 'calendar-unreadable', detail: 'startsAt>=endsAt' };
  }
  const lock = doc.budgetLock;
  if (lock !== undefined && (lock === null || typeof lock !== 'object' || typeof lock.locked !== 'boolean' || !Array.isArray(lock.journeys))) {
    return { error: 'calendar-unreadable', detail: 'budgetLock' };
  }
  return { calendar: doc };
}

/** 창이 지금 유효한가(`startsAt ≤ now < endsAt`) */
export function activeWindowsAt(calendar, nowMs) {
  return calendar.windows.filter((w) => Date.parse(w.startsAt) <= nowMs && nowMs < Date.parse(w.endsAt));
}

/** 운영 승격 PR이 바꾸는 파일 가운데 게이트가 보는 것(운영 값·게이트웨이·인프라·클러스터 애드온) */
export function relevantProdChanges(files) {
  return unique(files.map(toPosix).filter((p) => p.startsWith(PROD) || p.startsWith(GATEWAY) || p.startsWith(INFRA) || ADDON.test(p)));
}

/** 소형 창에서 막는 핫패스 변경인가 */
export function isHotpathChange(file) {
  const p = toPosix(file);
  if (p.startsWith(GATEWAY)) return true;
  const m = /^deploy\/envs\/prod\/([^/]+)\.ya?ml$/.exec(p);
  return m ? HOTPATH_WORKLOADS.has(m[1]) : false;
}

/**
 * 28일 오류 예산의 승격 잠금(docs/devops.md §5.3, docs/observability.md §4 POL-022 표). 운영 값 파일(이미지·플래그)의 승격만 막는다.
 * 게이트웨이·인프라·애드온 변경은 기능 배포가 아니고 신뢰성을 고치는 길이기도 해서 막지 않는다. 잠금 상태가 달력에 없으면 예산이 남았는지 모르므로 막는다.
 * 총괄 책임자가 늘린 기간(deploy/freeze/promotion-decisions.yaml extensions)에는 예산이 회복돼도 막는다(ADR-0726 결정 6).
 */
function budgetLockReasons(calendar, relevant, decisions, nowMs) {
  if (!relevant.some((p) => p.startsWith(PROD))) return [];
  if (!calendar.budgetLock) return ['error-budget-unknown'];
  if (!decisions) return ['budget-lock-decisions-unreadable'];
  return [
    ...(calendar.budgetLock.locked ? [`error-budget-exhausted:${calendar.budgetLock.journeys.join(',') || 'unknown'}`] : []),
    ...liveExtensions(decisions, nowMs).map((e) => `error-budget-lock-extended:${e.id}`),
  ];
}

function flagOff(text) {
  let doc;
  try {
    doc = parseYaml(text);
  } catch {
    return false;
  }
  if (doc === false) return true;
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return false;
  return doc.enabled === false || doc.value === false || doc.enabled === 'off' || doc.defaultVariant === 'off';
}

const DIGEST_LINE = /^\s*digest\s*:/;
const REPOSITORY = /^\s*repository:\s*["']?([^"'\s#]+)["']?\s*$/m;
const FLAG_LINE = /^\s*(?:enabled|value|defaultVariant)\s*:/;
const PAUSED_LINE = /^\s*autoscaling\.keda\.sh\/paused-replicas\s*:/;
const PAUSED_ZERO = /^\s*autoscaling\.keda\.sh\/paused-replicas\s*:\s*["']?0["']?\s*$/m;

function digestOf(text) {
  return DIGEST.exec(text)?.[1];
}

const bodyLines = (text) => text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
const withoutLines = (text, re) => bodyLines(text).filter((line) => !re.test(line));
const linesMatching = (text, re) => bodyLines(text).filter((line) => re.test(line));
const sameLines = (a, b) => a.length === b.length && a.every((line, i) => line === b[i]);
const changedLineCount = (a, b) => {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let changed = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) changed += 1;
  return changed;
};

/**
 * 긴급 변경 모양을 볼 기준 판(기준 가지, 없으면 HEAD, 그것도 없으면 작업 트리).
 * production은 항상 `baseRef`가 있고, 시험·로컬의 비 git 폴더만 작업 트리로 떨어진다.
 */
function baseTextFor(root, rel, baseRef) {
  if (baseRef) return { source: 'base', text: gitShow(root, baseRef, rel) };
  const head = gitShow(root, 'HEAD', rel);
  if (head !== undefined) return { source: 'head', text: head };
  return { source: 'worktree', text: readText(root, rel) };
}

/** 기준 가지(baseRef)의 조상 이력에 그 다이제스트가 있었는가. 조회 실패는 거부(보수적) */
function digestInHistory(root, rel, digest, baseRef) {
  try {
    const out = execFileSync('git', ['log', baseRef, '--format=%H', '--', rel], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    for (const sha of out.split(/\r?\n/).filter(Boolean)) {
      const text = gitShow(root, sha, rel);
      if (text !== undefined && digestOf(text) === digest) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/** 같은 이미지 저장소에서 다이제스트 한 줄만 바뀌었으면 새 다이제스트. 다른 줄이 섞였으면 undefined */
function digestOnlyChange(root, rel, base) {
  const head = readText(root, rel);
  if (!base.text || head === undefined) return undefined;
  const baseRepo = REPOSITORY.exec(base.text)?.[1];
  const headRepo = REPOSITORY.exec(head)?.[1];
  if (!baseRepo || !headRepo || baseRepo !== headRepo) return undefined;
  const baseDigest = digestOf(base.text);
  const headDigest = digestOf(head);
  if (!baseDigest || !headDigest || baseDigest === headDigest) return undefined;
  if (changedLineCount(linesMatching(base.text, DIGEST_LINE), linesMatching(head, DIGEST_LINE)) !== 1) return undefined;
  return sameLines(withoutLines(base.text, DIGEST_LINE), withoutLines(head, DIGEST_LINE)) ? headDigest : undefined;
}

/** 이미지 다이제스트 한 줄만 바뀐 되돌리기(IR-02). 새 다이제스트가 기준 가지의 조상 이력에 있어야 한다 */
function rollbackFile(root, rel, baseRef) {
  const base = baseTextFor(root, rel, baseRef);
  const digest = digestOnlyChange(root, rel, base);
  const historyRef = baseRef ?? (base.source === 'head' ? 'HEAD' : undefined);
  return digest !== undefined && historyRef !== undefined && digestInHistory(root, rel, digest, historyRef);
}

/**
 * 잠긴 동안 올려도 되는 안정성 고침(ADR-0726 결정 6). 바뀐 운영 값 파일이 모두 허락받은 이미지로만 바뀌었을 때의 결정들이다.
 * 하나라도 아니면 undefined다
 */
function approvedFixes(root, relevant, decisions, nowMs, baseRef) {
  const fixes = relevant
    .filter((p) => p.startsWith(PROD))
    .map((rel) => {
      const service = /^deploy\/envs\/prod\/([a-z0-9-]+)\.ya?ml$/.exec(rel)?.[1];
      const digest = digestOnlyChange(root, rel, baseTextFor(root, rel, baseRef));
      return service && digest ? fixFor(decisions, { service, digest }, nowMs) : undefined;
    });
  return fixes.every(Boolean) ? fixes : undefined;
}

/** 플래그 값 한 줄만 꺼진 경우(IR-02). 다른 값 변경이 섞이면 거부한다 */
function flagFileShape(root, rel, baseRef) {
  const head = readText(root, rel);
  if (head === undefined || !flagOff(head)) return false;
  const base = baseTextFor(root, rel, baseRef);
  if (base.source === 'worktree') return true; // 비 git 로컬 시험의 호환 경로
  if (!base.text || base.text === head) return false;
  if (!sameLines(withoutLines(base.text, FLAG_LINE), withoutLines(head, FLAG_LINE))) return false;
  return changedLineCount(linesMatching(base.text, FLAG_LINE), linesMatching(head, FLAG_LINE)) === 1;
}

/** KEDA 정지 주석 한 줄만 더해진 경우(IR-02). 다이제스트 등 다른 변경이 섞이면 거부한다 */
function autoscaleFileShape(root, rel, baseRef) {
  const head = readText(root, rel);
  const headPaused = head === undefined ? [] : linesMatching(head, PAUSED_LINE);
  if (head === undefined || headPaused.length !== 1 || !PAUSED_ZERO.test(head)) return false;
  const base = baseTextFor(root, rel, baseRef);
  if (base.source === 'worktree') return true; // 비 git 로컬 시험의 호환 경로
  if (!base.text || base.text === head) return false;
  if (!sameLines(withoutLines(base.text, PAUSED_LINE), withoutLines(head, PAUSED_LINE))) return false;
  return changedLineCount(linesMatching(base.text, PAUSED_LINE), headPaused) === 1;
}

/**
 * 긴급 변경 모양. 라벨·인시던트가 없거나 모양이 허용 밖이면 거부한다.
 * 허용: 같은 이미지 저장소의 이전 다이제스트로만 바꾸기, 플래그 값 한 줄 끄기, KEDA 정지 주석 한 줄 더하기.
 * @returns {{ok:true, shape:'rollback'|'flag-off'|'autoscale-pause', incident:string} | {ok:false, reason:string}}
 */
function emergencyOf(root, relevant, labels, body, baseRef) {
  if (!labels.includes(EMERGENCY_LABEL)) return { ok: false, reason: 'emergency-label-missing' };
  const m = INCIDENT.exec(body ?? '');
  if (!m) return { ok: false, reason: 'emergency-incident-missing' };
  const incident = `INC-${m[1]}`;
  if (relevant.length === 0) return { ok: false, reason: 'emergency-shape-not-allowed' };

  if (relevant.every((p) => rollbackFile(root, p, baseRef))) return { ok: true, shape: 'rollback', incident };
  if (relevant.every((p) => p.startsWith(FLAGS) && flagFileShape(root, p, baseRef))) return { ok: true, shape: 'flag-off', incident };
  if (relevant.every((p) => autoscaleFileShape(root, p, baseRef))) return { ok: true, shape: 'autoscale-pause', incident };
  return { ok: false, reason: 'emergency-shape-not-allowed' };
}

/**
 * 승격 게이트 판정. `decision: skip`은 게이트 대상 아님, `allow`는 통과, `block`은 거부.
 * 달력을 읽지 못하거나 2시간 넘게 낡았으면 통과시키지 않는다(닫힘 실패).
 * @param {{
 *   root?: string, nowMs?: number, env?: string, changedFiles?: string[], labels?: string[],
 *   body?: string, baseRef?: string
 * }} o
 */
export function gatePromotion(o = {}) {
  const root = resolve(o.root ?? process.cwd());
  const nowMs = o.nowMs ?? Date.now();
  const env = o.env ?? 'prod';
  const warnings = [];
  const result = (decision, reasons, extra = {}) => ({ decision, reasons, warnings, notes: [], ...extra });

  if (!Number.isFinite(nowMs)) return result('block', ['now-invalid']);
  if (env !== 'prod') return result('skip', [`env-${env}-not-prod`]);
  const files = (o.changedFiles ?? []).map(toPosix);
  const relevant = relevantProdChanges(files);
  const calendarChanged = files.some((p) => p === FREEZE_CALENDAR_FILE || p.startsWith('deploy/calendar/'));
  const notes = calendarChanged ? ['calendar-changed-in-pr'] : [];
  if (relevant.length === 0) return result('skip', ['no-prod-change'], { notes });

  // 달력은 PR 작업 트리가 아니라 기준 가지(baseRef)의 신뢰된 사본에서 읽는다(IR-01).
  const read = readCalendar(root, o.baseRef);
  if (read.error) return result('block', [read.error], { notes });
  const calendar = read.calendar;
  const age = nowMs - Date.parse(calendar.renderedAt);
  if (age > STALE_WARN_MS) warnings.push(`calendar-stale-warning:${Math.round(age / 60_000)}m`);
  if (age > STALE_BLOCK_MS) return result('block', ['calendar-stale'], { notes });

  const active = activeWindowsAt(calendar, nowMs);
  const blocked = active.filter(
    (w) => w.scope === 'all' || (w.scope === 'hotpath' && relevant.some((p) => isHotpathChange(p))),
  );
  const windowReasons = blocked.map((w) => `freeze-window-active:${w.eventId}:${w.scope}`);
  const decisions = parseBudgetLockDecisions(o.baseRef ? gitShow(root, o.baseRef, BUDGET_LOCK_FILE) : readText(root, BUDGET_LOCK_FILE));
  const budgetReasons = budgetLockReasons(calendar, relevant, decisions, nowMs);
  const reasons = [...windowReasons, ...budgetReasons];
  if (reasons.length === 0) {
    return result('allow', age > STALE_WARN_MS ? ['no-active-freeze-window-with-stale-calendar'] : ['no-active-freeze-window'], { notes });
  }

  // 안정성 고침은 예산 잠금만 지난다. 판매 시각의 동결 창 안에서는 이것도 올리지 않는다
  if (windowReasons.length === 0 && calendar.budgetLock && decisions) {
    const fixes = approvedFixes(root, relevant, decisions, nowMs, o.baseRef);
    if (fixes) {
      const ids = fixes.map((f) => f.id);
      return result('allow', [`stability-fix:${ids.join(',')}`], {
        notes,
        audit: { kind: 'security', event: 'budget_lock_fix_promoted', fixes: fixes.map(({ id, service, digest, incident, requestedBy, approvedBy }) => ({ id, service, digest, incident, requestedBy, approvedBy })) },
      });
    }
  }

  const emergencyAttempt = (o.labels ?? []).includes(EMERGENCY_LABEL) || INCIDENT.test(o.body ?? '');
  if (!emergencyAttempt) return result('block', reasons, { notes });
  const emergency = emergencyOf(root, relevant, o.labels ?? [], o.body ?? '', o.baseRef);
  if (emergency.ok) {
    const metricLabels = { reason: emergency.shape, incident: emergency.incident };
    return result('allow', [`emergency-change:${emergency.shape}`], {
      notes,
      override: { label: EMERGENCY_LABEL, incident: emergency.incident, shape: emergency.shape },
      // CLI·Job에는 Prometheus 노출이 없다. 감사 줄에 지표 이름과 라벨을 구조화해 남겨
      // 로그 파이프라인이 freeze_override_total을 세게 한다(계획 §8, IR-11, ASVS 16.3.3).
      audit: {
        kind: 'security',
        event: 'freeze_override',
        label: EMERGENCY_LABEL,
        incident: emergency.incident,
        shape: emergency.shape,
        metric: OVERRIDE_METRIC,
        metricLabels,
      },
    });
  }
  return result('block', [...reasons, emergency.reason], { notes });
}

const USAGE =
  '쓰는 법: node tools/ci/freeze-gate.mjs --check [--root <폴더>] [--env prod] [--now <ISO>] [--changed <파일,…>] [--labels <라벨,…>] [--body <본문 파일>] [--body-text <본문>] [--base <git 기준>]';

/** @param {string[]} argv */
export function main(argv) {
  let check = false;
  let root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  let env = 'prod';
  let nowMs = Date.now();
  let changed = [];
  let labels = [];
  let body = '';
  let baseRef;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') check = true;
    else if (a === '--root') {
      if (!argv[i + 1]) return usage('--root 뒤에 폴더가 없다');
      root = resolve(argv[++i]);
    } else if (a === '--env') {
      if (!argv[i + 1]) return usage('--env 뒤에 값이 없다');
      env = argv[++i];
    } else if (a === '--now') {
      const text = argv[++i];
      const ms = text ? Date.parse(text) : NaN;
      if (!text || !Number.isFinite(ms)) return usage('--now는 ISO 시각이어야 한다');
      nowMs = ms;
    } else if (a === '--changed') {
      if (!argv[i + 1]) return usage('--changed 뒤에 파일이 없다');
      changed = changed.concat(argv[++i].split(',').map((x) => x.trim()).filter(Boolean));
    } else if (a === '--labels') {
      if (!argv[i + 1]) return usage('--labels 뒤에 라벨이 없다');
      labels = labels.concat(argv[++i].split(',').map((x) => x.trim()).filter(Boolean));
    } else if (a === '--body') {
      if (!argv[i + 1]) return usage('--body 뒤에 파일이 없다');
      try {
        body = readFileSync(resolve(argv[++i]), 'utf8');
      } catch {
        return usage('--body 파일을 읽지 못했다');
      }
    } else if (a === '--body-text') {
      if (argv[i + 1] === undefined) return usage('--body-text 뒤에 본문이 없다');
      body = argv[++i];
    } else if (a === '--base') {
      if (!argv[i + 1]) return usage('--base 뒤에 git 기준이 없다');
      baseRef = argv[++i];
    } else return usage(`모르는 인자 ${a}`);
  }
  if (!check) return usage('--check가 필요하다');

  if (process.env.PEAKET_CHANGED_FILES) changed = changed.concat(process.env.PEAKET_CHANGED_FILES.split(/[\r\n,]+/).map((x) => x.trim()).filter(Boolean));
  if (process.env.PEAKET_PR_LABELS) labels = labels.concat(process.env.PEAKET_PR_LABELS.split(',').map((x) => x.trim()).filter(Boolean));
  if (process.env.PEAKET_PR_BODY) body = body || process.env.PEAKET_PR_BODY;
  if (process.env.PEAKET_PR_BASE) baseRef = baseRef ?? process.env.PEAKET_PR_BASE;

  const g = gatePromotion({ root, env, nowMs, changedFiles: changed, labels, body, baseRef });
  if (g.decision === 'block') {
    console.log(`fail freeze-gate: ${g.reasons.join(' / ')}`);
    for (const n of g.notes) console.log(`note freeze-gate: ${n}`);
    return 1;
  }
  if (g.decision === 'skip') {
    console.log(`skip freeze-gate: ${g.reasons.join(' / ')}`);
    for (const n of g.notes) console.log(`note freeze-gate: ${n}`);
    return 0;
  }
  console.log(`ok freeze-gate: ${g.reasons.join(' / ')}`);
  if (g.audit) console.log(`audit ${JSON.stringify(g.audit)}`);
  for (const n of g.notes) console.log(`note freeze-gate: ${n}`);
  for (const w of g.warnings) console.log(`warn freeze-gate: ${w}`);
  return 0;
}

function usage(message) {
  console.error(`freeze-gate: ${message}\n${USAGE}`);
  return 2;
}

await runIfMain(import.meta.url, () => main(process.argv.slice(2)));
