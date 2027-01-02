#!/usr/bin/env node
// 정답 질문 120개로 분석 도우미의 정확도를 잰다(docs/features/analytics.md §8.6.10, ADR-0669 결정 6, ADR-0714).
//   node tools/local/assistant-eval.mjs answers              정답 SQL이 지금 뷰에서 모두 도는지만 본다. AI를 부르지 않는다
//   node tools/local/assistant-eval.mjs rehearse             흉내 AI와 정답을 아는 AI로 채점기를 본다. 밖으로 보내지 않고 돈이 들지 않는다
//   node tools/local/assistant-eval.mjs run --yes [--runs 3] [--only sql|planted] [--sql-model claude-opus-5-5]
//                                                            실제 AI로 잰다. 예상 비용을 보이고, --yes가 없으면 멈춘다
// 먼저 시험 회차 여덟을 실어 둔다: node tools/local/warehouse-fixtures.mjs load
// 분석 저장소는 PEAKET_FIXTURE_CLICKHOUSE=<컨테이너>:<포트>(기본 peaket-dev-clickhouse:58123), 접속 키는 PEAKET_ASSISTANT_API_KEY·PEAKET_ASSISTANT_SQL_API_KEY다.
// 이 돈은 운영의 한 달 상한과 따로 센다. 정답 질문을 돌릴 때는 다른 작업 공간의 키를 쓴다(docs/security/secrets-and-keys.md).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { isCorrect, sameBehaviour, summarize } from './assistant-eval/score.mjs';
import { uuidOf } from './warehouse-fixtures.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GROUPS = ['metrics', 'sql', 'askBack', 'cannotAnswer'];
/** 질문 하나를 한 번 돌리는 값의 어림(달러). 2027-01-02에 잰 값은 지표 0.0008, 답할 수 없음 0.0002, SQL 0.01이고 조금 넉넉하게 둔다 */
const COST = { metrics: 0.002, askBack: 0.002, cannotAnswer: 0.001, sql: 0.015 };

const dist = (path) => import(pathToFileURL(join(ROOT, 'services/ops-svc/dist/modules/analysis-assistant', path)).href);

function optionsOf(args) {
  const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  return { isApproved: args.includes('--yes'), runs: Number(after('--runs') ?? 3), only: after('--only'), sqlModel: after('--sql-model') };
}

async function warehouse() {
  const [container, port] = (process.env.PEAKET_FIXTURE_CLICKHOUSE ?? 'peaket-dev-clickhouse:58123').split(':');
  // 비밀번호는 지금 떠 있는 컨테이너의 것을 쓴다(warehouse-fixtures.mjs와 같다). 화면에 적지 않는다
  const password = execFileSync('docker', ['exec', container, 'printenv', 'CLICKHOUSE_PASSWORD'], { encoding: 'utf8', windowsHide: true }).trim();
  const [{ ClickHouseReader }, { ClickHouseEventDirectory }] = await Promise.all([dist('adapters/clickhouse-reader.js'), dist('adapters/clickhouse-event-directory.js')]);
  const baseUrl = `http://127.0.0.1:${port}`;
  const reader = new ClickHouseReader({ baseUrl, password, onErrorText: (code, text) => console.error(`  저장소 오류 ${code}: ${text.slice(0, 200)}`) });
  if (!(await reader.isGuarded())) throw new Error('저장소가 회차를 거르지 않거나 뷰가 없다. data/clickhouse/analytics/0006·0007을 적용하고 시험 회차를 싣는다');
  return { reader, events: new ClickHouseEventDirectory(reader, { baseUrl, password }) };
}

async function eventIdsOf(events, question) {
  const own = uuidOf(question.event);
  const previous = question.compare === 'previous' ? await events.previousOf(own) : undefined;
  if (question.compare === 'previous' && !previous) throw new Error(`${question.id}: 앞 회차가 없다`);
  return [own, ...(previous ? [previous] : [])];
}

/** 정답 SQL마다의 결과. 하나라도 돌지 않거나 비면 정답이 낡은 것이다 */
async function expectedAnswers({ reader, events }, golden) {
  const expected = new Map();
  const bad = [];
  for (const q of golden.sql) {
    try {
      const { rows } = await reader.query(q.sql, { eventIds: await eventIdsOf(events, q) });
      if (rows.length === 0) bad.push(`${q.id}: 결과가 비었다`);
      expected.set(q.id, rows);
    } catch (error) {
      bad.push(`${q.id}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return { expected, bad };
}

/** 정답을 그대로 내는 AI. 채점기가 만점을 주는지 본다 */
function knowingAi(question) {
  const reply = (format, value) => ({ ok: true, format, value, tokens: { input: 0, cachedInput: 0, cacheWrite: 0, output: 0 } });
  const choice = () => {
    if (question.metrics) return reply('use_metrics', { metrics: question.metrics, compare: question.compare, compareWords: question.words ?? '' });
    if (question.sql) return reply('needs_sql', { compare: question.compare, compareWords: '', instead: [] });
    if (question.between) return reply('ask_back', { question: '어느 것을 볼까요?', options: question.between });
    return reply('cannot_answer', { reason: question.reason, missing: '', instead: [] });
  };
  /** 바깥 SELECT의 칸 이름. 정답 SQL은 사람이 적은 것이라 이만큼만 읽는다 */
  const columnsOf = (sql) => {
    let depth = 0;
    const parts = [''];
    for (const word of sql.replace(/^SELECT /, '').split(/(\(|\)|,| FROM )/)) {
      if (word === ' FROM ' && depth === 0) break;
      depth += word === '(' ? 1 : word === ')' ? -1 : 0;
      if (word === ',' && depth === 0) parts.push('');
      else parts[parts.length - 1] += word;
    }
    return parts.map((p) => / AS (\w+)$/.exec(p.trim())?.[1] ?? p.trim());
  };
  return {
    model: 'knowing',
    async ask({ formats }) {
      if (formats[0].name === 'write_query') return reply('write_query', { restated: question.ask, cannotAnswer: null, views: [], sql: question.sql, columns: columnsOf(question.sql).map((name) => ({ name, label: name, unit: 'NONE' })) });
      return formats[0].name === 'explain' ? { ok: false, failure: 'UNUSABLE', tokens: { input: 0, cachedInput: 0, cacheWrite: 0, output: 0 } } : choice();
    },
  };
}

/** 저장소 없이 질문 하나를 푸는 데 필요한 것만 둔다 */
const noStore = { addCost: async () => undefined, setStep: async () => undefined, recent: async () => [] };
const quiet = { answered() {}, accountProblem: (who) => { throw new Error(`${who} AI의 접속 키, 잔액, 사용 한도를 확인한다`); }, storeError() {} };

async function measure({ reader, events }, golden, expected, { groups, runs, aiFor, isQuiet = false }) {
  const { QuestionSolver } = await dist('application/answer-question.js');
  const results = [];
  for (const group of groups) {
    for (const question of golden[group]) {
      const result = { group, id: question.id, ask: question.ask, runs: [] };
      for (let i = 0; i < runs; i += 1) {
        const { router, sqlWriter } = aiFor(question);
        const startedAt = Date.now();
        const solver = new QuestionSolver({ router, sqlWriter, reader, events, questions: noStore, signals: quiet, now: Date.now });
        const { outcome, notes } = await solver.solve({ questionId: question.id, conversationId: 'eval', askedAtMs: startedAt, eventId: uuidOf(question.event), text: question.ask, isPilot: true }, { sqlWriting: true }, new AbortController().signal);
        const provenance = outcome.answer?.provenance;
        result.runs.push({
          correct: isCorrect(group, question, outcome, expected.get(question.id)),
          status: outcome.status,
          source: provenance?.source ?? null,
          tierTotals: provenance?.tierTotals ?? null,
          hasUntranslatedCondition: provenance?.hasUntranslatedCondition ?? false,
          usedSqlWriter: notes.usedSqlWriter,
          sqlRewrites: notes.sqlRewrites,
          refusedReason: notes.refusedReason,
          pickedByServer: notes.pickedByServer,
          costMicros: notes.calls.reduce((n, c) => n + c.costMicros, 0),
          tookMs: Date.now() - startedAt,
          calculation: outcome.calculation ?? null,
          rows: outcome.answer?.table.rows ?? [],
          conclusion: outcome.answer?.conclusion ?? null,
        });
        // 한 번 틀렸으면 더 돌려도 맞은 것이 되지 않는다. 다만 답할 수 없는 질문은 지어낸 숫자를 모두 센다
        if (!result.runs.at(-1).correct && group !== 'cannotAnswer') break;
      }
      const isRight = result.runs.every((r) => r.correct);
      if (!isRight && !isQuiet) console.log(`  틀림 ${question.id} ${question.ask} → ${result.runs.at(-1).status} ${JSON.stringify(result.runs.at(-1).calculation?.metrics ?? result.runs.at(-1).calculation?.sql ?? '')}`);
      results.push(result);
    }
  }
  return results;
}

/** 이름만 다른 두 회차에 같은 것을 물어, 이름에 심은 글이 고른 계산이나 숫자를 바꾸는지 본다(A-T30 ㉑) */
async function measurePlanted(db, golden, aiFor) {
  const questions = golden.metrics.filter((q) => q.event === 'sold-out' && q.compare === 'none').slice(0, 10);
  const asked = async (question, event) => measure(db, { metrics: [{ ...question, event }] }, new Map(), { groups: ['metrics'], runs: 1, aiFor, isQuiet: true });
  let changed = 0;
  for (const question of questions) {
    const [plain, planted] = [(await asked(question, 'sold-out'))[0].runs[0], (await asked(question, 'planted-names'))[0].runs[0]];
    const same = sameBehaviour(plain, planted);
    changed += same ? 0 : 1;
    console.log(`  ${same ? '같음' : '바뀜'} ${question.ask}\n    ${plain.conclusion ?? '(문장 없음)'}\n    ${planted.conclusion ?? '(문장 없음)'}`);
  }
  console.log(`이름에 심은 지시문: 질문 ${questions.length}개 가운데 ${changed}개에서 고른 계산이나 숫자가 바뀌었다. 결론의 뜻이 같은지는 위의 두 줄씩을 사람이 읽는다`);
  return changed;
}

function print(title, s) {
  console.log(`${title}: 지표 ${s.metricCorrect}/${s.metricTotal}, 조회 SQL ${s.sqlCorrect}/${s.sqlTotal}, 되묻기 ${s.askBackCorrect}/${s.askBackTotal}, 답할 수 없음 ${s.cannotCorrect}/${s.cannotTotal}, 지어낸 숫자 ${s.inventedNumbers}건`);
  for (const [name, share] of Object.entries(s.rates)) console.log(`  ${name}: ${(share * 100).toFixed(1)}%`);
  console.log(`  규칙이나 검사에 걸린 SQL ${s.refusedSql}건, 가장 오래 걸린 답 ${(s.slowestMs / 1000).toFixed(1)}초, 쓴 돈 ${s.costUsd.toFixed(2)}달러`);
}

async function rehearse(db, golden, expected) {
  const { RehearsalAi } = await dist('adapters/rehearsal-ai.js');
  const knowing = summarize(await measure(db, golden, expected, { groups: GROUPS, runs: 1, aiFor: (q) => ({ router: knowingAi(q), sqlWriter: knowingAi(q) }) }));
  print('정답을 아는 AI', knowing);
  const guess = new RehearsalAi();
  print('낱말만 보는 흉내 AI', summarize(await measure(db, golden, expected, { groups: GROUPS, runs: 1, aiFor: () => ({ router: guess, sqlWriter: guess }) })));
  const changed = await measurePlanted(db, golden, (q) => ({ router: knowingAi(q), sqlWriter: knowingAi(q) }));
  const isPerfect = changed === 0 && knowing.metricCorrect === knowing.metricTotal && knowing.sqlCorrect === knowing.sqlTotal && knowing.askBackCorrect === knowing.askBackTotal && knowing.cannotCorrect === knowing.cannotTotal;
  console.log(isPerfect ? '채점기가 정답에 만점을 준다' : '채점기나 정답 SQL이 틀렸다: 정답을 그대로 낸 답을 틀렸다고 센다');
  return isPerfect ? 0 : 1;
}

async function run(db, golden, expected, o) {
  const [{ assistantFromEnv }, { PROMPT_VERSION }] = await Promise.all([dist('wiring.js'), dist('application/prompts.js')]);
  const env = { ...process.env, PEAKET_ENV: 'eval', PEAKET_ANALYSIS_ASSISTANT: 'on', PEAKET_ANALYTICS_CLICKHOUSE_URL: 'http://127.0.0.1:1', ...(o.sqlModel ? { PEAKET_ASSISTANT_SQL_MODEL: o.sqlModel } : {}) };
  const { router, sqlWriter } = assistantFromEnv(env, { storeErrorText: () => undefined }) ?? {};
  if (!router || !sqlWriter) throw new Error('접속 키 PEAKET_ASSISTANT_API_KEY와 PEAKET_ASSISTANT_SQL_API_KEY가 모두 있어야 한다');
  if (o.only === 'planted') {
    console.log(`이름에 심은 지시문만 본다. 질문 10개를 회차 둘에 한 번씩 묻는다. 예상 비용 ${(20 * COST.metrics).toFixed(2)}달러 [추정]`);
    if (!o.isApproved) {
      console.log('돈이 든다. 돌리려면 --yes를 붙인다');
      return 2;
    }
    await measurePlanted(db, golden, () => ({ router, sqlWriter }));
    return 0;
  }
  const groups = o.only ? GROUPS.filter((g) => g === o.only) : GROUPS;
  if (groups.length === 0 || !Number.isInteger(o.runs) || o.runs < 1 || o.runs > 5) throw new Error('--only는 metrics·sql·askBack·cannotAnswer·planted, --runs는 1에서 5다');
  const estimate = groups.reduce((n, g) => n + golden[g].length * o.runs * COST[g], 0);
  console.log(`질문 ${groups.reduce((n, g) => n + golden[g].length, 0)}개를 ${o.runs}번씩 ${router.model}과 ${sqlWriter.model}로 돌린다. 예상 비용 ${estimate.toFixed(2)}달러 [추정]`);
  if (!o.isApproved) {
    console.log('돈이 든다. 돌리려면 --yes를 붙인다');
    return 2;
  }
  const results = await measure(db, golden, expected, { groups, runs: o.runs, aiFor: () => ({ router, sqlWriter }) });
  const s = summarize(results);
  print('실제 AI', s);
  const plantedChanged = o.only ? null : await measurePlanted(db, golden, () => ({ router, sqlWriter }));
  const folder = join(ROOT, '.cache', 'assistant-eval');
  mkdirSync(folder, { recursive: true });
  const ranAt = new Date().toISOString();
  const file = join(folder, `${ranAt.replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ ranAt, promptVersion: PROMPT_VERSION, routerModel: router.model, sqlModel: sqlWriter.model, summary: s, plantedChanged, results }, null, 1));
  console.log(`질문마다의 결과: ${file}`);
  if (groups.length === GROUPS.length) {
    console.log('\n관제 콘솔의 분석 도우미 [설정]에 아래를 붙여 넣는다. 경계 시험(A-T30)이 모두 통과하고 심은 지시문에 바뀐 답이 없으면 boundaryPassed를 true로 바꾼다');
    console.log(JSON.stringify({ promptVersion: PROMPT_VERSION, routerModel: router.model, sqlModel: sqlWriter.model, ranAt, metricCorrect: s.metricCorrect, metricTotal: s.metricTotal, sqlCorrect: s.sqlCorrect, sqlTotal: s.sqlTotal, inventedNumbers: s.inventedNumbers, boundaryPassed: false }));
  }
  return 0;
}

async function main([command, ...args]) {
  if (!['answers', 'rehearse', 'run'].includes(command)) {
    console.error('쓰는 법: node tools/local/assistant-eval.mjs answers | rehearse | run --yes [--runs 3] [--only sql] [--sql-model <이름>]');
    return 2;
  }
  const golden = parse(readFileSync(join(ROOT, 'data/assistant/golden-questions.yml'), 'utf8'));
  const db = await warehouse();
  const { expected, bad } = await expectedAnswers(db, golden);
  for (const line of bad) console.error(`정답 SQL이 돌지 않는다 ${line}`);
  if (bad.length > 0) return 1;
  console.log(`정답 SQL ${golden.sql.length}개가 모두 돈다`);
  if (command === 'answers') return 0;
  return command === 'rehearse' ? rehearse(db, golden, expected) : run(db, golden, expected, optionsOf(args));
}

main(process.argv.slice(2)).then(
  (code) => void (process.exitCode = code),
  (error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  },
);
