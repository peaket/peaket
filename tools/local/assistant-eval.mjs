#!/usr/bin/env node
// 정답 질문 120개로 분석 도우미의 정확도를 잰다(docs/features/analytics.md §8.6.10, ADR-0669 결정 6, ADR-0714).
//   node tools/local/assistant-eval.mjs answers              정답 SQL이 지금 뷰에서 모두 도는지만 본다. AI를 부르지 않는다
//   node tools/local/assistant-eval.mjs rehearse             흉내 AI와 정답을 아는 AI로 채점기를 본다. 밖으로 보내지 않고 돈이 들지 않는다
//   node tools/local/assistant-eval.mjs run --yes [--runs 3] [--only sql|planted] [--sql-model claude-opus-5-5]
//                                                            실제 AI로 잰다. 예상 비용을 보이고, --yes가 없으면 멈춘다
//   node tools/local/assistant-eval.mjs route --yes --router claude|deepseek [--effort medium] [--runs 3] [--first 2] [--resume <앞 결과 파일>]
//                                                            고르기만 잰다. 고른 뒤에는 멈춰 저장소도 더 읽지 않는다.
//                                                            --resume은 앞에서 AI에 묻지 못한 것만 묻는다
// 먼저 시험 회차 여덟을 실어 둔다: node tools/local/warehouse-fixtures.mjs load
// 분석 저장소는 PEAKET_FIXTURE_CLICKHOUSE=<컨테이너>:<포트>(기본 peaket-dev-clickhouse:58123), 접속 키는 PEAKET_ASSISTANT_API_KEY·PEAKET_ASSISTANT_SQL_API_KEY다.
// 이 돈은 운영의 한 달 상한과 따로 센다. 정답 질문을 돌릴 때는 다른 작업 공간의 키를 쓴다(docs/security/secrets-and-keys.md).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { isCorrect, routeOf, sameBehaviour, summarize } from './assistant-eval/score.mjs';
import { uuidOf } from './warehouse-fixtures.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GROUPS = ['metrics', 'sql', 'askBack', 'cannotAnswer'];
/** 질문 하나를 한 번 돌리는 값의 어림(달러). 2027-01-02에 잰 값은 지표 0.0008, 답할 수 없음 0.0002, SQL 0.01이고 조금 넉넉하게 둔다 */
const COST = { metrics: 0.002, askBack: 0.002, cannotAnswer: 0.001, sql: 0.015 };

const dist = (path) => import(pathToFileURL(join(ROOT, 'services/ops-svc/dist/modules/analysis-assistant', path)).href);

function optionsOf(args) {
  const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  return { isApproved: args.includes('--yes'), runs: Number(after('--runs') ?? 3), only: after('--only'), sqlModel: after('--sql-model'), router: after('--router'), effort: after('--effort') ?? 'medium', first: Number(after('--first') ?? Infinity), resume: after('--resume') };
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

/**
 * 고르기를 Claude에 맡길 때의 AI. Claude는 답의 모양을 하나만 받으므로 네 도구를 choice 하나에 담고, 받은 값을 도구와 값으로 도로 나눈다.
 * 운영 코드에는 없다. 맡길 만한지 재 보려고만 둔다
 */
function claudeRouter(claude) {
  const tail = '\n\n도구를 부르는 대신 choice에 고른 도구의 이름(tool)과 그 값을 함께 적는다.';
  return {
    model: claude.model,
    async ask(request) {
      const anyOf = request.formats.map(({ name, description, schema }) => ({ ...schema, description, properties: { tool: { type: 'string', enum: [name] }, ...schema.properties }, required: ['tool', ...(schema.required ?? [])] }));
      const schema = { type: 'object', properties: { choice: { anyOf } }, required: ['choice'], additionalProperties: false };
      const reply = await claude.ask({ ...request, rules: request.rules + tail, formats: [{ name: 'choose', description: '', schema }] });
      if (!reply.ok) return reply;
      const { tool, ...value } = reply.value?.choice ?? {};
      return { ...reply, format: String(tool), value };
    },
  };
}

async function route({ reader, events }, golden, o) {
  const [{ assistantFromEnv }, { PROMPT_VERSION }, { choiceFrom }, { QuestionSolver }, { costMicros }] = await Promise.all([dist('wiring.js'), dist('application/prompts.js'), dist('application/ai-formats.js'), dist('application/answer-question.js'), dist('domain/spend.js')]);
  const ais = assistantFromEnv({ ...process.env, PEAKET_ENV: 'eval', PEAKET_ANALYSIS_ASSISTANT: 'on', PEAKET_ANALYTICS_CLICKHOUSE_URL: 'http://127.0.0.1:1', PEAKET_ASSISTANT_SQL_EFFORT: o.effort }, { storeErrorText: () => undefined }) ?? {};
  const ai = o.router === 'claude' ? ais.sqlWriter && claudeRouter(ais.sqlWriter) : o.router === 'deepseek' ? ais.router : undefined;
  if (!ai || !Number.isInteger(o.runs) || o.runs < 1 || o.runs > 5) throw new Error('--router는 claude나 deepseek이고 그 접속 키가 있어야 한다. --runs는 1에서 5다');
  const before = o.resume ? JSON.parse(readFileSync(o.resume, 'utf8')) : undefined;
  if (before && (before.promptVersion !== PROMPT_VERSION || before.model !== ai.model || before.effort !== o.effort)) throw new Error('앞 결과와 지시문, 모델, effort가 달라 이어서 잴 수 없다');
  const done = (before?.done ?? []).filter((d) => d.calls.length > 0);
  const isDone = new Set(done.map((d) => `${d.id}/${d.run}`));
  const jobs = GROUPS.filter((g) => !o.only || g === o.only).flatMap((group) => golden[group].slice(0, o.first).flatMap((question) => Array.from({ length: o.runs }, (_, run) => ({ group, question, run })))).filter((j) => !isDone.has(`${j.question.id}/${j.run}`));
  console.log(`질문을 모두 ${jobs.length}번 ${ai.model}에 고르기만 시킨다. 예상 비용 ${(jobs.length * (o.router === 'claude' ? 0.007 : 0.0003)).toFixed(2)}달러 [추정]`);
  if (!o.isApproved) {
    console.log('돈이 든다. 돌리려면 --yes를 붙인다');
    return 2;
  }
  // 회차의 사실은 한 번만 읽는다. 질문마다 읽으면 로컬 저장소의 메모리가 모자란다
  const facts = new Map();
  const remembered = { facts: (ids, signal) => facts.get(ids.join()) ?? facts.set(ids.join(), events.facts(ids, signal)).get(ids.join()) };
  const CHOSEN = Symbol('chosen');
  const one = async ({ group, question, run }) => {
    let choice;
    const calls = [];
    const router = {
      model: ai.model,
      async ask(request) {
        const startedAt = Date.now();
        const reply = await ai.ask(request);
        const { tokens } = reply;
        calls.push({ tookMs: Date.now() - startedAt, costMicros: costMicros(ai.model, tokens), inputTokens: tokens.input + tokens.cachedInput + tokens.cacheWrite, outputTokens: tokens.output, failure: reply.ok ? null : reply.failure });
        choice = reply.ok ? choiceFrom(reply.format, reply.value) : undefined;
        if (choice) throw CHOSEN;
        return reply;
      },
    };
    const solver = new QuestionSolver({ router, reader, events: remembered, questions: noStore, signals: quiet, now: Date.now });
    await solver.solve({ questionId: question.id, conversationId: 'eval', askedAtMs: Date.now(), eventId: uuidOf(question.event), text: question.ask, isPilot: true }, { sqlWriting: false }, new AbortController().signal).catch((error) => {
      if (error !== CHOSEN) throw error;
    });
    done.push({ group, id: question.id, ask: question.ask, run, route: routeOf(group, question, choice), choice: choice ?? null, calls });
  };
  // 첫 질문은 혼자 보내 앞부분을 캐시에 올린다. 저장소가 한 번에 셋까지만 받아 그다음은 둘씩 보낸다
  const [first, ...rest] = jobs;
  if (first) await one(first);
  await Promise.all([0, 1].map(async () => {
    for (let job = rest.shift(); job; job = rest.shift()) await one(job);
  }));
  for (const group of GROUPS) {
    const mine = done.filter((d) => d.group === group);
    const ids = [...new Set(mine.map((d) => d.id))];
    const wrong = ids.filter((id) => mine.some((d) => d.id === id && d.route !== 'RIGHT'));
    console.log(`${group}: 세 번 다 맞은 질문 ${ids.length - wrong.length}/${ids.length}`.replace('세 번 다', `${o.runs}번 다`));
    for (const id of wrong) console.log(`  ${id} ${mine.find((d) => d.id === id).ask} → ${mine.filter((d) => d.id === id).map((d) => `${d.route}:${d.choice?.tool ?? '-'} ${(d.choice?.metrics ?? []).join('+')}${d.choice?.compare && d.choice.compare !== 'none' ? `/${d.choice.compare}` : ''}`).join(' | ')}`);
  }
  const calls = done.flatMap((d) => d.calls);
  const times = calls.map((c) => c.tookMs).filter(Number.isFinite).sort((a, b) => a - b);
  const cost = calls.reduce((n, c) => n + c.costMicros, 0) / 1_000_000;
  const average = (key) => Math.round(calls.reduce((n, c) => n + c[key], 0) / calls.length);
  console.log(`부른 횟수 ${calls.length}, 가운데 시간 ${times[times.length >> 1]}ms, 가장 늦음 ${times.at(-1)}ms, 입력 ${average('inputTokens')}토큰, 출력 ${average('outputTokens')}토큰, 쓴 돈 ${cost.toFixed(4)}달러`);
  const folder = join(ROOT, '.cache', 'assistant-eval-route');
  mkdirSync(folder, { recursive: true });
  const ranAt = new Date().toISOString();
  const file = join(folder, `${ranAt.replace(/[:.]/g, '-')}-${o.router}.json`);
  writeFileSync(file, JSON.stringify({ ranAt, promptVersion: PROMPT_VERSION, model: ai.model, effort: o.effort, cost, done }, null, 1));
  console.log(`질문마다의 결과: ${file}`);
  return 0;
}

async function main([command, ...args]) {
  if (!['answers', 'rehearse', 'run', 'route'].includes(command)) {
    console.error('쓰는 법: node tools/local/assistant-eval.mjs answers | rehearse | run --yes [--runs 3] [--only sql] [--sql-model <이름>] | route --yes --router claude|deepseek');
    return 2;
  }
  const golden = parse(readFileSync(join(ROOT, 'data/assistant/golden-questions.yml'), 'utf8'));
  const db = await warehouse();
  if (command === 'route') return route(db, golden, optionsOf(args));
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
