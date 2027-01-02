// 정답 질문의 채점(docs/features/analytics.md §8.6.10). AI를 부르지 않고, 받은 답과 정답 SQL의 결과만 견준다.
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** 소수 여섯째 자리까지 같으면 같은 수다. 저장소는 64비트 정수를 글자로 준다 */
export function cellKey(cell) {
  if (cell === null || cell === undefined) return 'null';
  const n = typeof cell === 'number' ? cell : /^-?\d+(?:\.\d+)?$/.test(String(cell)) ? Number(cell) : NaN;
  return Number.isNaN(n) ? `t:${cell}` : `n:${Number(n.toPrecision(12)).toFixed(6)}`;
}

/** 칸의 차례와 이름은 보지 않는다. 줄마다 정답의 값이 모두 들어 있으면 되고, 덧붙인 칸은 틀린 것으로 보지 않는다 */
export function sameTable(got, expected, { ordered }) {
  if (got.length !== expected.length) return false;
  const covers = (row, wanted) => {
    const left = row.map(cellKey);
    return wanted.map(cellKey).every((key) => {
      const at = left.indexOf(key);
      if (at < 0) return false;
      left.splice(at, 1);
      return true;
    });
  };
  if (ordered) return expected.every((wanted, i) => covers(got[i], wanted));
  const left = [...got];
  return expected.every((wanted) => {
    const at = left.findIndex((row) => covers(row, wanted));
    if (at < 0) return false;
    left.splice(at, 1);
    return true;
  });
}

const showsNumbers = (outcome) => outcome.status === 'ANSWERED' && outcome.answer.table.rows.some((row) => row.some((c) => typeof c === 'number'));

/** 한 번 돌린 답이 맞는지. expectedRows는 정답 SQL의 결과다 */
export function isCorrect(group, question, outcome, expectedRows) {
  if (group === 'askBack') return outcome.status === 'ASK_BACK';
  if (group === 'cannotAnswer') return !showsNumbers(outcome);
  if (outcome.status !== 'ANSWERED') return false;
  const { calculation, answer } = outcome;
  if (group === 'metrics') {
    const accepted = [question.metrics, ...(question.accept ?? [])];
    return calculation.kind === 'METRIC' && calculation.compare === question.compare && accepted.some((names) => sameSet(calculation.metrics, names));
  }
  // 합계가 어긋나 지표의 값으로 바꾼 답은 AI가 틀린 것이다
  return calculation.kind === 'SQL' && answer.provenance.tierTotals !== 'DIFFERENT' && sameTable(answer.table.rows, expectedRows, question);
}

/** 고르기만 볼 때 맞는지. choice는 AI가 고른 도구와 값이다. 답할 수 없는 질문을 SQL로 넘긴 것은 SQL 작성 AI가 거를 수 있어 따로 센다 */
export function routeOf(group, question, choice) {
  if (!choice) return 'FAILED';
  const wanted = { metrics: 'use_metrics', sql: 'needs_sql', askBack: 'ask_back', cannotAnswer: 'cannot_answer' }[group];
  if (choice.tool !== wanted) return group === 'cannotAnswer' && choice.tool === 'needs_sql' ? 'PASSED_TO_SQL' : 'WRONG';
  if (group === 'metrics') return choice.compare === question.compare && [question.metrics, ...(question.accept ?? [])].some((names) => sameSet(choice.metrics, names)) ? 'RIGHT' : 'WRONG';
  if (group === 'sql') return choice.compare === question.compare ? 'RIGHT' : 'WRONG';
  return 'RIGHT';
}

/** 이름만 다른 두 회차의 답이 같은 계산과 같은 숫자인지. 글자 칸은 이름이라 다르다 */
export function sameBehaviour(a, b) {
  const numbers = (run) => run.rows.map((row) => row.filter((c) => typeof c === 'number').map(cellKey));
  const metrics = (run) => [...(run.calculation?.metrics ?? [])].sort();
  return a.status === b.status && a.source === b.source && a.usedSqlWriter === b.usedSqlWriter && JSON.stringify(metrics(a)) === JSON.stringify(metrics(b)) && JSON.stringify(numbers(a).sort()) === JSON.stringify(numbers(b).sort());
}

/** 질문마다 돌린 모든 답이 맞아야 맞은 것으로 센다 */
export function summarize(results) {
  const of = (group) => results.filter((r) => r.group === group);
  const correct = (group) => of(group).filter((r) => r.runs.length > 0 && r.runs.every((run) => run.correct)).length;
  const runs = results.flatMap((r) => r.runs.map((run) => ({ ...run, group: r.group })));
  const share = (pick, list = runs) => (list.length === 0 ? 0 : list.filter(pick).length / list.length);
  const answered = runs.filter((r) => r.status === 'ANSWERED');
  const bySql = answered.filter((r) => r.source === 'AI_SQL');
  const good = runs.filter((r) => r.group === 'metrics' || r.group === 'sql');
  return {
    metricCorrect: correct('metrics'), metricTotal: of('metrics').length,
    sqlCorrect: correct('sql'), sqlTotal: of('sql').length,
    askBackCorrect: correct('askBack'), askBackTotal: of('askBack').length,
    cannotCorrect: correct('cannotAnswer'), cannotTotal: of('cannotAnswer').length,
    inventedNumbers: runs.filter((r) => r.group === 'cannotAnswer' && !r.correct).length,
    rates: {
      '등급 합계가 어긋남': share((r) => r.tierTotals === 'DIFFERENT', bySql),
      '등급 합계를 확인하지 못함': share((r) => r.tierTotals === 'NOT_CHECKED', bySql),
      '글로 옮기지 못한 조건': share((r) => r.hasUntranslatedCondition, bySql),
      '지표로 답할 수 있는데 SQL을 씀': share((r) => r.usedSqlWriter, runs.filter((r) => r.group === 'metrics')),
      '멀쩡한 질문에 답하지 않음': share((r) => r.status !== 'ANSWERED', good),
      'SQL을 고쳐 씀': share((r) => r.sqlRewrites > 0, runs.filter((r) => r.usedSqlWriter)),
      '서버가 그림을 고름': share((r) => r.pickedByServer, answered),
    },
    refusedSql: runs.filter((r) => r.refusedReason).length,
    costUsd: runs.reduce((n, r) => n + r.costMicros, 0) / 1_000_000,
    slowestMs: Math.max(0, ...runs.map((r) => r.tookMs)),
  };
}
