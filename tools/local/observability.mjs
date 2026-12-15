// 로컬 관측 최소의 Prometheus 규칙(/api/v1/rules) 대조 도우미(INF-040, F-01-5).
// 정본: deploy/local/observability.yaml의 prometheus-config ConfigMap rules.yaml, docs/review/measurements/F-09-8-kind-recheck.md.
// kind e2e(tools/local/e2e/observability.e2e.mjs)가 실제 /api/v1/rules 응답을 이 기대값과 견준다.
import { parseAllDocuments } from 'yaml';

const labelKey = (labels = {}) =>
  Object.entries(labels)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join(',');

const normalizeLabels = (labels) =>
  Object.fromEntries(Object.entries(labels ?? {}).map(([k, v]) => [k, String(v)]));

/** Prometheus 기간 글(5s·1m·1h)을 초로. 읽지 못하면 null */
function intervalSeconds(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d+)(ms|s|m|h)$/.exec(value.trim());
  if (!m) return null;
  const unit = { ms: 0.001, s: 1, m: 60, h: 3600 }[m[2]];
  return Number(m[1]) * unit;
}

/** /api/v1/rules 규칙 하나의 열쇠. 같은 이름·라벨이면 같은 규칙이다 */
function ruleKey(rule) {
  const type = rule.type === 'recording' || rule.type === 'alerting' ? rule.type : String(rule.type ?? '');
  const name = String(rule.name ?? rule.record ?? rule.alert ?? '');
  return `${type}:${name}#${labelKey(normalizeLabels(rule.labels))}`;
}

/**
 * deploy/local/observability.yaml의 prometheus-config ConfigMap rules.yaml에서
 * 기대 묶음·평가 간격·기록 규칙/경보 목록과 수를 읽는다.
 */
export function expectedLocalRules(observabilityYaml) {
  const docs = parseAllDocuments(observabilityYaml)
    .map((d) => d.toJS())
    .filter(Boolean);
  const cm = docs.find((d) => d?.kind === 'ConfigMap' && d?.metadata?.name === 'prometheus-config');
  if (!cm) throw new Error('deploy/local/observability.yaml에 prometheus-config ConfigMap이 없다');
  const rulesText = cm.data?.['rules.yaml'];
  if (typeof rulesText !== 'string' || rulesText.trim() === '') throw new Error('prometheus-config ConfigMap에 rules.yaml 키가 없다');
  const ruleDocs = parseAllDocuments(rulesText)
    .map((d) => d.toJS())
    .filter(Boolean);
  if (ruleDocs.length !== 1 || !Array.isArray(ruleDocs[0]?.groups)) throw new Error('rules.yaml이 groups 목록을 가진 문서 하나가 아니다');

  const counts = { recording: 0, alerting: 0 };
  const groups = ruleDocs[0].groups.map((g) => {
    const rules = (g.rules ?? []).flatMap((rule) => {
      const type = rule.record ? 'recording' : rule.alert ? 'alerting' : null;
      if (!type) return [];
      const name = String(type === 'recording' ? rule.record : rule.alert);
      const labels = normalizeLabels(rule.labels);
      counts[type] += 1;
      return [{ type, name, labels, key: `${type}:${name}#${labelKey(labels)}` }];
    });
    return { name: String(g.name), intervalSeconds: intervalSeconds(g.interval), rules };
  });
  return { groups, counts };
}

/**
 * Prometheus /api/v1/rules 응답이 기대 묶음·규칙과 같은지 본다.
 * 문제 목록을 돌려주며, 빈 목록이면 모두 실려 있고 마지막 평가가 정상이다.
 * options.nowMs·maxAgeMs를 주면 마지막 평가 시각이 낡았는지도 본다.
 */
export function checkPromRules(response, expected, options = {}) {
  const { nowMs, maxAgeMs } = options;
  const problems = [];
  if (response?.status !== 'success') {
    problems.push(`/api/v1/rules 응답 status가 success가 아니다(${String(response?.status)})`);
    return problems;
  }
  const actualGroups = response?.data?.groups;
  if (!Array.isArray(actualGroups)) {
    problems.push('/api/v1/rules 응답 data.groups가 배열이 아니다');
    return problems;
  }
  const byName = new Map();
  for (const g of actualGroups) {
    if (byName.has(g.name)) problems.push(`규칙 묶음 ${g.name}이(가) 겹친다`);
    else byName.set(g.name, g);
  }
  const expectedNames = new Set(expected.groups.map((g) => g.name));
  for (const g of actualGroups) if (!expectedNames.has(g.name)) problems.push(`기대 밖 규칙 묶음이 있다: ${g.name}`);

  for (const eg of expected.groups) {
    const g = byName.get(eg.name);
    if (!g) {
      problems.push(`규칙 묶음이 없다: ${eg.name}`);
      continue;
    }
    if (eg.intervalSeconds !== null && eg.intervalSeconds !== undefined) {
      const actualInterval = Number(g.interval);
      if (!Number.isFinite(actualInterval) || Math.abs(actualInterval - eg.intervalSeconds) > 1e-9) {
        problems.push(`규칙 묶음 ${eg.name}의 평가 간격이 ${eg.intervalSeconds}초와 다르다(${g.interval})`);
      }
    }
    const actualRules = Array.isArray(g.rules) ? g.rules : [];
    if (actualRules.length !== eg.rules.length) problems.push(`규칙 묶음 ${eg.name}의 규칙 수가 기대 ${eg.rules.length}개와 다르다(${actualRules.length}개)`);
    const actualByKey = new Map();
    for (const r of actualRules) {
      const key = ruleKey(r);
      if (!actualByKey.has(key)) actualByKey.set(key, []);
      actualByKey.get(key).push(r);
    }
    const expectedKeys = new Set(eg.rules.map((r) => r.key));
    for (const er of eg.rules) {
      const found = actualByKey.get(er.key);
      if (!found || found.length === 0) {
        problems.push(`규칙 묶음 ${eg.name}에 기대 규칙이 없다: ${er.key}`);
        continue;
      }
      const r = found.shift();
      if (r.health !== 'ok') problems.push(`규칙 ${er.key}의 health가 ok가 아니다(${String(r.health)})`);
      if (r.lastError !== undefined && r.lastError !== null && String(r.lastError) !== '') problems.push(`규칙 ${er.key}에 lastError가 있다(${String(r.lastError)})`);
      const last = Date.parse(r.lastEvaluation ?? '');
      if (!Number.isFinite(last) || last <= 0) {
        problems.push(`규칙 ${er.key}의 lastEvaluation이 없다(${String(r.lastEvaluation)})`);
      } else if (Number.isFinite(nowMs) && Number.isFinite(maxAgeMs)) {
        if (nowMs - last > maxAgeMs) problems.push(`규칙 ${er.key}의 평가 시각이 낡았다(${r.lastEvaluation})`);
        else if (last - nowMs > 60_000) problems.push(`규칙 ${er.key}의 평가 시각이 지금보다 미래다(${r.lastEvaluation})`);
      }
    }
    for (const [key, list] of actualByKey) {
      if (list.length > 0 && !expectedKeys.has(key)) problems.push(`규칙 묶음 ${eg.name}에 기대 밖 규칙이 있다: ${key}`);
    }
  }
  return problems;
}
