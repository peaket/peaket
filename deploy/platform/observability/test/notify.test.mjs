// 알림 대행사·예산 경보 규칙(F-06-9 갈래 A, GAT-252 T1)의 시험(시험 N-T32 ①~⑤).
// 정본: docs/features/notify.md §4.10.3·§11('N-T32 경보 규칙' 글, '내는 곳이 아직 없는 지표')·N-T32, ADR-0389 결정 4·5,
//   docs/observability.md §4 '긁기·평가·알림 간격'·§5 '경보 규칙 검사', docs/verification.md §2.7.
// 계획: docs/review/plans/F-06-9.md '2026-12-04 RECLASS 남은 몫' 갈래 A(A-1 지표 이름 대조, A-2 규칙, A-5 시험 목록).
// - ①~④: 같은 폴더의 notify.test.yaml에서 시험 ID로 시작하는 묶음만 골라 임시 저장소에서 실행기로 돌린다:
//   node tools/ci/prom-rules.mjs test --root <임시 저장소>. promtool은 실행기가 고정 이미지로 부른다(Docker가 없으면 실행기가 2를 내고 이 시험은 실패한다).
// - ⑤: 규칙 파일이 읽는 지표 이름을 정본 글과 core-svc 원본의 지표 이름 글자에 대조하고, 경보 라벨을 본다(Docker 없음).
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/notify.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments, stringify } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const RUNNER = join(REPO, 'tools', 'ci', 'prom-rules.mjs');
const OBS = 'deploy/platform/observability';
const TEST_DIR = `${OBS}/test`;
const FILE = 'notify.test.yaml';
const RULES = `${OBS}/alerts/notify.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';
const NOTIFY_DOC = 'docs/features/notify.md';
const CORE_SRC = 'services/core-svc/src';

/** 정본 §11 'N-T32 경보 규칙': 라벨은 severity·kind·dependency만, dependency 값은 amazon-ses·solapi. N-T32 기준은 SEV3·SEV2뿐이다 */
const ALLOWED_LABELS = ['dependency', 'kind', 'severity'];
const DEPENDENCIES = ['amazon-ses', 'solapi'];
const SEVERITIES = ['sev2', 'sev3'];

/** 정본 §11 '내는 곳이 아직 없는 지표' 가운데 T1이 내는 일곱. docs 목록이 '없음'이 되어도 코드에 있어야 한다 */
const EXPECTED_PROVIDER_METRICS = [
  'notify_ses_quota_used_ratio',
  'notify_ses_bounce_ratio',
  'notify_ses_complaint_ratio',
  'notify_solapi_balance_messages',
  'notify_solapi_daily_quota_ratio',
  'notify_solapi_template_rejected_total',
  'notify_solapi_ip_denied_total',
  'notify_solapi_balance_denied_total',
];

const read = (root, rel) => {
  assert.ok(existsSync(join(root, rel)), `${rel}이 없다`);
  return readFileSync(join(root, rel), 'utf8');
};

/** 실행기를 바깥에서 부른다. 끝 코드와 합친 출력 */
function runner(...args) {
  const r = spawnSync(process.execPath, [RUNNER, ...args], { encoding: 'utf8', cwd: REPO });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const blocked = (out) => out.split(/\r?\n/).filter((l) => l.startsWith('막음:'));

/** 임시 저장소: 관측 폴더와 promtool 이미지가 적힌 로컬 관측 설정. 시험 폴더는 비운다 */
function fixture() {
  const root = tempDir('notify-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  return root;
}

/** 시험 ID 하나의 합성 시계열 시험을 돌려 통과를 단언한다 */
function runGroups(prefix) {
  const spec = parse(read(REPO, `${TEST_DIR}/${FILE}`));
  assert.deepEqual(spec.rule_files, [RULES], `${FILE}의 rule_files`);
  // 시험 입력 간격 = 운영 간격(docs/verification.md §2.7 '시험 입력의 간격', docs/observability.md §4)
  assert.equal(spec.evaluation_interval, '30s', `${FILE}의 evaluation_interval`);
  assert.ok(existsSync(join(REPO, RULES)), `규칙 파일이 없다: ${RULES}`);
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.ok(tests.length >= 1, `${FILE}에 '${prefix}'로 시작하는 시험 묶음이 없다(0개 실행을 통과로 내지 않는다)`);
  tests.forEach((t) => assert.equal(t.interval, '15s', `${t.name}의 interval`));
  const root = fixture();
  writeFileSync(join(root, TEST_DIR, FILE), stringify({ ...spec, tests }, { lineWidth: 0 }));
  const r = runner('test', '--root', root);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(blocked(r.out), []);
}

/** 규칙 파일(PrometheusRule)의 묶음 목록 */
function ruleGroups() {
  const docs = parseAllDocuments(read(REPO, RULES));
  for (const d of docs) assert.deepEqual(d.errors, [], `${RULES}: YAML을 읽지 못했다`);
  const values = docs.map((d) => d.toJS()).filter((v) => v !== null && v !== undefined);
  assert.equal(values.length, 1, `${RULES}: YAML 문서 하나`);
  assert.equal(values[0].kind, 'PrometheusRule', `${RULES}: kind`);
  const groups = values[0].spec?.groups;
  assert.ok(Array.isArray(groups) && groups.length >= 1, `${RULES}: spec.groups가 비었다`);
  return groups;
}

/** 정본 글에서 머리 줄(startRe)부터 다음 같은·윗 단계 머리 줄(endRe) 앞까지 */
function section(doc, startRe, endRe) {
  const lines = doc.split(/\r?\n/);
  const start = lines.findIndex((l) => startRe.test(l));
  assert.ok(start >= 0, `${NOTIFY_DOC}: ${startRe} 머리 줄을 찾지 못했다`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => endRe.test(l));
  return [lines[start], ...(end < 0 ? rest : rest.slice(0, end))].join('\n');
}

const PROMQL_KEYWORDS = new Set(['and', 'or', 'unless', 'bool', 'offset', 'by', 'without', 'on', 'ignoring', 'group_left', 'group_right', 'inf', 'nan', 'start', 'end']);

/** PromQL 식이 읽는 지표·기록 규칙 이름. 글자 값·라벨 고르기·범위·묶기 목록을 지우고, 낱말 전체가 함수(뒤에 '(')나 키워드가 아닌 것만 */
function exprMetrics(expr) {
  const s = expr
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`/g, '""')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)/g, ' ');
  return [...s.matchAll(/(?<![\w.:])([a-zA-Z_:][\w:]*)(?![\w:])(?!\s*\()/g)].map((m) => m[1]).filter((n) => !PROMQL_KEYWORDS.has(n.toLowerCase()));
}

/** 글 안의 `지표{라벨…}` 꼴에서 지표 이름(밑줄이 든 것만: kind·severity 같은 낱말은 뺀다) */
const tickedMetrics = (text) => [...text.matchAll(/`([a-z_:][a-z0-9_:]*)(?:\{[^`]*\})?`/g)].map((m) => m[1]).filter((n) => n.includes('_'));

/** 정본이 적은 알림 지표 이름(§4.10.3·§11)과 '내는 곳이 아직 없는 지표' 목록 */
function canonMetrics() {
  const doc = read(REPO, NOTIFY_DOC);
  const s4103 = section(doc, /^#### 4\.10\.3 /, /^#{2,4} /);
  const s11 = section(doc, /^## 11\. /, /^## /);
  const named = new Set([...tickedMetrics(s4103), ...tickedMetrics(s11)]);
  // 목록은 쉼표로 이은 백틱 이름이거나 '없음'이다. 뒤에 이어지는 설명 문장의 지표 이름은 목록이 아니다
  const m = /\*\*내는 곳이 아직 없는 지표\*\*:\s*(?:(없음)|((?:`[a-z0-9_:]+`(?:\s*,\s*)?)+))/.exec(s11);
  assert.ok(m, `${NOTIFY_DOC} §11: '**내는 곳이 아직 없는 지표**:' 목록을 찾지 못했다`);
  const notYet = m[1] ? [] : [...m[2].matchAll(/`([a-z0-9_:]+)`/g)].map((x) => x[1]);
  return { named, notYet };
}

/** core-svc 원본(services/core-svc/src)에서 지표를 만들 때 쓰는 이름 글자(name: '…') */
function codeMetrics() {
  const names = new Set();
  const walk = (abs) => {
    for (const ent of readdirSync(abs, { withFileTypes: true })) {
      const p = join(abs, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/\.ts$/.test(ent.name)) {
        for (const m of readFileSync(p, 'utf8').matchAll(/\bname:\s*['"`]([a-zA-Z_:][a-zA-Z0-9_:]*)['"`]/g)) names.add(m[1]);
      }
    }
  };
  assert.ok(existsSync(join(REPO, CORE_SRC)), `${CORE_SRC}가 없다`);
  walk(join(REPO, CORE_SRC));
  return names;
}

test('N-T32 ① SES 쿼터 80%·반송 5%·스팸 0.1%는 넘은 채 5분일 때만 SEV3이고 바로 아래 값과 4분은 울리지 않는다', () => {
  runGroups('N-T32 ①');
});

test('N-T32 ② Solapi 잔액이 하루 보낸 수의 세 배 아래면 SEV3, 0이면 SEV2이고 세 배 이상·하루 보낸 것이 없으면 울리지 않는다', () => {
  runGroups('N-T32 ②');
});

test('N-T32 ③ Solapi 일일 한도 80%는 5분이면 SEV3이고 템플릿 반려·허용 IP 거절은 한 건이면 바로 SEV3이다', () => {
  runGroups('N-T32 ③');
});

test('N-T32 ④ 월 예산 50%·80%는 SEV3, 100%는 SEV2이고 한때 하나만 울리며 49%는 울리지 않는다', () => {
  runGroups('N-T32 ④');
});

test("N-T32 ⑤ notify 경보 규칙이 읽는 지표는 정본 §11·§4.10.3에 있고 core-svc 코드가 내거나 정본의 '내는 곳이 아직 없는 지표'에 있으며 라벨은 severity·kind·dependency뿐이다", () => {
  assert.ok(existsSync(join(REPO, RULES)), `규칙 파일이 없다: ${RULES}`);
  const groups = ruleGroups();
  const { named, notYet } = canonMetrics();
  const emitted = codeMetrics();

  // T1이 내는 일곱은 정본 목록이 '없음'이 되어도 core-svc 코드에 있어야 한다(계획 §1·§6 N-T32 ⑤)
  const missingProviderMetrics = EXPECTED_PROVIDER_METRICS.filter((n) => !emitted.has(n));
  assert.deepEqual(missingProviderMetrics, [], `${CORE_SRC}가 내지 않는 제공자 지표: ${missingProviderMetrics.join(', ')}`);

  // 정본 목록이 거짓이 되지 않게: '아직 없는' 지표를 코드가 내기 시작하면 정본 §11 목록부터 고친다
  const stale = notYet.filter((n) => emitted.has(n));
  assert.deepEqual(stale, [], `${NOTIFY_DOC} §11 '내는 곳이 아직 없는 지표'에 있는데 ${CORE_SRC}가 내는 지표`);

  const rules = groups.flatMap((g) => (Array.isArray(g.rules) ? g.rules : []));
  const recorded = new Set(rules.map((r) => r.record).filter(Boolean));
  const alerts = rules.filter((r) => r.alert);
  assert.ok(alerts.length >= 1, `${RULES}: 경보 규칙이 하나도 없다`);

  const readNames = new Set();
  const problems = [];
  for (const g of groups) {
    // 정본 §11 'N-T32 경보 규칙': 평가 간격은 다른 규칙과 같은 30초(docs/observability.md §4 '그 밖의 규칙 평가 간격')
    if (String(g.interval) !== '30s') problems.push(`묶음 ${g.name}: 평가 간격 ${g.interval}(30s가 아니다)`);
    for (const r of Array.isArray(g.rules) ? g.rules : []) {
      const id = r.alert ?? r.record ?? '(이름 없음)';
      const expr = String(r.expr ?? '');
      if (/__name__/.test(expr)) problems.push(`${id}: 식이 __name__으로 지표를 고른다(이름 대조를 비껴간다)`);
      const all = exprMetrics(expr);
      if (!all.length) problems.push(`${id}: 식에서 지표 이름을 찾지 못했다`);
      // 같은 파일의 기록 규칙 이름은 그 기록 규칙의 식에서 대조한다
      for (const n of all.filter((x) => !recorded.has(x))) {
        readNames.add(n);
        if (!named.has(n)) problems.push(`${id}: ${n}가 정본(${NOTIFY_DOC} §4.10.3·§11)에 없다`);
        else if (!emitted.has(n) && !notYet.includes(n)) problems.push(`${id}: ${n}를 ${CORE_SRC}가 내지 않고 정본의 '내는 곳이 아직 없는 지표'에도 없다`);
      }
      // 묶기: provider·channel·pod 등 다른 라벨로 묶거나(by) 남기면(without) 경보에 그 라벨이 실린다
      if (/\bwithout\s*\(/.test(expr)) problems.push(`${id}: without (…)는 다른 라벨을 경보에 남긴다`);
      for (const m of expr.matchAll(/\bby\s*\(([^)]*)\)/g)) {
        for (const l of m[1].split(',').map((x) => x.trim()).filter(Boolean)) if (!ALLOWED_LABELS.includes(l)) problems.push(`${id}: by (${l})`);
      }
      if (!r.alert) continue;
      const labels = r.labels ?? {};
      for (const [k, v] of Object.entries(labels)) {
        if (!ALLOWED_LABELS.includes(k)) problems.push(`${id}: 라벨 ${k}`);
        if (/\{\{|\$labels|\$value/.test(String(v))) problems.push(`${id}: 라벨 ${k}의 값이 틀(${v})이다`);
      }
      if (!SEVERITIES.includes(labels.severity)) problems.push(`${id}: severity ${labels.severity}`);
      if (typeof labels.kind !== 'string' || !labels.kind) problems.push(`${id}: kind 라벨이 없다`);
      if (labels.dependency !== undefined && !DEPENDENCIES.includes(labels.dependency)) problems.push(`${id}: dependency ${labels.dependency}`);
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(readNames.size >= 1, `${RULES}: 규칙이 읽는 지표가 하나도 없다`);
});

test('N-T32 ⑩ 예산 경보는 원장 비율을 max로 읽고 파드 수만큼 더하지 않는다', () => {
  const groups = ruleGroups();
  const budgetRules = groups
    .flatMap((g) => (Array.isArray(g.rules) ? g.rules : []))
    .filter((r) => typeof r.alert === 'string' && r.alert.startsWith('notify_budget_'));
  assert.deepEqual(
    budgetRules.map((r) => r.alert).sort(),
    ['notify_budget_exhausted', 'notify_budget_half', 'notify_budget_high'],
    `${RULES}: 예산 경보 셋`,
  );
  for (const r of budgetRules) {
    const expr = String(r.expr ?? '').trim();
    assert.doesNotMatch(expr, /\bsum\s*\(/, `${r.alert}: sum으로 더하면 파드 수만큼 부푼다`);
    assert.doesNotMatch(expr, /\b(by|without)\s*\(/, `${r.alert}: by·without으로 라벨을 싣지 않는다`);
    assert.match(expr, /^max\(notify_budget_ratio\)/, `${r.alert}: max(notify_budget_ratio)로 시작해야 한다`);
  }
  assert.equal(String(budgetRules.find((r) => r.alert === 'notify_budget_exhausted')?.expr).trim(), 'max(notify_budget_ratio) >= 1');
});

// ── F-06-9-queue: 알림 실패 CS 건 열기 대기열 경보(정본 notify §11 'CS 건 열기가 밀리지 않는다'·'CS 건 열기 대기열 지표',
//    docs/observability.md §5 '알림 발송 신호', 계획 docs/review/plans/F-06-9-queue.md §2.3) ──

/** 정본 §11 새 줄의 지표 셋 */
const CS_QUEUE_METRICS = ['notify_cs_case_job_open', 'notify_cs_case_job_oldest_open_seconds', 'notify_cs_case_job_dead_total'];

test('N-T32 ⑭ 가장 오래된 처리 중 행이 30분을 넘은 채 5분이면 SEV3 cause, DEAD 1건이면 SEV3 hygiene이다', () => {
  runGroups('N-T32 ⑭');
});

test('N-T32 ⑮ 대기열 경보는 severity·kind만 달고 지표 이름이 정본과 core 원본에 있다', () => {
  const { named } = canonMetrics();
  const emitted = codeMetrics();
  assert.deepEqual(CS_QUEUE_METRICS.filter((n) => !named.has(n)), [], `${NOTIFY_DOC} §11에 없는 대기열 지표`);
  assert.deepEqual(CS_QUEUE_METRICS.filter((n) => !emitted.has(n)), [], `${CORE_SRC}가 내지 않는 대기열 지표`);

  const rules = ruleGroups().flatMap((g) => (Array.isArray(g.rules) ? g.rules : []));
  const queueAlerts = rules.filter((r) => typeof r.alert === 'string' && /notify_cs_case_job_/.test(String(r.expr ?? '')));
  assert.equal(queueAlerts.length, 2, `${RULES}: 대기열 경보는 나이·DEAD 둘이다(${queueAlerts.map((r) => r.alert).join(', ')})`);
  for (const r of queueAlerts) {
    assert.match(r.alert, /^notify_cs_case_/, `${r.alert}: 이름은 notify_cs_case_로 시작한다(⑭ 합성 시험이 그 이름으로 고른다)`);
    // 라벨은 severity·kind뿐이다. 제공자 경보가 아니므로 dependency도 없다
    assert.deepEqual(Object.keys(r.labels ?? {}).sort(), ['kind', 'severity'], `${r.alert}: 라벨`);
    assert.equal(r.labels.severity, 'sev3', `${r.alert}: severity`);
    const expr = String(r.expr).trim();
    assert.doesNotMatch(expr, /\b(by|without)\s*\(/, `${r.alert}: by·without으로 라벨을 싣지 않는다`);
    // 런북은 notify §4.10.1(CS 다시 보내기, 'CS 건 열기 대기열의 보이기·다시 열기' 줄)을 가리킨다
    assert.match(String(r.annotations?.runbook_url ?? ''), /docs\/features\/notify\.md#4101-/, `${r.alert}: runbook_url`);
  }

  const age = queueAlerts.filter((r) => /notify_cs_case_job_oldest_open_seconds/.test(String(r.expr)));
  assert.equal(age.length, 1, '나이 경보 하나');
  assert.equal(age[0].labels.kind, 'cause');
  assert.equal(String(age[0].for), '5m');
  // 파드마다 같은 표를 읽으므로 max로 읽는다(sum이면 파드 수만큼 부푼다)
  assert.match(String(age[0].expr).trim(), /^max\(notify_cs_case_job_oldest_open_seconds\)\s*>/, `${age[0].alert}: max로 읽는다`);
  assert.doesNotMatch(String(age[0].expr), /\bsum\s*\(/, `${age[0].alert}: sum 금지`);

  const dead = queueAlerts.filter((r) => /notify_cs_case_job_dead_total/.test(String(r.expr)));
  assert.equal(dead.length, 1, 'DEAD 경보 하나');
  assert.equal(dead[0].labels.kind, 'hygiene');
  // 파드마다 따로 세므로 5분 증가분을 더한다
  assert.match(String(dead[0].expr), /\bsum\(increase\(notify_cs_case_job_dead_total\[5m\]\)\)/, `${dead[0].alert}: sum(increase(…[5m]))`);
});

// ── F-06-3-notice: 파트너 알림(지급 연기 메일) 경보(정본 notify §11 '파트너 알림 메일이 간다', 계획 docs/review/plans/F-06-3-notice.md §2.4·§4.3) ──

test('F-06-3 NOTICE N-T38 ⑤ ① 가장 오래된 파트너 알림이 3,600초를 넘은 채 5분이면 SEV3이고 풀린다', () => {
  runGroups('N-T38 ⑤ ①');
});

test('F-06-3 NOTICE N-T38 ⑤ ② 끝내 보내지 못한 알림이 1건 이상인 채 1분이면 SEV3이고 풀린다', () => {
  runGroups('N-T38 ⑤ ②');
});

test('F-06-3 NOTICE N-T38 ⑤ 파트너 알림 경보 둘은 SEV3이고 이름표로 묶지 않으며 런북 RB-19가 그 경보를 다룬다', () => {
  const rules = ruleGroups().flatMap((g) => (Array.isArray(g.rules) ? g.rules : []));
  const partner = rules.filter((r) => /notify_partner_/.test(String(r.expr ?? '')));
  assert.deepEqual(partner.map((r) => r.alert).sort(), ['notify_partner_stuck', 'notify_partner_undelivered']);
  const emitted = codeMetrics();
  assert.deepEqual(['notify_partner_oldest_open_seconds', 'notify_partner_undelivered'].filter((n) => !emitted.has(n)), [], `${CORE_SRC}가 내지 않는 지표`);
  const runbook = read(REPO, 'docs/runbooks/RB-19.md');
  for (const r of partner) {
    assert.deepEqual(Object.keys(r.labels ?? {}).sort(), ['kind', 'severity'], `${r.alert}: 라벨`);
    assert.equal(r.labels.severity, 'sev3');
    assert.doesNotMatch(String(r.expr), /\b(by|without|sum)\s*\(/, `${r.alert}: 파드마다 같은 값이라 라벨 없는 max로 읽는다`);
    assert.match(String(r.annotations?.runbook_url ?? ''), /\/docs\/runbooks\/RB-19\.md/, `${r.alert}: runbook_url`);
    assert.ok(runbook.includes(r.alert), `RB-19에 ${r.alert}이(가) 없다`);
  }
});

test('V-T24 팬 알림이나 파트너 웹훅이 DEAD가 되면 한 건이어도 바로 SEV3이고 늘지 않으면 풀린다', () => {
  runGroups('V-T24');
});

test('N-T9 ⑤ 대량 발송이 60초 넘게 밀린 채 1분이거나 때를 넘긴 사람이 있으면 SEV3이다', () => {
  runGroups('N-T9 ⑤ 대량');
});
