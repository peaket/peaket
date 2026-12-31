#!/usr/bin/env node
// 분석 도우미가 AI에 주는 설명을 원본에서 만든다(docs/features/analytics.md §8.6.6, F-04-32, A-T33 ⑧).
// 원본은 지표 사전(metrics.yml), 전용 뷰의 설명(assistant/_schema.yml), 예시(data/assistant/examples.yml)다. 손으로 옮겨 적지 않는다.
// 쓰는 법: node tools/ci/assistant-guide.mjs [--write]   --write가 없으면 만든 파일이 원본과 같은지만 본다
// 끝 코드: 0 통과, 1 어긋남('막음: …' 줄)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const SOURCES = {
  metrics: 'data/models/metrics/metrics.yml',
  views: 'data/models/metrics/assistant/_schema.yml',
  examples: 'data/assistant/examples.yml',
  golden: 'data/assistant/golden-questions.yml',
};
export const TARGET = 'services/ops-svc/src/modules/analysis-assistant/gen/guide.ts';

const UNITS = ['NONE', 'SEAT', 'PERSON', 'COUNT', 'TICKET', 'WON', 'RATIO', 'MINUTE', 'MILLISECOND', 'MULTIPLE'];
const NAME_LISTS = ['event', 'production', 'tier', 'section'];
/** 정답 질문의 수(analytics §8.6.10) */
const GOLDEN_COUNTS = { metrics: 50, sql: 30, askBack: 10, cannotAnswer: 30 };

/** 띄어쓰기와 문장 부호만 다른 말은 같은 말로 본다 */
const plain = (text) => String(text).toLowerCase().replace(/[\s?!.,'"~·]/g, '');
const plainSql = (sql) => String(sql).toLowerCase().replace(/\s+/g, ' ').trim();

function metricsOf(doc, bad) {
  const owner = new Map();
  return doc.models[0].config.meta.metrics.map((m) => {
    for (const field of ['label', 'period', 'explain']) if (!m[field]) bad.push(`지표 ${m.name}: ${field}이(가) 없다`);
    if (!UNITS.includes(m.unit)) bad.push(`지표 ${m.name}: 모르는 단위 ${m.unit}`);
    for (const word of [m.label, ...(m.aliases ?? [])]) {
      const key = plain(word);
      const other = owner.get(key);
      if (other && other !== m.name) bad.push(`'${word}'이(가) 지표 ${other}와 ${m.name}에 함께 있다. 어느 쪽에도 적지 말고 되묻기 예시로 둔다`);
      owner.set(key, m.name);
    }
    return { name: m.name, label: m.label, unit: m.unit, period: m.period, aliases: m.aliases ?? [], explain: m.explain, hasSource: m.source !== 'none' };
  });
}

const valuesOf = (column) => column.data_tests?.find((t) => t.accepted_values)?.accepted_values.arguments.values;

function viewsOf(doc, bad) {
  return doc.models.map((view) => ({
    name: view.name,
    description: view.description,
    columns: view.columns
      .filter((c) => !c.config?.meta?.internal)
      .map((c) => {
        const { label, unit, names } = c.config?.meta ?? {};
        const values = valuesOf(c);
        if (!label || !c.description) bad.push(`${view.name}.${c.name}: 이름표나 설명이 없다`);
        if (!UNITS.includes(unit)) bad.push(`${view.name}.${c.name}: 모르는 단위 ${unit}`);
        if (names && !NAME_LISTS.includes(names)) bad.push(`${view.name}.${c.name}: 모르는 이름 목록 ${names}`);
        return { name: c.name, label, unit, description: c.description, ...(names ? { names } : {}), ...(values ? { values } : {}) };
      }),
  }));
}

/** 지표 이름이 사전에 있는지, 예시와 정답 질문이 겹치지 않는지 본다 */
function checkQuestions(examples, golden, metricNames, bad) {
  const unknown = (where, names) => names.filter((n) => !metricNames.has(n)).forEach((n) => bad.push(`${where}: 없는 지표 ${n}`));
  for (const e of examples.choices) unknown(`예시 '${e.ask}'`, [...(e.metrics ?? []), ...(e.instead ?? [])]);
  for (const g of golden.metrics) unknown(`정답 질문 ${g.id}`, [...g.metrics, ...(g.accept ?? []).flat()]);
  for (const g of golden.askBack) unknown(`정답 질문 ${g.id}`, g.between);

  const shownAsks = new Set([...examples.choices, ...examples.sql].map((e) => plain(e.ask)));
  const shownSql = new Set(examples.sql.filter((e) => e.sql).map((e) => plainSql(e.sql)));
  const seen = new Set();
  for (const [group, count] of Object.entries(GOLDEN_COUNTS)) {
    if (golden[group].length !== count) bad.push(`정답 질문 ${group}은 ${count}개여야 한다(지금 ${golden[group].length}개)`);
    for (const g of golden[group]) {
      if (shownAsks.has(plain(g.ask))) bad.push(`정답 질문 ${g.id}이(가) 예시와 같은 질문이다`);
      if (g.sql && shownSql.has(plainSql(g.sql))) bad.push(`정답 질문 ${g.id}이(가) 예시와 같은 SQL이다`);
      if (seen.has(plain(g.ask))) bad.push(`정답 질문 ${g.id}이(가) 다른 정답 질문과 같다`);
      seen.add(plain(g.ask));
    }
  }
}

/** 원본 넷(글)에서 설명과 어긋난 곳을 낸다 */
export function guideFrom(texts) {
  const bad = [];
  const examples = parse(texts.examples);
  const metrics = metricsOf(parse(texts.metrics), bad);
  const views = viewsOf(parse(texts.views), bad);
  checkQuestions(examples, parse(texts.golden), new Set(metrics.map((m) => m.name)), bad);
  return { guide: { metrics, views, choiceExamples: examples.choices, sqlExamples: examples.sql }, bad };
}

export const guideSource = (guide) =>
  `// 만든 파일이다. 고치지 않는다: node tools/ci/assistant-guide.mjs --write\n// 원본: ${SOURCES.metrics}, ${SOURCES.views}, ${SOURCES.examples}\nimport type { AssistantGuide } from '../domain/guide.js';\n\nexport const GUIDE: AssistantGuide = ${JSON.stringify(guide, null, 2)};\n`;

function main(args) {
  const read = (path) => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n');
  const { guide, bad } = guideFrom(Object.fromEntries(Object.entries(SOURCES).map(([key, path]) => [key, read(path)])));
  const source = guideSource(guide);
  if (args.includes('--write') && bad.length === 0) writeFileSync(join(ROOT, TARGET), source);
  else if (bad.length === 0 && read(TARGET) !== source) bad.push(`${TARGET}이 원본과 다르다. node tools/ci/assistant-guide.mjs --write를 돌린다`);
  for (const line of bad) console.error(`막음: ${line}`);
  return bad.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
