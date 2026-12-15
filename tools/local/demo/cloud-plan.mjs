// BAT-086 임시 클라우드 데모 값 검사(docs/review/plans/BAT-086.md §1 G6, §5).
// - TTL ≤ 6시간 [가정], (시간당 추정 합 × TTL × 환율) + 알림 상한 비용 ≤ 예산, 정리 차례에 일곱 항목, 서명 GHCR·실행 없음.
// - 알림(notify) 칸: 기본 꺼짐, 허용 목록 수신자만, 켠 채널의 상한 건수 × 단가를 켜든 끄든 예산에 넣는다(ADR-0420 결정 8).
// - 실제 클라우드 자원을 만들지 않는다. 값의 산술과 필수 항목만 본다(계획 B13).
// - 경계: 예산과 딱 같으면 통과(≤). 1원이라도 넘으면 exit 1.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const CLOUD_PLAN_FILE = join(REPO, 'deploy', 'demo', 'cloud-plan.yaml');
/** TTL 상한(시간). 계획 §12 [가정] */
export const MAX_TTL_HOURS = 6;
/** 정리 차례에 반드시 있어야 하는 항목. notify는 데모 발송 키 폐기와 허용 목록 비우기(ADR-0420 결정 8) */
export const REQUIRED_CLEANUP = ['cluster', 'load-balancer', 'dns', 'secrets', 'volumes', 'logs', 'notify'];
/** 데모 알림 수신 허용 목록 환경 이름(core-svc NOTIFY_TEST_ALLOWLIST_ENV, ADR-0420 결정 1) */
export const NOTIFY_ALLOWLIST_ENV = 'PEAKET_NOTIFY_TEST_ALLOWLIST';
/** 허용 목록 비밀의 환경 안쪽 경로(ExternalSecret이 peaket/<환경>/을 붙인다. 앞머리를 박지 않는다) */
const NOTIFY_SECRET_REF = /^notify\/[a-z0-9-]+$/;
/** 데모(D) 구성 선택이 덮어야 하는 05-portfolio-scope §3.1 대조표의 여덟 영역 */
export const REQUIRED_COMPOSITION_AREAS = ['runtime', 'database', 'cache', 'messaging', 'analytics', 'ingress', 'observability', 'payment-notify'];
/** 남은 예산의 50·80·100%에 거는 예산 경보 기준(ADR-0410 결정 5) */
export const REQUIRED_ALERT_THRESHOLDS = [50, 80, 100];

/** 시간당 달러 합계 */
export function hourlyUsdOf(plan) {
  return (plan.components ?? []).reduce((n, c) => n + Number(c.hourlyUsd ?? 0), 0);
}

/** 남은 예산(원) = 총 예산 - 이미 쓴 돈. 수가 아니면 NaN이다 */
export function remainingKrwOf(plan) {
  const budget = Number(plan?.budgetKrw);
  const spent = Number(plan?.spentKrw);
  if (!Number.isFinite(budget) || !Number.isFinite(spent)) return Number.NaN;
  return budget - spent;
}

/** 예산 경보 규칙(ADR-0410 결정 5, 소유자 결정 2026-12-06: 이메일·주소는 저장소 밖) */
function budgetAlertProblems(alerts) {
  if (!alerts || typeof alerts !== 'object' || Array.isArray(alerts)) return ['budgetAlerts 칸이 없다(예산 경보 50·80·100%)'];
  const problems = [];
  const thresholds = Array.isArray(alerts.thresholdsPct) ? alerts.thresholdsPct.map(Number) : [];
  const good =
    thresholds.length === REQUIRED_ALERT_THRESHOLDS.length &&
    REQUIRED_ALERT_THRESHOLDS.every((v) => thresholds.includes(v)) &&
    new Set(thresholds).size === thresholds.length;
  if (!good) problems.push(`budgetAlerts.thresholdsPct는 50·80·100 셋이다: ${JSON.stringify(alerts.thresholdsPct)}`);
  if (alerts.channel !== 'email') problems.push(`budgetAlerts.channel은 email이다(소유자 결정 2026-12-06): ${JSON.stringify(alerts.channel)}`);
  if (alerts.addressInRepo !== false) problems.push('budgetAlerts.addressInRepo는 false다(실제 주소는 저장소에 적지 않는다)');
  if (alerts.terraformResource !== 'aws_budgets_budget.demo') {
    problems.push(`budgetAlerts.terraformResource는 aws_budgets_budget.demo다: ${JSON.stringify(alerts.terraformResource)}`);
  }
  return problems;
}

/** 구성 선택 규칙(05-portfolio-scope §3.1 대조표의 여덟 영역) */
function selectionProblems(selection) {
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) return ['selection 칸이 없다(05-portfolio-scope §3.1 대조표)'];
  const problems = [];
  for (const area of REQUIRED_COMPOSITION_AREAS) {
    const entry = selection[area];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`selection.${area}가 없다(05-portfolio-scope §3.1 대조표)`);
      continue;
    }
    if (typeof entry.choice !== 'string' || entry.choice.trim() === '') problems.push(`selection.${area}.choice가 없다`);
    if (typeof entry.label !== 'string' || entry.label.trim() === '') problems.push(`selection.${area}.label이 없다`);
  }
  return problems;
}

const unitOf = (c, fx) => (c.unitKrw !== undefined ? Number(c.unitKrw) : Number(c.unitUsd) * fx);

/**
 * 알림 상한 비용(원): 켠 채널(enabled === true)마다 maxMessages × 단가(unitKrw, 또는 unitUsd × 환율)의 합을 올린다.
 * notify.enabled와 상관없이 센다(켜도 예산 안이어야 한다, ADR-0420 결정 8). 칸이 없으면 0이다(문제는 checkCloudPlan이 센다).
 */
export function notifyKrwOf(plan) {
  const fx = Number(plan?.fxKrwPerUsd);
  const channels = Array.isArray(plan?.notify?.channels) ? plan.notify.channels : [];
  let sum = 0;
  for (const c of channels) {
    if (c?.enabled !== true) continue;
    sum += Number(c.maxMessages) * unitOf(c, fx);
  }
  return Number.isFinite(sum) ? Math.ceil(sum) : Number.POSITIVE_INFINITY;
}

/** notify 칸 규칙(ADR-0420 결정 8). 문구에 칸 이름이나 채널 키를 넣는다 */
function notifyProblems(notify) {
  const problems = [];
  if (!notify || typeof notify !== 'object' || Array.isArray(notify)) return ['notify 칸이 없다(데모 알림: 기본 꺼짐·허용 목록 수신자만, ADR-0420 결정 8)'];
  if (typeof notify.enabled !== 'boolean') problems.push(`notify.enabled가 참·거짓이 아니다: ${JSON.stringify(notify.enabled)}`);
  if (notify.recipients !== 'allowlist-only') problems.push(`notify.recipients는 allowlist-only다(허용 목록 수신자에게만 보낸다): ${JSON.stringify(notify.recipients)}`);
  if (notify.allowlistEnv !== NOTIFY_ALLOWLIST_ENV) problems.push(`notify.allowlistEnv는 ${NOTIFY_ALLOWLIST_ENV}다: ${JSON.stringify(notify.allowlistEnv)}`);
  if (typeof notify.allowlistSecretRef !== 'string' || !NOTIFY_SECRET_REF.test(notify.allowlistSecretRef)) {
    problems.push(`notify.allowlistSecretRef는 환경 안쪽 notify/<이름> 경로다(peaket/ 앞머리는 차트가 붙인다): ${JSON.stringify(notify.allowlistSecretRef)}`);
  }
  if (!(Number.isInteger(notify.maxRecipients) && notify.maxRecipients >= 1)) problems.push(`notify.maxRecipients가 1 이상 정수가 아니다: ${JSON.stringify(notify.maxRecipients)}`);
  const channels = Array.isArray(notify.channels) ? notify.channels : [];
  if (channels.length === 0) problems.push('notify.channels가 비었다');
  for (const c of channels) {
    const key = typeof c?.key === 'string' && c.key !== '' ? c.key : undefined;
    const name = key ?? '?';
    if (!key) problems.push('notify.channels에 key 없는 채널이 있다');
    if (typeof c?.provider !== 'string' || c.provider === '') problems.push(`notify 채널 ${name}의 provider가 없다`);
    if (typeof c?.enabled !== 'boolean') problems.push(`notify 채널 ${name}의 enabled가 참·거짓이 아니다: ${JSON.stringify(c?.enabled)}`);
    if (c?.enabled !== true) continue;
    if (!(Number.isInteger(c.maxMessages) && c.maxMessages >= 1)) problems.push(`notify 채널 ${name}을 켰는데 maxMessages가 1 이상 정수가 아니다: ${JSON.stringify(c.maxMessages)}`);
    const units = ['unitKrw', 'unitUsd'].filter((u) => c[u] !== undefined);
    if (units.length !== 1) problems.push(`notify 채널 ${name}의 단가는 unitKrw·unitUsd 가운데 정확히 하나다(지금 ${units.length}개)`);
    else if (!(Number.isFinite(Number(c[units[0]])) && Number(c[units[0]]) >= 0)) problems.push(`notify 채널 ${name}의 ${units[0]}가 0 이상의 수가 아니다: ${JSON.stringify(c[units[0]])}`);
    if (key === 'alimtalk') problems.push('notify 채널 alimtalk은 켤 수 없다(알림톡 템플릿 심사 전, T4)');
  }
  return problems;
}

/**
 * 값 검사. 문제 목록을 돌려준다(빈 배열이면 통과).
 * estimatedKrw = infraKrw(시간당 합 × 환율 × TTL의 올림) + notifyKrw(알림 상한 비용)이고
 * 남은 예산(budgetKrw - spentKrw)과 견준다.
 * @param {any} plan
 * @returns {{ ok: boolean, problems: string[], hourlyUsd: number, hourlyKrw: number, infraKrw: number, notifyKrw: number, estimatedKrw: number, ttlHours: number, budgetKrw: number, spentKrw: number, remainingKrw: number }}
 */
export function checkCloudPlan(plan) {
  const problems = [];
  const ttlHours = Number(plan?.ttlHours);
  const budgetKrw = Number(plan?.budgetKrw);
  const spentKrw = Number(plan?.spentKrw);
  const fx = Number(plan?.fxKrwPerUsd);
  if (plan?.version !== 1) problems.push('version은 1이다');
  if (!(Number.isFinite(ttlHours) && ttlHours > 0)) problems.push(`ttlHours가 양수가 아니다: ${JSON.stringify(plan?.ttlHours)}`);
  if (ttlHours > MAX_TTL_HOURS) problems.push(`ttlHours(${ttlHours})가 상한 ${MAX_TTL_HOURS}시간을 넘었다`);
  if (!(Number.isFinite(budgetKrw) && budgetKrw > 0)) problems.push(`budgetKrw가 양수가 아니다: ${JSON.stringify(plan?.budgetKrw)}`);
  if (!(Number.isFinite(spentKrw) && spentKrw >= 0)) problems.push(`spentKrw가 0 이상의 수가 아니다: ${JSON.stringify(plan?.spentKrw)}`);
  else if (Number.isFinite(budgetKrw) && spentKrw > budgetKrw) {
    problems.push(`spentKrw(${spentKrw})가 budgetKrw(${budgetKrw})보다 크다: 남은 예산이 없다`);
  }
  if (!(Number.isFinite(fx) && fx > 0)) problems.push(`fxKrwPerUsd가 양수가 아니다: ${JSON.stringify(plan?.fxKrwPerUsd)}`);
  const components = Array.isArray(plan?.components) ? plan.components : [];
  if (components.length === 0) problems.push('components가 비었다');
  for (const c of components) {
    if (!c?.key || !(Number.isFinite(Number(c.hourlyUsd)) && Number(c.hourlyUsd) >= 0)) problems.push(`구성 ${c?.key ?? '?'}의 hourlyUsd가 0 이상의 수가 아니다`);
  }
  const hourlyUsd = hourlyUsdOf(plan);
  const hourlyKrw = hourlyUsd * fx;
  const infraKrw = Number.isFinite(hourlyKrw * ttlHours) ? Math.ceil(hourlyKrw * ttlHours) : Number.POSITIVE_INFINITY;
  problems.push(...notifyProblems(plan?.notify));
  problems.push(...budgetAlertProblems(plan?.budgetAlerts));
  problems.push(...selectionProblems(plan?.selection));
  const notifyKrw = notifyKrwOf(plan);
  const estimatedKrw = infraKrw + notifyKrw;
  const remainingKrw = remainingKrwOf(plan);
  if (Number.isFinite(remainingKrw) && estimatedKrw > remainingKrw) {
    problems.push(
      `시간당 추정 ${hourlyUsd.toFixed(4)}달러 × ${ttlHours}시간 × ${fx}원 = ${infraKrw}원 + 알림 상한 ${notifyKrw}원 = ${estimatedKrw}원이 남은 예산 ${remainingKrw}원(총 예산 ${budgetKrw}원 - 쓴 돈 ${spentKrw}원)을 넘었다`,
    );
  }
  const cleanup = (Array.isArray(plan?.cleanup) ? plan.cleanup : []).map((x) => (typeof x === 'string' ? x : x?.key)).filter(Boolean);
  for (const key of REQUIRED_CLEANUP) if (!cleanup.includes(key)) problems.push(`정리 차례에 ${key}가 없다`);
  if (plan?.image?.source !== 'ghcr-signed') problems.push(`image.source가 ghcr-signed가 아니다: ${JSON.stringify(plan?.image?.source)}`);
  if (plan?.image?.pullSecrets !== false) problems.push('공개 GHCR 패키지는 끌어오기 비밀이 없어야 한다(image.pullSecrets: false)');
  if (plan?.image?.tagPolicy !== 'digest-only') problems.push('이미지는 다이제스트만 쓴다(image.tagPolicy: digest-only)');
  if (plan?.execution !== 'not-run') problems.push(`이 묶음은 실행하지 않는다(execution: not-run): ${JSON.stringify(plan?.execution)}`);
  return { ok: problems.length === 0, problems, hourlyUsd, hourlyKrw, infraKrw, notifyKrw, estimatedKrw, ttlHours, budgetKrw, spentKrw, remainingKrw };
}

/** 파일을 읽어 검사한다 */
export function loadAndCheck(file = CLOUD_PLAN_FILE) {
  const plan = parseYaml(readFileSync(file, 'utf8'));
  return { plan, ...checkCloudPlan(plan) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const check = argv.includes('--check') || argv.length === 0;
  const unknown = argv.filter((a) => !['--check', '--json'].includes(a));
  if (unknown.length) {
    console.error(`cloud-plan의 모르는 인자: ${unknown.join(', ')}(쓰는 법: --check [--json])`);
    process.exit(2);
  }
  if (!check) process.exit(0);
  let r;
  try {
    r = loadAndCheck();
  } catch (e) {
    console.error(`클라우드 계획을 읽지 못했다: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  if (json) console.log(JSON.stringify({ ok: r.ok, problems: r.problems, hourlyUsd: r.hourlyUsd, hourlyKrw: r.hourlyKrw, infraKrw: r.infraKrw, notifyKrw: r.notifyKrw, estimatedKrw: r.estimatedKrw, ttlHours: r.ttlHours, budgetKrw: r.budgetKrw, spentKrw: r.spentKrw, remainingKrw: r.remainingKrw }, null, 2));
  else if (r.ok) console.log(`클라우드 계획이 맞다: 시간당 ${r.hourlyUsd.toFixed(4)}달러 × ${r.ttlHours}시간 = ${r.infraKrw}원 + 알림 상한 ${r.notifyKrw}원 = ${r.estimatedKrw}원(남은 예산 ${r.remainingKrw}원 / 총 예산 ${r.budgetKrw}원)`);
  else console.error(r.problems.join('\n'));
  process.exit(r.ok ? 0 : 1);
}
