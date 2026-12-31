// 흐름이 확인한 것을 모아 표로 내고 끝 코드를 정한다. 확인하지 못한 것은 통과로 세지 않는다.

const MARK = { pass: '통과', fail: '실패', skip: '못 봄' };

export class Results {
  #rows = [];
  #notes = [];
  #log;

  constructor(log = console.log) {
    this.#log = log;
  }

  /** 확인 하나. evidence는 사람이 견줄 수 있는 실제 값이다 */
  check(name, isPassed, evidence = '') {
    this.#add(name, isPassed ? 'pass' : 'fail', evidence);
    return Boolean(isPassed);
  }

  /** 두 값이 같은지 본다 */
  same(name, actual, expected) {
    const [got, want] = [JSON.stringify(actual), JSON.stringify(expected)];
    return this.check(name, got === want, got === want ? got : `받은 값 ${got}, 바란 값 ${want}`);
  }

  /** 볼 수 없어서 넘긴 것. 까닭을 적는다 */
  skip(name, reason) {
    this.#add(name, 'skip', reason);
  }

  /** 시험 회차의 자료를 직접 고쳤으면 무엇을 왜 고쳤는지 남긴다 */
  adjusted(what) {
    this.#notes.push(what);
    this.#log(`  [자료 조정] ${what}`);
  }

  get rows() {
    return [...this.#rows];
  }

  get notes() {
    return [...this.#notes];
  }

  /** 실패가 있거나 확인한 것이 하나도 없으면 1 */
  get exitCode() {
    const has = (state) => this.#rows.some((r) => r.state === state);
    return has('fail') || !has('pass') ? 1 : 0;
  }

  print() {
    this.#log(`\n${tableOf(this.#rows)}`);
    if (this.#notes.length > 0) this.#log(`\n시험 회차에서 직접 고친 자료\n${this.#notes.map((n) => `- ${n}`).join('\n')}`);
    this.#log(`\n${summaryOf(this.#rows)}`);
  }

  #add(name, state, evidence) {
    const row = { name, state, evidence: String(evidence) };
    this.#rows.push(row);
    this.#log(`  ${MARK[state]}  ${name}${row.evidence === '' ? '' : ` — ${row.evidence}`}`);
  }
}

/** 한글과 한자는 터미널에서 두 칸을 차지한다 */
export const widthOf = (text) => [...text].reduce((n, ch) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/.test(ch) ? 2 : 1), 0);
const pad = (text, width) => text + ' '.repeat(Math.max(0, width - widthOf(text)));

/** 이름·결과·근거 세 칸짜리 표 */
export function tableOf(rows) {
  const cells = [['확인한 것', '결과', '근거'], ...rows.map((r) => [r.name, MARK[r.state], r.evidence])];
  const widths = [0, 1].map((i) => Math.max(...cells.map((c) => widthOf(c[i]))));
  const lines = cells.map(([name, state, evidence]) => `${pad(name, widths[0])}  ${pad(state, widths[1])}  ${evidence}`.trimEnd());
  return [lines[0], '-'.repeat(widthOf(lines[0]) + 8), ...lines.slice(1)].join('\n');
}

export function summaryOf(rows) {
  const count = (state) => rows.filter((r) => r.state === state).length;
  return `통과 ${count('pass')} · 실패 ${count('fail')} · 못 봄 ${count('skip')}`;
}
